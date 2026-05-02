/**
 * BlueprintScanner.ts — Guided Blueprint Builder DFS Orchestrator
 *
 * Drives the human-in-the-loop app exploration session:
 * - Shows user a pointer over each interactive element (via native overlay)
 * - User physically taps; system records the interaction
 * - DFS traversal: go deep into current screen before backtracking
 * - Cancel/Back = pop DFS stack, return to parent screen
 * - Builds a 100% runtime-accurate blueprint with real pixel bounds
 */

import { NativeModules, NativeEventEmitter, DeviceEventEmitter, Platform } from 'react-native';
import { AppBlueprintDB } from './AppBlueprintDB';

const { NukkyScanner } = NativeModules;

// ─────────────────────────────────────────────────────────────────────
//  Types
// ─────────────────────────────────────────────────────────────────────

export interface LiveElement {
  id: string;
  label: string;
  type: string;
  isClickable: boolean;
  isCheckable: boolean;
  isChecked: boolean;
  isDangerous: boolean;
  bounds: {
    left: number;
    top: number;
    right: number;
    bottom: number;
    centerX: number;
    centerY: number;
  };
}

export interface RecordedInteraction {
  gesture: 'tap' | 'scroll' | 'longPress' | 'doubleTap' | 'toggle';
  elementId: string;
  elementLabel: string;
  centerX: number;
  centerY: number;
  timestamp: number;
}

export interface NavEdge {
  elementId: string;
  elementLabel: string;
  elementType: string;
  gesture: string;
  leadsToPackage: string;
  scannedAt: number;
}

export interface ScannedScreen {
  activityPackage: string;       // current foreground package at time of scan
  windowPackage: string;
  capturedAt: number;
  depth: number;                  // DFS depth level
  elements: LiveElement[];        // all interactive elements found
  confirmedNavEdges: NavEdge[];   // elements proven to lead somewhere new
  skippedElementIds: string[];    // user said "skip" on these
}

// DFS frame = one level in the traversal stack
interface Frame {
  screen: ScannedScreen;
  remainingElements: LiveElement[];  // not yet suggested to user
}

export type ScanEvent =
  | { type: 'STATE_CHANGE'; state: ScanState }
  | { type: 'ELEMENT_SUGGESTED'; element: LiveElement; depth: number; stackSize: number }
  | { type: 'SCREEN_SCANNED'; screen: ScannedScreen }
  | { type: 'SESSION_DONE'; blueprint: RuntimeBlueprint }
  | { type: 'ERROR'; message: string };

export type ScanState =
  | 'IDLE'
  | 'LAUNCHING'
  | 'SCANNING_SCREEN'
  | 'AWAITING_DECISION'
  | 'WAITING_TRANSITION'
  | 'DONE';

export interface RuntimeBlueprint {
  packageName: string;
  source: 'RUNTIME_SCAN';
  version: 3;
  scannedAt: number;
  totalScreens: number;
  totalElements: number;
  confirmedEdges: number;
  screens: ScannedScreen[];
}

// ─────────────────────────────────────────────────────────────────────
//  BlueprintScanner
// ─────────────────────────────────────────────────────────────────────

class BlueprintScannerService {
  private state: ScanState = 'IDLE';
  private packageName: string = '';
  private stack: Frame[] = [];
  private allScannedScreens: ScannedScreen[] = [];
  private visitedElementKeys = new Set<string>(); // elementId+package dedup
  private listeners: Array<(event: ScanEvent) => void> = [];
  private hudListeners: any[] = [];
  private MAX_DEPTH = 4;

  // ── Public API ──────────────────────────────────────────────────────

  addListener(cb: (event: ScanEvent) => void) {
    this.listeners.push(cb);
    return () => { this.listeners = this.listeners.filter(l => l !== cb); };
  }

  private emit(event: ScanEvent) {
    this.listeners.forEach(l => { try { l(event); } catch (_) {} });
  }

