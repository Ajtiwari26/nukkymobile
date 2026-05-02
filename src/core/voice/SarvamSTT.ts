import axios from 'axios';

class SarvamSTT {
  private apiKey: string;
  private apiUrl: string = 'https://api.sarvam.ai/speech-to-text';

  constructor(apiKey: string) {
    this.apiKey = apiKey;
  }

  public async transcribe(audioFilePath: string): Promise<string> {
    try {
      const formData = new FormData();
      
      // React Native FormData file object structure
      const fileData = {
        uri: audioFilePath.startsWith('file://') ? audioFilePath : `file://${audioFilePath}`,
        type: 'audio/wav',
        name: 'audio.wav',
      };

      formData.append('file', fileData as any);
      formData.append('model', 'saaras:v1');

      const response = await axios.post(this.apiUrl, formData, {
        headers: {
          'api-subscription-key': this.apiKey,
          'Content-Type': 'multipart/form-data',
        },
      });

      if (response.data && response.data.transcript) {
        return response.data.transcript;
      }

      return '';
    } catch (error) {
      console.error('Sarvam STT Error:', error);
      if (axios.isAxiosError(error)) {
        console.error('Response data:', error.response?.data);
      }
      throw error;
    }
  }
}

export default SarvamSTT;
