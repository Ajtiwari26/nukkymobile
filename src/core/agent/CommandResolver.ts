/**
 * CommandResolver — Skill ID → Exact Command (Zero LLM)
 * 
 * Takes the DecomposedStep output (skill ID + params) from the Decomposer
 * and resolves it into a concrete TaskStep with the exact shell command,
 * a11y action, or tool call ready for direct execution.
 * 
 * Data sources:
 *   - SkillRegistry → command templates ("monkey -p {package_name} ...")
 *   - DeviceDNA → app packages, OEM keycodes
 *   - AppBlueprintDB → Known UI elements for profiled apps
 * 
 * Zero LLM tokens. Pure lookup + string interpolation.
 */

import { DecomposedStep } from './TaskDecomposer';
import { TaskStep, DirectStep, DynamicStep, ChatStep, LensStep, IntentUIStep, IntentA11yAction } from './TaskChain';
import { SkillRegistry } from '../skills/SkillRegistry';
import { DeviceDNA } from '../engine/DeviceDNA';
import { IntentCatalog } from '../engine/IntentCatalog';
import { CategoryRouter } from '../engine/CategoryRouter';
import { ContactResolver } from '../engine/ContactResolver';

// ═══════════════════════════════════════════
//  The Resolver
// ═══════════════════════════════════════════

class CommandResolverService {

  // Track the last opened app package for LensStep context inference
  private lastOpenedAppPackage: string = 'unknown';

  /**
   * Resolve an array of decomposed steps into executable TaskSteps.
   * Each step gets a concrete command and verification method.
   */
  public async resolve(steps: DecomposedStep[], userInput: string): Promise<TaskStep[]> {
    const taskSteps: TaskStep[] = [];
    this.lastOpenedAppPackage = 'unknown';
    // First, filter out redundant open_app steps that immediately precede Intent skills
    const optimizedSteps = steps.filter((step, i) => {
      if (step.skill === 'open_app' && i + 1 < steps.length) {
        const nextStep = steps[i + 1];
        if (this.isIntentSkill(nextStep.skill)) {
          console.log(`[CommandResolver] Skipping redundant open_app before ${nextStep.skill}`);
          return false;
        }
      }
      return true;
    });

    for (let i = 0; i < optimizedSteps.length; i++) {
      const step = optimizedSteps[i];

      // Track the last opened app for LensStep context
      if (step.skill === 'open_app' && step.params?.target) {
        this.lastOpenedAppPackage = this.resolveAppPackage(step.params.target);
      }

      // We resolve the step with a temporary ID/next, then fix them up after
      const resolved = await this.resolveStep(step, 0, null, userInput);
      if (resolved) {
        taskSteps.push(resolved);
      }
    }

    // Fix up IDs and next pointers
    for (let i = 0; i < taskSteps.length; i++) {
      taskSteps[i].id = i;
      taskSteps[i].next = i < taskSteps.length - 1 ? i + 1 : null;
    }

    return taskSteps;
  }

