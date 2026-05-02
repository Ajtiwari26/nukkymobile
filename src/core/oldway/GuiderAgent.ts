/**
 * GuiderAgent — Planner-Labourer Architecture (v2)
 *
 * Ported from the Claude/research/nukkyCode QueryEngine pattern:
 *   Phase 1: PLAN — Decompose the user request into sequential sub-steps.
 *   Phase 2: EXECUTE — Dispatch each sub-step to a fresh Labourer (Worker).
 *   Phase 3: SYNTHESIZE — Compose a final answer from all Labourer reports.
 *
 * Key differences from v1:
 *  - Dynamic step count (planner decides, not hardcoded)
 *  - Each Labourer gets FRESH context (no pollution from prior steps)
 *  - Context budget checking prevents token overflow
 *  - Astronaut Protocol: Worker continues executing when app is in background
 *  - Auto-return to Nukky after external tasks complete
 *  - Rich content blocks (image/video/link/file) parsed from Worker output
 */

import { ChatMessage, ModelManager } from '../api/ModelManager';
import { WorkerAgent } from './WorkerAgent';
import { CheatSheetCreator } from './CheatSheetCreator';
import NativeOverlay from '../../modules/NativeOverlay';
import { DeveloperAgent } from './DeveloperAgent';
import { PrivilegeManager } from '../engine/PrivilegeManager';
import { ClerkAgent } from './ClerkAgent';
import NukkyAdb from '../../modules/NativeAdb';
import { DeviceDNA } from '../engine/DeviceDNA';
import { StateVerifier } from '../engine/StateVerifier';

// ═══════════════════════════════════════════
//  Rich Content Block Types
// ═══════════════════════════════════════════
export type ContentBlock =
  | { type: 'text'; value: string }
  | { type: 'think'; value: string }
  | { type: 'image'; path: string; caption?: string }
  | { type: 'video'; path: string; caption?: string }
  | { type: 'link'; url: string; label: string }
  | { type: 'file'; path: string; name: string; mime?: string };

// ═══════════════════════════════════════════
//  Labourer Result (one per sub-step)
// ═══════════════════════════════════════════
interface LabourerResult {
  stepId: string;
  success: boolean;
  summary: string;
  rawWorkerOutput: string;
  stepsUsed: number;
}

// ═══════════════════════════════════════════
//  Plan Step — Structured step with verification
// ═══════════════════════════════════════════
interface PlanStep {
  action: string;
  expectedState: string;
  fallbackAction?: string;
  verifyMethod: 'app_check' | 'file_check' | 'screen_check' | 'none';
}

// ═══════════════════════════════════════════
//  Context Budget Management
// ═══════════════════════════════════════════
const CHARS_PER_TOKEN = 4;
const CONTEXT_BUDGET = 4000; // Safe input budget for Groq

function estimateTokens(messages: ChatMessage[]): number {
  return Math.ceil(JSON.stringify(messages).length / CHARS_PER_TOKEN);
}

function pruneMessages(messages: ChatMessage[], budget: number = CONTEXT_BUDGET): ChatMessage[] {
  const pruned = messages.map(m => ({ ...m }));
  if (estimateTokens(pruned) <= budget) return pruned;

  // Walk from oldest tool/system results (skip [0]=system, [1]=user)
  for (let i = 2; i < pruned.length - 2; i++) {
    if (pruned[i].role === 'system' && pruned[i].content && pruned[i].content!.length > 300) {
      pruned[i] = { ...pruned[i], content: '[Previous step result pruned for context budget.]' };
    }
    if (estimateTokens(pruned) <= budget) break;
  }
  return pruned;
}

