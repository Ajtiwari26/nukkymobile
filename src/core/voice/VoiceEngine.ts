import AudioRecord from 'react-native-audio-record';
import { Buffer } from 'buffer';

export enum VoiceState {
  IDLE = 'IDLE',
  LISTENING = 'LISTENING',
  THINKING = 'THINKING',
  SPEAKING = 'SPEAKING',
}

export interface VoiceEngineConfig {
  silenceThreshold: number;
  silenceDuration: number;
  sampleRate: number;
}

class VoiceEngine {
  private state: VoiceState = VoiceState.IDLE;
  private onStateChange: (state: VoiceState) => void;
  private config: VoiceEngineConfig;
  private lastActiveTime: number = 0;
  private isRecording: boolean = false;

  constructor(onStateChange: (state: VoiceState) => void, config?: Partial<VoiceEngineConfig>) {
    this.onStateChange = onStateChange;
    this.config = {
      silenceThreshold: 500, // RMS threshold
      silenceDuration: 1500, // 1.5 seconds of silence
      sampleRate: 16000,
      ...config
    };
    this.init();
  }

  private activeResolver: ((path: string) => void) | null = null;
  private onDataCallback: ((chunk: string) => void) | null = null;

  private init() {
    const options = {
      sampleRate: this.config.sampleRate,
      channels: 1,
      bitsPerSample: 16,
      audioSource: 6, // MIC
      wavFile: 'nukky_input.wav'
    };
    AudioRecord.init(options);

    // Set up a single persistent listener
    AudioRecord.on('data', (data: string) => {
      if (!this.isRecording) return;
      
      // Stream chunks out to the engine (Seamless path)
      if (this.onDataCallback) {
        this.onDataCallback(data);
      }

      const chunk = Buffer.from(data, 'base64');
      if (this.detectSpeech(chunk)) {
        this.lastActiveTime = Date.now();
      } else {
        const silenceTime = Date.now() - this.lastActiveTime;
        if (silenceTime > this.config.silenceDuration) {
          this.stopRecording().then(path => {
            if (this.activeResolver) {
              this.activeResolver(path);
              this.activeResolver = null;
            }
          });
        }
      }
    });
  }

  public startRecording(onData?: (chunk: string) => void): Promise<string> {
    if (this.isRecording) return Promise.reject('Already recording');
    
    this.isRecording = true;
    this.onDataCallback = onData || null;
    this.setState(VoiceState.LISTENING);
    this.lastActiveTime = Date.now();
    AudioRecord.start();

    return new Promise((resolve) => {
      this.activeResolver = resolve;
    });
  }

  private detectSpeech(chunk: Buffer): boolean {
    let sum = 0;
    for (let i = 0; i < chunk.length; i += 2) {
      if (i + 1 < chunk.length) {
        const sample = chunk.readInt16LE(i);
        sum += sample * sample;
      }
    }
    const rms = Math.sqrt(sum / (chunk.length / 2));
    return rms > this.config.silenceThreshold;
  }

  public async stopRecording(): Promise<string> {
    if (!this.isRecording) return '';
    
    const audioFile = await AudioRecord.stop();
    this.isRecording = false;
    this.setState(VoiceState.THINKING);
    return audioFile;
  }

  public setState(state: VoiceState) {
    this.state = state;
    this.onStateChange(state);
  }

  public getState(): VoiceState {
    return this.state;
  }
}

export default VoiceEngine;
