import { NativeEventEmitter, NativeModules } from 'react-native';
import WakeWordService from './WakeWordService';
import { VoiceState } from './VoiceEngine';
import SarvamTTS from './SarvamTTS';

const { NukkyVoiceModule } = NativeModules;

class VoiceController {
  private static instance: VoiceController;
  private wakeWordService: WakeWordService;
  private tts: SarvamTTS;
  private onVoiceStateChange?: (state: VoiceState) => void;
  private onTranscription?: (text: string, isFinal: boolean) => void;
  private currentVoiceState: VoiceState = VoiceState.IDLE;

  private constructor() {
    const sarvamKey = 'sk_31vozdrd_a1QWSWZ8RhJ4MIRC2wTvOxrU';
    this.tts = new SarvamTTS(sarvamKey);
    this.wakeWordService = new WakeWordService();

    if (NukkyVoiceModule) {
      const voiceEmitter = new NativeEventEmitter(NukkyVoiceModule);
      
      // Hardware Trigger
      voiceEmitter.addListener('onVoiceTrigger', () => {
        console.log('[NativeTrigger] Voice trigger event');
        this.record();
      });

      // Native Speech Events
      voiceEmitter.addListener('onSpeechStart', () => {
        this.setInternalState(VoiceState.LISTENING);
      });

      voiceEmitter.addListener('onPartialResults', (data) => {
        if (this.onTranscription) {
          this.onTranscription(data.text, false);
        }
      });

      voiceEmitter.addListener('onFinalResults', (data) => {
        console.log('[NativeSTT] Final Result:', data.text);
        if (this.onTranscription) {
          this.onTranscription(data.text, true);
        }
        this.setInternalState(VoiceState.THINKING);
        // Note: Wake word is restarted by the caller or after processing
      });

      voiceEmitter.addListener('onSpeechError', (err) => {
        console.error('[NativeSTT] Error:', err.code);
        this.setInternalState(VoiceState.IDLE);
        this.wakeWordService.start();
      });
    }
  }

  public static getInstance(): VoiceController {
    if (!VoiceController.instance) {
      VoiceController.instance = new VoiceController();
    }
    return VoiceController.instance;
  }

  public setCallbacks(callbacks: {
    onVoiceStateChange?: (state: VoiceState) => void;
    onTranscription?: (text: string, isFinal: boolean) => void;
  }) {
    this.onVoiceStateChange = callbacks.onVoiceStateChange;
    this.onTranscription = callbacks.onTranscription;
  }

  private setInternalState(state: VoiceState) {
    this.currentVoiceState = state;
    if (this.onVoiceStateChange) this.onVoiceStateChange(state);
  }

  public async startWakeWordListening() {
    try {
      await this.wakeWordService.init(() => this.handleWakeWordDetected());
      await this.wakeWordService.start();
    } catch (error) {
      console.error('Failed to start wake word listening:', error);
    }
  }

  private async handleWakeWordDetected() {
    console.log('Wake word detected! Activating Native STT...');
    try {
      await this.wakeWordService.stop();
      NukkyVoiceModule.startListening();
    } catch (error) {
      console.error('Wake word handler error:', error);
      await this.wakeWordService.start();
    }
  }

  public async record() {
    if (this.currentVoiceState === VoiceState.LISTENING) {
      NukkyVoiceModule.stopListening();
      return;
    }
    await this.handleWakeWordDetected();
  }

  private speechQueue: string[] = [];
  private isProcessingQueue: boolean = false;

  public async speak(text: string) {
    if (!text.trim()) return;
    this.speechQueue.push(text);
    if (!this.isProcessingQueue) {
      await this.processSpeechQueue();
    }
  }

  private async processSpeechQueue() {
    this.isProcessingQueue = true;
    this.setInternalState(VoiceState.SPEAKING);
    // Pause wake word while speaking
    await this.wakeWordService.stop();

    while (this.speechQueue.length > 0) {
      const text = this.speechQueue.shift();
      if (text) {
        try {
          await this.tts.speak(text);
        } catch (e) {
          console.error('[VoiceController] TTS error:', e);
        }
      }
    }

    this.isProcessingQueue = false;
    this.setInternalState(VoiceState.IDLE);
    await this.wakeWordService.start();
  }

  public async stop() {
    this.speechQueue = [];
    await this.wakeWordService.stop();
    if (NukkyVoiceModule) {
      NukkyVoiceModule.cancelListening();
      NukkyVoiceModule.stopAudio();
    }
    this.setInternalState(VoiceState.IDLE);
  }
}

export default VoiceController;
