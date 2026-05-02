import { NativeModules } from 'react-native';

interface AccessibilityModule {
  isServiceEnabled(): Promise<boolean>;
  openAccessibilitySettings(): Promise<boolean>;
  captureScreen(): Promise<string>;
  tap(x: number, y: number): Promise<boolean>;
  swipe(x1: number, y1: number, x2: number, y2: number, durationMs: number): Promise<boolean>;
  findAndTap(text: string, tapCount: number): Promise<boolean>;
  longPress(x: number, y: number): Promise<boolean>;
  getCurrentForegroundApp(): Promise<string>;
  performGlobalAction(actionId: number): Promise<boolean>;
  setTextInFocused(text: string): Promise<boolean>;
  scrollForward(): Promise<boolean>;
  scrollBackward(): Promise<boolean>;
}

const { NukkyAccessibility } = NativeModules;
export default NukkyAccessibility as AccessibilityModule;