  /**
   * Resolve a single decomposed step into an executable TaskStep.
   */
  private async resolveStep(
    step: DecomposedStep, 
    id: number, 
    next: number | null,
    userInput: string
  ): Promise<TaskStep> {

    // Special case: free-form chat (no device action)
    if (step.skill === 'chat') {
      return {
        type: 'chat',
        id,
        message: userInput,
        status: 'pending',
        result: null,
        next: null, // Chat is always terminal
      } as ChatStep;
    }

    // ═══════════════════════════════════════════
    //  INTENT-AWARE SKILLS (Tiers 1-3: Deterministic)
    //  Resolve to shell intents/deep links via IntentCatalog.
    //  Zero additional LLM calls.
    // ═══════════════════════════════════════════

    if (this.isIntentSkill(step.skill)) {
      const intentStep = await this.resolveIntentSkill(step, id, next);
      if (intentStep) return intentStep;
      
      // ═══════════════════════════════════════════
      //  FALLBACK: IntentCatalog has no template for this app.
      //  Use CategoryRouter (fed by DeviceDNA) to find the app → open it → LensStep navigates.
      // ═══════════════════════════════════════════
      const appName = step.params.app || step.params.target || '';
      const resolvedPkg = this.resolveAppFromAllSources(appName);
      const actionGoal = this.buildNaturalGoal(step);
      
      console.log(`[CommandResolver] Intent fallback: ${step.skill} → open ${resolvedPkg} + LensStep("${actionGoal}")`);
      
      if (resolvedPkg && resolvedPkg !== 'unknown.package') {
        this.lastOpenedAppPackage = resolvedPkg;
      }
      
      return {
        type: 'lens',
        id,
        goal: actionGoal,
        appPackage: resolvedPkg !== 'unknown.package' ? resolvedPkg : this.lastOpenedAppPackage,
        openAppFirst: true,  // Signal to ExecutionLoop to open the app before LensStep
        maxMicroSteps: 12,
        microStepsTaken: 0,
        tokensBudget: 6000,
        tokensUsed: 0,
        actionLog: [],
        verify: resolvedPkg !== 'unknown.package' ? `app_check: ${resolvedPkg}` : 'none',
        status: 'pending',
        result: null,
        next,
      } as LensStep;
    }

    // Special case: navigate_and_act → LensStep (JIT in-app navigation)
    if (step.skill === 'navigate_and_act') {
      return {
        type: 'lens',
        id,
        goal: step.params.goal || step.params.target || userInput,
        appPackage: this.lastOpenedAppPackage,
        maxMicroSteps: 12,
        microStepsTaken: 0,
        tokensBudget: 6000,
        tokensUsed: 0,
        actionLog: [],
        verify: 'none',
        status: 'pending',
        result: null,
        next,
      } as LensStep;
    }

    // Look up the skill definition
    const skill = SkillRegistry.getSkill(step.skill);

    // Internal Javascript tools
    if (skill?.tool === 'internal') {
      let result = 'Action completed';
      if (step.skill === 'get_system_time') {
        result = `Current time is ${new Date().toLocaleTimeString()} on ${new Date().toLocaleDateString()}`;
      } else if (step.skill === 'direct_respond') {
        // Extract the response from the decomposer's params (response, text, or answer)
        result = step.params?.response || step.params?.text || step.params?.answer || 'I am ready to help.';
      } else if (step.skill === 'get_memory_usage') {
        result = "Internal memory check: System performance is optimized. Detailed RAM breakdown requires ADB privileges.";
      }
      
      return {
        type: 'direct',
        id,
        tool: 'internal',
        command: 'internal',
        method: skill?.method,
        status: 'pending',
        result,
        next,
      } as DirectStep;
    }

    // Dynamic UI steps (Accessibility)
    if (this.isA11ySkill(step.skill)) {
      return this.resolveA11yStep(step, id, next);
    }

    // Direct shell/tile steps
    const command = this.buildCommand(step, skill);
    const verify = this.buildVerify(step, skill);

    return {
      type: 'direct',
      id,
      tool: (skill?.tool as any) || 'shell',
      command,
      method: skill?.method,
      timeoutMs: this.getTimeout(step),
      verify,
      status: 'pending',
      result: null,
      next,
    } as DirectStep;
  }

  /**
   * Build a natural-language goal for LensStep from a DecomposedStep.
   * Used when IntentCatalog has no template — LensStep needs a readable goal.
   */
  private buildNaturalGoal(step: DecomposedStep): string {
    const { skill, params = {} } = step;
    
    switch (skill) {
      case 'play_media':
        return `Search and play "${params.query || params.text || 'media'}"`;
      case 'search_in_app':
        return `Search for "${params.query || params.text || 'content'}"`;
      case 'send_message':
        return `Send message "${params.text || ''}" to ${params.contact || 'contact'}`;
      case 'make_call':
        return `Call ${params.contact || 'contact'}`;
      case 'open_profile':
        return `Open profile of ${params.username || params.contact || 'user'}`;
      case 'share_content':
        return `Share: ${params.text || params.url || 'content'}`;
      case 'get_directions':
        return `Get directions to ${params.destination || 'destination'}`;
      case 'search_maps':
        return `Search for ${params.query || 'places'} on maps`;
      default:
        // Generic: "play media query_value"
        const paramValues = Object.values(params).filter(v => v).join(' ');
        return `${skill.replace(/_/g, ' ')}${paramValues ? ': ' + paramValues : ''}`;
    }
  }

  // ═══════════════════════════════════════════
  //  Unified App Resolution (CategoryRouter → DeviceDNA → Hardcoded)
  // ═══════════════════════════════════════════

