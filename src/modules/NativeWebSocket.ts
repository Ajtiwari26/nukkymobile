import { NativeModules, NativeEventEmitter } from 'react-native';

export type ConnectionState = 'connected' | 'connecting' | 'reconnecting' | 'disconnected';

interface WebSocketModule {
  connect(url: string): Promise<boolean>;
  disconnect(): Promise<boolean>;
  getConnectionState(): Promise<ConnectionState>;
  sendTaskSheet(jsonString: string): Promise<boolean>;
  sendMessage(message: string): Promise<boolean>;
}

const { NukkyWebSocket } = NativeModules;

export const WebSocketEvents = new NativeEventEmitter(NukkyWebSocket);
export const WS_EVENT_MESSAGE = 'NukkyWS_onMessage';
export const WS_EVENT_STATE_CHANGE = 'NukkyWS_onStateChange';
export const WS_EVENT_ERROR = 'NukkyWS_onError';

export default NukkyWebSocket as WebSocketModule;
