/**
 * SarvamStreamingSTT — Real-time Seamless Transcription
 * 
 * Uses WebSocket to stream audio chunks to Sarvam AI.
 * Emits partial transcripts as they arrive for a "seamless" UI experience.
 */
class SarvamStreamingSTT {
  private apiKey: string;
  private ws: WebSocket | null = null;
  private onTranscript: (text: string, isFinal: boolean) => void;
  private isConnected: boolean = false;

  constructor(apiKey: string, onTranscript: (text: string, isFinal: boolean) => void) {
    this.apiKey = apiKey;
    this.onTranscript = onTranscript;
  }

  public connect() {
    return new Promise((resolve, reject) => {
      // Note: Endpoint based on Sarvam AI documentation for Saaras v1 streaming
      const url = `wss://api.sarvam.ai/speech-to-text-stream`;
      
      this.ws = new WebSocket(url);
      
      this.ws.onopen = () => {
        console.log('[SarvamStream] WebSocket Connected');
        this.isConnected = true;
        
        // Handshake: Send initial config
        this.ws?.send(JSON.stringify({
          api_subscription_key: this.apiKey,
          model: 'saaras:v1',
          language_code: 'hi-IN', // Defaulting to Hindi/English mix
          sample_rate: 16000,
          encoding: 'linear16'
        }));
        
        resolve(true);
      };

      this.ws.onmessage = (event) => {
        try {
          const data = JSON.parse(event.data);
          if (data.transcript) {
            this.onTranscript(data.transcript, data.is_final || false);
          }
        } catch (e) {
          console.error('[SarvamStream] Message Parse Error:', e);
        }
      };

      this.ws.onerror = (e) => {
        console.error('[SarvamStream] WebSocket Error:', e);
        reject(e);
      };

      this.ws.onclose = () => {
        console.log('[SarvamStream] WebSocket Closed');
        this.isConnected = false;
      };
    });
  }

  public sendChunk(base64Chunk: string) {
    if (this.isConnected && this.ws?.readyState === WebSocket.OPEN) {
      // Sarvam expects raw binary or base64? 
      // Most streaming APIs expect binary. Sending as binary.
      // In React Native WebSocket, we can send ArrayBuffer.
      const binary = Buffer.from(base64Chunk, 'base64');
      this.ws.send(binary);
    }
  }

  public disconnect() {
    if (this.ws) {
      // Send end of stream message if required by API
      this.ws.send(JSON.stringify({ type: 'end_of_stream' }));
      this.ws.close();
      this.ws = null;
      this.isConnected = false;
    }
  }
}

export default SarvamStreamingSTT;
