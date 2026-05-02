/**
 * CategoryRouter — Zero-LLM Semantic Pre-Classification
 * 
 * Classifies user prompts into categories using keyword matching.
 * Returns only the relevant 3-5 intents from IntentCatalog instead of all 80+.
 * This dramatically reduces the LLM prompt size for intent selection.
 * 
 * Flow:
 *   User: "send hello to john on whatsapp"
 *   → Keywords matched: "send" (messaging), "whatsapp" (messaging)
 *   → Category: "messaging"
 *   → Returns only 4 WhatsApp/Telegram messaging intents
 *   → Micro LLM call picks the right one from 4 options (~100 tokens)
 * 
 * At boot, DeviceDNA feeds all installed apps into APP_KEYWORDS,
 * so any installed app (music, gallery, etc.) gets automatic routing.
 */

import { IntentCatalog, IntentTemplate } from './IntentCatalog';

// ═══════════════════════════════════════════
//  Category Keyword Map
// ═══════════════════════════════════════════

const CATEGORY_KEYWORDS: Record<string, string[]> = {
  'messaging': [
    'whatsapp', 'wa', 'telegram', 'tg', 'message', 'send', 'chat',
    'sms', 'text', 'gmail', 'email', 'mail', 'reply',
  ],
  'social': [
    'instagram', 'ig', 'insta', 'twitter', 'x', 'tweet', 'post',
    'facebook', 'fb', 'linkedin', 'reddit', 'profile', 'story',
    'reel', 'bio', 'follow', 'like',
  ],
  'media': [
    'youtube', 'yt', 'spotify', 'music', 'video', 'play', 'song',
    'watch', 'stream', 'netflix', 'podcast', 'album', 'playlist',
  ],
  'navigation': [
    'maps', 'directions', 'navigate', 'location', 'near', 'nearby',
    'restaurant', 'route', 'drive', 'walk', 'distance',
  ],
  'settings': [
    'settings', 'setting', 'wifi', 'bluetooth', 'display', 'sound',
    'battery', 'storage', 'notification', 'brightness', 'volume',
    'dark mode', 'night light', 'airplane', 'hotspot', 'vpn',
    'nfc', 'cast', 'developer', 'about phone', 'date', 'time',
    'security', 'privacy', 'accessibility', 'keyboard', 'password',
    'default apps', 'refresh rate',
  ],
  'system': [
    'call', 'dial', 'phone', 'ring', 'contact', 'camera', 'photo',
    'gallery', 'browse', 'website', 'url', 'install', 'play store',
    'share', 'screenshot',
  ],
  'apps': [
    'uninstall', 'remove', 'force stop', 'clear cache', 'disable',
    'enable', 'app info', 'permissions', 'bloatware',
  ],
};

// ═══════════════════════════════════════════
//  Seed App Keywords (hardcoded for abbreviations like "wa", "yt", "ig")
//  DeviceDNA extends this at boot with ALL installed apps.
// ═══════════════════════════════════════════

const SEED_APP_KEYWORDS: Record<string, string> = {
  'whatsapp': 'com.whatsapp',
  'wa': 'com.whatsapp',
  'telegram': 'org.telegram.messenger',
  'tg': 'org.telegram.messenger',
  'instagram': 'com.instagram.android',
  'ig': 'com.instagram.android',
  'insta': 'com.instagram.android',
  'youtube': 'com.google.android.youtube',
  'yt': 'com.google.android.youtube',
  'spotify': 'com.spotify.music',
  'twitter': 'com.twitter.android',
  'x': 'com.twitter.android',
  'linkedin': 'com.linkedin.android',
  'reddit': 'com.reddit.frontpage',
  'gmail': 'com.google.android.gm',
  'chrome': 'com.android.chrome',
  'maps': 'com.google.android.apps.maps',
  'google maps': 'com.google.android.apps.maps',
};

// ═══════════════════════════════════════════
//  Route Result
// ═══════════════════════════════════════════

export interface RouteResult {
  category: string;
  intents: IntentTemplate[];
  detectedApp?: string;      // Specific app package if detected
  confidence: number;        // 0-1, based on keyword match density
}

// ═══════════════════════════════════════════
//  CategoryRouter Service
// ═══════════════════════════════════════════

class CategoryRouterService {

  // Live app keywords — starts with seeds, extended by DeviceDNA at boot
  private appKeywords: Record<string, string> = { ...SEED_APP_KEYWORDS };

