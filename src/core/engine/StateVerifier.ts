/**
 * StateVerifier — Zero-LLM Device State Intelligence
 * 
 * This module gives the agent EYES between steps.
 * It uses ADB commands (via libadb-android Wireless Debugging loopback)
 * and Accessibility services to determine what's actually happening on
 * the device — consuming ZERO LLM tokens.
 * 
 * ADB commands (dumpsys, ls, etc.) run as UID 2000 (SHELL) via the
 * TLS loopback connection. Accessibility runs as a separate system service.
 * 
 * After every step in the plan, the Guider calls StateVerifier
 * to check if the expected outcome was achieved. If not, it
 * triggers re-planning or fallback actions.
 */

import NukkyAdb from '../../modules/NativeAdb';
import { NativeModules } from 'react-native';

const { NukkyAccessibility } = NativeModules;

export interface StateSnapshot {
  foregroundApp: string;        // e.g. "com.android.camera"
  foregroundActivity: string;   // e.g. "com.android.camera/.Camera"
  screenElements: string[];     // Key UI element labels from a11y
  timestamp: number;
}

export interface VerifyResult {
  met: boolean;
  detail: string;
  stateSnapshot: StateSnapshot;
}

class StateVerifierService {

  private async shellExec(cmd: string, timeout: number = 3000): Promise<string> {
    try {
      // Hard JS-level timeout. NukkyAdb.execute's native timeout is unreliable
      // when Nukky is backgrounded (Android deprioritizes the ADB loopback thread).
      const result = await Promise.race([
        NukkyAdb.execute(cmd, timeout),
        new Promise<any>((_, reject) => 
          setTimeout(() => reject(new Error(`shellExec JS timeout (${timeout}ms)`)), timeout + 1000)
        )
      ]);
      return result?.stdout?.trim() || '';
    } catch {
      return '';
    }
  }

  /**
   * Capture a full snapshot of the current device state.
   * Zero LLM tokens — pure ADB + Accessibility.
   */
  public async captureState(): Promise<StateSnapshot> {
    // 1. Get foreground app/activity via dumpsys (two sources for reliability)
    // Primary: Window Manager's mCurrentFocus (updates fastest on app switch)
    // Use `dumpsys window windows` NOT `dumpsys window` — much lighter, avoids hangs
    const windowDump = await this.shellExec(
      'dumpsys window windows | grep -E "mCurrentFocus|mFocusedApp" | head -1', 2000
    );
    // Secondary fallback: Activity Manager
    const activityDump = await this.shellExec(
      'dumpsys activity top | grep "ACTIVITY" | tail -1'
    );

    // Parse mCurrentFocus: "mCurrentFocus=Window{abc u0 com.instagram.android/... type=1}"
    const focusMatch = windowDump.match(/mCurrentFocus=Window\{[^}]*\s+u\d+\s+(\S+)/i);
    // Parse ACTIVITY: "ACTIVITY com.android.camera/.Camera abc123 pid=1234"
    const actMatch = activityDump.match(/ACTIVITY\s+(\S+)/);

    // Prefer mCurrentFocus (reflects actual window ownership), fallback to activity
    let fullActivity = 'unknown';
    let pkg = 'unknown';

    if (focusMatch) {
      fullActivity = focusMatch[1];
      pkg = fullActivity.split('/')[0] || 'unknown';
    } else if (actMatch) {
      fullActivity = actMatch[1];
      pkg = fullActivity.split('/')[0] || 'unknown';
    }

    console.log(`[StateVerifier] Foreground: ${pkg} (${fullActivity})`);

    // 2. Get key screen elements via Accessibility (if available)
    let screenElements: string[] = [];
    try {
      if (NukkyAccessibility) {
        // Wrap NativeModule call in a strict timeout. A11y can hang indefinitely during heavy app launches.
        const treeJson = await Promise.race([
          NukkyAccessibility.captureScreen(),
          new Promise((_, reject) => setTimeout(() => reject(new Error('A11y capture timed out')), 3000))
        ]) as string;
        
        if (treeJson && treeJson !== '[]') {
          // Extract just the text labels — lightweight parsing
          const nodes = JSON.parse(treeJson);
          screenElements = this.extractLabels(nodes);
        }
      }
    } catch (e: any) {
      console.warn('[StateVerifier] A11y capture unavailable or timed out:', e.message);
      // A11y not available, continue with shell-only state
    }

    return {
      foregroundApp: pkg,
      foregroundActivity: fullActivity,
      screenElements,
      timestamp: Date.now(),
    };
  }

