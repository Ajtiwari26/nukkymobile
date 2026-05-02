import AsyncStorage from '@react-native-async-storage/async-storage';
import { ChatMessage } from '../api/ModelManager';

export interface ChatThread {
  id: string;
  title: string;
  messages: ChatMessage[];
  updatedAt: number;
}

export class ChatRepository {
  private static readonly STORAGE_KEY = '@nukky_chats';

  static async getThreads(): Promise<ChatThread[]> {
    try {
      const raw = await AsyncStorage.getItem(this.STORAGE_KEY);
      if (!raw) return [];
      return JSON.parse(raw);
    } catch (e) {
      console.error("Failed to load generic threads", e);
      return [];
    }
  }

  static async saveThread(thread: ChatThread): Promise<void> {
    const threads = await this.getThreads();
    const existingIndex = threads.findIndex(t => t.id === thread.id);
    
    thread.updatedAt = Date.now();
    
    if (existingIndex >= 0) {
      threads[existingIndex] = thread;
    } else {
      threads.unshift(thread); // Add to front
    }
    
    await AsyncStorage.setItem(this.STORAGE_KEY, JSON.stringify(threads));
  }

  static async deleteThread(id: string): Promise<void> {
    let threads = await this.getThreads();
    threads = threads.filter(t => t.id !== id);
    await AsyncStorage.setItem(this.STORAGE_KEY, JSON.stringify(threads));
  }

  static async getThread(id: string): Promise<ChatThread | null> {
    const threads = await this.getThreads();
    return threads.find(t => t.id === id) || null;
  }

  /**
   * Given a thread's messages, applies the Sliding Context Window.
   * Keeps the System prompt, but ONLY returns the last `windowSize` user/assistant messages.
   */
  static applySlidingWindow(messages: ChatMessage[], windowSize: number = 5): ChatMessage[] {
    const systemMessages = messages.filter(m => m.role === 'system');
    const conversation = messages.filter(m => m.role !== 'system');
    
    // Grab the last N messages
    const recentConversation = conversation.slice(-windowSize);
    
    return [...systemMessages, ...recentConversation];
  }
}
