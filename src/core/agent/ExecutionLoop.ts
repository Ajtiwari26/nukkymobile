/**
 * ExecutionLoop — Direct Execution + Pointer Traversal (Zero LLM)
 * 
 * Walks the TaskChain linked list, executing each step DIRECTLY
 * without any LLM involvement:
 *   - DirectStep → runs shell/tile command via NativeAdb or tool functions
 *   - DynamicStep → runs A11y findAndTap/findAndType via NativeAccessibility
 *   - ChatStep → routes to local LLM for free-form response
 *   - LensStep → JIT observe→decide→act micro-loop (LLM per micro-step)
 * 
 * After each step:
 *   1. Writes result to the step
 *   2. Runs StateVerifier (zero LLM) to confirm
 *   3. Advances the head pointer to step.next
 *   4. If step.next === null → chain complete
 * 
 * BACKGROUNDING FIX:
 *   When the chain opens a third-party app (Nukky goes to background),
 *   all subsequent DirectSteps are BATCHED into a single atomic shell
 *   pipeline that runs in the ADB daemon process (never throttled).
 *   This eliminates the hung-command problem entirely.
 * 
 * RESPONSIVE VERIFICATION:
 *   App launch verification uses polling (exits instantly when ready)
 *   instead of fixed 3-second delays. Batched sequences use minimal
 *   shell-level sleeps since polling isn't available when backgrounded.
 * 
 * On failure: retries up to 2 times (scroll + retry for A11y),
 * then marks step as failed and continues.
 * 
 * Total LLM tokens for execution: 0 (except ChatStep and LensStep)
 */

import { TaskChain, TaskStep, DirectStep, DynamicStep, ChatStep, LensStep, IntentUIStep,
         LensMicroAction, TaskChainStorage, ContentBlock } from './TaskChain';
import { ChatMessage, ModelManager } from '../api/ModelManager';
import { StateVerifier } from '../engine/StateVerifier';
import { UICompressor } from '../engine/UICompressor';
import { ShortcutDB } from '../engine/ShortcutDB';
import { AppBlueprintDB } from '../engine/AppBlueprintDB';
import { LensPlanner, LensRoute, LensMicroTask } from './LensPlanner';
import { executeShellTool } from '../tools/ShellTool';
import { executeA11yTool } from '../tools/A11yTool';
import { executeTileToggleTool } from '../tools/TileToggleTool';
import NativeOverlay from '../../modules/NativeOverlay';
import NativeAccessibility from '../../modules/NativeAccessibility';
import { SkillToolbox } from './SkillToolbox';

const MAX_RETRIES = 2;
const NUKKY_PKG = 'com.nukky.mobile';

// System overlay packages that should NOT trigger "wrong foreground app" detection.
// These apps draw OVER the target app without replacing it.
const SYSTEM_OVERLAY_PACKAGES = [
  'com.google.android.inputmethod',   // Google Keyboard (Gboard)
  'com.vivo.upslide',                 // Vivo smart gesture bar
  'com.android.systemui',             // Status bar, notifications
  'com.samsung.android.honeyboard',   // Samsung keyboard
  'com.sec.android.inputmethod',      // Samsung keyboard (older)
  'com.baidu.input',                  // Baidu keyboard
  'com.tencent.qqpinyin',             // QQ keyboard
  'com.touchtype.swiftkey',           // Microsoft SwiftKey
  'com.coloros.floatassistant',       // ColorOS float assistant
  'com.iqoo.engineermode',            // iQOO/Vivo engineer overlay
];

class ExecutionLoopService {

  // Abort signal for mid-task cancellation
  private _abortSignal: AbortSignal | null = null;

  /**
   * Run the full execution loop on a TaskChain.
   * Traverses from head to null, executing each step directly.
   * 
   * @param chain - The task chain to execute
   * @param onUpdate - Callback to stream progress to UI
   * @param abortSignal - Optional signal to cancel execution mid-task
   * @returns The completed chain with results + final synthesized response
   */
  public async run(
    chain: TaskChain,
    onUpdate: (block: ContentBlock) => void,
    abortSignal?: AbortSignal
  ): Promise<TaskChain> {
    console.log(`[ExecutionLoop] Starting chain: ${chain.id} (${chain.steps.length} steps)`);
    this._abortSignal = abortSignal || null;

    const hasDeviceSteps = chain.steps.some(s => s.type !== 'chat');
    if (hasDeviceSteps) {
      try {
        await NativeOverlay.showBubble();
        await NativeOverlay.setBubbleState('executing');
      } catch (e) {
        console.warn("[ExecutionLoop] Failed to show overlay.", e);
      }
    }

    while (true) {
      // ─── ABORT CHECK ───
      if (this._abortSignal?.aborted) {
        onUpdate({ type: 'think', value: '⏹ Task cancelled by user.' });
        chain.finalResponse = 'Task was cancelled.';
        break;
      }

      const step = TaskChainStorage.getCurrentStep(chain);
      if (!step) break;

      // ─── BACKGROUND BATCH DETECTION ───
      // If this step opens a third-party app and there are more DirectSteps after it,
      // batch them all into a single atomic shell pipeline to avoid backgrounding hangs.
      if (step.type === 'direct' && this.isThirdPartyAppLaunch(step)) {
        const batchEnd = this.findBatchEndIndex(chain, chain.head);
        
        if (batchEnd > chain.head) {
          // Execute the entire sequence as one atomic shell command
          onUpdate({ type: 'think', value: `Executing ${batchEnd - chain.head + 1} steps in background-safe batch...` });
          await this.executeBatchedSequence(chain, chain.head, batchEnd, onUpdate);
          
          // Advance head past the batch
          const lastBatchStep = chain.steps[batchEnd];
          if (lastBatchStep.next !== null) {
            chain.head = lastBatchStep.next;
          } else {
            // Batch was the last steps — break
            await TaskChainStorage.save(chain);
            break;
          }
          await TaskChainStorage.save(chain);
          continue;
        }
      }

      // ─── NORMAL STEP EXECUTION ───
      const stepLabel = this.getStepLabel(step);
      onUpdate({ type: 'think', value: `Step ${step.id + 1}: ${stepLabel}` });

      step.status = 'running';
      await TaskChainStorage.save(chain);

      try {
        const result = await this.executeStep(step, onUpdate);
        step.result = result;
        step.status = 'done';
        console.log(`[ExecutionLoop] Step ${step.id} completed: ${result.substring(0, 100)}`);
      } catch (e: any) {
        step.result = `Error: ${e.message}`;
        step.status = 'failed';
        console.error(`[ExecutionLoop] Step ${step.id} failed:`, e.message);
      }

      // ─── VERIFICATION (zero LLM) ───
      if (step.type !== 'chat' && step.type !== 'lens' && step.status === 'done') {
        const verifyStr = (step as DirectStep | DynamicStep).verify;
        if (verifyStr && verifyStr !== 'none') {
          await this.verify(step as DirectStep | DynamicStep, chain, onUpdate);
        }
      }

      // Hard abort if step failed
      if (step.status === 'failed') {
        onUpdate({ type: 'think', value: `Task aborted due to execution failure on step ${step.id + 1}.` });
        break;
      }

      // Save progress
      await TaskChainStorage.save(chain);

      // Advance to next step
      if (!TaskChainStorage.advanceHead(chain)) {
        break; // Reached end of chain (next === null)
      }
    }

    // Chain complete — synthesize the final response
    if (!this._abortSignal?.aborted) {
      onUpdate({ type: 'think', value: 'Creating summary...' });
    }
    chain.completedAt = Date.now();

    // Only synthesize if there are non-chat steps with results
    if (hasDeviceSteps && !this._abortSignal?.aborted) {
      chain.finalResponse = await this.synthesize(chain, onUpdate);
      try {
        await NativeOverlay.hideBubble();
      } catch (e) {}
    }

    await TaskChainStorage.save(chain);
    console.log(`[ExecutionLoop] Chain ${chain.id} complete. Total tokens: ${chain.tokensUsed}`);
    this._abortSignal = null;
    return chain;
  }

