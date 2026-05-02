import axios from 'axios';
import { NativeModules } from 'react-native';
import RNFS from 'react-native-fs';

const { NukkyVoiceModule } = NativeModules;

class SarvamTTS {
  private apiKey: string;
  private apiUrl: string = 'https://api.sarvam.ai/text-to-speech';

  constructor(apiKey: string) {
    this.apiKey = apiKey;
  }

  public async speak(text: string): Promise<void> {
    try {
      const cleanText = this.cleanTextForTTS(text);
      if (!cleanText) return;

      const payload = {
        inputs: [cleanText],
        target_language_code: 'hi-IN',
        speaker: 'shubh',
        pace: 1.05,
        speech_sample_rate: 24000,
        enable_preprocessing: true,
        model: 'bulbul:v3'
      };

      const response = await axios.post(this.apiUrl, payload, {
        headers: {
          'api-subscription-key': this.apiKey,
          'Content-Type': 'application/json',
        },
        timeout: 10000,
      });

      if (response.data && response.data.audios && response.data.audios.length > 0) {
        const base64Audio = response.data.audios[0];
        const filePath = `${RNFS.CachesDirectoryPath}/nukky_response.mp3`;
        
        await RNFS.writeFile(filePath, base64Audio, 'base64');
        
        // Use Native Android MediaPlayer via our module
        if (NukkyVoiceModule) {
          NukkyVoiceModule.playAudio(filePath);
        }
      }
    } catch (error) {
      console.error('Sarvam TTS Error:', error);
      if (axios.isAxiosError(error)) {
        console.error('Response data:', error.response?.data);
      }
    }
  }

  private cleanTextForTTS(text: string): string {
    // Replace ₹ with rupees
    let cleaned = text.replace(/₹/g, ' rupees ');
    // Remove brackets
    cleaned = cleaned.replace(/[()\[\]{}]/g, ' ');
    // Remove punctuation that sounds bad
    cleaned = cleaned.replace(/[,\.;:!\-–—*\"\'\?_]/g, ' ');
    // Collapse spaces
    cleaned = cleaned.replace(/\s+/g, ' ').trim();
    return cleaned;
  }
}

export default SarvamTTS;
