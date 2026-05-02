import { useState, useEffect, useCallback, useRef } from 'react';
import NativeWebSocket, {
  WebSocketEvents,
  WS_EVENT_MESSAGE,
  WS_EVENT_STATE_CHANGE,
  WS_EVENT_ERROR,
  ConnectionState,
} from '../modules/NativeWebSocket';

export interface WsMessage {
  type: string;
  payload: string;
  timestamp: number;
}

export function useNukkyConnection(autoConnectUrl?: string) {
  const [state, setState] = useState<ConnectionState>('disconnected');
  const [messages, setMessages] = useState<WsMessage[]>([]);
  const [lastError, setLastError] = useState<string | null>(null);
  const connectAttempted = useRef(false);

  useEffect(() => {
    const stateSub = WebSocketEvents.addListener(WS_EVENT_STATE_CHANGE, (event) => {
      setState(event.state as ConnectionState);
    });

    const msgSub = WebSocketEvents.addListener(WS_EVENT_MESSAGE, (event) => {
      setMessages((prev) => [
        ...prev.slice(-99), // keep last 100
        { type: event.type, payload: event.payload, timestamp: Date.now() },
      ]);
    });

    const errSub = WebSocketEvents.addListener(WS_EVENT_ERROR, (event) => {
      setLastError(event.error);
    });

    // Auto-connect if URL provided
    if (autoConnectUrl && !connectAttempted.current) {
      connectAttempted.current = true;
      NativeWebSocket.connect(autoConnectUrl).catch((e) =>
        console.warn('[useNukkyConnection] auto-connect failed:', e)
      );
    }

    return () => {
      stateSub.remove();
      msgSub.remove();
      errSub.remove();
    };
  }, [autoConnectUrl]);

  const connect = useCallback(async (url: string) => {
    setLastError(null);
    return NativeWebSocket.connect(url);
  }, []);

  const disconnect = useCallback(async () => {
    return NativeWebSocket.disconnect();
  }, []);

  const sendMessage = useCallback(async (message: string) => {
    return NativeWebSocket.sendMessage(message);
  }, []);

  const sendTaskSheet = useCallback(async (taskObj: object) => {
    return NativeWebSocket.sendTaskSheet(JSON.stringify(taskObj));
  }, []);

  return { state, messages, lastError, connect, disconnect, sendMessage, sendTaskSheet };
}
