import { LoadBalancer, Provider, AgentRoutingConfig } from './LoadBalancer';
import { LocalServerManager } from './LocalServerManager';

export type ChatRole = 'system' | 'user' | 'assistant' | 'tool';

export interface ChatMessage {
  role: ChatRole;
  content: string | null;
  name?: string;
  tool_calls?: ToolCall[];
  tool_call_id?: string;
}

export interface ToolCall {
  id: string;
  type: 'function';
  function: { name: string; arguments: string };
}

export interface ModelResponse {
  message: ChatMessage;
  rawResponse: any;
}

class ModelManagerService {
  /**
   * Initializes the load balancer keys on app boot.
   */
  public async boot() {
    await LoadBalancer.loadConfig();
    // Initialize native local server service binding
    await LocalServerManager.initialize();
  }

  /**
   * Routes the prompt to the specific model allocated to the current
   * task context (execute, code, compress). It automatically handles
   * cycling the API keys through the LoadBalancer.
   */
  public async executeTask(
    messages: ChatMessage[],
    tools?: any[],
    intent: 'plan' | 'execute' | 'code' | 'compress' = 'execute'
  ): Promise<ModelResponse> {
    
    // --> SMART AUTO-SWITCHING: Intercept for Local Model
    const localConfig = await LocalServerManager.getConfig();
    if (localConfig.enabled) {
      let isReady = await LocalServerManager.isRunning();
      
      if (!isReady) {
        console.log("[ModelManager] Local Server is sleeping. Waking it up for Agent Execution...");
        try {
          await LocalServerManager.startServer(localConfig);
          await new Promise<void>(r => setTimeout(() => r(), 1500));
          isReady = await LocalServerManager.isRunning();
        } catch (e) {
          console.error("Local Server crashed during Agent wakeup:", e);
        }
      }

      if (isReady) {
        console.log("[ModelManager] Local Server active. Routing Agent request natively!");
        try {
          return await this.fetchOpenAIStandard(
            messages,
            tools,
            'local-model',
            'sk-dummy',
            `http://127.0.0.1:${localConfig.port}/v1/chat/completions`
          );
        } catch (e: any) {
          console.warn("[ModelManager] Local server request failed. Falling back to Cloud Load Balancer.", e);
          // Don't throw, just fall through to Groq/OpenAI/Anthropic logic below
        }
      } else {
        console.warn("[ModelManager] Local server enabled but not reachable. Falling back to Cloud.");
      }
    }

    // 1. Identify where this intent should be routed based on user config
    const routing = LoadBalancer.getRoutingConfig();
    let allocation;
    if (intent === 'plan') allocation = routing.plan;
    else if (intent === 'execute') allocation = routing.guider;
    else if (intent === 'code') allocation = routing.developer;
    else allocation = routing.cheatsheet;

    // 2. Fetch the next rotated API key for that specific provider 
    // This bypasses strict Rate Limits!
    const activeKey = LoadBalancer.getNextKey(allocation.provider);

    // 3. Delegate to the correct SDK wrapper with automatic penalty & retry
    let response: ModelResponse;

    // Retry wrapper function to handle 429 errors silently and rotate keys
    const fetchWithRetry = async (fetcher: Function, ...args: any[]): Promise<ModelResponse> => {
      let attempts = 0;
      let currentKey = activeKey;
      let currentArgs = [...args];
      
      while (attempts < 5) {
        try {
          return await fetcher(...currentArgs);
        } catch (e: any) {
          if (e.message && e.message.includes('429')) {
            console.warn(`[ModelManager] Key hit 429 Rate Limit. Cooling down...`);
            // Put this specific key on 60s cooldown so it won't be picked again
            LoadBalancer.cooldownKey(allocation.provider, currentKey);
            
            // Brief pause before retrying (1s)
            await new Promise<void>(r => setTimeout(() => r(), 1000));

            // Round-robin picks the next non-cooled-down key
            currentKey = LoadBalancer.getNextKey(allocation.provider);
            // Re-inject key into the fetcher args (argument index 3 = apiKey)
            currentArgs[3] = currentKey;
            attempts++;
            console.log(`[ModelManager] Retrying with new key (attempt ${attempts}/5)...`);
          } else {
            throw e; // Unrelated error
          }
        }
      }

      // --- FINAL FALLBACK: Local Engine ---
      const local = await LocalServerManager.getConfig();
      if (local.enabled) {
        const isReady = await LocalServerManager.isRunning();
        if (isReady) {
          console.warn("[ModelManager] Cloud providers saturated (429). Falling back to LOCAL engine.");
          try {
            return await this.fetchOpenAIStandard(
              messages,
              undefined,
              'local-model',
              'sk-dummy',
              `http://127.0.0.1:${local.port}/v1/chat/completions`
            );
          } catch (eLocal) {
            console.error("[ModelManager] Local fallback failed too.", eLocal);
          }
        }
      }

      throw new Error(`Failed to execute task after 5 rate limit retries and local fallback check.`);
    };

    switch (allocation.provider) {
      case 'groq':
        response = await fetchWithRetry(this.fetchOpenAIStandard.bind(this), messages, tools, allocation.modelId, activeKey, 'https://api.groq.com/openai/v1/chat/completions');
        break;
      case 'openai':
        response = await fetchWithRetry(this.fetchOpenAIStandard.bind(this), messages, tools, allocation.modelId, activeKey, 'https://api.openai.com/v1/chat/completions');
        break;
      case 'anthropic':
        response = await fetchWithRetry(this.fetchAnthropic.bind(this), messages, tools, allocation.modelId, activeKey);
        break;
      case 'gemini':
        response = await fetchWithRetry(this.fetchGemini.bind(this), messages, tools, allocation.modelId, activeKey);
        break;
      default:
        throw new Error(`Unsupported provider: ${allocation.provider}`);
    }

    // 4. Report token usage back to the Load Balancer to ensure "Least Used" strategy
    try {
      let tokensUsed = 0;
      if (allocation.provider === 'groq' || allocation.provider === 'openai') {
        tokensUsed = response.rawResponse?.usage?.total_tokens || 0;
      } else if (allocation.provider === 'anthropic') {
        tokensUsed = (response.rawResponse?.usage?.input_tokens || 0) + (response.rawResponse?.usage?.output_tokens || 0);
      } else if (allocation.provider === 'gemini') {
        tokensUsed = response.rawResponse?.usageMetadata?.totalTokenCount || 0;
      }
      
      if (tokensUsed > 0) {
        LoadBalancer.reportUsage(allocation.provider, activeKey, tokensUsed);
      }
    } catch (e) {
      console.warn('[ModelManager] Failed to report token usage', e);
    }

    return response;
  }