  // ═══════════════════════════════════════════
  //  BACKGROUND-SAFE BATCH EXECUTION
  // ═══════════════════════════════════════════

  /**
   * Check if a DirectStep launches a third-party app (not Nukky).
   * When this happens, Nukky goes to background and ADB calls hang.
   */
  private isThirdPartyAppLaunch(step: DirectStep): boolean {
    return step.command.startsWith('monkey -p ') && 
           !step.command.includes(NUKKY_PKG);
  }

  /**
   * Check if a DirectStep returns to Nukky (brings Nukky back to foreground).
   */
  private isNukkyReturn(step: DirectStep): boolean {
    return step.command.startsWith('monkey -p ') &&
           step.command.includes(NUKKY_PKG);
  }

  /**
   * Look ahead from startIdx to find consecutive DirectSteps that should
   * be batched together. The batch ends when we hit:
   *   - A non-DirectStep (DynamicStep, LensStep, ChatStep)
   *   - A return-to-Nukky step (include it, then stop)
   *   - End of chain
   */
  private findBatchEndIndex(chain: TaskChain, startIdx: number): number {
    let endIdx = startIdx;

    for (let i = startIdx + 1; i < chain.steps.length; i++) {
      const step = chain.steps[i];
      
      // Can only batch DirectStep(shell) — not tile, a11y, chat, or lens
      if (step.type !== 'direct' || (step as DirectStep).tool !== 'shell') {
        break;
      }

      endIdx = i;

      // If this step returns to Nukky, include it and stop
      if (this.isNukkyReturn(step as DirectStep)) {
        break;
      }
    }

    return endIdx;
  }

  /**
   * Execute a sequence of DirectSteps as a SINGLE atomic shell pipeline.
   * 
   * This runs entirely in the ADB daemon process (UID 2000), which is a
   * system process that NEVER gets throttled — even when Nukky's React
   * Native JS thread is backgrounded and deprioritized by Android's OOM killer.
   * 
   * Each step's output is delimited by BATCH_STEP_N_DONE markers so we can
   * parse individual results and update step statuses after the batch completes.
   * 
   * Uses semicolons (;) instead of && so that subsequent commands still
   * execute even if a previous one returns non-zero (e.g., screencap on
   * some OEMs returns exit code 1 but still saves the file).
   */
  private async executeBatchedSequence(
    chain: TaskChain,
    startIdx: number,
    endIdx: number,
    onUpdate: (block: ContentBlock) => void
  ): Promise<void> {
    const steps = chain.steps.slice(startIdx, endIdx + 1) as DirectStep[];
    
    // Build compound shell pipeline with markers and minimal settle delays
    const parts: string[] = [];
    
    for (let i = 0; i < steps.length; i++) {
      const step = steps[i];
      
      // Add a short settle delay after app launches (for the target app to cold-start)
      // 2s is empirically sufficient for most apps (Instagram, WhatsApp, Chrome)
      if (i > 0 && this.isAppLaunchCommand(steps[i - 1].command)) {
        parts.push('sleep 2');
      }
      
      // The actual command + completion marker
      parts.push(`${step.command} ; echo "BATCH_STEP_${step.id}_DONE"`);
      
      step.status = 'running';
    }

    const compound = parts.join(' ; ');
    
    // Generous timeout: 8s per step + 2s per settle delay
    const totalTimeout = steps.length * 10000;

    console.log(`[ExecutionLoop] Batch: ${steps.length} steps, timeout ${totalTimeout}ms`);
    console.log(`[ExecutionLoop] Pipeline: ${compound.substring(0, 200)}...`);

    try {
      const result = await executeShellTool({ 
        command: compound, 
        timeoutMs: totalTimeout 
      });

      console.log(`[ExecutionLoop] Batch returned: ${result.substring(0, 300)}`);

      // Parse results for each step using markers — extract per-step output
      for (let i = 0; i < steps.length; i++) {
        const step = steps[i];
        const marker = `BATCH_STEP_${step.id}_DONE`;
        if (result.includes(marker)) {
          step.status = 'done';
          
          // Extract just THIS step's output (between previous marker and this marker)
          const prevMarker = i > 0 ? `BATCH_STEP_${steps[i - 1].id}_DONE` : null;
          const startPos = prevMarker ? result.indexOf(prevMarker) + prevMarker.length : 0;
          const endPos = result.indexOf(marker);
          step.result = result.substring(startPos, endPos).trim();
          
          onUpdate({ type: 'think', value: `✅ Step ${step.id + 1} completed (batched)` });
        } else {
          step.status = 'failed';
          step.result = `Step marker not found in batch output. Possible timeout.`;
          onUpdate({ type: 'think', value: `⚠️ Step ${step.id + 1} may not have completed` });
        }
      }

      // Post-batch verification: Now that Nukky should be back in foreground,
      // verify any file_check steps (app_check is implicitly verified by marker presence)
      for (const step of steps) {
        if (step.status === 'done' && step.verify && step.verify !== 'none') {
          const [method, ...parts] = step.verify.split(':');
          const expected = parts.join(':').trim();
          
          if (method.trim() === 'file_check' && expected) {
            // Give 500ms for filesystem sync
            await new Promise<void>(r => setTimeout(r, 500));
            const fileResult = await StateVerifier.verify(expected, 'file_check');
            if (!fileResult.met) {
              onUpdate({ type: 'think', value: `⚠️ File verification pending for step ${step.id + 1}...` });
              // Retry once after a brief wait
              await new Promise<void>(r => setTimeout(r, 1500));
              const retryResult = await StateVerifier.verify(expected, 'file_check');
              if (!retryResult.met) {
                step.status = 'failed';
                step.result = `File not found: ${expected}`;
              }
            }
          }
        }
      }

    } catch (e: any) {
      console.error(`[ExecutionLoop] Batch execution failed:`, e.message);
      
      for (const step of steps) {
        if (step.status === 'running') {
          step.status = 'failed';
          step.result = `Batch execution failed: ${e.message}`;
        }
      }
      onUpdate({ type: 'think', value: `❌ Batch execution failed: ${e.message}` });
    }

    // Update chain head to the last step in the batch
    chain.head = endIdx;
  }

