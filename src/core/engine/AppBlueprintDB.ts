import NativeDeviceDNA from '../../modules/NativeDeviceDNA';
import bbkBlueprintSource from '../data/bbk_blueprint.json';
import nukkyBlueprintSource from '../data/nukky_blueprint.json';
import { RuntimeBlueprint, ScannedScreen } from './BlueprintScanner';

// ═════════════════════════════════════════════════
//  App Blueprint Types
// ═════════════════════════════════════════════════

export interface UIElement {
  id: string;            // resource-id or semantic label
  text: string;          // visible text / content-description
  type: string;          // Button, ImageView, EditText, TextView, Tab, etc.
  bounds: string;        // raw bounds string e.g. "[0,0][1080,200]"
  clickable: boolean;
  scrollable: boolean;
  safetyRating: 'safe' | 'caution' | 'danger'; // inferred by LLM
  inferredAction: string; // what the LLM thinks this button does
}

export interface AppScreen {
  screenId: string;       // e.g. "home_feed", "profile_page"
  activityName: string;   // the Android Activity class name
  description: string;    // LLM-generated summary
  elements: UIElement[];
  capturedAt: number;     // timestamp
}

export interface AppBlueprint {
  packageName: string;
  appLabel: string;
  version: number;        // schema version (1=live only, 2=static+live)
  lastProfiledAt: number;
  screens: AppScreen[];   // Live Accessibility captures
  routes?: {              // Static extraction from APK binary
    activities: { name: string; deepLinks: string[] }[];
  };
  ui_dictionary?: Record<string, any[]>;  // Static layout components
}

// ═════════════════════════════════════════════════
//  App Blueprint Database
// ═════════════════════════════════════════════════

const DNA_FILE         = 'app_blueprints.json';
const RUNTIME_DNA_FILE = 'runtime_blueprints.json';

class AppBlueprintDBService {
  private cache: Record<string, AppBlueprint> = {};
  private runtimeCache: Record<string, RuntimeBlueprint> = {};  // runtime scans take priority
  private booted = false;

  public async boot(): Promise<void> {
    if (this.booted) return;
    try {
      const raw = await NativeDeviceDNA.loadDNAFile(DNA_FILE);
      if (raw) {
        this.cache = JSON.parse(raw);
        console.log(`[AppBlueprintDB] Loaded blueprints for ${Object.keys(this.cache).length} apps`);
      }
    } catch (e) {
      console.warn('[AppBlueprintDB] No existing blueprints found, starting fresh.');
      this.cache = {};
    }

    // Load runtime blueprints (highest priority — from Guided Blueprint Builder)
    try {
      const rawRuntime = await NativeDeviceDNA.loadDNAFile(RUNTIME_DNA_FILE);
      if (rawRuntime) {
        this.runtimeCache = JSON.parse(rawRuntime);
        console.log(`[AppBlueprintDB] Loaded ${Object.keys(this.runtimeCache).length} runtime blueprints`);
      }
    } catch (_) {
      this.runtimeCache = {};
    }

    try {
      const bpData = (bbkBlueprintSource as any).blueprint;
      const existingBbk = this.cache['com.android.bbkmusic'];
      if (existingBbk) {
        existingBbk.ui_dictionary = bpData.ui_dictionary;
      } else {
        this.cache['com.android.bbkmusic'] = {
          packageName: 'com.android.bbkmusic',
          appLabel: 'Music',
          version: 2,
          lastProfiledAt: Date.now(),
          screens: [],
          routes: bpData.routes,
          ui_dictionary: bpData.ui_dictionary
        };
      }
      console.log('[AppBlueprintDB] Injected hardcoded BBK blueprint extraction');
    } catch (e) {
      console.warn('[AppBlueprintDB] Failed to inject BBK blueprint', e);
    }

    try {
      const nukkyData = (nukkyBlueprintSource as any).blueprint;
      const nukkyBlueprint: AppBlueprint = {
        packageName: 'com.nukky.mobile',
        appLabel: 'Nukky',
        version: 2,
        lastProfiledAt: Date.now(),
        screens: [],
        routes: nukkyData.routes,
        ui_dictionary: nukkyData.ui_dictionary
      };

      // Store under both keys: 'com.nukky' (legacy) and 'com.nukky.mobile' (actual package)
      const existingNukky = this.cache['com.nukky'];
      if (existingNukky) {
        existingNukky.ui_dictionary = nukkyData.ui_dictionary;
      } else {
        this.cache['com.nukky'] = { ...nukkyBlueprint, packageName: 'com.nukky' };
      }
      // Always ensure the actual package name key exists
      if (!this.cache['com.nukky.mobile']) {
        this.cache['com.nukky.mobile'] = nukkyBlueprint;
      } else {
        this.cache['com.nukky.mobile'].ui_dictionary = nukkyData.ui_dictionary;
      }
      console.log('[AppBlueprintDB] Injected hardcoded Nukky blueprint extraction');
    } catch (e) {
      console.warn('[AppBlueprintDB] Failed to inject Nukky blueprint', e);
    }

    this.booted = true;
  }

