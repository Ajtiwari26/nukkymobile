import { ChatMessage, ModelManager } from '../api/ModelManager';

/**
 * The CheatSheetCreator is responsible for compressing enormous context windows.
 * In NukkyMobile, reading the Android Accessibility Node Tree can result in a JSON 
 * payload of 10k-20k tokens. 
 * This agent compresses that tree or long historical context into a compact "cheat sheet" 
 * so the Guider Agent doesn't crash the Groq token limits.
 */
class CheatSheetCreatorAgent {
  
  /**
   * Evaluates if the current conversation history exceeds safe token limits.
   * Fast approximation: ~4 chars per token.
   */
  public needsCompression(messages: ChatMessage[], maxTokens = 6000): boolean {
    const totalChars = messages.reduce((acc, msg) => {
      const contentLen = msg.content ? msg.content.length : 0;
      const fnArgsLen = msg.tool_calls ? JSON.stringify(msg.tool_calls).length : 0;
      return acc + contentLen + fnArgsLen;
    }, 0);
    
    const approxTokens = totalChars / 4;
    return approxTokens > maxTokens;
  }

  /**
   * Takes massive raw outputs (like UI trees or Shizuku logs) and shrinks them
   * to a compact summary that retains actionable coordinates and identifiers.
   */
  public async compressUiTree(rawTreeJson: string): Promise<string> {
    const messages: ChatMessage[] = [
      {
        role: 'system',
        content: `You are the Cheat Sheet Creator for an Android Agent. 
Your job is to compress massive UI node tree dumps into extreme, dense summaries.
ONLY preserve elements that are actionable (isClickable=true, isScrollable=true) or contain important text labels.
Format as a condensed list: [ElementType] "Text" (bounds: x,y,w,h) - features: clickable/scrollable.
Drop all layout containers that have no text or actions.`
      },
      {
        role: 'user',
        content: `Compress this raw UI node tree:\n\n${rawTreeJson.substring(0, 24000)}` 
        // Truncating to 24k chars (~6k tokens) to prevent Groq crash during compression itself
      }
    ];

    try {
      const response = await ModelManager.executeTask(messages, undefined, 'compress');
      return response.message.content || 'Failed to compress UI tree.';
    } catch (e: any) {
      console.error('CheatSheetCreator failed:', e);
      return `Compression error: ${e.message}`;
    }
  }

  /**
   * Compresses historical execution steps to save context window.
   */
  public async compressHistory(messages: ChatMessage[]): Promise<ChatMessage[]> {
    if (!this.needsCompression(messages)) {
      return messages;
    }

    const systemPrompt = messages.find(m => m.role === 'system');
    const recentMessages = messages.slice(-4); // Keep last 4 messages exactly intact
    const historicalMessages = messages.slice(1, -4); // Messages to compress

    const historyText = historicalMessages.map(m => `[${m.role}]: ${m.content || 'Tool Call/Result'}`).join('\n');

    const compressAttempt: ChatMessage[] = [
      {
        role: 'user',
        content: `Summarize the following agent execution history into a dense 'cheat sheet' of facts, decisions made, and current state. Do not lose the overall goal.\n\nHistory:\n${historyText}`
      }
    ];

    try {
      const response = await ModelManager.executeTask(compressAttempt, undefined, 'compress');
      
      const newHistory: ChatMessage[] = [];
      if (systemPrompt) newHistory.push(systemPrompt);
      
      newHistory.push({
        role: 'assistant',
        content: `[CHEAT SHEET SUMMARY OF PAST ACTIONS]\n${response.message.content}`
      });

      newHistory.push(...recentMessages);
      
      return newHistory;
    } catch (e) {
      console.error('History compression failed, pruning forcefully.', e);
      // Fallback: forceful prune of old context if API call fails
      const pruned: ChatMessage[] = [];
      if (systemPrompt) pruned.push(systemPrompt);
      pruned.push(...recentMessages);
      return pruned;
    }
  }
}

export const CheatSheetCreator = new CheatSheetCreatorAgent();