  /**
   * Check if a command is an app launch command.
   */
  private isAppLaunchCommand(cmd: string): boolean {
    return cmd.startsWith('monkey -p ') || cmd.startsWith('am start');
  }

  // ═══════════════════════════════════════════
  //  INDIVIDUAL STEP EXECUTION
  // ═══════════════════════════════════════════

  /**
   * Execute a single step. Zero LLM for direct/dynamic, LLM only for chat/lens.
   */
  private async executeStep(step: TaskStep, onUpdate: (block: ContentBlock) => void): Promise<string> {
    switch (step.type) {
      case 'direct':
        return this.executeDirect(step);
      case 'dynamic':
        return this.executeDynamic(step);
      case 'chat':
        return this.executeChat(step);
      case 'intent_ui':
        return this.executeIntentUI(step);
      case 'lens':
        return this.executeLens(step, onUpdate);
      default:
        return 'Unknown step type';
    }
  }

  /**
   * Direct shell/tile execution — zero LLM.
   */
  private async executeDirect(step: DirectStep): Promise<string> {
    console.log(`[ExecutionLoop] Direct exec: ${step.command.substring(0, 80)}`);

    if (step.tool === 'tile') {
      const tileName = step.command.replace('cmd statusbar click-tile ', '');
      return executeTileToggleTool({ tileName });
    }

    if (step.tool === 'native' && step.method) {
      try {
        const { NativeModules } = require('react-native');
        const { NukkyVoiceModule } = NativeModules;
        if (NukkyVoiceModule && NukkyVoiceModule[step.method]) {
          console.log(`[ExecutionLoop] Calling native: ${step.method}`);
          const result = await NukkyVoiceModule[step.method]();
          return String(result);
        }
        throw new Error(`Native method ${step.method} not found`);
      } catch (e: any) {
        console.error(`[ExecutionLoop] Native call failed:`, e);
        return `Native error: ${e.message}`;
      }
    }

    if (step.tool === 'internal') {
      return step.result || 'Action completed';
    }

    return executeShellTool({
      command: step.command,
      timeoutMs: step.timeoutMs,
    });
  }

  /**
   * Dynamic A11y execution — zero LLM.
   * Uses the NativeAccessibility module directly.
   */
  private async executeDynamic(step: DynamicStep): Promise<string> {
    console.log(`[ExecutionLoop] Dynamic exec: ${step.action}("${step.target}")`);

    switch (step.action) {
      case 'findAndTap':
        return executeA11yTool({ 
          action: 'findAndTap', 
          target: step.target 
        });

      case 'findAndType':
        // First tap the target field, then type
        await executeA11yTool({ 
          action: 'findAndTap', 
          target: step.target 
        });
        // Small delay for focus
        await new Promise<void>(resolve => setTimeout(resolve, 500));
        // Type the text via shell (A11y setCursorText or shell input)
        if (step.inputText) {
          return executeShellTool({
            command: `input text "${step.inputText.replace(/"/g, '\\"').replace(/ /g, '%s')}"`,
            timeoutMs: 3000,
          });
        }
        return 'No input text specified';

      case 'readScreen':
        return executeA11yTool({ action: 'capture' });

      case 'scroll':
        return executeA11yTool({ action: 'scroll', target: step.target || 'down' });

      case 'globalAction':
        return executeA11yTool({ 
          action: 'globalAction', 
          target: step.target || 'GLOBAL_ACTION_QUICK_SETTINGS' 
        });

      default:
        return `Unknown a11y action: ${step.action}`;
    }
  }

  /**
   * Free-form LLM chat step.
   */
  private async executeChat(step: ChatStep): Promise<string> {
    console.log(`[ExecutionLoop] Chat: "${step.message.substring(0, 60)}"`);

    const messages: ChatMessage[] = [
      {
        role: 'system',
        content: 'You are Nukky, a helpful AI assistant running on an Android device. Answer the question directly and concisely.'
      },
      {
        role: 'user',
        content: step.message
      }
    ];

    try {
      const response = await ModelManager.executeTask(messages, undefined, 'execute');
      return response.message.content || 'I could not generate a response.';
    } catch (e: any) {
      return `Chat error: ${e.message}`;
    }
  }

  /**
   * Hybrid Intent + A11y execution (Tier 3) — zero LLM.
   * Runs the intent command to open the screen, then executes 1-3 fixed A11y clicks.
   */
  private async executeIntentUI(step: IntentUIStep): Promise<string> {
    console.log(`[ExecutionLoop] IntentUI exec: ${step.command}`);
    
    // 1. Execute the deep link shell command (use a very short timeout because ADB socket freezes when Nukky backgrounds)
    const shellRes = await executeShellTool({ command: step.command, timeoutMs: 500 });
    
    // 2. Wait for the app screen to load
    await new Promise<void>(resolve => setTimeout(resolve, 1500));
    
    // 3. Execute post-launch A11y steps sequentially
    const results: string[] = [shellRes];
    
    for (let i = 0; i < step.a11ySteps.length; i++) {
      const a11yStep = step.a11ySteps[i];
      console.log(`[ExecutionLoop] IntentUI a11y[${i}]: ${a11yStep.action}(${a11yStep.target})`);
      
      // Let UI settle before each subsequent step
      if (i > 0) {
        await new Promise<void>(resolve => setTimeout(resolve, 800));
      }
      
      try {
        let res = '';
        if (a11yStep.action === 'findAndTap') {
          res = await executeA11yTool({ action: 'findAndTap', target: a11yStep.target });
        } else if (a11yStep.action === 'findAndType') {
          await executeA11yTool({ action: 'findAndTap', target: a11yStep.target });
          await new Promise<void>(resolve => setTimeout(resolve, 500));
          if (a11yStep.text) {
            res = await executeShellTool({
              command: `input text "${a11yStep.text.replace(/"/g, '\\"').replace(/ /g, '%s')}"`,
              timeoutMs: 3000
            });
          }
        } else if (a11yStep.action === 'scroll') {
          res = await executeA11yTool({ action: 'scroll', target: a11yStep.target || 'down' });
        }
        results.push(res);
      } catch (e: any) {
        console.warn(`[ExecutionLoop] IntentUI a11y step failed: ${e.message}`);
        results.push(`Failed: ${e.message}`);
        // If an a11y step fails, we don't abort the whole chain, but the task might be incomplete
      }
    }
    
    return results.join(' | ');
  }