  /**
   * Verify if a specific expected condition is met on the device.
   * Uses pattern matching on the state — NO LLM involved.
   */
  public async verify(
    expectedState: string,
    verifyMethod: 'app_check' | 'file_check' | 'screen_check' | 'none'
  ): Promise<VerifyResult> {
    const state = await this.captureState();

    switch (verifyMethod) {
      case 'app_check': {
        // Handle both sentence format ("app is com.android.camera") and raw package format ("com.android.camera")
        const expectedPkg = (expectedState.match(/(?:is|contains|equals?)\s+(\S+)/i)?.[1] || expectedState.trim()).toLowerCase();
        const met = state.foregroundApp.toLowerCase().includes(expectedPkg) ||
                    state.foregroundActivity.toLowerCase().includes(expectedPkg);
        return {
          met,
          detail: met
            ? `✅ ${expectedPkg} is in foreground`
            : `❌ Expected ${expectedPkg} but found ${state.foregroundApp} (${state.foregroundActivity})`,
          stateSnapshot: state,
        };
      }

      case 'file_check': {
        // Handle both sentence format ("file exists /sdcard/...") and raw path format ("/sdcard/...")
        const pathPattern = expectedState.match(/(\/sdcard\/[^\s]+)/)?.[1] || expectedState.trim();
        if (!pathPattern) {
          return { met: false, detail: '❌ No file path in expected state', stateSnapshot: state };
        }
        
        // Use ls to check if the file/pattern exists
        const lsResult = await this.shellExec(`ls -t ${pathPattern} 2>/dev/null | head -1`);
        const met = lsResult.length > 0 && lsResult.startsWith('/');
        return {
          met,
          detail: met
            ? `✅ File found: ${lsResult}`
            : `❌ No file matching: ${pathPattern}`,
          stateSnapshot: state,
        };
      }

      case 'screen_check': {
        // Expected format: "screen contains 'Switch to back'" or "screen has switch camera button"
        const searchTerms = expectedState.match(/['"]([^'"]+)['"]/g)?.map(s => s.replace(/['"]/g, '').toLowerCase()) || [];
        
        // Also extract bare keywords after "contains" or "has"
        const bareMatch = expectedState.match(/(?:contains?|has|shows?|includes?)\s+(.+)/i);
        if (bareMatch && searchTerms.length === 0) {
          searchTerms.push(bareMatch[1].toLowerCase().trim());
        }

        if (searchTerms.length === 0) {
          return { met: false, detail: '❌ No search terms in expected state', stateSnapshot: state };
        }

        const screenText = state.screenElements.map(s => s.toLowerCase());
        const found = searchTerms.some(term =>
          screenText.some(el => el.includes(term))
        );

        return {
          met: found,
          detail: found
            ? `✅ Found matching UI element on screen`
            : `❌ Screen elements [${state.screenElements.slice(0, 10).join(', ')}] don't contain: ${searchTerms.join(', ')}`,
          stateSnapshot: state,
        };
      }

      case 'none':
      default:
        return {
          met: true,
          detail: 'No verification needed',
          stateSnapshot: state,
        };
    }
  }

  /**
   * POLLING-BASED app foreground verification.
   * 
   * Uses `dumpsys window | grep mCurrentFocus` which reflects actual 
   * window ownership (not Activity lifecycle state). This is critical
   * because when Nukky launches another app via monkey/am start,
   * the Activity Manager may still report Nukky as foreground for
   * 2-4 seconds during a cold start, but mCurrentFocus transitions
   * much sooner.
   * 
   * Polls every 500ms for up to `timeoutMs`. Returns the moment
   * the target package is detected — no wasted time.
   * 
   * @param pkg - Package name to wait for (e.g. "com.instagram.android")
   * @param timeoutMs - Maximum wait time (default 10000ms)
   * @returns true if the app was detected in foreground within the timeout
   */
  public async waitForApp(pkg: string, timeoutMs: number = 10000): Promise<boolean> {
    const pollInterval = 500;
    const maxPolls = Math.ceil(timeoutMs / pollInterval);
    const targetPkg = pkg.toLowerCase();

    console.log(`[StateVerifier] Polling for ${targetPkg} in mCurrentFocus (max ${timeoutMs}ms)...`);

    for (let i = 0; i < maxPolls; i++) {
      // Use `dumpsys window windows` (NOT `dumpsys window`) — it only dumps window
      // entries, not the full WM state. ~5x faster, avoids hanging when backgrounded.
      const focusLine = await this.shellExec('dumpsys window windows | grep -E "mCurrentFocus|mFocusedApp" | head -1', 2000);
      const focusLower = focusLine.toLowerCase();

      console.log(`[StateVerifier] Poll #${i + 1}: ${focusLine.substring(0, 80)}`);

      if (focusLower.includes(targetPkg)) {
        const elapsedMs = (i + 1) * pollInterval;
        console.log(`[StateVerifier] ✅ App ${targetPkg} detected after ${elapsedMs}ms (poll #${i + 1})`);
        return true;
      }

      // Wait before next poll
      await new Promise<void>(resolve => setTimeout(resolve, pollInterval));
    }

    // Final attempt with both sources
    const finalFocus = await this.shellExec('dumpsys window windows | grep -E "mCurrentFocus|mFocusedApp" | head -1', 2000);
    const finalActivity = await this.shellExec('dumpsys activity top | grep "ACTIVITY" | tail -1', 2000);

    if (finalFocus.toLowerCase().includes(targetPkg) || 
        finalActivity.toLowerCase().includes(targetPkg)) {
      console.log(`[StateVerifier] ✅ App ${targetPkg} detected on final check`);
      return true;
    }

    console.warn(`[StateVerifier] ❌ Timeout: ${targetPkg} never appeared. Last focus: ${finalFocus}`);
    return false;
  }

  /**
   * Quick check: is a specific app in the foreground?
   */
  public async isForeground(pkg: string): Promise<boolean> {
    const focus = await this.shellExec('dumpsys window windows | grep -E "mCurrentFocus|mFocusedApp" | head -1', 2000);
    if (focus.toLowerCase().includes(pkg.toLowerCase())) return true;
    const app = await this.shellExec('dumpsys activity top | grep "ACTIVITY" | tail -1');
    return app.toLowerCase().includes(pkg.toLowerCase());
  }

  /**
   * Quick check: does a file exist?
   */
  public async fileExists(path: string): Promise<boolean> {
    const result = await this.shellExec(`[ -f "${path}" ] && echo YES || echo NO`);
    return result === 'YES';
  }

  /**
   * Get the latest file matching a pattern.
   */
  public async latestFile(pattern: string): Promise<string | null> {
    const result = await this.shellExec(`ls -t ${pattern} 2>/dev/null | head -1`);
    return result.length > 0 && result.startsWith('/') ? result : null;
  }

  /**
   * Build a human-readable state summary for the Reasoner model
   * when re-planning is needed.
   */
  public buildStateContext(state: StateSnapshot): string {
    return `CURRENT DEVICE STATE:\n` +
      `- Foreground App: ${state.foregroundApp}\n` +
      `- Activity: ${state.foregroundActivity}\n` +
      `- Screen Elements: ${state.screenElements.slice(0, 15).join(', ')}\n`;
  }

  // ─── Helpers ───

  /**
   * Extract text labels from accessibility node tree.
   * Lightweight — only gets text/contentDescription, skips deep recursion.
   */
  private extractLabels(nodes: any): string[] {
    const labels: string[] = [];
    const walk = (node: any) => {
      if (!node) return;
      if (node.text) labels.push(node.text);
      if (node.contentDescription) labels.push(node.contentDescription);
      if (node.children && Array.isArray(node.children)) {
        for (const child of node.children) {
          if (labels.length > 50) return; // Cap to prevent huge trees
          walk(child);
        }
      }
    };

    if (Array.isArray(nodes)) {
      nodes.forEach(walk);
    } else {
      walk(nodes);
    }
    return labels;
  }
}

export const StateVerifier = new StateVerifierService();