  // --- SDK REST Proxies ---

  private async fetchOpenAIStandard(
    messages: ChatMessage[], 
    tools: any[] | undefined, 
    modelId: string, 
    apiKey: string, 
    endpoint: string
  ): Promise<ModelResponse> {
    const payload: any = { model: modelId, messages, temperature: 0.2 };
    if (tools && tools.length > 0) {
      payload.tools = tools;
      payload.tool_choice = 'auto';
    }

    const cleanKey = apiKey.trim().replace(/^Bearer\s+/i, '');
    
    const controller = new AbortController();
    const timeoutId = setTimeout(() => controller.abort(), 300000); // 5 minute hard limit for slower local inference
    
    let response;
    try {
      response = await fetch(endpoint, {
        method: 'POST',
        headers: {
          'Authorization': `Bearer ${cleanKey}`,
          'Content-Type': 'application/json',
        },
        body: JSON.stringify(payload),
        signal: controller.signal
      });
    } finally {
      clearTimeout(timeoutId);
    }

    if (!response.ok) {
      throw new Error(`OpenAI-style API Error (${endpoint}): ${response.status} ${await response.text()}`);
    }

    const data = await response.json();
    return {
      message: data.choices[0].message,
      rawResponse: data,
    };
  }

  private async fetchAnthropic(
    messages: ChatMessage[], 
    tools: any[] | undefined, 
    modelId: string, 
    apiKey: string
  ): Promise<ModelResponse> {
    
    let systemPrompt = '';
    const anthropicMessages = messages.filter(m => {
       if (m.role === 'system') { systemPrompt += m.content + '\n'; return false; }
       return true;
    }).map(m => ({
       role: m.role === 'assistant' || m.role === 'tool' ? 'assistant' : 'user',
       content: m.content || JSON.stringify(m.tool_calls)
    }));

    const payload: any = {
      model: modelId,
      max_tokens: 4096,
      system: systemPrompt,
      messages: anthropicMessages, // Approximated mapping
    };

    // Note: True Anthropic Tool Use payload requires deep remapping.
    // Simplifying for this architecture outline.

    const controller = new AbortController();
    const timeoutId = setTimeout(() => controller.abort(), 300000);
    
    let response;
    try {
      response = await fetch('https://api.anthropic.com/v1/messages', {
        method: 'POST',
        headers: {
          'x-api-key': apiKey,
          'anthropic-version': '2023-06-01',
          'Content-Type': 'application/json',
        },
        body: JSON.stringify(payload),
        signal: controller.signal
      });
    } finally {
      clearTimeout(timeoutId);
    }

    if (!response.ok) throw new Error(`Anthropic Error: ${await response.text()}`);
    
    const data = await response.json();
    return {
      message: { role: 'assistant', content: data.content[0].text },
      rawResponse: data
    };
  }