  /**
   * Lens execution — JIT observe→decide→act micro-loop.
   * 
   * Calls the LLM once per micro-step with a compressed screen state.
   * Each call is ~400 tokens. The loop exits when:
   *   - The LLM returns {"action":"complete"} (goal achieved)
   *   - maxMicroSteps reached (hard ceiling, default 12)
   *   - tokensBudget exhausted
   *   - AbortSignal fired
   * 
   * After successful completion, the action log is saved as a shortcut
   * for zero-LLM replay on future identical tasks.
   */
  private async executeLens(step: LensStep, onUpdate: (block: ContentBlock) => void): Promise<string> {
    // If appPackage is unknown, detect the current foreground app
    // (happens when user says "do X in this app" without an open_app step)
    if (!step.appPackage || step.appPackage === 'unknown') {
      try {
        const currentApp = await NativeAccessibility.getCurrentForegroundApp();
        step.appPackage = currentApp || NUKKY_PKG;
        console.log(`[ExecutionLoop] Lens: resolved unknown app → ${step.appPackage}`);
      } catch {
        step.appPackage = NUKKY_PKG; // Default to Nukky if detection fails
      }
    }

    console.log(`[ExecutionLoop] Lens: goal="${step.goal}" app=${step.appPackage}`);
    
    // If openAppFirst is set (intent fallback), launch the app before visual navigation
    if (step.openAppFirst && step.appPackage && step.appPackage !== NUKKY_PKG) {
      onUpdate({ type: 'think', value: `📱 Opening ${step.appPackage.split('.').pop()}...` });
      try {
        await executeShellTool({
          command: `monkey -p ${step.appPackage} -c android.intent.category.LAUNCHER 1`,
          timeoutMs: 5000
        });
        await new Promise(r => setTimeout(r, 2000)); // Wait for app to load
        console.log(`[ExecutionLoop] Lens: opened ${step.appPackage} before navigation`);
      } catch (e) {
        console.warn(`[ExecutionLoop] Lens: failed to open app ${step.appPackage}:`, e);
      }
    }
    
    onUpdate({ type: 'think', value: `🔍 Navigating: ${step.goal}` });

    // ═══════════════════════════════════════════
    //  TIER 1: Shortcut Replay (0 LLM tokens)
    // ═══════════════════════════════════════════
    const shortcut = await ShortcutDB.findMatch(step.appPackage, step.goal);
    if (shortcut) {
      onUpdate({ type: 'think', value: `⚡ Shortcut found! Replaying ${shortcut.actions.length} cached actions...` });
      try {
        for (const action of shortcut.actions) {
          if (this._abortSignal?.aborted) return 'Shortcut replay cancelled';
          onUpdate({ type: 'think', value: `⚡ ${action.action}("${action.target}")` });
          await this.executeMicroAction({
            action: action.action,
            target: action.target,
            text: action.inputText,
          });
          await new Promise<void>(r => setTimeout(r, 800));
        }
        await ShortcutDB.record(step.appPackage, step.goal, shortcut.actions);
        return `Replayed cached navigation (${shortcut.actions.length} steps, 0 LLM tokens)`;
      } catch (e: any) {
        console.warn(`[ExecutionLoop] Shortcut replay failed: ${e.message}`);
        await ShortcutDB.reportFailure(step.appPackage, step.goal);
        onUpdate({ type: 'think', value: `⚠️ Shortcut replay failed, falling back...` });
      }
    }

    // ═══════════════════════════════════════════
    //  TIER 2: Blueprint Cheat Sheet (1 LLM call to plan, 0 LLM to execute)
    //  Mirrors: TaskDecomposer (1 LLM) → CommandResolver (0 LLM) → Execute (0 LLM)
    // ═══════════════════════════════════════════
    try {
      const route = await LensPlanner.plan(step.goal, step.appPackage);
      if (route && route.tasks.length > 0) {
        console.log(`[ExecutionLoop] Lens: Cheat sheet planned — ${route.tasks.length} micro-tasks (${route.totalTokens} tokens)`);
        step.tokensUsed += route.totalTokens;
        onUpdate({ type: 'think', value: `📋 Route planned: ${route.tasks.length} steps (${route.totalTokens} tokens)` });

        const result = await this.executeLensRoute(step, route, onUpdate);
        return result;
      }
    } catch (e: any) {
      console.warn(`[ExecutionLoop] Lens cheat sheet failed: ${e.message}`);
      onUpdate({ type: 'think', value: `⚠️ Cheat sheet failed, falling back to live navigation...` });
    }

    // ═══════════════════════════════════════════
    //  TIER 3: Live Observe→Decide→Act (per-step LLM, no blueprint)
    //  Fallback for apps without blueprints
    // ═══════════════════════════════════════════
    console.log(`[ExecutionLoop] Lens: Falling back to live loop (no blueprint or cheat sheet failed)`);
    return this.executeLensLive(step, onUpdate);
  }

  // ═══════════════════════════════════════════
  //  TIER 2 EXECUTOR: Execute a pre-planned cheat sheet route (0 LLM)
  // ═══════════════════════════════════════════