  /**
   * Ingest installed apps from DeviceDNA into the keyword map.
   * Called once at boot after DeviceDNA.scanApps() completes.
   * 
   * Two-pass priority system:
   *   PASS 1: Exact matches — app named "Music" claims "music", app named "Camera" claims "camera"
   *   PASS 2: Fragments — "YouTube Music" adds "youtube music" (full) but doesn't steal "music"
   * 
   * This ensures: "music" → the app literally named Music (com.app.bbkmusic)
   *               "youtube music" → YouTube Music (com.google.android.apps.youtube.music)
   */
  public ingestFromDNA(appData: any): void {
    if (!appData) return;

    let injected = 0;
    const allApps: Array<{ pkg: string; label: string; isDefault: boolean; role?: string }> = [];

    // Collect all apps into a unified list
    if (appData.defaults) {
      for (const [role, info] of Object.entries(appData.defaults) as [string, any][]) {
        if (info?.pkg) {
          allApps.push({ pkg: info.pkg, label: info.label || role, isDefault: true, role });
        }
      }
    }
    if (appData.user && Array.isArray(appData.user)) {
      for (const app of appData.user) {
        if (app.pkg && app.label) {
          allApps.push({ pkg: app.pkg, label: app.label, isDefault: false });
        }
      }
    }

    // ─── PASS 1: Default roles + Exact single-word labels ───
    // These get highest priority. "Music" app owns "music", "Camera" owns "camera"
    for (const app of allApps) {
      // Default role keywords (browser, camera, gallery, dialer, sms, etc.)
      if (app.isDefault && app.role) {
        if (!this.appKeywords[app.role]) {
          this.appKeywords[app.role] = app.pkg;
          injected++;
        }
      }

      // Exact single-word labels: app named "Music" → "music"
      const labelLower = app.label.toLowerCase().trim();
      const words = labelLower.split(/\s+/);
      if (words.length === 1 && labelLower.length >= 3) {
        // Single-word app name = exact keyword claim (highest priority)
        this.appKeywords[labelLower] = app.pkg; // Force-set, even if seed exists
        injected++;
      }
    }

    // ─── PASS 2: Multi-word labels + fragments (don't override Pass 1) ───
    for (const app of allApps) {
      const labelLower = app.label.toLowerCase().trim();
      const words = labelLower.split(/\s+/);
      
      if (words.length <= 1) continue; // Already handled in Pass 1

      // Full multi-word label: "YouTube Music" → "youtube music"
      if (!this.appKeywords[labelLower]) {
        this.appKeywords[labelLower] = app.pkg;
        injected++;
      }

      // Fragment: last word of multi-word label — ONLY if not already claimed
      // "YouTube Music" → try "music" but don't overwrite if "Music" app already claimed it
      const lastWord = words[words.length - 1];
      if (lastWord.length >= 4 && !this.appKeywords[lastWord]) {
        this.appKeywords[lastWord] = app.pkg;
        injected++;
      }
    }

    console.log(`[CategoryRouter] Ingested ${injected} app keywords from DeviceDNA. ` +
      `Total keywords: ${Object.keys(this.appKeywords).length}`);
    
    // Debug: Show key mappings for common words
    const debugKeys = ['music', 'camera', 'gallery', 'browser', 'phone', 'youtube music', 'spotify'];
    const mappings = debugKeys
      .filter(k => this.appKeywords[k])
      .map(k => `${k}→${this.appKeywords[k]}`)
      .join(', ');
    console.log(`[CategoryRouter] Key mappings: ${mappings}`);
  }

  /**
   * Classify user prompt into a category and return matching intents.
   * Zero LLM — pure keyword matching.
   * 
   * @returns RouteResult with category + filtered intents, or null if no match
   */
  public route(userPrompt: string): RouteResult | null {
    const lower = userPrompt.toLowerCase();
    const words = lower.split(/\s+/);

    // 1. Score each category
    let bestCategory = '';
    let bestScore = 0;
    const scores: Record<string, number> = {};

    for (const [category, keywords] of Object.entries(CATEGORY_KEYWORDS)) {
      let score = 0;
      for (const kw of keywords) {
        if (lower.includes(kw)) score++;
      }
      scores[category] = score;
      if (score > bestScore) {
        bestScore = score;
        bestCategory = category;
      }
    }

    if (bestScore === 0) return null;

    // 2. Detect specific app (using live keyword map that includes DeviceDNA apps)
    let detectedApp: string | undefined;
    for (const word of words) {
      if (this.appKeywords[word]) {
        detectedApp = this.appKeywords[word];
        break;
      }
    }
    // Also check multi-word app names
    for (const [appName, pkg] of Object.entries(this.appKeywords)) {
      if (appName.includes(' ') && lower.includes(appName)) {
        detectedApp = pkg;
        break;
      }
    }

    // 3. Get intents from catalog
    let intents = IntentCatalog.getByCategory(bestCategory);

    // 4. If we detected a specific app, prioritize its intents
    if (detectedApp) {
      const appIntents = intents.filter(i => i.appPackage === detectedApp);
      const otherIntents = intents.filter(i => i.appPackage !== detectedApp);
      intents = [...appIntents, ...otherIntents.slice(0, 2)];
    }

    // 5. Cap at reasonable size for micro-LLM call
    intents = intents.slice(0, 8);

    const confidence = Math.min(bestScore / 3, 1.0);

    console.log(`[CategoryRouter] "${userPrompt.substring(0, 50)}" → ${bestCategory} ` +
      `(score=${bestScore}, app=${detectedApp || 'none'}, intents=${intents.length})`);

    return {
      category: bestCategory,
      intents,
      detectedApp,
      confidence,
    };
  }

  /**
   * Quick check: does this prompt look like it needs an intent at all?
   */
  public isActionable(userPrompt: string): boolean {
    const lower = userPrompt.toLowerCase();
    for (const keywords of Object.values(CATEGORY_KEYWORDS)) {
      for (const kw of keywords) {
        if (lower.includes(kw)) return true;
      }
    }
    return false;
  }

  /**
   * Get the resolved app package for a keyword. Used by CommandResolver.
   */
  public getAppPackage(keyword: string): string | undefined {
    return this.appKeywords[keyword.toLowerCase()];
  }
}

export const CategoryRouter = new CategoryRouterService();