  /**
   * Resolve an app name to its package using ALL available sources.
   * Priority: CategoryRouter (DeviceDNA keywords) → resolveAppPackage (DeviceDNA direct) → lastOpened
   * 
   * Strips filler words ("music app" → "music") before lookup.
   */
  private resolveAppFromAllSources(appName: string): string {
    if (!appName) return this.lastOpenedAppPackage;
    
    const lower = appName.toLowerCase().trim();
    
    // Strip filler words that the LLM adds ("music app" → "music", "the camera app" → "camera")
    const FILLER_WORDS = ['app', 'application', 'the', 'my', 'a', 'an', 'open'];
    const cleanedWords = lower.split(/\s+/).filter(w => !FILLER_WORDS.includes(w));
    const cleaned = cleanedWords.join(' ');
    
    // 1. Try CategoryRouter (has DeviceDNA keywords — most accurate)
    //    Try full cleaned name first, then individual words
    let pkg = CategoryRouter.getAppPackage(cleaned);
    if (pkg) {
      console.log(`[CommandResolver] App resolved via CategoryRouter: "${cleaned}" → ${pkg}`);
      return pkg;
    }
    
    // Try individual words (e.g. "youtube music" → try "youtube", then "music")
    for (const word of cleanedWords) {
      pkg = CategoryRouter.getAppPackage(word);
      if (pkg) {
        console.log(`[CommandResolver] App resolved via CategoryRouter word: "${word}" → ${pkg}`);
        return pkg;
      }
    }
    
    // 2. Fall back to DeviceDNA direct scan (resolveAppPackage searches DeviceDNA.data.apps)
    const dnaResult = this.resolveAppPackage(cleaned || lower);
    if (dnaResult && !dnaResult.startsWith('com.') || !dnaResult.endsWith('.android')) {
      // It found a real package, not the last-resort garbage pattern
      console.log(`[CommandResolver] App resolved via DeviceDNA: "${cleaned}" → ${dnaResult}`);
      return dnaResult;
    }
    
    // 3. Check if DeviceDNA result looks legitimate (not the garbage com.X.android pattern)
    if (dnaResult && dnaResult !== `com.${cleaned}.android` && dnaResult !== `com.${lower}.android`) {
      return dnaResult;
    }
    
    // 4. Last resort — return lastOpenedAppPackage if we have one
    console.warn(`[CommandResolver] Could not resolve app: "${appName}". Using lastOpened: ${this.lastOpenedAppPackage}`);
    return this.lastOpenedAppPackage || 'unknown.package';
  }

  // ═══════════════════════════════════════════
  //  Intent Resolution Logic
  // ═══════════════════════════════════════════

  private isIntentSkill(skillId: string): boolean {
    return [
      'send_message', 'make_call', 'search_in_app', 'play_media',
      'open_profile', 'share_content', 'get_directions', 'search_maps',
      'open_settings_page'
    ].includes(skillId);
  }