  /**
   * Execute a pre-planned LensRoute — zero LLM calls.
   * Each micro-task is a concrete A11y action resolved from the blueprint.
   * On failure: retry once after scrolling, then hard fail.
   * On success: save to ShortcutDB for zero-LLM replay next time.
   */
  private async executeLensRoute(
    step: LensStep,
    route: LensRoute,
    onUpdate: (block: ContentBlock) => void
  ): Promise<string> {
    const tasks = route.tasks;
    let successCount = 0;
    let consecutiveFailures = 0;
    const MAX_CONSECUTIVE_FAILURES = 2;

    // Log the full cheat sheet plan for debugging
    console.log(`[LensRoute] Plan (${tasks.length} steps): ${tasks.map(t => `${t.action}("${t.target}"${t.text ? `, "${t.text}"` : ''})`).join(' → ')}`);

    for (let i = 0; i < tasks.length; i++) {
      if (this._abortSignal?.aborted) {
        return `Cheat sheet cancelled after ${i}/${tasks.length} steps`;
      }

      // ─── FOREGROUND GUARD ───
      // When Nukky is backgrounded, the JS thread is frozen by Android's OOM killer.
      // If the JS thread wakes up and the target app is NOT in the foreground,
      // all A11y actions would hit the WRONG app (e.g., typing in Nukky instead of WhatsApp).
      // We MUST verify and re-launch if needed before each micro-action.
      const fgOk = await this.ensureForegroundApp(step.appPackage, onUpdate);
      if (!fgOk) {
        console.error(`[ExecutionLoop] LensRoute: target app ${step.appPackage} not in foreground after re-launch, aborting`);
        throw new Error(`Cannot reach target app ${step.appPackage} — it may have crashed or closed`);
      }

      const task = tasks[i];
      step.microStepsTaken++;
      onUpdate({ type: 'think', value: `📋 [${i + 1}/${tasks.length}] ${task.action}("${task.target}")${task.text ? ` text="${task.text}"` : ''}` });

      let success = false;

      // Attempt 1: Execute directly
      try {
        await this.executeMicroAction({
          action: task.action,
          target: task.target,
          text: task.text,
        });
        success = true;
      } catch (e: any) {
        console.warn(`[ExecutionLoop] LensRoute [${i + 1}] attempt 1 failed: ${e.message}`);
      }

      // Attempt 2: Wait + retry (UI may still be loading)
      if (!success) {
        await new Promise<void>(r => setTimeout(r, 1500));
        // Re-verify foreground before retry
        await this.ensureForegroundApp(step.appPackage, onUpdate);
        try {
          await this.executeMicroAction({
            action: task.action,
            target: task.target,
            text: task.text,
          });
          success = true;
        } catch (e: any) {
          console.warn(`[ExecutionLoop] LensRoute [${i + 1}] attempt 2 failed: ${e.message}`);
        }
      }

      // Attempt 3: Scroll down + retry (element may be off-screen)
      if (!success && task.action === 'findAndTap') {
        try {
          await executeA11yTool({ action: 'scroll', target: 'down' });
          await new Promise<void>(r => setTimeout(r, 800));
          await this.executeMicroAction({
            action: task.action,
            target: task.target,
            text: task.text,
          });
          success = true;
        } catch (e: any) {
          console.warn(`[ExecutionLoop] LensRoute [${i + 1}] attempt 3 (scroll+retry) failed: ${e.message}`);
        }
      }

      if (success) {
        successCount++;
        consecutiveFailures = 0;
        console.log(`[ExecutionLoop] LensExec [${i + 1}/${tasks.length}]: ${task.action}("${task.target}") → ✅`);

        // Record for shortcut learning
        step.actionLog.push({
          action: task.action as LensMicroAction['action'],
          target: task.target,
          inputText: task.text,
          screenContext: `cheatsheet:${task.fromIntent}`,
          timestamp: Date.now(),
        });
      } else {
        consecutiveFailures++;
        console.error(`[ExecutionLoop] LensExec [${i + 1}/${tasks.length}]: ${task.action}("${task.target}") → ❌ (all retries failed)`);
        onUpdate({ type: 'think', value: `❌ Failed: ${task.action}("${task.target}")` });

        // Too many consecutive failures = abort
        if (consecutiveFailures >= MAX_CONSECUTIVE_FAILURES) {
          console.error(`[ExecutionLoop] LensRoute aborting: ${MAX_CONSECUTIVE_FAILURES} consecutive failures`);
          throw new Error(`Lens cheat sheet failed: ${consecutiveFailures} consecutive steps failed at step ${i + 1}/${tasks.length}`);
        }
      }

      // Settle delay for UI transition
      await new Promise<void>(r => setTimeout(r, task.settleMs));
    }

    // All tasks executed — save as shortcut for next time
    if (successCount > 0 && step.actionLog.length > 0) {
      await ShortcutDB.record(step.appPackage, step.goal, step.actionLog);
      onUpdate({ type: 'think', value: `💾 Shortcut saved (${step.actionLog.length} steps)` });
    }

    const summary = `Cheat sheet completed: ${successCount}/${tasks.length} steps succeeded (${route.totalTokens} tokens)`;
    console.log(`[ExecutionLoop] ${summary}`);

    if (successCount === 0) {
      throw new Error(`Lens cheat sheet failed: 0/${tasks.length} steps succeeded`);
    }

    return summary;
  }

  // ═══════════════════════════════════════════
  //  TIER 3: Live Observe→Decide→Act Loop (fallback, no blueprint)
  // ═══════════════════════════════════════════

  /**
   * Live Lens loop — per-step LLM calls with compressed screen state.
   * Used when no blueprint exists for the app.
   * Prompt is small (~400 tokens) since NO blueprint is injected.
   */
  private async executeLensLive(step: LensStep, onUpdate: (block: ContentBlock) => void): Promise<string> {
    const goalKeywords = step.goal
      .toLowerCase()
      .replace(/[^a-z0-9\s]/g, '')
      .split(/\s+/)
      .filter(w => w.length > 3 && !['send', 'open', 'find', 'search', 'message', 'text', 'type', 'click', 'tap'].includes(w));

    let consecutiveBlindSteps = 0;
    const MAX_BLIND_STEPS = 3;

    while (step.microStepsTaken < step.maxMicroSteps && step.tokensUsed < step.tokensBudget) {
      if (this._abortSignal?.aborted) {
        return `Lens cancelled after ${step.microStepsTaken} micro-steps`;
      }

      // ─── FOREGROUND GUARD (Live loop) ───
      const fgOk = await this.ensureForegroundApp(step.appPackage, onUpdate);
      if (!fgOk) {
        throw new Error(`Target app ${step.appPackage} not in foreground — cannot navigate`);
      }

      // 1. OBSERVE
      let screenContext = await UICompressor.compress(goalKeywords);
      if (!screenContext) {
        await new Promise<void>(r => setTimeout(r, 2000));
        screenContext = await UICompressor.compress(goalKeywords);
      }

      if (!screenContext) {
        consecutiveBlindSteps++;
        console.warn(`[LiveLoop] Screen capture NULL (blind step ${consecutiveBlindSteps}/${MAX_BLIND_STEPS})`);
        if (consecutiveBlindSteps >= MAX_BLIND_STEPS) {
          throw new Error(`Lens live loop failed: screen capture unavailable for ${MAX_BLIND_STEPS} consecutive steps`);
        }
        screenContext = '[Screen capture unavailable — app may still be loading]';
      } else {
        consecutiveBlindSteps = 0;
        console.log(`[LiveLoop] Screen (${screenContext.length} chars): ${screenContext.substring(0, 150)}...`);
      }

      // 2. DECIDE — Small LLM call (~400 tokens, NO blueprint)
      const messages: ChatMessage[] = [{
        role: 'system',
        content: `You are navigating an Android app to accomplish a goal.
Goal: ${step.goal}
Step ${step.microStepsTaken + 1}/${step.maxMicroSteps}

Reply with ONLY a JSON object. No markdown, no explanation.
Available actions:
- {"action":"findAndTap","target":"Button Text"} — tap a UI element by its label
- {"action":"findAndType","target":"Input Field","text":"text to type"} — type into a field
- {"action":"scroll","target":"down"} — scroll down to find more elements
- {"action":"globalAction","target":"GLOBAL_ACTION_BACK"} — press back button
- {"action":"complete","summary":"what was accomplished"} — goal is done`
      }, {
        role: 'user',
        content: screenContext
      }];

      try {
        const response = await ModelManager.executeTask(messages, undefined, 'execute');
        const tokensThisCall = response.rawResponse?.usage?.total_tokens || 400;
        step.tokensUsed += tokensThisCall;

        const rawContent = response.message.content || '';
        console.log(`[LiveLoop] LLM response (${tokensThisCall} tokens): ${rawContent.substring(0, 200)}`);

        const decision = this.parseLensDecision(rawContent);
        if (!decision) {
          console.warn(`[LiveLoop] ⚠️ parseLensDecision RETURNED NULL. Raw: ${rawContent.substring(0, 200)}`);
          step.microStepsTaken++;
          continue;
        }

        console.log(`[LiveLoop] Decision: ${decision.action}("${decision.target}"${decision.text ? `, "${decision.text}"` : ''})`);

        if (decision.action === 'complete') {
          // ─── DATA EXTRACTION RECOVERY ───
          // The LLM said "done" — but did we actually extract the data the user asked for?
          // If the goal needs data (read/get/show/tell) and we have zero action log,
          // the agent is lying. Use SkillToolbox to find the right extraction skill.
          const needsData = /\b(read|get|show|tell|find|extract|what|which|copy|check)\b/i.test(step.goal);

          if (needsData) {
            console.log(`[LiveLoop] Goal needs data extraction. Invoking SkillToolbox...`);
            try {
              const extractedData = await this.extractDataFromScreen(step.goal, screenContext, onUpdate);
              if (extractedData) {
                return extractedData;
              }
            } catch (extractErr: any) {
              console.warn(`[LiveLoop] Data extraction failed: ${extractErr.message}`);
            }
          }

          if (step.actionLog.length > 0) {
            await ShortcutDB.record(step.appPackage, step.goal, step.actionLog);
          }
          return decision.summary || 'Navigation completed successfully';
        }

        // 3. ACT
        step.microStepsTaken++;
        onUpdate({ type: 'think', value: `🔍 ${decision.action}("${decision.target}")` });
        await this.executeMicroAction(decision);

        step.actionLog.push({
          action: decision.action as LensMicroAction['action'],
          target: decision.target,
          inputText: decision.text,
          screenContext: screenContext.substring(0, 200),
          timestamp: Date.now(),
        });

        await new Promise<void>(r => setTimeout(r, 800));

      } catch (e: any) {
        console.error(`[LiveLoop] Micro-step ${step.microStepsTaken + 1} failed: ${e.message}`);
        step.microStepsTaken++;
      }
    }

    // Exhausted — but if the goal needs data, try one last extraction before failing
    const needsData = /\b(read|get|show|tell|find|extract|what|which|copy|check)\b/i.test(step.goal);
    if (needsData) {
      console.log(`[LiveLoop] Exhausted micro-steps, attempting final data extraction...`);
      try {
        const screenContext = await UICompressor.compress(goalKeywords);
        if (screenContext) {
          const extractedData = await this.extractDataFromScreen(step.goal, screenContext, onUpdate);
          if (extractedData) return extractedData;
        }
      } catch (e: any) {
        console.warn(`[LiveLoop] Final extraction failed: ${e.message}`);
      }
    }

    throw new Error(`Lens live loop failed: exhausted ${step.microStepsTaken} micro-steps (${step.tokensUsed} tokens) without completing goal "${step.goal}"`);
  }

