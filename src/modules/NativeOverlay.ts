import { NativeModules } from 'react-native';

export type BubbleState = 'idle' | 'thinking' | 'executing';

interface OverlayModule {
  canDrawOverlays(): Promise<boolean>;
  requestOverlayPermission(): Promise<boolean>;
  showBubble(): Promise<boolean>;
  hideBubble(): Promise<boolean>;
  setBubbleState(state: BubbleState): Promise<boolean>;
  nativeSleep(ms: number): Promise<boolean>;
  setKeepAlive(enabled: boolean): Promise<boolean>;
  // Media helpers
  copyToCache(sourcePath: string): Promise<string>;
  openMediaFile(filePath: string): Promise<boolean>;
  hasStorageAccess(): Promise<boolean>;
  requestStorageAccess(): Promise<boolean>;
}

const { NukkyOverlay } = NativeModules;
export default NukkyOverlay as OverlayModule;
