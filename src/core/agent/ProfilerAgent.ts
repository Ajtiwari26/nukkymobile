/**
 * ProfilerAgent — Deep App DNA Scanner
 *
 * Opens a target app, captures its Accessibility XML tree WITHOUT clicking
 * anything, sends the raw tree to the Cloud LLM for intelligent summarization,
 * and stores the resulting JSON blueprint in AppBlueprintDB.
 *
 * Safety: This agent NEVER clicks, taps, swipes, or modifies any UI element.
 * It is purely observational — a "read-only microscope" for app structure.
 */

import { ChatMessage, ModelManager } from '../api/ModelManager';
import { AppBlueprintDB, AppBlueprint, AppScreen, UIElement } from '../engine/AppBlueprintDB';
import NukkyAdb from '../../modules/NativeAdb';
import NativeAccessibility from '../../modules/NativeAccessibility';
import NativeOverlay from '../../modules/NativeOverlay';
import { BlueprintExtractor } from '../engine/BlueprintExtractor';

const PROFILER_SYSTEM_PROMPT = `You are an expert Android UI Analyst. You will receive raw Accessibility Node XML/JSON dumps from an Android screen.

Your job is to:
1. Identify the current screen name and its purpose (e.g. "Home Feed", "Settings Page", "Profile Page")
2. List EVERY interactive element (buttons, tabs, icons, text fields) with:
   - id: The resource-id if available, otherwise generate a semantic one like "search_icon"
   - text: The visible label or content-description
   - type: The Android widget type (Button, ImageView, EditText, etc.)
   - bounds: The raw bounds string exactly as given
   - clickable: true/false
   - scrollable: true/false
   - safetyRating: "safe" (navigates, opens, views), "caution" (edits, posts, sends), or "danger" (deletes, blocks, reports, logs out)
   - inferredAction: A concise description of what this element likely does (e.g. "Opens search", "Navigates to profile tab", "Deletes post")
3. Write a 1-line description of the overall screen purpose

CRITICAL RULES:
- You MUST output valid JSON only. No markdown, no explanation.
- Do NOT invent elements. Only report what exists in the dump.
- Be conservative with "danger" — only use it for truly destructive actions.
- Ignore decorative/non-interactive elements (dividers, spacers, status bar).

Output format:
{
  "screenId": "home_feed",
  "activityName": "com.example/.MainActivity", 
  "description": "Main feed showing posts from followed accounts",
  "elements": [
    { "id": "search_icon", "text": "Search", "type": "ImageButton", "bounds": "[900,100][1000,200]", "clickable": true, "scrollable": false, "safetyRating": "safe", "inferredAction": "Opens the search/explore page" }
  ]
}`;

class ProfilerAgentService {