  private async fetchGemini(
    messages: ChatMessage[], 
    tools: any[] | undefined, 
    modelId: string, 
    apiKey: string
  ): Promise<ModelResponse> {
    // Basic mapping for Gemini GenerateContent API
    const geminiContents = messages.map(m => ({
       role: m.role === 'assistant' ? 'model' : 'user',
       parts: [{ text: m.content || JSON.stringify(m.tool_calls) }]
    }));

    // Usually system prompt is appended to the first user message in basic REST, or passed in systemInstruction in newer api.
    const payload = {
       contents: geminiContents,
       generationConfig: { temperature: 0.2 }
    };

    const controller = new AbortController();
    const timeoutId = setTimeout(() => controller.abort(), 300000);

    let response;
    try {
      response = await fetch(`https://generativelanguage.googleapis.com/v1beta/models/${modelId}:generateContent?key=${apiKey}`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(payload),
        signal: controller.signal
      });
    } finally {
      clearTimeout(timeoutId);
    }

    if (!response.ok) throw new Error(`Gemini Error: ${await response.text()}`);
    
    const data = await response.json();
    
    // Safe extraction if text exists
    let txt = '';
    if (data.candidates && data.candidates[0] && data.candidates[0].content && data.candidates[0].content.parts[0]) {
       txt = data.candidates[0].content.parts[0].text;
    }