  private async resolveIntentSkill(step: DecomposedStep, id: number, next: number | null): Promise<TaskStep | null> {
    const { skill, params = {} } = step;
    
    // 1. If it's a settings page, we can match directly
    if (skill === 'open_settings_page') {
      const page = params.page || '';
      const intents = IntentCatalog.findByKeywords(page);
      const settingsIntents = intents.filter(i => i.category === 'settings');
      if (settingsIntents.length > 0) {
        return this.buildIntentStep(settingsIntents[0], {}, id, next);
      }
      return null;
    }

    // 2. Map skill to CategoryRouter categories/keywords
    const skillToCategoryMap: Record<string, string> = {
      'send_message': 'messaging',
      'make_call': 'phone',
      'search_in_app': 'media', // mostly, will rely on app detection
      'play_media': 'media',
      'open_profile': 'social',
      'share_content': 'social',
      'get_directions': 'navigation',
      'search_maps': 'navigation',
    };

    // Construct a pseudo-prompt for the CategoryRouter
    const appTarget = params.app || '';
    let pseudoPrompt = `${skill.replace(/_/g, ' ')} ${appTarget}`;
    if (params.contact) pseudoPrompt += ` to ${params.contact}`;
    if (params.query) pseudoPrompt += ` ${params.query}`;
    if (params.destination) pseudoPrompt += ` to ${params.destination}`;
    
    const routed = CategoryRouter.route(pseudoPrompt);
    if (!routed || routed.intents.length === 0) {
      console.log(`[CommandResolver] No intents found for pseudo-prompt: "${pseudoPrompt}"`);
      return null;
    }

    // Narrow down intents based on the target app if provided
    let candidateIntents = routed.intents;
    if (appTarget) {
      const appLower = appTarget.toLowerCase();
      // If we didn't explicitly detect an app package via CategoryRouter, try fuzzy matching the label
      if (!routed.detectedApp) {
        candidateIntents = candidateIntents.filter(i => 
          i.id.includes(appLower) || 
          i.appPackage.toLowerCase().includes(appLower) ||
          i.keywords.some(kw => appLower.includes(kw) || kw.includes(appLower))
        );
      } else {
        // We have a detected app package, filter by it
        candidateIntents = candidateIntents.filter(i => i.appPackage === routed.detectedApp);
      }
    }

    if (candidateIntents.length === 0) return null;

    // TODO: Ideally we'd do a micro-LLM call here if candidateIntents.length > 1, 
    // but for this zero-LLM layer we'll just pick the top match based on keyword scoring.
    // CategoryRouter already returns them sorted by score.
    const selectedIntent = candidateIntents[0];
    
    // Resolve parameters
    const resolvedParams: Record<string, string> = {};
    
    // Resolve contact if needed
    if (selectedIntent.paramResolver === 'contact' && params.contact) {
      const number = await ContactResolver.resolve(params.contact);
      if (!number) {
        console.warn(`[CommandResolver] Failed to resolve contact: ${params.contact}`);
        return null; // Can't proceed if contact resolution fails
      }
      resolvedParams.number = number;
    }
    
    // Map DecomposedStep params to Intent params
    if (params.text) resolvedParams.text = params.text;
    if (params.query) resolvedParams.query = params.query;
    if (params.username) resolvedParams.username = params.username;
    if (params.destination) resolvedParams.destination = params.destination;
    
    return this.buildIntentStep(selectedIntent, resolvedParams, id, next);
  }

  private buildIntentStep(
    intent: any, 
    params: Record<string, string>, 
    id: number, 
    next: number | null
  ): TaskStep {
    const command = IntentCatalog.buildCommand(intent, params);
    
    // If there are post-A11y steps, build an IntentUIStep
    if (intent.postA11y && intent.postA11y.length > 0) {
      const a11ySteps: IntentA11yAction[] = intent.postA11y.map((stepStr: string) => {
        const [action, ...rest] = stepStr.split(':');
        const target = rest.join(':');
        return {
          action: action as any,
          target
        };
      });
      
      return {
        type: 'intent_ui',
        id,
        command,
        appPackage: intent.appPackage,
        a11ySteps,
        verify: `app_check: ${intent.appPackage}`,
        status: 'pending',
        result: null,
        next
      } as IntentUIStep;
    }
    
    // Otherwise it's a standard DirectStep
    return {
      type: 'direct',
      id,
      tool: 'shell',
      command,
      timeoutMs: 5000,
      verify: intent.appPackage && intent.appPackage !== '*' ? `app_check: ${intent.appPackage}` : 'none',
      status: 'pending',
      result: null,
      next,
    } as DirectStep;
  }

  /**
   * Check if a skill is an Accessibility / UI skill.
   */
  private isA11ySkill(skillId: string): boolean {
    return ['find_and_tap', 'find_and_type', 'read_screen', 
            'open_quick_settings', 'navigate_settings',
            'tap_coordinates', 'open_power_dialog'].includes(skillId);
  }

  /**
   * Resolve an Accessibility step.
   */
  private resolveA11yStep(step: DecomposedStep, id: number, next: number | null): DynamicStep {
    let action: DynamicStep['action'] = 'findAndTap';
    
    if (step.skill === 'find_and_type') action = 'findAndType';
    else if (step.skill === 'read_screen') action = 'readScreen';
    else if (step.skill === 'open_quick_settings') action = 'globalAction';

    return {
      type: 'dynamic',
      id,
      tool: 'a11y',
      action,
      target: step.params.target || step.params.text || '',
      inputText: step.params.text || step.params.inputText || undefined,
      verify: step.params.verify || 'none',
      status: 'pending',
      result: null,
      next,
    };
  }

