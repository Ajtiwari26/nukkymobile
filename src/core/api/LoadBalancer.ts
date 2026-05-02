import AsyncStorage from '@react-native-async-storage/async-storage';

export type Provider = 'groq' | 'openai' | 'anthropic' | 'gemini';

export interface ApiKeyEntry {
  key: string;
  label: string; // e.g. "Groq Key 1"
  tokensUsed: number;
  cooldownUntil?: number; // Unix timestamp — skip this key until then
}

export interface TaskAssignment {
  provider: Provider;
  modelId: string;
}

export interface AgentRoutingConfig {
  plan: TaskAssignment;       // Advanced model — reasoning/planning ONLY
  guider: TaskAssignment;     // Cheap/fast model — step execution
  developer: TaskAssignment;
  cheatsheet: TaskAssignment;
}

const STORAGE_KEY = '@NukkyMobile_LoadBalancerConfig';

class KeyLoadBalancerService {
  private keys: Record<Provider, ApiKeyEntry[]> = {
    groq: [],
    openai: [],
    anthropic: [],
    gemini: [],
  };

  // Round-robin index per provider to spread requests evenly
  private rrIndex: Record<Provider, number> = { groq: 0, openai: 0, anthropic: 0, gemini: 0 };

  private routing: AgentRoutingConfig = {
    plan:       { provider: 'groq', modelId: 'moonshotai/kimi-k2-instruct-0905' }, // 96/100 Deep Reasoning
    guider:     { provider: 'groq', modelId: 'llama-3.1-8b-instant' },             // Fast execution
    developer:  { provider: 'groq', modelId: 'qwen/qwen3-32b' },                   // 94/100 Coding
    cheatsheet: { provider: 'groq', modelId: 'llama-3.1-8b-instant' },
  };

  /**
   * Initializes the load balancer by loading saved keys from AsyncStorage.
   */
  public async loadConfig(): Promise<void> {
    try {
      const data = await AsyncStorage.getItem(STORAGE_KEY);
      if (data) {
        const parsed = JSON.parse(data);
        if (parsed.keys) {
          // Merge saved keys but ensure new fields like tokensUsed exist
          for (const keyDef of Object.keys(parsed.keys)) {
            const provider = keyDef as Provider;
            this.keys[provider] = parsed.keys[provider].map((k: any) => ({
              ...k,
              tokensUsed: k.tokensUsed || 0
            }));
          }
        }
        if (parsed.routing) this.routing = { ...this.routing, ...parsed.routing };
      }
    } catch (e) {
      console.error('Failed to load API config from storage', e);
    }
  }

  public async saveConfig(): Promise<void> {
    try {
      const payload = { keys: this.keys, routing: this.routing };
      await AsyncStorage.setItem(STORAGE_KEY, JSON.stringify(payload));
    } catch (e) {
      console.error('Failed to save API config to storage', e);
    }
  }

  // --- Key Management ---

  public getKeys(provider: Provider): ApiKeyEntry[] {
    return this.keys[provider];
  }

  public getAllKeys() {
    return this.keys;
  }

  public async addKey(provider: Provider, key: string, label: string) {
    const cleanKey = key.trim();
    if (!this.keys[provider].find(k => k.key === cleanKey)) {
      this.keys[provider].push({ key: cleanKey, label, tokensUsed: 0 });
      await this.saveConfig();
    }
  }

  public async removeKey(provider: Provider, key: string) {
    this.keys[provider] = this.keys[provider].filter(k => k.key !== key);
    await this.saveConfig();
  }

  /**
   * Round-robin key selection with cooldown awareness.
   * Rotates through ALL keys for a provider, skipping any that are
   * currently in cooldown (recently hit a 429).
   */
  public getNextKey(provider: Provider): string {
    const list = this.keys[provider];
    if (list.length === 0) {
      throw new Error(`No API keys configured for provider: ${provider}`);
    }

    const now = Date.now();
    const total = list.length;

    // Try each key starting from current RR position
    for (let attempt = 0; attempt < total; attempt++) {
      const idx = (this.rrIndex[provider] + attempt) % total;
      const entry = list[idx];
      // Skip keys that are in cooldown
      if (entry.cooldownUntil && entry.cooldownUntil > now) {
        continue;
      }
      // Advance RR index past this one for next call
      this.rrIndex[provider] = (idx + 1) % total;
      console.log(`[LoadBalancer] Using ${provider} key #${idx + 1}/${total}: ${entry.label}`);
      return entry.key;
    }

    // All keys are in cooldown — use the one whose cooldown expires soonest
    const soonest = list.reduce((prev, curr) =>
      ((prev.cooldownUntil || 0) < (curr.cooldownUntil || 0)) ? prev : curr
    );
    console.warn(`[LoadBalancer] All ${provider} keys in cooldown. Using soonest: ${soonest.label}`);
    return soonest.key;
  }

  /**
   * Put a key into cooldown after a 429 error.
   * Default cooldown: 60 seconds.
   */
  public cooldownKey(provider: Provider, keyString: string, cooldownMs: number = 60000) {
    const entry = this.keys[provider].find(k => k.key === keyString);
    if (entry) {
      entry.cooldownUntil = Date.now() + cooldownMs;
      console.log(`[LoadBalancer] Key "${entry.label}" in cooldown for ${cooldownMs / 1000}s`);
    }
  }

  /**
   * Called by the ModelManager after a successful request to update
   * the token counters for the load balancer.
   */
  public reportUsage(provider: Provider, keyString: string, tokens: number) {
    const keyEntry = this.keys[provider].find(k => k.key === keyString);
    if (keyEntry) {
      keyEntry.tokensUsed += tokens;
      console.log(`[LoadBalancer] ${provider} key ${keyEntry.label} used ${tokens} tokens. Total: ${keyEntry.tokensUsed}`);
      // Save it asynchronously without blocking
      this.saveConfig().catch(() => {});
    }
  }

  // --- Routing Management ---

  public getRoutingConfig(): AgentRoutingConfig {
    return this.routing;
  }

  public async setTaskAssignment(task: keyof AgentRoutingConfig, provider: Provider, modelId: string) {
    this.routing[task] = { provider, modelId };
    await this.saveConfig();
  }
}

export const LoadBalancer = new KeyLoadBalancerService();
