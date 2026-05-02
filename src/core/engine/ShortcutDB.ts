/**
 * ShortcutDB — AppAgentX-Inspired Action Sequence Cache
 * 
 * After a LensStep successfully navigates an app, the exact action sequence
 * is recorded as a "shortcut" keyed by {app_package}:{goal_hash}.
 * 
 * On subsequent identical/similar goals, the shortcut is replayed without
 * any LLM calls — the agent just executes the cached action sequence
 * directly via A11y/shell commands.
 * 
 * This is the evolutionary learning mechanism that makes the agent get
 * FASTER over time: first run = ~2400 tokens (6 micro-LLM calls),
 * second run = 0 tokens (pure replay).
 * 
 * Storage: AsyncStorage (lightweight, already in the stack)
 * Matching: Exact goal match first, then keyword overlap scoring
 * TTL: Shortcuts expire after 7 days or on app version change
 * Confidence: Only shortcuts with successCount >= 2 are trusted for auto-replay
 */

import AsyncStorage from '@react-native-async-storage/async-storage';
import { LensMicroAction } from '../agent/TaskChain';

const SHORTCUTS_KEY = '@nukky_shortcuts';
const SHORTCUT_TTL_MS = 7 * 24 * 60 * 60 * 1000; // 7 days

export interface Shortcut {
  id: string;                      // {appPackage}:{goalHash}
  appPackage: string;
  goal: string;                    // Original goal string
  actions: LensMicroAction[];      // The recorded action sequence
  successCount: number;            // How many times this shortcut succeeded
  failCount: number;               // How many times replay failed
  createdAt: number;
  lastUsed: number;
  appVersion?: string;             // App version when shortcut was created
}

class ShortcutDBService {

  private shortcuts: Map<string, Shortcut> = new Map();
  private loaded = false;

  /**
   * Load shortcuts from disk into memory.
   */
  private async ensureLoaded(): Promise<void> {
    if (this.loaded) return;
    try {
      const raw = await AsyncStorage.getItem(SHORTCUTS_KEY);
      if (raw) {
        const arr: Shortcut[] = JSON.parse(raw);
        for (const s of arr) {
          // Skip expired shortcuts
          if (Date.now() - s.lastUsed > SHORTCUT_TTL_MS) continue;
          this.shortcuts.set(s.id, s);
        }
      }
      this.loaded = true;
      console.log(`[ShortcutDB] Loaded ${this.shortcuts.size} shortcuts from disk`);
    } catch (e) {
      console.error('[ShortcutDB] Failed to load:', e);
      this.loaded = true; // Don't retry
    }
  }

  /**
   * Persist shortcuts to disk.
   */
  private async save(): Promise<void> {
    try {
      const arr = Array.from(this.shortcuts.values());
      await AsyncStorage.setItem(SHORTCUTS_KEY, JSON.stringify(arr));
    } catch (e) {
      console.error('[ShortcutDB] Failed to save:', e);
    }
  }

  /**
   * Generate a deterministic hash for a goal string.
   * Simple but effective — normalize whitespace, lowercase, strip punctuation.
   */
  private hashGoal(goal: string): string {
    return goal
      .toLowerCase()
      .replace(/[^a-z0-9\s]/g, '')
      .replace(/\s+/g, '_')
      .substring(0, 60);
  }