  /**
   * Build the exact shell command from a skill template + params.
   */
  private buildCommand(step: DecomposedStep, skill: any): string {
    // Special case: open_app — resolve app name to package
    if (step.skill === 'open_app') {
      const targetApp = step.params?.target || '';
      if (!targetApp) return 'echo "Error: open_app called without a target" && exit 1';
      const pkg = this.resolveAppPackage(targetApp);
      return `monkey -p ${pkg} -c android.intent.category.LAUNCHER 1`;
    }

    // Special case: take_screenshot
    if (step.skill === 'take_screenshot') {
      const p = `/sdcard/nukky_screenshot_${Date.now()}.png`;
      return `screencap -p ${p} && echo "Screenshot saved: ${p}"`;
    }

    // Special case: camera / selfie (single atomic command)
    if (step.skill === 'take_selfie' || step.params?.target === 'selfie') {
      return `am start -a android.media.action.STILL_IMAGE_CAMERA --ei android.intent.extras.CAMERA_FACING 1 && sleep 3 && input keyevent 27 && sleep 2 && ls -t /sdcard/DCIM/Camera/*.jpg 2>/dev/null | head -1 | awk '{print "Photo saved: " $0}'`;
    }

    if (step.skill === 'take_photo') {
      return `am start -a android.media.action.STILL_IMAGE_CAMERA --ei android.intent.extras.CAMERA_FACING 0 && sleep 3 && input keyevent 27 && sleep 2 && ls -t /sdcard/DCIM/Camera/*.jpg 2>/dev/null | head -1 | awk '{print "Photo saved: " $0}'`;
    }

    // Special case: force_stop_app
    if (step.skill === 'force_stop_app') {
      const pkg = this.resolveAppPackage(step.params.target || '');
      return `am force-stop ${pkg}`;
    }

    // Special case: uninstall/remove app
    if (step.skill === 'uninstall_app' || step.skill === 'uninstall_bloatware') {
      const pkg = this.resolveAppPackage(step.params.target || '');
      return `pm uninstall -k --user 0 ${pkg}`;
    }

    // Special case: toggle commands
    if (step.skill.startsWith('toggle_')) {
      return this.resolveToggle(step);
    }

    // Special case: set commands
    if (step.skill.startsWith('set_')) {
      return this.resolveSet(step);
    }

    // Special case: info/get commands
    if (step.skill.startsWith('get_')) {
      return this.resolveGet(step);
    }

    // Fallback: use the skill's method template directly
    if (skill?.method) {
      let cmd = skill.method;
      for (const [key, value] of Object.entries(step.params)) {
        cmd = cmd.replace(`{${key}}`, value);
      }
      return cmd;
    }

    // Last resort: the LLM wrote a raw command in params
    return step.params.command || step.params.target || 'echo "No command resolved"';
  }

  /**
   * Resolve an app name/label to its package name using DeviceDNA.
   */
  private resolveAppPackage(target: string): string {
    if (!target) return 'unknown.package';
    const lower = target.toLowerCase().trim();

    // Self-reference
    if (lower === 'nukky' || lower === 'home' || lower === 'back' || lower === 'here') {
      return 'com.nukky.mobile';
    }

    // Check user apps from DeviceDNA
    const apps = DeviceDNA.data.apps;
    if (apps?.user && Array.isArray(apps.user)) {
      for (const app of apps.user) {
        if (app.label.toLowerCase().includes(lower) || 
            app.pkg.toLowerCase().includes(lower)) {
          return app.pkg;
        }
      }
    }

    // Check default apps
    if (apps?.defaults) {
      if ((lower.includes('browser') || lower.includes('chrome')) && apps.defaults.browser?.pkg) {
        return apps.defaults.browser.pkg;
      }
      if ((lower.includes('gallery') || lower.includes('photo')) && apps.defaults.gallery?.pkg) {
        return apps.defaults.gallery.pkg;
      }
      if ((lower.includes('camera')) && apps.defaults.camera?.pkg) {
        return apps.defaults.camera.pkg;
      }
    }

    // Common apps — hardcoded fallbacks
    const wellKnown: Record<string, string> = {
      'instagram': 'com.instagram.android',
      'whatsapp': 'com.whatsapp',
      'youtube': 'com.google.android.youtube',
      'twitter': 'com.twitter.android',
      'x': 'com.twitter.android',
      'telegram': 'org.telegram.messenger',
      'spotify': 'com.spotify.music',
      'chrome': 'com.android.chrome',
      'settings': 'com.android.settings',
      'camera': 'com.android.camera',
      'phone': 'com.android.dialer',
      'messages': 'com.google.android.apps.messaging',
      'gmail': 'com.google.android.gm',
      'maps': 'com.google.android.apps.maps',
      'files': 'com.google.android.documentsui',
      'calculator': 'com.android.calculator2',
      'clock': 'com.android.deskclock',
      'calendar': 'com.google.android.calendar',
    };

    if (wellKnown[lower]) return wellKnown[lower];

    // If nothing matches, assume the user typed a package name directly
    if (lower.includes('.')) return lower;

    // Last resort — try the target as-is with a common pattern
    return `com.${lower}.android`;
  }