  /**
   * Parse the LLM's micro-step decision from raw text into a structured action.
   */
  private parseLensDecision(raw: string): { action: string; target: string; text?: string; summary?: string } | null {
    try {
      // Try to extract JSON from the response
      const jsonMatch = raw.match(/\{[\s\S]*\}/);
      if (!jsonMatch) return null;
      
      const parsed = JSON.parse(jsonMatch[0]);
      return {
        action: parsed.action || 'unknown',
        target: parsed.target || '',
        text: parsed.text,
        summary: parsed.summary,
      };
    } catch {
      return null;
    }
  }

  /**
   * Execute a single micro-action from a Lens decision.
   * 
   * IMPORTANT: For typing text, we use A11y setText (ACTION_SET_TEXT)
   * instead of shell `input text`. Shell commands go through ADB loopback
   * which HANGS when Nukky is backgrounded. The A11y setText runs through
   * the system Accessibility framework and works regardless of app state.
   */
  private async executeMicroAction(decision: { action: string; target: string; text?: string }): Promise<void> {
    switch (decision.action) {
      case 'findAndTap': {
        const tapResult = await executeA11yTool({ action: 'findAndTap', target: decision.target });
        console.log(`[MicroAction] findAndTap("${decision.target}"): ${tapResult.substring(0, 100)}`);
        if (tapResult.includes('❌')) {
          throw new Error(tapResult);
        }
        break;
      }

      case 'findAndType': {
        // Step 1: Tap the target field to focus it
        const focusResult = await executeA11yTool({ action: 'findAndTap', target: decision.target });
        console.log(`[MicroAction] findAndType focus("${decision.target}"): ${focusResult.substring(0, 100)}`);
        if (focusResult.includes('❌')) {
          throw new Error(`Cannot focus field: ${focusResult}`);
        }
        await new Promise<void>(r => setTimeout(r, 500));
        if (decision.text) {
          // Step 2: Use A11y setText instead of shell `input text`
          try {
            const setText = await executeA11yTool({ action: 'setText', text: decision.text });
            console.log(`[MicroAction] setText("${decision.text}"): ${setText.substring(0, 100)}`);
            if (setText.includes('❌')) {
              console.warn(`[MicroAction] A11y setText failed, falling back to shell`);
              await executeShellTool({
                command: `input text "${decision.text.replace(/"/g, '\\"').replace(/ /g, '%s')}"`,
                timeoutMs: 3000,
              });
            }
          } catch {
            await executeShellTool({
              command: `input text "${decision.text.replace(/"/g, '\\"').replace(/ /g, '%s')}"`,
              timeoutMs: 3000,
            });
          }
        }
        break;
      }

      case 'scroll': {
        const scrollResult = await executeA11yTool({ 
          action: 'scroll', 
          target: decision.target || 'down' 
        });
        console.log(`[MicroAction] scroll("${decision.target || 'down'}"): ${scrollResult.substring(0, 100)}`);
        break;
      }

      case 'globalAction': {
        const globalResult = await executeA11yTool({ 
          action: 'globalAction', 
          target: decision.target || 'GLOBAL_ACTION_BACK' 
        });
        console.log(`[MicroAction] globalAction("${decision.target}"): ${globalResult.substring(0, 100)}`);
        break;
      }

      default:
        console.warn(`[MicroAction] Unknown lens action: ${decision.action}`);
    }
  }

  // ═══════════════════════════════════════════
  //  DATA EXTRACTION (SkillToolbox)
  // ═══════════════════════════════════════════