  async startSession(packageName: string) {
    if (this.state !== 'IDLE') {
      console.warn('[Scanner] Session already running');
      return;
    }
    this.packageName   = packageName;
    this.stack         = [];
    this.allScannedScreens = [];
    this.visitedElementKeys.clear();
    this.setState('LAUNCHING');

    try {
      // Register HUD button event listeners
      this.hudListeners = [
        DeviceEventEmitter.addListener('SCANNER_EXPLORE', () => this.onExplore()),
        DeviceEventEmitter.addListener('SCANNER_SKIP',    () => this.onSkip()),
        DeviceEventEmitter.addListener('SCANNER_BACK',    () => this.onBack()),
      ];

      // Start native session (registers broadcast receiver, enables recording)
      await NukkyScanner.startSession(packageName);

      // Launch the app
      const { AdbModule } = NativeModules;
      await AdbModule?.executeShell(
        `monkey -p ${packageName} -c android.intent.category.LAUNCHER 1`
      );

      // Wait for app to settle
      await this.sleep(1200);

      // Scan first screen
      await this.scanCurrentScreen();

    } catch (e: any) {
      this.emit({ type: 'ERROR', message: e.message });
      this.setState('IDLE');
    }
  }

  /** User tapped "Explore" HUD button — record what they did, check if screen changed */
  private async onExplore() {
    if (this.state !== 'AWAITING_DECISION') return;
    const currentFrame = this.stack[this.stack.length - 1];
    const suggestedElement = currentFrame.remainingElements[0];

    this.setState('WAITING_TRANSITION');

    // Clear overlay while user's tap resolves
    await NukkyScanner.clearHighlight();

    // Poll for what the user actually did (up to 3s)
    const interaction = await this.pollForInteraction(3000);

    // Wait for potential screen transition animation
    await this.sleep(800);

    // Check if we navigated to a new context
    const newCtx = await NukkyScanner.getCurrentActivity();
    const prevPkg = currentFrame.screen.activityPackage;
    const newPkg  = newCtx.packageName as string;

    if (interaction) {
      // Record the confirmed nav edge on the parent screen
      currentFrame.screen.confirmedNavEdges.push({
        elementId:    suggestedElement.id || interaction.elementId,
        elementLabel: suggestedElement.label || interaction.elementLabel,
        elementType:  suggestedElement.type,
        gesture:      interaction.gesture,
        leadsToPackage: newPkg,
        scannedAt:    Date.now(),
      });
    }

    // Pop the suggested element from the queue
    currentFrame.remainingElements.shift();

    if (newPkg !== prevPkg && this.stack.length < this.MAX_DEPTH) {
      // ── Navigated deeper → push new frame (DFS) ──
      await this.scanCurrentScreen();
    } else {
      // ── Same screen (toggle/dropdown) or at max depth ──
      await this.presentNextElement();
    }
  }

  /** User tapped "Skip" — don't explore this element, move to next */
  private async onSkip() {
    if (this.state !== 'AWAITING_DECISION') return;
    const currentFrame = this.stack[this.stack.length - 1];
    const skipped = currentFrame.remainingElements.shift();
    if (skipped) {
      currentFrame.screen.skippedElementIds.push(skipped.id || skipped.label);
    }
    await NukkyScanner.clearHighlight();
    await this.presentNextElement();
  }

  /** User tapped "Back" — done with this depth, go up one level */
  private async onBack() {
    if (this.state !== 'AWAITING_DECISION') return;
    await NukkyScanner.clearHighlight();
    await NukkyScanner.hideHud();

    // Save current frame's screen before popping
    const frame = this.stack.pop();
    if (frame) {
      this.allScannedScreens.push(frame.screen);
    }

    if (this.stack.length === 0) {
      // Back from root = done
      await this.finishSession();
      return;
    }

    // Navigate back on device
    await NukkyScanner.pressBack();
    await this.sleep(600);

    // Continue with parent frame's remaining elements
    await this.presentNextElement();
  }

  // ── Core DFS Logic ──────────────────────────────────────────────────