  /** Get blueprint for a specific package */
  public getBlueprint(packageName: string): AppBlueprint | undefined {
    return this.cache[packageName];
  }

  /** Get all blueprints */
  public getAll(): Record<string, AppBlueprint> {
    return { ...this.cache };
  }

  /** Get list of profiled package names */
  public getProfiledApps(): string[] {
    return Object.keys(this.cache);
  }

  /** Search for blueprints that match the user's input keywords */
  public getBlueprintsMatchingInput(input: string): AppBlueprint[] {
    const inputLower = input.toLowerCase();
    const matches: AppBlueprint[] = [];

    // Common app aliases to help matching
    const aliases: Record<string, string[]> = {
      'music': ['music', 'player', 'song', 'bbkmusic', 'spotify', 'ytmusic', 'vlc'],
      'camera': ['camera', 'photo', 'video', 'lens', 'selfie'],
      'whatsapp': ['whatsapp', 'wa', 'chat', 'message'],
      'instagram': ['instagram', 'ig', 'insta', 'reel', 'post'],
      'gallery': ['gallery', 'photos', 'images', 'album']
    };

    for (const bp of Object.values(this.cache)) {
      const labelLower = bp.appLabel.toLowerCase();
      const pkgLower = bp.packageName.toLowerCase();
      const pkgSuffix = pkgLower.split('.').pop() || '';

      // Match 1: Exact label or package part
      if (inputLower.includes(labelLower) || inputLower.includes(pkgSuffix)) {
        matches.push(bp);
        continue;
      }

      // Match 2: Check aliases
      for (const [key, keywords] of Object.entries(aliases)) {
        // If user input contains the category keyword (e.g. "music")...
        if (inputLower.includes(key)) {
          // ...and the app label or package matches any keyword in that category
          if (keywords.some(k => labelLower.includes(k) || pkgLower.includes(k))) {
            matches.push(bp);
            break;
          }
        }
      }
    }
    return matches;
  }

  /** Save or update a blueprint */
  public async saveBlueprint(blueprint: AppBlueprint): Promise<void> {
    this.cache[blueprint.packageName] = blueprint;
    await this.persist();
    console.log(`[AppBlueprintDB] Saved blueprint: ${blueprint.packageName} (${blueprint.screens.length} screens)`);
  }

  /**
   * Save a runtime-scanned blueprint (from Guided Blueprint Builder).
   * Runtime blueprints have real pixel bounds and confirmed nav edges.
   * They ALWAYS take priority over static APK-extracted blueprints.
   */
  public saveRuntimeBlueprint(packageName: string, blueprint: RuntimeBlueprint): void {
    this.runtimeCache[packageName] = blueprint;
    this.persistRuntime();
    console.log(
      `[AppBlueprintDB] Runtime blueprint saved: ${packageName} — ` +
      `${blueprint.totalScreens} screens, ${blueprint.confirmedEdges} nav edges, ` +
      `${blueprint.totalElements} elements`
    );
  }

  /** Get runtime blueprint if available */
  public getRuntimeBlueprint(packageName: string): RuntimeBlueprint | undefined {
    return this.runtimeCache[packageName];
  }

  /** Get all runtime-scanned package names */
  public getRuntimeProfiledApps(): string[] {
    return Object.keys(this.runtimeCache);
  }

  /** Remove a blueprint */
  public async removeBlueprint(packageName: string): Promise<void> {
    delete this.cache[packageName];
    await this.persist();
    console.log(`[AppBlueprintDB] Removed blueprint: ${packageName}`);
  }