    return {
      message: { role: 'assistant', content: txt },
      rawResponse: data
    };
  }

  // --- Utility: Model Searching ---
  
  public async fetchAvailableModels(provider: Provider, apiKey: string): Promise<string[]> {
    try {
      if (provider === 'groq') {
        const res = await fetch('https://api.groq.com/openai/v1/models', { headers: { 'Authorization': `Bearer ${apiKey}` } });
        const json = await res.json();
        return json.data.map((m: any) => m.id);
      } else if (provider === 'openai') {
        const res = await fetch('https://api.openai.com/v1/models', { headers: { 'Authorization': `Bearer ${apiKey}` } });
        const json = await res.json();
        return json.data.map((m: any) => m.id);
      } else if (provider === 'anthropic') {
        // Anthropic does not have a /models endpoint, we hardcode
        return ['claude-3-5-sonnet-20240620', 'claude-3-opus-20240229', 'claude-3-haiku-20240307'];
      } else if (provider === 'gemini') {
        const res = await fetch(`https://generativelanguage.googleapis.com/v1beta/models?key=${apiKey}`);
        const json = await res.json();
        return json.models.map((m: any) => m.name.replace('models/', ''));
      }
      return [];
    } catch(e) {
      console.error(`Failed to fetch models for ${provider}`);
      return [];
    }
  }

  /**
   * Streaming chat — calls onToken(delta) as each token arrives from the server.
   * Uses fetch + ReadableStream for TRUE incremental token delivery in React Native.
   * NOTE: XHR readystatechange(LOADING) does NOT fire incrementally in RN Hermes —
   * fetch body.getReader() does. Falls back to typewriter for non-streaming blobs.
   * Supports <think>...</think> tags from Gemma 4 extended thinking.
   */
  public async streamChat(
    messages: ChatMessage[],
    onToken: (delta: string) => void,
    signal?: AbortSignal
  ): Promise<string> {
    // Determine endpoint, key, and provider
    const localConfig = await LocalServerManager.getConfig();
    let endpoint: string;
    let apiKey: string;
    let modelId: string;
    let finalMessages = messages;
    let provider: string = 'openai';

    const windowSize = localConfig.contextWindowSize ?? 2;
    let sysPrompt = localConfig.systemPrompt || 'You are Nukky, a helpful AI assistant. Be concise and helpful.';
    if (localConfig.extendedThinking) {
      sysPrompt += "\n\nYou must think step-by-step. Provide your full internal reasoning process inside <think> and </think> tags before providing your final answer.";
    }

    // Apply global memory sliding window (Context Window Size)
    const historyMsgs = messages.filter(m => m.role !== 'system');
    const inputSysMsg = messages.find(m => m.role === 'system');

    const msgsToKeep = windowSize === 0 ? 1 : (windowSize * 2) + 1;
    const windowedMsgs = historyMsgs.slice(-msgsToKeep);

    finalMessages = [
      { role: 'system', content: inputSysMsg?.content || sysPrompt },
      ...windowedMsgs,
    ];

    if (localConfig.enabled && await LocalServerManager.isRunning()) {
      // Local model
      endpoint = `http://127.0.0.1:${localConfig.port}/v1/chat/completions`;
      apiKey = 'sk-dummy';
      modelId = 'local-model';
      provider = 'local';
    } else {
      // Cloud — route to configured provider
      const routing = LoadBalancer.getRoutingConfig();
      const allocation = routing.guider;
      apiKey = LoadBalancer.getNextKey(allocation.provider);
      modelId = allocation.modelId;
      provider = allocation.provider;
      switch (allocation.provider) {
        case 'groq':
          endpoint = 'https://api.groq.com/openai/v1/chat/completions';
          break;
        case 'anthropic':
          endpoint = 'https://api.anthropic.com/v1/messages';
          break;
        case 'gemini':
          endpoint = `https://generativelanguage.googleapis.com/v1beta/models/${modelId}:streamGenerateContent?alt=sse&key=${apiKey}`;
          break;
        default:
          endpoint = 'https://api.openai.com/v1/chat/completions';
      }
    }

    const cleanKey = apiKey.trim().replace(/^Bearer\s+/i, '');

    // ── Build provider-specific request ──────────────────────────
    let headers: Record<string, string> = { 'Content-Type': 'application/json' };
    let body: string;

    if (provider === 'anthropic') {
      let systemPrompt = '';
      const anthropicMessages = finalMessages.filter(m => {
        if (m.role === 'system') { systemPrompt += m.content + '\n'; return false; }
        return true;
      }).map(m => ({
        role: m.role === 'assistant' ? 'assistant' : 'user',
        content: m.content || ''
      }));
      headers['x-api-key'] = cleanKey;
      headers['anthropic-version'] = '2023-06-01';
      body = JSON.stringify({
        model: modelId,
        max_tokens: 4096,
        system: systemPrompt.trim(),
        messages: anthropicMessages,
        stream: true,
      });
    } else if (provider === 'gemini') {
      const geminiContents = finalMessages.map(m => ({
        role: m.role === 'assistant' ? 'model' : 'user',
        parts: [{ text: m.content || '' }]
      }));
      body = JSON.stringify({
        contents: geminiContents,
        generationConfig: { temperature: localConfig.temperature ?? 0.7 }
      });
      // Gemini uses API key in URL, no Auth header needed
    } else {
      // OpenAI-compatible (local, groq, openai)
      headers['Authorization'] = `Bearer ${cleanKey}`;
      const openaiPayload: any = {
        model: modelId,
        messages: finalMessages,
        temperature: localConfig.temperature ?? 0.7,
        stream: true,
      };
      // Only enforce max_tokens for local model where user explicitly sets it
      if (provider === 'local') {
        openaiPayload.max_tokens = localConfig.maxOutputTokens || 2048;
      }
      body = JSON.stringify(openaiPayload);
    }

    // ── Typewriter simulation: emits ~250 chars/sec for blob responses ────
    const simulateTypewriter = async (text: string): Promise<string> => {
      let displayed = '';
      for (let i = 0; i < text.length; i++) {
        displayed += text[i];
        onToken(text[i]);
        await new Promise(r => setTimeout(r, 5));
      }
      return text;
    };

    // ── SSE delta extractor (provider-specific) ──────────────────
    const extractDelta = (data: string): string | null => {
      try {
        const parsed = JSON.parse(data);
        if (provider === 'anthropic') {
          return parsed.type === 'content_block_delta' ? (parsed.delta?.text ?? null) : null;
        } else if (provider === 'gemini') {
          return parsed.candidates?.[0]?.content?.parts?.[0]?.text ?? null;
        } else {
          return parsed.choices?.[0]?.delta?.content ?? null;
        }
      } catch { return null; }
    };

    // ── Main: fetch + ReadableStream (true incremental in RN Hermes) ────────
    // CRITICAL: XHR onreadystatechange(LOADING) does NOT fire incrementally
    // in React Native Hermes — it buffers the entire response and only fires
    // at readyState=4, causing the "dump at end" problem.
    // Instead, use fetch() with the reactNative textStreaming flag, which
    // exposes a true ReadableStream via response.body.getReader().
    const fetchController = new AbortController();
    const abortHandler = () => fetchController.abort();
    if (signal) signal.addEventListener('abort', abortHandler);

    let fullText = '';
    let sseBuffer = '';

    const processSSEChunk = async (chunk: string) => {
      sseBuffer += chunk;
      const lines = sseBuffer.split('\n');
      // Keep the last segment in buffer (it might be incomplete)
      sseBuffer = lines.pop() ?? '';

      for (const line of lines) {
        if (!line.startsWith('data: ')) continue;
        const data = line.slice(6).trim();
        if (data === '[DONE]') continue;
        const delta = extractDelta(data);
        if (delta !== null) {
          fullText += delta;
          onToken(delta);
          // Tiny delay to ensure UI updates aren't batched too aggressively
          await new Promise(r => setTimeout(r, 5));
        }
      }
    };

    try {
      const response = await fetch(endpoint, {
        method: 'POST',
        headers,
        body,
        signal: fetchController.signal,
        // Enable true incremental streaming in React Native Hermes
        // @ts-ignore — RN-specific option not in standard fetch types
        reactNative: { textStreaming: true },
      });

      if (!response.ok) {
        const errText = await response.text().catch(() => String(response.status));
        throw new Error(`API Error ${response.status}: ${errText}`);
      }

      // Attempt true streaming via ReadableStream
      if (response.body && typeof response.body.getReader === 'function') {
        const reader = response.body.getReader();
        const decoder = new TextDecoder();

        while (true) {
          if (signal?.aborted) {
            reader.cancel();
            throw new Error('AbortError');
          }
          const { done, value } = await reader.read();
          if (done) break;

          // value is Uint8Array — decode to string
          const chunk = typeof value === 'string' ? value : decoder.decode(value, { stream: true });
          await processSSEChunk(chunk);
        }

        // Flush any remaining buffer
        if (sseBuffer.trim()) {
          await processSSEChunk('\n');
        }

        if (fullText) {
          // --- AGGRESSIVE SMART UNWRAPPER FOR STREAMING ---
          try {
            let cleaned = fullText.trim();
            // Remove markdown code blocks if present
            if (cleaned.startsWith('```')) {
              cleaned = cleaned.replace(/^```[a-z]*\n/i, '').replace(/\n```$/i, '').trim();
            }
            
            if ((cleaned.startsWith('[') && cleaned.endsWith(']')) || (cleaned.startsWith('{') && cleaned.endsWith('}'))) {
              const parsed = JSON.parse(cleaned);
              const data = Array.isArray(parsed) ? parsed[0] : parsed;
              
              if (data) {
                const unwrapped = 
                  data.params?.response || 
                  data.params?.text || 
                  data.params?.message || 
                  data.params?.result ||
                  data.response ||
                  data.text;
                
                if (unwrapped) return unwrapped;
              }
            }
          } catch (e) {}
          return fullText;
        }
      }

      // Fallback: no ReadableStream — read entire body and simulate typewriter
      const rawText = await response.text();

      // Check if the raw text contains SSE data lines (buffered stream)
      if (rawText.includes('data: ')) {
        await processSSEChunk(rawText + '\n');
        if (fullText) return fullText;
      }

      // Non-streaming JSON blob response
      try {
        const j = JSON.parse(rawText);
        let blob =
          j.choices?.[0]?.message?.content ??
          j.candidates?.[0]?.content?.parts?.[0]?.text ??
          j.content?.[0]?.text ??
          rawText;
        
        // --- AGGRESSIVE SMART UNWRAPPER FOR BLOB ---
        try {
          let cleaned = typeof blob === 'string' ? blob.trim() : '';
          if (cleaned.startsWith('```')) {
            cleaned = cleaned.replace(/^```[a-z]*\n/i, '').replace(/\n```$/i, '').trim();
          }

          if (cleaned.startsWith('[') && cleaned.endsWith(']')) {
            const parsed = JSON.parse(cleaned);
            if (Array.isArray(parsed) && parsed.length > 0) {
              const first = parsed[0];
              const unwrapped = 
                first.params?.response || 
                first.params?.text || 
                first.params?.message || 
                first.params?.result;
              if (unwrapped) blob = unwrapped;
            }
          }
        } catch (e) {}

        return await simulateTypewriter(blob);
      } catch {
        return await simulateTypewriter(rawText);
      }
    } finally {
      if (signal) signal.removeEventListener('abort', abortHandler);
    }
  }
}

export const ModelManager = new ModelManagerService();
