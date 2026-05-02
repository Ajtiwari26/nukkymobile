import { NativeModules } from 'react-native';
import AsyncStorage from '@react-native-async-storage/async-storage';

const { NukkyLocalServer, ModelDownloader } = NativeModules;

export type InferenceRuntime = 'mediapipe' | 'litert';
export type ServerMode = 'kill_on_close' | 'auto_sleep' | 'always_active';

export interface LocalServerConfig {
  enabled: boolean;
  port: number;
  modelPath: string;
  temperature: number;
  maxTokens: number;
  maxOutputTokens: number;
  contextWindowSize: number; // number of previous user+assistant exchange pairs to keep
  systemPrompt: string;
  runtime: InferenceRuntime; // which native engine to use
  useGpu: boolean;
  extendedThinking: boolean;
  serverMode: ServerMode;
}

export class LocalServerManager {
  private static readonly STORAGE_KEY = '@nukky_local_server_config';

  static async initialize(): Promise<void> {
    try {
      // Must call initialization first to bind the Android Service
      if (NukkyLocalServer && NukkyLocalServer.initializeService) {
        await NukkyLocalServer.initializeService();
      }
      
      const config = await this.getConfig();
      if (config.enabled && config.modelPath) {
         // Auto-start on boot if enabled
         await this.startServer(config);
      }
    } catch (e) {
      console.warn("Failed to initialize Native Local Server", e);
    }
  }

  static async getConfig(): Promise<LocalServerConfig> {
    const defaults: LocalServerConfig = {
      enabled: false, port: 8080, modelPath: '', temperature: 0.7,
      maxTokens: 4096, maxOutputTokens: 2048, contextWindowSize: 2,
      systemPrompt: 'You are Nukky, a helpful AI assistant running locally on this device. Be concise and helpful.',
      runtime: 'mediapipe',
      useGpu: true,
      extendedThinking: false,
      serverMode: 'kill_on_close',
    };
    try {
      const raw = await AsyncStorage.getItem(this.STORAGE_KEY);
      if (!raw) return defaults;
      // Merge saved config with defaults to ensure new fields are always present
      return { ...defaults, ...JSON.parse(raw) };
    } catch(e) {
      return defaults;
    }
  }

  static async saveConfig(config: LocalServerConfig): Promise<void> {
    await AsyncStorage.setItem(this.STORAGE_KEY, JSON.stringify(config));
  }

  static async startServer(config: LocalServerConfig): Promise<boolean> {
    try {
      if (!NukkyLocalServer) return false;
      // Pass the runtime tag so native side picks the right inference engine
      await NukkyLocalServer.startServer(
        config.port,
        config.modelPath,
        config.maxTokens,
        config.temperature,
        config.runtime || 'mediapipe',
        config.useGpu !== undefined ? config.useGpu : true,
        config.serverMode || 'kill_on_close'
      );
      return true;
    } catch (e) {
      console.error("LocalServer start error:", e);
      return false;
    }
  }

  static async stopServer(): Promise<void> {
    try {
      if (!NukkyLocalServer) return;
      await NukkyLocalServer.stopServer();
    } catch (e) {
      console.error("LocalServer stop error:", e);
    }
  }

  static async isRunning(): Promise<boolean> {
    try {
      // 1. Check internal native state
      if (NukkyLocalServer) {
        const active = await NukkyLocalServer.getServerStatus();
        if (active) return true;
      }

      // 2. Network Probe: Maybe it's running but was started by another app/process?
      // The user mentioned they use port 8080 for other apps too.
      const config = await this.getConfig();
      const controller = new AbortController();
      const id = setTimeout(() => controller.abort(), 1000); // 1s timeout for local probe

      try {
        const res = await fetch(`http://127.0.0.1:${config.port}/v1/models`, {
          signal: controller.signal
        });
        clearTimeout(id);
        return res.ok;
      } catch (e) {
        clearTimeout(id);
        return false;
      }
    } catch (e) {
      return false;
    }
  }

  static async checkModelExists(modelId: string): Promise<boolean> {
    try {
      if (!ModelDownloader) return false;
      return await ModelDownloader.checkModelExists(modelId);
    } catch (e) {
      return false;
    }
  }

  static async getModelPath(modelId: string): Promise<string> {
    try {
      if (!ModelDownloader) return `/sdcard/Download/${modelId}`;
      return await ModelDownloader.getModelPath(modelId);
    } catch (e) {
      // Fallback to legacy path
      return `/sdcard/Download/${modelId}`;
    }
  }

  static async getDownloadStatus(downloadId: string): Promise<{ status: number, bytesDownloaded: number, bytesTotal: number } | null> {
    try {
      if (!ModelDownloader) return null;
      return await ModelDownloader.getDownloadStatus(downloadId);
    } catch (e) {
      return null;
    }
  }

  static async downloadModelNative(url: string, modelId: string): Promise<string> {
    try {
      if (!ModelDownloader) throw new Error("Native ModelDownloader not linked.");
      return await ModelDownloader.startDownload(url, modelId);
    } catch (e) {
      console.error("Downloader Error:", e);
      throw e;
    }
  }
}