  /** Build a compact context string for the GuiderAgent prompt injection */
  public getContextForApp(packageName: string): string | null {
    // ── PRIORITY 1: Runtime scan (real bounds, confirmed nav, beat everything) ──
    const runtime = this.runtimeCache[packageName];
    if (runtime && runtime.screens.length > 0) {
      return this.buildRuntimeContext(runtime);
    }

    // ── PRIORITY 2: Static APK extraction (fallback) ──
    const bp = this.cache[packageName];
    if (!bp) return null;
    
    // Must have at least some data (screens OR routes OR ui_dictionary)
    const hasScreens = bp.screens.length > 0;
    const hasRoutes = bp.routes?.activities && bp.routes.activities.length > 0;
    const hasDict = bp.ui_dictionary && Object.keys(bp.ui_dictionary).length > 0;
    if (!hasScreens && !hasRoutes && !hasDict) return null;

    let ctx = `[APP BLUEPRINT: ${bp.appLabel} (${bp.packageName})]\n`;

    // 1. Static Routes (from APK binary)
    if (hasRoutes) {
      ctx += `\n── ROUTES (${bp.routes!.activities.length} activities) ──\n`;
      for (const act of bp.routes!.activities) {
        const links = act.deepLinks.length > 0 ? ` [DeepLinks: ${act.deepLinks.join(', ')}]` : '';
        ctx += `   ${act.name}${links}\n`;
      }
    }

    // 2. Live Screen Captures
    if (hasScreens) {
      ctx += `\n── LIVE SCREENS ──\n`;
      for (const screen of bp.screens) {
        ctx += `   Screen: ${screen.screenId} (${screen.activityName})\n`;
        ctx += `   ${screen.description}\n`;
        const safeElements = screen.elements.filter(e => e.clickable);
        for (const el of safeElements) {
          const safety = el.safetyRating === 'danger' ? '⛔' : el.safetyRating === 'caution' ? '⚠️' : '✅';
          const idStr = el.id && el.id !== 'unknown' ? ` (id: ${el.id})` : '';
          ctx += `     ${safety} [${el.type}] "${el.text}"${idStr} → ${el.inferredAction} ${el.bounds}\n`;
        }
      }
    }

    // 3. Static UI Dictionary (from APK layouts)
    if (hasDict) {
      ctx += `\n── UI DICTIONARY (${Object.keys(bp.ui_dictionary!).length} layouts) ──\n`;
      let count = 0;
      for (const [layout, elements] of Object.entries(bp.ui_dictionary!)) {
        if (count >= 25) { ctx += `   ... and ${Object.keys(bp.ui_dictionary!).length - 25} more layouts\n`; break; }
        ctx += `   [${layout}]\n`;
        for (const el of (elements as any[])) {
          ctx += `     [${el.type}] id:${el.id} text:"${el.text}"\n`;
        }
        count++;
      }
    }

    return ctx;
  }

  private buildRuntimeContext(bp: RuntimeBlueprint): string {
    let ctx = `[RUNTIME BLUEPRINT ✅: ${bp.packageName}] — Scanned ${new Date(bp.scannedAt).toLocaleDateString()}\n`;
    ctx += `${bp.totalScreens} screens | ${bp.confirmedEdges} confirmed nav edges | ${bp.totalElements} elements\n`;
    ctx += `SOURCE: Human-guided runtime scan. All bounds are REAL pixel coordinates.\n`;

    for (const screen of bp.screens) {
      ctx += `\n── SCREEN: ${screen.activityPackage} (depth ${screen.depth}) ──\n`;

      // Confirmed navigation edges (highest value to agent)
      if (screen.confirmedNavEdges.length > 0) {
        ctx += `  NAV EDGES (confirmed by user):\n`;
        for (const edge of screen.confirmedNavEdges) {
          ctx += `    [${edge.elementType}] "${edge.elementLabel}" (id:${edge.elementId}) → ${edge.gesture} → ${edge.leadsToPackage}\n`;
        }
      }

      // Interactive elements with real bounds (top 15)
      const clickable = screen.elements.filter(e => e.isClickable || e.isCheckable).slice(0, 15);
      if (clickable.length > 0) {
        ctx += `  ELEMENTS (real bounds):\n`;
        for (const el of clickable) {
          const danger = el.isDangerous ? ' ⛔DANGEROUS' : '';
          const b = el.bounds;
          ctx += `    [${el.type}] "${el.label}" id:${el.id} bounds:[${b.left},${b.top}][${b.right},${b.bottom}] cx:${b.centerX} cy:${b.centerY}${danger}\n`;
        }
      }
    }
    return ctx;
  }

  private async persist(): Promise<void> {
    try {
      await NativeDeviceDNA.saveDNAFile(DNA_FILE, JSON.stringify(this.cache, null, 2));
    } catch (e) {
      console.error('[AppBlueprintDB] Failed to persist blueprints:', e);
    }
  }
  private async persistRuntime(): Promise<void> {
    try {
      await NativeDeviceDNA.saveDNAFile(RUNTIME_DNA_FILE, JSON.stringify(this.runtimeCache, null, 2));
    } catch (e) {
      console.error('[AppBlueprintDB] Failed to persist runtime blueprints:', e);
    }
  }
}

export const AppBlueprintDB = new AppBlueprintDBService();
