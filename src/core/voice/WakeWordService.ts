/**
 * WakeWordService — Tier 1 Edition
 * 
 * We have discarded software-based listening (Vosk/Porcupine) because of battery drain.
 * This service is now a placeholder. Wake-up is handled via:
 * 1. NukkyVoiceInteractionService (Power Button / OS Assist)
 * 2. NukkyAccessibilityService (Volume Key Double-Tap)
 * 3. Jovi Key Remap (ADB)
 */
class WakeWordService {
  constructor() {}

  public async init(onDetected: () => void): Promise<void> {
    console.log('[WakeWord] Software listening disabled. Using Tier 1 Hardware Triggers only.');
  }

  public async start(): Promise<void> {
    // No-op: Hardware triggers will call VoiceController.record() directly.
  }

  public async stop(): Promise<void> {
    // No-op
  }

  public async release(): Promise<void> {
    // No-op
  }
}

export default WakeWordService;