  /**
   * Extract data from the current screen using the SkillToolbox.
   * 
   * Called when the agent needs to READ information (not just navigate).
   * Uses deterministic kit routing to find the right extraction skill,
   * then a micro LLM call (~100 tokens) to interpret the screen data.
   */
  private async extractDataFromScreen(
    goal: string,
    currentScreenContext: string,
    onUpdate: (block: ContentBlock) => void
  ): Promise<string | null> {
    // 1. Route to the extraction kit (deterministic, zero LLM)
    const route = SkillToolbox.route(goal);
    if (!route || route.kit.id !== 'extract_data') {
      console.log(`[SkillToolbox] No extraction kit matched for goal: ${goal.substring(0, 80)}`);
      return null;
    }

    onUpdate({ type: 'think', value: `📖 Reading screen data...` });

    // 2. Capture fresh screen data via A11y
    let screenData = currentScreenContext;
    if (!screenData || screenData.length < 50) {
      const freshCapture = await UICompressor.compress();
      if (freshCapture) screenData = freshCapture;
    }

    if (!screenData || screenData.length < 20) {
      console.warn(`[SkillToolbox] Screen data too short for extraction (${screenData?.length || 0} chars)`);
      return null;
    }

    console.log(`[SkillToolbox] Extracting data from screen (${screenData.length} chars)`);

    // 3. Micro LLM call — ONLY with the extraction kit's focused prompt
    //    This is ~100-200 tokens total (tiny, fast, precise)
    const extractMessages: ChatMessage[] = [{
      role: 'system',
      content: `You are reading an Android screen to find specific information.
The user's goal: ${goal}

Below is the screen content (UI elements and text visible on screen).
Extract EXACTLY what the user asked for. Be precise and concise.
If the information is not visible on screen, say "NOT_FOUND".
Reply with ONLY the extracted information, nothing else.`
    }, {
      role: 'user',
      content: screenData
    }];

    try {
      const response = await ModelManager.executeTask(extractMessages, undefined, 'execute');
      const extracted = response.message.content?.trim() || '';
      console.log(`[SkillToolbox] Extracted: ${extracted.substring(0, 200)}`);

      if (extracted === 'NOT_FOUND' || extracted.length === 0) {
        return null;
      }

      return extracted;
    } catch (e: any) {
      console.error(`[SkillToolbox] Extraction LLM call failed: ${e.message}`);
      return null;
    }
  }

  // ═══════════════════════════════════════════
  //  FOREGROUND APP VERIFICATION
  // ═══════════════════════════════════════════

  /**
   * Verify the target app is in the foreground before executing A11y actions.
   * 
   * CRITICAL: When Nukky is backgrounded, the JS thread freezes. When it
   * wakes up (user returns to Nukky), rootInActiveWindow returns NUKKY's
   * UI tree, causing A11y actions to execute on the WRONG app.
   * 
   * This guard:
   *   1. Checks getCurrentForegroundApp() via the A11y service
   *   2. If wrong app (e.g., Nukky is in foreground instead of WhatsApp):
   *      a. Re-launches the target app via monkey command
   *      b. Waits for it to settle (3s)
   *      c. Re-checks one more time
   *   3. Returns false if the target app still isn't in the foreground
   */
  private async ensureForegroundApp(
    targetPackage: string,
    onUpdate: (block: ContentBlock) => void
  ): Promise<boolean> {
    // Skip guard entirely for self-navigation (Nukky is always in foreground when JS runs)
    if (targetPackage === NUKKY_PKG) {
      return true;
    }

    try {
      const currentFg = await NativeAccessibility.getCurrentForegroundApp();
      console.log(`[FgGuard] current=${currentFg}, target=${targetPackage}`);

      // Check if the target app (or a known variant) is in the foreground
      if (currentFg && currentFg.includes(targetPackage.split('.').slice(0, 2).join('.'))) {
        return true;
      }

      // Also accept if the exact package matches
      if (currentFg === targetPackage) {
        return true;
      }

      // ─── SYSTEM OVERLAY WHITELIST ───
      // Keyboard, gesture bars, and system UI draw OVER the target app
      // without replacing it. They trigger TYPE_WINDOW_STATE_CHANGED,
      // making the A11y service report them as "foreground". Ignore them.
      const isSystemOverlay = SYSTEM_OVERLAY_PACKAGES.some(
        prefix => currentFg && currentFg.startsWith(prefix)
      );
      if (isSystemOverlay) {
        console.log(`[FgGuard] ${currentFg} is a system overlay — treating target app as still in foreground`);
        return true;
      }

      // WRONG APP! The JS thread was likely frozen while backgrounded.
      console.warn(`[FgGuard] ⚠️ WRONG APP! Expected ${targetPackage}, got ${currentFg}. Re-launching...`);
      onUpdate({ type: 'think', value: `⚠️ Re-launching ${targetPackage} (was in wrong app)...` });

      await executeShellTool({
        command: `monkey -p ${targetPackage} -c android.intent.category.LAUNCHER 1`,
        timeoutMs: 5000,
      });

      // Wait for the app to come to foreground
      await new Promise<void>(r => setTimeout(r, 3000));

      // Re-check (also apply overlay whitelist)
      const recheckFg = await NativeAccessibility.getCurrentForegroundApp();
      console.log(`[FgGuard] Re-check: ${recheckFg}`);

      if (recheckFg && (recheckFg === targetPackage || recheckFg.includes(targetPackage.split('.').slice(0, 2).join('.')))) {
        return true;
      }

      const isOverlayRecheck = SYSTEM_OVERLAY_PACKAGES.some(
        prefix => recheckFg && recheckFg.startsWith(prefix)
      );
      if (isOverlayRecheck) {
        console.log(`[FgGuard] Re-check ${recheckFg} is system overlay — proceeding`);
        return true;
      }

      console.error(`[FgGuard] ❌ ${targetPackage} still not in foreground after re-launch (got ${recheckFg})`);
      return false;

    } catch (e: any) {
      console.error(`[FgGuard] Check failed: ${e.message}`);
      return true; // Proceed optimistically if A11y service is temporarily unavailable
    }
  }

  // ═══════════════════════════════════════════
  //  VERIFICATION (RESPONSIVE)
  // ═══════════════════════════════════════════