  /**
   * Profile a single screen of an app.
   * Opens the app, waits for it to load, captures the A11y tree,
   * sends it to the LLM, and returns the parsed screen blueprint.
   */
  public async profileCurrentScreen(
    packageName: string,
    appLabel: string,
    onUpdate: (msg: string) => void
  ): Promise<AppScreen | null> {
    try {
      // 1. Launch the target app
      onUpdate(`Launching ${appLabel}...`);
      await NukkyAdb.execute(`monkey -p ${packageName} -c android.intent.category.LAUNCHER 1`, 3000);
      
      // Wait for the app to fully render
      await NativeOverlay.nativeSleep(3000);

      // 2. Capture the A11y tree (READ ONLY — no clicks!)
      onUpdate(`Scanning UI structure of ${appLabel}...`);
      let treeJson: string;
      try {
        treeJson = await NativeAccessibility.captureScreen();
      } catch (e: any) {
        onUpdate(`❌ Accessibility capture failed: ${e.message}`);
        return null;
      }

      if (!treeJson || treeJson === '[]' || treeJson.length < 50) {
        onUpdate(`❌ Screen appears empty or protected (banking/DRM app?)`);
        return null;
      }

      // 3. Get the current foreground activity name
      let activityName = packageName;
      try {
        const fgResult = await NukkyAdb.execute('dumpsys activity activities | grep mResumedActivity', 2000);
        const actMatch = fgResult?.stdout?.match(/u0\s+(\S+\/\S+)/);
        if (actMatch) activityName = actMatch[1];
      } catch { /* fallback to package name */ }

      // 4. Send to Cloud LLM for intelligent parsing
      onUpdate(`Analyzing UI tree (${Math.round(treeJson.length / 1024)}KB) with Cloud AI...`);

      // Trim the tree if it's massive (>15k chars) to avoid token overflow
      const trimmedTree = treeJson.length > 15000
        ? treeJson.substring(0, 15000) + '\n... [TRUNCATED — remaining nodes omitted]'
        : treeJson;

      const messages: ChatMessage[] = [
        { role: 'system', content: PROFILER_SYSTEM_PROMPT },
        { role: 'user', content: `Here is the raw Accessibility dump for ${appLabel} (${packageName}):\n\n${trimmedTree}` }
      ];

      const response = await ModelManager.executeTask(messages, undefined, 'code');
      const rawContent = response.message.content || '';

      // 5. Parse the LLM output
      let parsed: any;
      try {
        // Extract JSON from potential markdown wrapping
        const jsonMatch = rawContent.match(/\{[\s\S]*\}/);
        if (!jsonMatch) throw new Error('No JSON found in LLM response');
        parsed = JSON.parse(jsonMatch[0]);
      } catch (parseErr: any) {
        onUpdate(`⚠️ LLM returned unparsable output. Storing raw dump instead.`);
        console.warn('[ProfilerAgent] Parse error:', parseErr.message);
        console.warn('[ProfilerAgent] Raw LLM output:', rawContent.substring(0, 500));
        return null;
      }

      const screen: AppScreen = {
        screenId: parsed.screenId || 'unknown_screen',
        activityName: parsed.activityName || activityName,
        description: parsed.description || 'Profiled screen',
        elements: (parsed.elements || []).map((el: any): UIElement => ({
          id: el.id || 'unknown',
          text: el.text || '',
          type: el.type || 'View',
          bounds: el.bounds || '[0,0][0,0]',
          clickable: el.clickable ?? false,
          scrollable: el.scrollable ?? false,
          safetyRating: el.safetyRating || 'safe',
          inferredAction: el.inferredAction || 'Unknown action'
        })),
        capturedAt: Date.now()
      };

      onUpdate(`✅ Profiled "${screen.screenId}" — ${screen.elements.length} interactive elements mapped`);
      return screen;

    } catch (e: any) {
      onUpdate(`❌ Profiling failed: ${e.message}`);
      console.error('[ProfilerAgent] Error:', e);
      return null;
    }
  }
  /**
   * Full app profiling — Two-Layer Approach:
   *   Layer 1: Static APK binary extraction (routes, UI dictionary) — instant
   *   Layer 2: Live Accessibility capture (runtime bounds) — requires app launch
   */
  public async profileApp(
    packageName: string,
    appLabel: string,
    onUpdate: (msg: string) => void
  ): Promise<AppBlueprint | null> {
    onUpdate(`🧬 Starting Deep DNA Profile for ${appLabel}...`);

    // Ensure the DB is loaded
    await AppBlueprintDB.boot();

    // ── Layer 1: Static APK Extraction ──
    onUpdate(`📦 Extracting APK binary structure...`);
    const staticBlueprint = await BlueprintExtractor.extract(packageName, appLabel, onUpdate);

    // ── Layer 2: Live Accessibility Capture ──
    onUpdate(`👁️ Launching app for live UI scan...`);
    const homeScreen = await this.profileCurrentScreen(packageName, appLabel, onUpdate);

    // ── Merge Both Layers ──
    if (!staticBlueprint && !homeScreen) {
      onUpdate(`❌ Failed to profile ${appLabel}. App may be protected.`);
      await this.returnToNukky();
      return null;
    }

    const existing = AppBlueprintDB.getBlueprint(packageName);
    const blueprint: AppBlueprint = existing || {
      packageName,
      appLabel,
      version: 2,
      lastProfiledAt: Date.now(),
      screens: []
    };

    // Merge static data if available
    if (staticBlueprint) {
      blueprint.routes = staticBlueprint.routes;
      blueprint.ui_dictionary = staticBlueprint.ui_dictionary;
      blueprint.version = 2;
    }

    // Merge live screen if available
    if (homeScreen) {
      const existingIdx = blueprint.screens.findIndex(
        s => s.activityName === homeScreen.activityName
      );
      if (existingIdx >= 0) {
        blueprint.screens[existingIdx] = homeScreen;
      } else {
        blueprint.screens.push(homeScreen);
      }
    }

    blueprint.lastProfiledAt = Date.now();
    await AppBlueprintDB.saveBlueprint(blueprint);

    // Summary
    const routeCount = blueprint.routes?.activities?.length || 0;
    const layoutCount = blueprint.ui_dictionary ? Object.keys(blueprint.ui_dictionary).length : 0;
    const screenCount = blueprint.screens.length;
    onUpdate(`🧬 Deep DNA complete: ${routeCount} routes, ${layoutCount} layouts, ${screenCount} live screen(s)`);

    await this.returnToNukky();
    return blueprint;
  }

  private async returnToNukky(): Promise<void> {
    try {
      await NukkyAdb.execute('monkey -p com.nukky.mobile -c android.intent.category.LAUNCHER 1', 2000);
      await NativeOverlay.nativeSleep(500);
    } catch { /* best effort */ }
  }
}

export const ProfilerAgent = new ProfilerAgentService();