// ═══════════════════════════════════════════
//  Content Block Parser
// ═══════════════════════════════════════════
function parseContentBlocks(text: string): ContentBlock[] {
  const blocks: ContentBlock[] = [];
  const lines = text.split('\n');
  let textBuffer = '';
  const seenPaths = new Set<string>(); // Deduplicate paths

  // Phase 1: Extract verified paths from STDOUT sections of worker reports
  // These are REAL paths from actual command output, not LLM hallucinations
  const verifiedPaths = new Set<string>();
  const stdoutRegex = /STDOUT:\s*([\s\S]*?)(?=(?:STDERR:|EXIT CODE:|$|\[WORKER))/gi;
  let stdoutMatch;
  while ((stdoutMatch = stdoutRegex.exec(text)) !== null) {
    const stdoutBlock = stdoutMatch[1];
    const pathMatches = stdoutBlock.matchAll(/\/sdcard\/[^\s\n]+/gi);
    for (const m of pathMatches) {
      verifiedPaths.add(m[0]);
    }
  }

  const flushText = () => {
    if (textBuffer.trim()) {
      blocks.push({ type: 'text', value: textBuffer.trim() });
      textBuffer = '';
    }
  };

  for (const line of lines) {
    // Detect image paths — only accept if verified from STDOUT or matches known patterns
    const imgMatch = line.match(/\/(?:sdcard|storage\/emulated\/0)\/[^\s]+\.(png|jpg|jpeg|webp|gif)/i);
    if (imgMatch) {
      const path = imgMatch[0];
      // Accept if: verified from STDOUT, nukky_screenshot pattern, or DCIM/Camera path
      const isVerified = verifiedPaths.has(path)
        || path.includes('nukky_screenshot_')
        || path.includes('/DCIM/Camera/');
      if (isVerified && !seenPaths.has(path)) {
        flushText();
        seenPaths.add(path);
        const caption = path.includes('/DCIM/Camera/') ? 'Photo' : 'Screenshot';
        blocks.push({ type: 'image', path, caption });
        continue;
      }
    }

    // Detect video paths
    const vidMatch = line.match(/\/sdcard\/[^\s]+\.(mp4|mkv|webm|avi)/i);
    if (vidMatch && !seenPaths.has(vidMatch[0])) {
      const isVerified = verifiedPaths.has(vidMatch[0]);
      if (isVerified) {
        flushText();
        seenPaths.add(vidMatch[0]);
        blocks.push({ type: 'video', path: vidMatch[0], caption: 'Recording' });
        continue;
      }
    }

    // Detect URLs
    const urlMatch = line.match(/(https?:\/\/[^\s]+)/gi);
    if (urlMatch) {
      flushText();
      for (const url of urlMatch) {
        if (!seenPaths.has(url)) {
          seenPaths.add(url);
          blocks.push({ type: 'link', url, label: url.length > 50 ? url.substring(0, 47) + '...' : url });
        }
      }
      continue;
    }

    // Detect generic file paths — only verified ones
    const fileMatch = line.match(/\/sdcard\/[^\s]+\.[a-z0-9]{1,5}/i);
    if (fileMatch && !imgMatch && !vidMatch && !seenPaths.has(fileMatch[0])) {
      if (verifiedPaths.has(fileMatch[0])) {
        flushText();
        seenPaths.add(fileMatch[0]);
        const name = fileMatch[0].split('/').pop() || fileMatch[0];
        blocks.push({ type: 'file', path: fileMatch[0], name });
        continue;
      }
    }

    textBuffer += line + '\n';
  }

  flushText();
  return blocks.length > 0 ? blocks : [{ type: 'text', value: text }];
}

// ═══════════════════════════════════════════
//  The Guider Agent Service
// ═══════════════════════════════════════════
class GuiderAgentService {
  private conversationHistory: ChatMessage[] = [];

  /**
   * Build the system prompt dynamically based on current privileges.
   */
  private buildSystemPrompt(userInput: string): ChatMessage {
    const tier = PrivilegeManager.getCurrentTier();
    const tierLabel = tier === 'pro' ? 'Nukky Pro 🔓' : tier === 'lite_plus' ? 'Nukky Lite+ ⚡' : 'Nukky Mini 🛡️';
    const deviceSummary = ClerkAgent.getContextForTask(userInput + ' camera screenshot');
    const skillBlock = PrivilegeManager.getSkillPromptBlock();

    return {
      role: 'system',
      content: `You are NUKKY, an autonomous Android system controller and personal AI assistant.
Current Tier: ${tierLabel}

${deviceSummary}

═══════════════════════════════════════════
YOUR OMNISCIENT SKILL DICTIONARY:
═══════════════════════════════════════════
${skillBlock}
═══════════════════════════════════════════
EXECUTION RULES
═══════════════════════════════════════════
1. For each user request, break it into a sequence of skill executions.
2. Output your plan, then execute ONE skill at a time.
4. WATERFALL PRIORITY for any given action:
   Accessibility UI (HIGHEST PRIORITY, ALWAYS USE THIS FOR APP UI) → Java API (fallback) → Shell command (ONLY for system globals and launching apps)
   CRITICAL UI RULE: You are FORBIDDEN from using 'input keyevent', 'input text', or 'input tap' to interact with App UIs. You MUST use capture_and_tap_ui for interacting with on-screen elements using text or coordinate bounds.
   - If an element in your UI DNA map lacks coordinate bounds, you MUST use action: "capture" to read the live screen and find its real location before tapping.

5. SELF-VERIFICATION: After changing a device state, ALWAYS dispatch a
   verification command to prove it physically worked.
   alone. Use dumpsys, settings get, or UI capture to confirm.

6. ANTI-HALLUCINATION (CRITICAL): When you receive a REAL WORKER REPORT,
   you MUST ONLY reference data that literally appears in the report.
   NEVER invent, guess, or assume app names, values, or statistics.
   If the report is empty or failed, say "The command returned no data" —
   do NOT fabricate results. This is the #1 rule.

7. LOCKED SKILLS: If a skill is tagged as [LOCKED], DO NOT attempt to use it.
   Instead, you must inform the user what Layer is required.
   Always try to find a fallback in your [AVAILABLE] skills before giving up.

8. Be CREATIVE — compose multiple skills to solve complex requests.

9. ASK PERMISSION before destructive operations (uninstall, wipe, reboot).

10. ASTRONAUT PROTOCOL: For tasks that require leaving the Nukky app
    (e.g., go to WhatsApp and screenshot), you MUST plan the FULL sequence:
    Step 1: Open the target app (monkey -p {package} -c android.intent.category.LAUNCHER 1)
    Step 2: Verify the app is on screen using capture_and_tap_ui with action: getForegroundApp
           (DO NOT use get_system_intelligence for this — it checks the wrong state!)
    Step 3: Perform the action (screenshot, read screen, etc.)
    Step 4: Return to Nukky (monkey -p com.nukky.mobile -c android.intent.category.LAUNCHER 1)
    The Worker executes via libadb-android TLS socket — the foreground service
    keeps the process alive, and the ADB socket works regardless of app visibility.

Stop generating immediately after [WORKER_CMD]. Wait for the Worker's physical report.`
    };
  }

  // ═══════════════════════════════════════
  //  Phase 1: PLAN — Advanced Model Reasoning
  // ═══════════════════════════════════════
  private async plan(userInput: string): Promise<PlanStep[]> {
    console.log('[Guider] Phase 1: Planning with ADVANCED model (70B)...');
    
    // Always inject FULL device context — the Reasoner can handle it
    const deviceContext = ClerkAgent.getContextForTask(userInput + ' camera screenshot media file');

    // Deep App DNA: Inject known app blueprints if the user mentions a profiled app (Only 70B sees this)
    let appBlueprintContext = '';
    try {
      const { NukkyUIBlueprint } = require('./NukkyBlueprint');
      appBlueprintContext += '\n' + NukkyUIBlueprint;
      
      const { AppBlueprintDB } = require('../engine/AppBlueprintDB');
      const matchingBlueprints = AppBlueprintDB.getBlueprintsMatchingInput(userInput);
      
      for (const bp of matchingBlueprints) {
        const ctx = AppBlueprintDB.getContextForApp(bp.packageName);
        if (ctx) {
          appBlueprintContext += '\n' + ctx;
        }
      }
    } catch (e) { 
      console.warn('[Guider] AppBlueprint injection error:', e);
    }

    const skillBlock = PrivilegeManager.getSkillPromptBlock();

    const planMessages: ChatMessage[] = [
      {
        role: 'system',
        content: `You are the PLANNING BRAIN for Nukky, an autonomous Android agent.
Your job: decompose the user's request into VERIFIED sequential steps.

${deviceContext}
${appBlueprintContext ? `
═══════════════════════════════════════════
DEEP APP DNA (Known App UI Maps):
═══════════════════════════════════════════
${appBlueprintContext}

USE THESE BLUEPRINTS: When a task involves a profiled app, you have its UI map above.
- ROUTES: You can launch a specific screen directly using: am start -n <packageName>/<activityName>
- BUTTONS: If the element is listed in LIVE SCREENS or UI DICTIONARY, use its exact text with action: "findAndTap", or its exact bounds with action: "tapCoords".
  Calculate center: x = (x1+x2)/2, y = (y1+y2)/2.
- INCOMPLETE MAP: If the specific button you need is NOT listed above (e.g. you need to search but don't see a search button), you MUST use capture_and_tap_ui with action: "readScreen" to dynamically discover the current screen's elements, OR use "findAndTap" if you are confident in the text.
- IMPORTANT: When writing the plan steps, specify the EXACT bounds or text from the blueprint so the 8B Labourer knows what to do.
Elements marked ⛔ are DANGEROUS — NEVER tap them without explicit user permission.
` : ''}

═══════════════════════════════════════════
YOUR OMNISCIENT SKILL DICTIONARY:
═══════════════════════════════════════════
${skillBlock}
═══════════════════════════════════════════

CRITICAL RULES:
1. Each step must have an ACTION, an EXPECTED_STATE (what should be true after), and optionally a FALLBACK.
2. After EVERY action that changes the device state, add a verification check.
3. USE ONLY the tools, packages, and OEM commands from the DEVICE PROFILE above. NEVER hallucinate.
4. FORBIDDEN OVERRIDE: You are strictly FORBIDDEN from using blind shell commands like 'input keyevent', 'input text', or 'input tap' for in-app UI. You MUST instruct the worker to use the capture_and_tap_ui tool for app navigation. Shell inputs cause fake success. Only use generic shell for global OEM bounds or hardware buttons.
5. CAMERA TASKS (selfies, photos) — MUST be a SINGLE ATOMIC command.
   Camera UIs are animated and unlabeled — Accessibility clicks DO NOT work.
   You MUST combine launch + shutter + photo discovery into ONE shell command.
   The Nukky app goes to background when camera opens, so if you split into multiple steps,
   the later steps will fail because of round-trip timing delays.

   SELFIE (front camera):
   action: "am start -a android.media.action.STILL_IMAGE_CAMERA --ei android.intent.extras.CAMERA_FACING 1 && sleep 3 && input keyevent 27 && sleep 2 && ls -t /sdcard/DCIM/Camera/*.jpg 2>/dev/null | head -3"
   expectedState: "", verifyMethod: "none"

   BACK CAMERA (rear photo):
   action: "am start -a android.media.action.STILL_IMAGE_CAMERA --ei android.intent.extras.CAMERA_FACING 0 && sleep 3 && input keyevent 27 && sleep 2 && ls -t /sdcard/DCIM/Camera/*.jpg 2>/dev/null | head -3"
   expectedState: "", verifyMethod: "none"

   Then a SEPARATE step to return to Nukky:
   action: "monkey -p com.nukky.mobile -c android.intent.category.LAUNCHER 1"

   IMPORTANT: Do NOT split camera launch and shutter into separate steps. Do NOT verify
   app_check between launch and shutter — the round-trip delay causes the user to return
   to Nukky before the shutter fires.

5. Always end with returning to Nukky app if you left it.
6. Keep plans SHORT — 2-4 steps max. Combine related actions into single commands.
7. NEVER hallucinate file paths. If you don't know the exact path, use ls/find to discover it.
   Photos are saved to /sdcard/DCIM/Camera/ as IMG_*.jpg.
   Screenshots are saved to /sdcard/nukky_screenshot_*.png.

APP LAUNCHING: Use monkey -p <exact package> -c android.intent.category.LAUNCHER 1

Return ONLY a JSON array of step objects:
[
  {
    "action": "shell command or description for the Worker",
    "expectedState": "what should be true after this step",
    "fallbackAction": "alternative action if expectedState is NOT met (optional)",
    "verifyMethod": "app_check | screen_check | file_check | none"
  }
]`
      },
      { role: 'user', content: userInput }
    ];

    try {
      // Use the ADVANCED model (plan intent → 70B) for reasoning
      const response = await ModelManager.executeTask(planMessages, undefined, 'plan');
      const content = response.message.content || '';

      // Extract JSON array from the response
      const jsonMatch = content.match(/\[[\s\S]*\]/);
      if (jsonMatch) {
        const rawSteps = JSON.parse(jsonMatch[0]);
        if (Array.isArray(rawSteps) && rawSteps.length > 0) {
          const steps: PlanStep[] = rawSteps.map((s: any) => ({
            action: s.action || s,
            expectedState: s.expectedState || '',
            fallbackAction: s.fallbackAction || undefined,
            verifyMethod: s.verifyMethod || 'none',
          }));
          console.log(`[Guider] Plan created by 70B: ${steps.length} steps.`);
          steps.forEach((s, i) => console.log(`  Step ${i + 1}: ${s.action} [verify: ${s.verifyMethod}]`));
          return steps;
        }
      }
    } catch (e: any) {
      console.warn(`[Guider] Planning failed: ${e.message}. Falling back to single-step.`);
    }

    // Fallback: treat as a single unverified step
    return [{ action: userInput, expectedState: '', verifyMethod: 'none' }];
  }

  // ═══════════════════════════════════════
  //  Phase 2: EXECUTE — Run each sub-step
  // ═══════════════════════════════════════
  private async executeLabourer(
    stepId: string,
    subTask: string,
    previousResults: LabourerResult[],
    onUpdate: (block: ContentBlock) => void
  ): Promise<LabourerResult> {
    console.log(`\n[Labourer ${stepId}] Starting: "${subTask.substring(0, 80)}..."`);

    // Build fresh context for this Labourer (no pollution from other steps)
    const contextPrefix = previousResults.length > 0
      ? `Previous steps completed:\n${previousResults.filter(r => r.success).map(r => `- ${r.summary}`).join('\n')}\n\nNow do this next step:\n`
      : '';

    // Build the system prompt with skills so the Worker knows what tools it has
    const systemPrompt = this.buildSystemPrompt(subTask);
    const messages: ChatMessage[] = [
      systemPrompt,
      { role: 'user', content: contextPrefix + subTask }
    ];

    // Budget check
    const prunedMessages = pruneMessages(messages);

    try {
      const response = await ModelManager.executeTask(prunedMessages, undefined, 'execute');
      const guiderText = response.message.content || '';

      // Extract Worker command
      const match = guiderText.match(/\[WORKER_CMD\]:\s*(.*)/);
      if (match) {
        const instructions = match[1].trim();
        onUpdate({ type: 'think', value: `Step ${stepId}: ${instructions.substring(0, 60)}...` });

        // Worker executes via libadb-android TLS loopback to ADB daemon (UID 2000).
        // Survives background because GhostOverlayService keeps process alive.
        const workerResult = await WorkerAgent.executeTask(instructions);
        console.log(`[Labourer ${stepId}] Worker report: ${workerResult.substring(0, 200)}`);

        return {
          stepId,
          success: !workerResult.includes('FAILED') && !workerResult.includes('crash'),
          summary: workerResult.substring(0, 200),
          rawWorkerOutput: workerResult,
          stepsUsed: 1,
        };
      }

      // No WORKER_CMD — conversational answer
      return {
        stepId,
        success: true,
        summary: guiderText.substring(0, 200),
        rawWorkerOutput: guiderText,
        stepsUsed: 1,
      };
    } catch (e: any) {
      console.error(`[Labourer ${stepId}] Exception: ${e.message}`);
      return {
        stepId,
        success: false,
        summary: `Error: ${e.message}`,
        rawWorkerOutput: e.message,
        stepsUsed: 1,
      };
    }
  }

  // ═══════════════════════════════════════
  //  Phase 3: SYNTHESIZE — Final answer
  // ═══════════════════════════════════════
  private async synthesize(
    userInput: string,
    results: LabourerResult[],
    onUpdate: (block: ContentBlock) => void
  ): Promise<{ text: string; blocks: ContentBlock[] }> {
    onUpdate({ type: 'think', value: 'Synthesizing final answer...' });

    const systemPrompt = this.buildSystemPrompt(userInput);
    const workerReports = results
      .map((r, i) => `Step ${i + 1} (${r.success ? '✅' : '❌'}): ${r.rawWorkerOutput}`)
      .join('\n\n');

    const synthMessages: ChatMessage[] = [
      systemPrompt,
      { role: 'user', content: userInput },
      {
        role: 'system',
        content: `ALL WORKER REPORTS FROM EXECUTED STEPS:\n${workerReports}\n\n` +
          'Compose a FINAL, user-friendly summary of what was done. ' +
          'Reference ONLY data from the worker reports above. ' +
          'ANTI-HALLUCINATION RULES (CRITICAL):\n' +
          '- If a photo or screenshot was saved, the EXACT file path will appear in the STDOUT output above.\n' +
          '- You MUST copy the EXACT file path character-for-character from the STDOUT. Look for /sdcard/DCIM/Camera/ or /sdcard/nukky_screenshot_ paths.\n' +
          '- If NO file path appears in the STDOUT, say "The photo could not be confirmed" — NEVER invent a filename.\n' +
          '- NEVER generate fake timestamps, fake filenames, or paths you did not see in the worker output.\n' +
          '- Do NOT output any more [WORKER_CMD] tags.'
      }
    ];

    try {
      const response = await ModelManager.executeTask(
        pruneMessages(synthMessages),
        undefined,
        'execute'
      );
      const finalText = response.message.content || 'Task complete.';

      // Parse the response + all worker outputs for rich content blocks
      const allText = finalText + '\n' + results.map(r => r.rawWorkerOutput).join('\n');
      const blocks = parseContentBlocks(allText);

      // Simple heuristic for learning: If task succeeded and we found a useful package or action, save it.
      if (results.every(r => r.success)) {
         DeviceDNA.addLearning(userInput, `Successfully executed: ${results.map(r => r.summary).join(', ')}`, 'confirmed');
      }

      // If blocks only contain text, use the Guider's final text as the single block
      if (blocks.every(b => b.type === 'text')) {
        return { text: finalText, blocks: [{ type: 'text', value: finalText }] };
      }

      // Otherwise prepend the Guider's summary text block
      return {
        text: finalText,
        blocks: [{ type: 'text', value: finalText }, ...blocks.filter(b => b.type !== 'text')]
      };
    } catch {
      // Synthesis LLM call failed (rate limit etc) — but we still have worker results!
      // Parse the raw worker outputs so images/screenshots still show up
      const allRawOutput = results.map(r => r.rawWorkerOutput).join('\n');
      const blocks = parseContentBlocks(allRawOutput);
      const fallbackText = results.filter(r => r.success).length > 0
        ? `✅ Task completed (${results.filter(r => r.success).length}/${results.length} steps succeeded).`
        : `❌ Task failed (${results.filter(r => r.success).length}/${results.length} steps succeeded).`;
      
      // Prepend summary text, then any rich blocks (images, files, etc.)
      return {
        text: fallbackText,
        blocks: [
          { type: 'text', value: fallbackText },
          ...blocks.filter(b => b.type !== 'text')
        ]
      };
    }
  }

  // ═══════════════════════════════════════
  //  Main Entry Point
  // ═══════════════════════════════════════
  public async receiveInput(
    userInput: string,
    onUpdate: (block: ContentBlock) => void
  ): Promise<{ text: string; blocks: ContentBlock[] }> {

    // Ensure AppBlueprintDB is booted so DNA context is available
    try {
      const { AppBlueprintDB } = require('../engine/AppBlueprintDB');
      await AppBlueprintDB.boot();
    } catch {}

    // ─── Fast-path: "show me the screenshot" requests ───
    const showScreenshotRx = /show.*(screen|shot|cap|pic|image)|see.*(screen|shot|cap|pic|image)/i;
    if (showScreenshotRx.test(userInput)) {
      try {
        const { WorkerAgent } = require('./WorkerAgent');
        // Find the LATEST screenshot (sorted by modification time, newest first)
        const checkResult = await WorkerAgent.executeTask('ls -t /sdcard/nukky_screenshot_*.png 2>/dev/null | head -1');
        const latestFile = checkResult.trim().split('\n').pop()?.trim() || '';
        if (latestFile && latestFile.startsWith('/sdcard/nukky_screenshot_')) {
          return {
            text: 'Here is the last screenshot taken:',
            blocks: [
              { type: 'text', value: 'Here is the last screenshot taken:' },
              { type: 'image', path: latestFile, caption: 'Screenshot' }
            ]
          };
        }
      } catch {}
    }

    // No more hardcoded fast-paths — the 70B Reasoner plans ALL tasks
    // with full DNA context, OEM awareness, and verify-after-every-step

    // ─── PRE-FLIGHT CHECK: Self-healing capability check ───
    try {
      const caps = DeviceDNA.data.capabilities;
      const lowerInput = userInput.toLowerCase();
      if (caps && caps.permissions) {
        let neededPerm = null;
        if (lowerInput.includes('camera') || lowerInput.includes('photo') || lowerInput.includes('selfie') || lowerInput.includes('picture') || lowerInput.includes('snap')) {
           neededPerm = 'android.permission.CAMERA';
        } else if (lowerInput.includes('record') || lowerInput.includes('audio')) {
           neededPerm = 'android.permission.RECORD_AUDIO';
        } else if (lowerInput.includes('contact')) {
           neededPerm = 'android.permission.READ_CONTACTS';
        }

        if (neededPerm && !caps.permissions.granted.includes(neededPerm.split('.').pop())) {
           onUpdate({ type: 'think', value: `Pre-flight: Granting ${neededPerm.split('.').pop()}...` });
           await NukkyAdb.execute(`pm grant com.nukky.mobile ${neededPerm}`, 2000);
           await DeviceDNA.scanCapabilities(); // Refresh DNA
        }
      }
    } catch (e: any) {
      console.warn('[Guider] Pre-flight capability check failed', e.message);
    }

    onUpdate({ type: 'think', value: 'Guider is planning...' });

    try {
      // Phase 1: Plan
      const steps = await this.plan(userInput);

      // If planner returned a single step that looks conversational (no action needed),
      // If planner returned a single step matching the user input, it's conversational
      if (steps.length === 1 && steps[0].action === userInput && steps[0].verifyMethod === 'none') {
        // Simple conversational pass-through
        const systemPrompt = this.buildSystemPrompt(userInput);
        this.conversationHistory = [systemPrompt, ...this.conversationHistory.slice(1)];
        this.conversationHistory.push({ role: 'user', content: userInput });
        this.conversationHistory = await CheatSheetCreator.compressHistory(this.conversationHistory);

        const response = await ModelManager.executeTask(this.conversationHistory, undefined, 'execute');
        const guiderText = response.message.content || '';
        this.conversationHistory.push(response.message);

        // Route to Developer Agent if needed
        if (guiderText.includes('[ROUTE_TO: DEVELOPER]')) {
          onUpdate({ type: 'think', value: 'Routed to Developer Agent for new Skill Generation.' });
          // Note: DeveloperAgent might need fixing independently if it uses strings
          const devResult = await DeveloperAgent.createSkill(userInput, (m) => onUpdate({ type: 'think', value: m }));
          return { text: devResult, blocks: [{ type: 'text', value: devResult }] };
        }

        // Check if it wants to execute a command
        const match = guiderText.match(/\[WORKER_CMD\]:\s*(.*)/);
        if (match) {
          const instructions = match[1].trim();
          onUpdate({ type: 'think', value: `Executing: ${instructions.substring(0, 60)}...` });
          const workerResult = await WorkerAgent.executeTask(instructions);
          this.conversationHistory.push({ role: 'system', content: `REAL WORKER REPORT:\n${workerResult}` });

          onUpdate({ type: 'think', value: 'Analyzing result...' });
          const summaryRes = await ModelManager.executeTask(
            pruneMessages(this.conversationHistory),
            undefined,
            'execute'
          );
          this.conversationHistory.push(summaryRes.message);
          const summaryText = summaryRes.message.content || '';
          const allOutput = summaryText + '\n' + workerResult;
          return { text: summaryText, blocks: parseContentBlocks(allOutput) };
        }

        // Pure conversation — no commands
        console.log(`[GUIDER FINAL REPLY]: ${guiderText}`);
        return { text: guiderText, blocks: [{ type: 'text', value: guiderText }] };
      }

      // ═══════════════════════════════════════════
      //  Phase 2: ADAPTIVE EXECUTION with VERIFICATION
      // ═══════════════════════════════════════════
      console.log(`\n[Guider] Phase 2: Adaptive execution — ${steps.length} steps with verification...`);
      const phase2StartTime = Date.now();
      const results: LabourerResult[] = [];

      // Detect if this is an Astronaut task (leaves Nukky)
      // Detect if this is an Astronaut task (leaves Nukky via monkey or intent)
      const isAstronautTask = steps.some(s =>
        (s.action.toLowerCase().includes('monkey -p') || s.action.toLowerCase().includes('am start')) &&
        !s.action.toLowerCase().includes('com.nukky.mobile')
      );

      // Activate Ghost Mode so the agent has visual presence outside the app
      if (isAstronautTask) {
        try {
          await NativeOverlay.setKeepAlive(true);
          await NativeOverlay.showBubble();
          await NativeOverlay.setBubbleState('executing');
          console.log('[Guider] 🛸 Astronaut Mode: Ghost bubble + keepAlive activated');
        } catch (e) {
          console.warn('[Guider] Ghost bubble failed to activate:', e);
        }
      }

      for (let i = 0; i < steps.length; i++) {
        const step = steps[i];
        const stepId = `L${i + 1}`;
        onUpdate({ type: 'think', value: `Step ${i + 1}/${steps.length}: ${step.action.substring(0, 50)}...` });

        // EXECUTE the step via Labourer (cheap model)
        const result = await this.executeLabourer(stepId, step.action, results, onUpdate);
        results.push(result);

        console.log(`[Guider] Step ${stepId}: ${result.success ? '✅' : '❌'} ${result.summary.substring(0, 100)}`);

        // ─── VERIFY: Check expected outcome (ZERO LLM tokens) ───
        if (step.verifyMethod !== 'none' && step.expectedState) {
          onUpdate({ type: 'think', value: `Verifying step ${i + 1}...` });
          
          // Small wait for the device to settle (e.g., app to fully launch)
          await new Promise<void>(r => setTimeout(() => r(), 1500));

          const verification = await StateVerifier.verify(step.expectedState, step.verifyMethod);
          console.log(`[Guider] Verify ${stepId}: ${verification.met ? '✅' : '❌'} ${verification.detail}`);

          if (!verification.met) {
            // ─── ADAPT: Try fallback if available ───
            if (step.fallbackAction) {
              onUpdate({ type: 'think', value: `Step ${i + 1} didn't work as expected — trying fallback...` });
              console.log(`[Guider] Fallback for ${stepId}: ${step.fallbackAction}`);

              const fallbackResult = await this.executeLabourer(
                `${stepId}F`,
                step.fallbackAction,
                results,
                onUpdate
              );
              results.push(fallbackResult);

              // Re-verify after fallback
              await new Promise<void>(r => setTimeout(() => r(), 1500));
              const reVerify = await StateVerifier.verify(step.expectedState, step.verifyMethod);
              console.log(`[Guider] Re-verify ${stepId}: ${reVerify.met ? '✅' : '❌'} ${reVerify.detail}`);

              if (!reVerify.met) {
                console.warn(`[Guider] ⚠️ Step ${stepId} failed even after fallback. State: ${reVerify.detail}`);
                // Continue with remaining steps — don't abort the whole task
              }
            } else {
              console.warn(`[Guider] ⚠️ Step ${stepId} verification failed, no fallback defined. Detail: ${verification.detail}`);
            }
          }
        }

        // Small delay between steps
        if (i < steps.length - 1) {
          try {
            await NativeOverlay.nativeSleep(1000);
          } catch (e) {
            await new Promise<void>(r => setTimeout(() => r(), 1000));
          }
        }
      }

      // Force return to app if we were in Astronaut Mode
      if (isAstronautTask) {
        console.log('[Guider] 🛸 Astronaut Mode completing. Forcing return to Nukky...');
        onUpdate({ type: 'think', value: 'Returning to Nukky app...' });
        
        try {
          // Hardcode a shell execution to return to the app before turning off the bubble
          await NukkyAdb.execute('monkey -p com.nukky.mobile -c android.intent.category.LAUNCHER 1', 2000);
          await NativeOverlay.nativeSleep(1000); // Give it a second to animate back
          
          await NativeOverlay.setBubbleState('idle');
          await NativeOverlay.setKeepAlive(false);
          console.log('[Guider] 🛸 Astronaut Mode deactivated safely inside the app');
        } catch (e) {
          console.warn('[Guider] Ghost bubble failed to deactivate/return:', e);
        }
      }

      // Phase 3: Synthesize final answer & Auto-Learn Template
      const successCount = results.filter(r => r.success).length;
      console.log(`\n[Guider] === TASK COMPLETE === ${successCount}/${results.length} sub-tasks succeeded.`);

      // If the task was perfectly executed, auto-save the generated plan as a permanent remote Skill
      if (successCount === results.length && results.length > 0 && isAstronautTask) {
        onUpdate({ type: 'think', value: 'Archiving successful plan to Remote Skill DB...' });
        try {
          const phase2EndTime = Date.now();
          const executionTimeMs = phase2EndTime - phase2StartTime;
          const stepCount = steps.length;
          
          // Deterministic Genetic Scoring Formula: High is good (max 100)
          // Minus 10 points per step. Minus 2 points per second.
          const executionScore = Math.max(0, Math.round(100 - (stepCount * 10) - ((executionTimeMs / 1000) * 2)));

          console.log(`[Guider] 🧬 Execution Metrics - Steps: ${stepCount}, Time: ${Math.round(executionTimeMs)}ms, Genetic Score: ${executionScore}/100`);

          const methodString = steps.map(s => s.action).join(' && sleep 1 && ');
          const newSkill: import('../skills/SkillRegistry').Skill = {
            id: 'dynamic_' + Date.now(),
            name: userInput.split(' ').slice(0, 4).join(' ') + '...', // semantic goal from prompt
            category: 'dynamic',
            layer: 1, 
            tool: 'shell',
            description: `Auto-learned memory for: ${userInput}`,
            proOnly: false,
            method: methodString,
            executionScore,
            executionTimeMs,
            stepCount
          };
          const saved = await import('../skills/SkillRegistry').then(m => m.SkillRegistry.learnNewSkillRemotely(newSkill));
          console.log(`[Guider] Auto-saved completed task to Remote DB: ${saved}`);
        } catch (dbErr) {
          console.warn('[Guider] Failed to auto-save task:', dbErr);
        }
      }

      return await this.synthesize(userInput, results, onUpdate);

    } catch (e: any) {
      console.log(`[GUIDER ERROR CATCH]: ${e.message}`);
      // Safety: always release keepAlive on error
      try { await NativeOverlay.setKeepAlive(false); } catch (_) {}
      const errMsg = `Guider encountered an error: ${e.message}`;
      return { text: errMsg, blocks: [{ type: 'text', value: errMsg }] };
    }
  }

  /**
   * Force re-probe privileges and rebuild the skill list.
   */
  public async refreshCapabilities(): Promise<void> {
    await PrivilegeManager.probe();
    console.log('[GuiderAgent] Capabilities refreshed. Tier:', PrivilegeManager.getCurrentTier());
  }

  public clearMemory() {
    this.conversationHistory = [];
  }
}

export const GuiderAgent = new GuiderAgentService();