  /**
   * Verify a step's result using StateVerifier (zero LLM).
   * 
   * RESPONSIVE VERIFICATION:
   * For app_check when Nukky IS in foreground (e.g., opening Nukky itself
   * or verifying after returning from a batched sequence):
   *   → Uses waitForApp() polling: checks every 500ms, exits instantly when ready.
   *   → No wasted time. A fast app launch = fast verification.
   * 
   * For app_check when Nukky is about to go background:
   *   → This path is now handled by executeBatchedSequence() instead.
   *   → Marker-based verification replaces polling entirely.
   * 
   * For file_check / screen_check:
   *   → Single-shot verification with a 500ms settle delay.
   *   → Retries if first check fails.
   */
  private async verify(
    step: DirectStep | DynamicStep, 
    chain: TaskChain,
    onUpdate: (block: ContentBlock) => void
  ): Promise<void> {
    const verifyStr = step.verify;
    if (!verifyStr || verifyStr === 'none') return;

    const [method, ...expectedParts] = verifyStr.split(':');
    const expected = expectedParts.join(':').trim();
    const verifyMethod = method.trim() as 'app_check' | 'file_check' | 'screen_check' | 'none';

    // ═══ APP CHECK: Responsive polling for ALL app launches ═══
    if (verifyMethod === 'app_check' && expected) {
      const exitCodeMatch = step.result?.match(/EXIT CODE:\s*(\d+)/);
      const exitCode = exitCodeMatch ? parseInt(exitCodeMatch[1], 10) : -1;

      if (exitCode === 0) {
        if (expected.includes(NUKKY_PKG)) {
          // Nukky self-launch: we're returning to foreground, dumpsys works fast
          onUpdate({ type: 'think', value: `Waiting for ${expected} to be ready...` });
          const detected = await StateVerifier.waitForApp(expected, 5000);
          if (detected) {
            console.log(`[ExecutionLoop] ✅ App ${expected} detected via responsive polling`);
            return;
          }
          console.warn(`[ExecutionLoop] ⚠️ Polling didn't detect ${expected}, but exit code was 0. Proceeding (self-launch).`);
          return;
        }

        // Third-party app launch: Nukky is NOW backgrounded.
        // dumpsys hangs for 30-40s when backgrounded (ADB loopback deprioritized).
        // Skip the blocking poll — use a brief settle delay instead.
        // The LensPlanner or next step will handle the actual interaction.
        console.log(`[ExecutionLoop] ✅ Third-party app ${expected} launched (exit code 0). Settling 3s instead of polling.`);
        onUpdate({ type: 'think', value: `Launched ${expected}, settling...` });
        await new Promise<void>(resolve => setTimeout(resolve, 3000));
        return;
      }

      // Non-zero exit code
      console.warn(`[ExecutionLoop] ❌ App launch failed with exit code ${exitCode} for ${expected}`);
      step.status = 'failed';
      step.result = `App launch failed: ${expected} (exit code ${exitCode})`;
      return;
    }

    // ═══ FILE CHECK / SCREEN CHECK: Quick verification with minimal delay ═══
    // 500ms settle instead of 1000ms — files are written atomically by screencap
    await new Promise<void>(resolve => setTimeout(resolve, 500));

    const result = await StateVerifier.verify(expected, verifyMethod);

    if (!result.met) {
      console.warn(`[ExecutionLoop] Verify failed for step ${step.id}: ${result.detail}`);
      onUpdate({ type: 'think', value: `Verifying... ${result.detail}` });

      // Retry logic for file/screen checks
      for (let retry = 0; retry < MAX_RETRIES; retry++) {
        onUpdate({ type: 'think', value: `Retrying step ${step.id + 1} (attempt ${retry + 2})...` });
        await new Promise<void>(resolve => setTimeout(resolve, 1000));

        try {
          step.result = await this.executeStep(step, onUpdate);
          await new Promise<void>(resolve => setTimeout(resolve, 500));
          const retryResult = await StateVerifier.verify(expected, verifyMethod);
          if (retryResult.met) {
            step.status = 'done';
            console.log(`[ExecutionLoop] Retry succeeded on attempt ${retry + 2}`);
            return;
          }
        } catch (e: any) {
          console.warn(`[ExecutionLoop] Retry ${retry + 2} failed:`, e.message);
        }
      }

      // All retries failed
      step.status = 'failed';
      step.result = `Verification failed: ${result.detail}`;
    }
  }

  // ═══════════════════════════════════════════
  //  SYNTHESIS
  // ═══════════════════════════════════════════

  /**
   * Synthesize the final user-facing response (~170 tokens).
   * Reads all step results from the chain (disk), not from LLM memory.
   */
  private async synthesize(chain: TaskChain, onUpdate: (block: ContentBlock) => void): Promise<string> {
    const results = TaskChainStorage.getAllResults(chain);

    const messages: ChatMessage[] = [
      {
        role: 'system',
        content: `You are Nukky, a helpful and friendly AI assistant.
Your goal is to summarize the results of the actions you just took for the user.

RULES:
1. Speak in clear, natural, and friendly conversational English.
2. NEVER output raw JSON, technical parameters, or code blocks unless explicitly asked.
3. If the results contain technical data (like memory usage or system time), reformat them into a human-readable summary.
   - Example Memory: "Your device has 8GB of RAM, with about 2GB currently free."
   - Example Time: "The current time is 4:30 PM."
4. If a screenshot was taken, mention that you've captured it.
5. Keep it concise but helpful.
6. Your name is "Nukky" (pronounced Nook-key). NEVER censor your name or the user's name with asterisks (*****). Always use plain text.`
      },
      {
        role: 'user',
        content: `USER REQUEST: "${chain.goal}"

EXECUTION RESULTS:
${results.join('\n')}

Write your friendly summary now:`
      }
    ];

    let fullText = '';
    let displayedText = '';
    let isStreaming = true;
    
    // The Typewriter Buffer logic
    const typewriterLoop = async () => {
      while (isStreaming || displayedText.length < fullText.length) {
        if (displayedText.length < fullText.length) {
          // Determine how many characters to add.
          // If we are far behind, add a few more to catch up, but keep it smooth.
          const lead = fullText.length - displayedText.length;
          const jump = lead > 20 ? 3 : 1; 
          
          displayedText += fullText.substring(displayedText.length, displayedText.length + jump);
          onUpdate({ type: 'text', value: displayedText });
          
          // 5ms delay per "step"
          await new Promise(r => setTimeout(r, 5));
        } else {
          // Wait for more tokens
          await new Promise(r => setTimeout(r, 20));
        }
      }
    };

    // Start the typewriter loop in background
    const typewriterPromise = typewriterLoop();

    try {
      // streamChat now feeds the buffer LIVE
      const response = await ModelManager.streamChat(messages, (token) => {
        fullText += token;
      }, this._abortSignal || undefined);

      isStreaming = false;
      await typewriterPromise; // Wait for typewriter to finish catching up
      
      chain.tokensUsed += Math.ceil(response.length / 4);
      return response;
    } catch (e: any) {
      isStreaming = false;
      await typewriterPromise;

      // Synthesis failed — build a basic response from results
      const succeeded = chain.steps.filter(s => s.status === 'done').length;
      const total = chain.steps.filter(s => s.type !== 'chat').length;
      const failText = `${succeeded === total ? '✅' : '⚠️'} Task completed (${succeeded}/${total} steps succeeded).\n${results.join('\n')}`;
      onUpdate({ type: 'text', value: failText });
      return failText;
    }
  }

  /**
   * Get a human-readable label for a step.
   */
  private getStepLabel(step: TaskStep): string {
    if (step.type === 'direct') return `Executing: ${step.command.substring(0, 50)}...`;
    if (step.type === 'dynamic') return `UI: ${step.action}("${step.target}")`;
    if (step.type === 'chat') return 'Thinking...';
    if (step.type === 'intent_ui') return `Deep Link: ${step.appPackage}...`;
    if (step.type === 'lens') return `🔍 Navigating: ${(step as LensStep).goal.substring(0, 40)}...`;
    return 'Unknown step';
  }
}

export const ExecutionLoop = new ExecutionLoopService();