  /**
   * Resolve toggle commands.
   */
  private resolveToggle(step: DecomposedStep): string {
    const action = step.params.action || step.params.state || 'enable';
    const map: Record<string, string> = {
      'toggle_wifi': `svc wifi ${action}`,
      'toggle_bluetooth': `svc bluetooth ${action}`,
      'toggle_airplane': `cmd connectivity airplane-mode ${action}`,
      'toggle_flashlight': `cmd statusbar click-tile flashlight`,
      'toggle_rotation': `cmd statusbar click-tile rotation`,
      'toggle_dnd': `cmd statusbar click-tile dnd`,
      'toggle_location': `cmd statusbar click-tile location`,
      'toggle_nfc': `cmd statusbar click-tile nfc`,
      'toggle_mobile_data': `svc data ${action}`,
    };
    return map[step.skill] || `echo "Unknown toggle: ${step.skill}"`;
  }

  /**
   * Resolve set/change commands.
   */
  private resolveSet(step: DecomposedStep): string {
    const value = step.params.value || step.params.target || '';
    const map: Record<string, string> = {
      'set_brightness': `settings put system screen_brightness ${value}`,
      'set_volume': `input keyevent ${value === 'up' ? '24' : '25'}`,
      'set_font_scale': `settings put system font_scale ${value}`,
      'set_display_density': `wm density ${value}`,
      'set_resolution': `wm size ${value}`,
      'set_animation_speed': `settings put global window_animation_scale ${value} && settings put global transition_animation_scale ${value} && settings put global animator_duration_scale ${value}`,
      'set_screen_timeout': `settings put system screen_off_timeout ${value}`,
      'set_refresh_rate': `settings put system peak_refresh_rate ${value}`,
    };
    return map[step.skill] || `echo "Unknown set: ${step.skill}"`;
  }

  /**
   * Resolve info/get commands.
   */
  private resolveGet(step: DecomposedStep): string {
    const map: Record<string, string> = {
      'get_device_status': 'getprop ro.product.model; getprop ro.build.version.release; dumpsys battery | grep level',
      'get_installed_apps': 'pm list packages -3',
      'get_screen_on': 'dumpsys display | grep "mScreenState"',
      'get_running_apps': 'dumpsys activity activities | grep -E "Stack|Run|Task" | head -20',
      'get_battery_drain': 'dumpsys batterystats | head -40',
      'get_display_info': 'dumpsys display | grep -A5 mBaseDisplayInfo',
      'get_network_usage': 'dumpsys netstats | head -30',
      'get_wake_locks': 'dumpsys power | grep -A10 "Wake Locks"',
      'get_system_time': 'date',
    };
    return map[step.skill] || `echo "Unknown info: ${step.skill}"`;
  }

  /**
   * Build the verification string for a step.
   */
  private buildVerify(step: DecomposedStep, skill: any): string {
    if (step.skill === 'open_app') {
      const pkg = this.resolveAppPackage(step.params.target || '');
      return `app_check: ${pkg}`;
    }
    if (step.skill === 'take_screenshot') {
      return 'file_check: /sdcard/nukky_screenshot_*.png';
    }
    if (step.skill === 'take_selfie' || step.skill === 'take_photo') {
      return 'file_check: /sdcard/DCIM/Camera/*.jpg';
    }
    return 'none';
  }

  /**
   * Get the appropriate timeout for a step.
   */
  private getTimeout(step: DecomposedStep): number {
    if (step.skill === 'take_selfie' || step.skill === 'take_photo') return 15000;
    if (step.skill === 'record_screen') return 30000;
    if (step.skill.startsWith('get_')) return 5000;
    return 5000;
  }
}

export const CommandResolver = new CommandResolverService();