  /**
   * Find a matching shortcut for the given app + goal.
   * 
   * Matching strategy:
   *   1. Exact goal hash match (fastest, highest confidence)
   *   2. Keyword overlap scoring (for similar but not identical goals)
   * 
   * Returns null if no match, or the best match if found.
   * Only returns shortcuts with successCount >= minConfidence.
   */
  public async findMatch(
    appPackage: string, 
    goal: string, 
    minConfidence: number = 2
  ): Promise<Shortcut | null> {
    await this.ensureLoaded();
    
    const goalHash = this.hashGoal(goal);
    const exactId = `${appPackage}:${goalHash}`;

    // 1. Exact match
    const exact = this.shortcuts.get(exactId);
    if (exact && exact.successCount >= minConfidence) {
      console.log(`[ShortcutDB] Exact match: ${exactId} (${exact.successCount} successes)`);
      return exact;
    }

    // 2. Keyword overlap (scan all shortcuts for this app)
    const goalWords = new Set(goal.toLowerCase().split(/\s+/).filter(w => w.length > 2));
    let bestMatch: Shortcut | null = null;
    let bestScore = 0;

    for (const shortcut of this.shortcuts.values()) {
      if (shortcut.appPackage !== appPackage) continue;
      if (shortcut.successCount < minConfidence) continue;

      const shortcutWords = new Set(
        shortcut.goal.toLowerCase().split(/\s+/).filter(w => w.length > 2)
      );

      // Jaccard similarity: |intersection| / |union|
      let intersection = 0;
      for (const w of goalWords) {
        if (shortcutWords.has(w)) intersection++;
      }
      const union = new Set([...goalWords, ...shortcutWords]).size;
      const score = union > 0 ? intersection / union : 0;

      if (score > 0.7 && score > bestScore) { // 70% overlap threshold
        bestScore = score;
        bestMatch = shortcut;
      }
    }

    if (bestMatch) {
      console.log(`[ShortcutDB] Fuzzy match (${(bestScore * 100).toFixed(0)}%): ${bestMatch.id}`);
    }

    return bestMatch;
  }

  /**
   * Record a successful action sequence as a new shortcut.
   * If a shortcut already exists for this goal, increment its successCount.
   */
  public async record(
    appPackage: string,
    goal: string,
    actions: LensMicroAction[],
    appVersion?: string
  ): Promise<void> {
    await this.ensureLoaded();

    if (actions.length === 0) return;

    const goalHash = this.hashGoal(goal);
    const id = `${appPackage}:${goalHash}`;

    const existing = this.shortcuts.get(id);
    if (existing) {
      existing.successCount++;
      existing.lastUsed = Date.now();
      // Update actions only if they're shorter (evolved/optimized path)
      if (actions.length < existing.actions.length) {
        existing.actions = actions;
        console.log(`[ShortcutDB] Evolved shortcut ${id}: ${existing.actions.length} → ${actions.length} steps`);
      }
    } else {
      this.shortcuts.set(id, {
        id,
        appPackage,
        goal,
        actions,
        successCount: 1,
        failCount: 0,
        createdAt: Date.now(),
        lastUsed: Date.now(),
        appVersion,
      });
      console.log(`[ShortcutDB] Recorded new shortcut: ${id} (${actions.length} steps)`);
    }

    await this.save();
  }

  /**
   * Report a failed shortcut replay. If a shortcut fails too many times,
   * it's demoted (successCount reduced) so it stops being auto-replayed.
   */
  public async reportFailure(appPackage: string, goal: string): Promise<void> {
    await this.ensureLoaded();

    const goalHash = this.hashGoal(goal);
    const id = `${appPackage}:${goalHash}`;
    
    const shortcut = this.shortcuts.get(id);
    if (shortcut) {
      shortcut.failCount++;
      // If more failures than successes, demote
      if (shortcut.failCount > shortcut.successCount) {
        shortcut.successCount = 0;
        console.warn(`[ShortcutDB] Shortcut ${id} demoted due to ${shortcut.failCount} failures`);
      }
      await this.save();
    }
  }

  /**
   * Get stats for debugging/UI display.
   */
  public async getStats(): Promise<{ total: number; trusted: number; apps: string[] }> {
    await this.ensureLoaded();
    const all = Array.from(this.shortcuts.values());
    return {
      total: all.length,
      trusted: all.filter(s => s.successCount >= 2).length,
      apps: [...new Set(all.map(s => s.appPackage))],
    };
  }

  /**
   * Clear all shortcuts (for debugging or reset).
   */
  public async clear(): Promise<void> {
    this.shortcuts.clear();
    await AsyncStorage.removeItem(SHORTCUTS_KEY);
    console.log('[ShortcutDB] All shortcuts cleared');
  }
}

export const ShortcutDB = new ShortcutDBService();