  private async scanCurrentScreen() {
    this.setState('SCANNING_SCREEN');

    const ctx = await NukkyScanner.getCurrentActivity();
    const rawElements = await NukkyScanner.getLiveClickableElements();

    let elements: LiveElement[] = [];
    try {
      const parsed = JSON.parse(rawElements);
      elements = Array.isArray(parsed) ? parsed : [];
    } catch (_) {
      elements = [];
    }

    // Filter out already-visited elements (dedup by id+label+package)
    const fresh = elements.filter(el => {
      const key = `${ctx.packageName}::${el.id || el.label}`;
      if (this.visitedElementKeys.has(key)) return false;
      this.visitedElementKeys.add(key);
      return true;
    });

    const screen: ScannedScreen = {
      activityPackage:  ctx.packageName,
      windowPackage:    ctx.windowPackage,
      capturedAt:       Date.now(),
      depth:            this.stack.length,
      elements:         elements,          // store ALL elements
      confirmedNavEdges: [],
      skippedElementIds: [],
    };

    this.emit({ type: 'SCREEN_SCANNED', screen });

    if (fresh.length === 0) {
      // Nothing new here — treat as Back
      await this.onBack();
      return;
    }

    // Push new DFS frame
    this.stack.push({ screen, remainingElements: [...fresh] });

    // Suggest first element
    await this.presentNextElement();
  }

  private async presentNextElement() {
    if (this.stack.length === 0) {
      await this.finishSession();
      return;
    }

    const currentFrame = this.stack[this.stack.length - 1];

    if (currentFrame.remainingElements.length === 0) {
      // All elements on this screen explored — auto-back
      await this.onBack();
      return;
    }

    const element = currentFrame.remainingElements[0];

    // Draw highlight + show HUD
    await NukkyScanner.highlightElement(
      element.bounds.left,
      element.bounds.top,
      element.bounds.right,
      element.bounds.bottom,
    );
    await NukkyScanner.showHud(
      element.label || element.id || element.type,
      element.type,
      element.isDangerous,
    );

    this.setState('AWAITING_DECISION');
    this.emit({
      type: 'ELEMENT_SUGGESTED',
      element,
      depth: this.stack.length,
      stackSize: this.stack.length,
    });
  }

  private async finishSession() {
    this.setState('DONE');

    // Flush any remaining frames
    while (this.stack.length > 0) {
      const frame = this.stack.pop()!;
      this.allScannedScreens.push(frame.screen);
    }

    // Clean up overlays + native session
    await NukkyScanner.clearHighlight();
    await NukkyScanner.hideHud();
    await NukkyScanner.endSession();

    // Remove HUD button listeners
    this.hudListeners.forEach(l => l.remove());
    this.hudListeners = [];

    const blueprint = this.buildFinalBlueprint();
    this.saveBlueprint(blueprint);
    this.emit({ type: 'SESSION_DONE', blueprint });
    this.setState('IDLE');
  }

  private buildFinalBlueprint(): RuntimeBlueprint {
    const totalEdges = this.allScannedScreens.reduce(
      (sum, s) => sum + s.confirmedNavEdges.length, 0
    );
    const totalElements = this.allScannedScreens.reduce(
      (sum, s) => sum + s.elements.length, 0
    );
    return {
      packageName:    this.packageName,
      source:         'RUNTIME_SCAN',
      version:        3,
      scannedAt:      Date.now(),
      totalScreens:   this.allScannedScreens.length,
      totalElements,
      confirmedEdges: totalEdges,
      screens:        this.allScannedScreens,
    };
  }

  private saveBlueprint(blueprint: RuntimeBlueprint) {
    try {
      AppBlueprintDB.saveRuntimeBlueprint(this.packageName, blueprint);
      console.log(`[Scanner] Blueprint saved for ${this.packageName}: ${blueprint.totalScreens} screens, ${blueprint.confirmedEdges} nav edges`);
    } catch (e) {
      console.error('[Scanner] Failed to save blueprint:', e);
    }
  }

  // ── Helpers ─────────────────────────────────────────────────────────

  private setState(s: ScanState) {
    this.state = s;
    this.emit({ type: 'STATE_CHANGE', state: s });
  }

  getState(): ScanState { return this.state; }
  getStack()  { return this.stack; }
  getAllScreens() { return this.allScannedScreens; }

  /** Poll for user interaction with a timeout. Returns null if no interaction. */
  private async pollForInteraction(timeoutMs: number): Promise<RecordedInteraction | null> {
    const start = Date.now();
    while (Date.now() - start < timeoutMs) {
      const interaction = await NukkyScanner.consumeLastInteraction();
      if (interaction) return interaction;
      await this.sleep(200);
    }
    return null;
  }

  private sleep(ms: number): Promise<void> {
    return new Promise(resolve => setTimeout(resolve, ms));
  }
}

export const BlueprintScanner = new BlueprintScannerService();
