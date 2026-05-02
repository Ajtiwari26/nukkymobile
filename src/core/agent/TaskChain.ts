/**
 * TaskChain — Pointer-Based Execution Chain
 * 
 * The linked-list data structure that drives the v3 agent architecture.
 * Each step is a node with a `next` pointer. The ExecutionLoop traverses
 * the chain, executing each step directly (zero LLM), until next === null.
 * 
 * Step types:
 *   DirectStep  → shell/tile commands with known exact syntax (0 LLM tokens)
 *   DynamicStep → A11y UI interactions (findAndTap, findAndType) (0 LLM tokens)
 *   ChatStep    → LLM-powered free-form response (only step using tokens)
 *   LensStep    → JIT observe→decide→act micro-loop for in-app navigation
 */

import AsyncStorage from '@react-native-async-storage/async-storage';

// ═══════════════════════════════════════════
//  Step Types
// ═══════════════════════════════════════════

export interface DirectStep {
  type: 'direct';
  id: number;
  tool: 'shell' | 'tile' | 'native';
  command: string;
  method?: string;         // Native module method name
  timeoutMs: number;
  verify: string;         // "app_check: com.whatsapp" | "file_check: /sdcard/..." | "none"
  status: 'pending' | 'running' | 'done' | 'failed';
  result: string | null;
  next: number | null;
}

export interface DynamicStep {
  type: 'dynamic';
  id: number;
  tool: 'a11y';
  action: 'findAndTap' | 'findAndType' | 'readScreen' | 'scroll' | 'globalAction';
  target: string;          // Text/label to find on screen
  inputText?: string;      // Text to type (for findAndType)
  verify: string;
  status: 'pending' | 'running' | 'done' | 'failed';
  result: string | null;
  next: number | null;
}

export interface ChatStep {
  type: 'chat';
  id: number;
  message: string;         // The user's original message for free-form chat
  status: 'pending' | 'running' | 'done' | 'failed';
  result: string | null;
  next: null;              // Chat is always terminal
}

/**
 * LensStep — JIT observe→decide→act micro-loop for in-app navigation.
 * 
 * Instead of pre-planning individual UI clicks (which fail on dynamic UIs),
 * a LensStep encapsulates the GOAL and lets the ExecutionLoop run a tight
 * observe→decide→act loop at runtime, calling the LLM once per micro-step
 * with a compressed screen state (~400 tokens per call).
 * 
 * The loop is self-contained inside this single chain node — no pointer
 * surgery needed. The chain structure remains untouched.
 */
export interface LensStep {
  type: 'lens';
  id: number;
  goal: string;                    // "Send 'Hello' to contact John"
  appPackage: string;              // "com.whatsapp"
  openAppFirst?: boolean;          // If true, open the app via monkey before starting LensStep
  maxMicroSteps: number;           // Hard ceiling (default: 12)
  microStepsTaken: number;         // Counter
  tokensBudget: number;            // Max tokens for this lens (default: 6000)
  tokensUsed: number;              // Running total
  actionLog: LensMicroAction[];    // Recorded actions for shortcut learning
  verify: string;
  status: 'pending' | 'running' | 'done' | 'failed';
  result: string | null;
  next: number | null;
}

/**
 * A single micro-action recorded during a LensStep execution.
 * Used for ShortcutDB learning — after a successful LensStep,
 * the action log is cached for zero-LLM replay on identical tasks.
 */
export interface LensMicroAction {
  action: 'findAndTap' | 'findAndType' | 'scroll' | 'globalAction' | 'shell';
  target: string;
  inputText?: string;
  screenContext: string;           // Abbreviated compressed screen state (for shortcut matching)
  timestamp: number;
}

/**
 * IntentUIStep — Intent deep link + post-launch A11y actions.
 * 
 * The hybrid Tier 3 execution path: a deep link gets us 90% there
 * (opens the right app screen), then 1-3 A11y clicks finish the job.
 * Zero additional LLM calls — the A11y steps are pre-defined templates.
 */
export interface IntentUIStep {
  type: 'intent_ui';
  id: number;
  command: string;               // Shell intent command (am start -d "whatsapp://...")
  appPackage: string;            // Target app package
  a11ySteps: IntentA11yAction[]; // Post-launch A11y actions (1-3 steps)
  verify: string;
  status: 'pending' | 'running' | 'done' | 'failed';
  result: string | null;
  next: number | null;
}

/** A single pre-defined A11y action for IntentUIStep post-launch execution */
export interface IntentA11yAction {
  action: 'findAndTap' | 'findAndType' | 'scroll';
  target: string;
  text?: string;
}

export type TaskStep = DirectStep | DynamicStep | ChatStep | LensStep | IntentUIStep;

// ═══════════════════════════════════════════
//  The Chain
// ═══════════════════════════════════════════

export interface TaskChain {
  id: string;
  goal: string;            // User's original request
  head: number;            // Current step pointer
  steps: TaskStep[];
  createdAt: number;
  completedAt: number | null;
  finalResponse: string | null;
  tokensUsed: number;      // Total LLM tokens consumed across all steps
}

// ═══════════════════════════════════════════
//  ContentBlock (Shared UI type, replaces GuiderAgent export)
// ═══════════════════════════════════════════

export interface ContentBlock {
  type: 'text' | 'think' | 'image' | 'video' | 'link' | 'file';
  value?: string;
  path?: string;
  url?: string;
  label?: string;
  name?: string;
  caption?: string;
}

// ═══════════════════════════════════════════
//  Storage CRUD
// ═══════════════════════════════════════════

const CHAIN_STORAGE_KEY = '@nukky_task_chain';

export class TaskChainStorage {
  /**
   * Save the current chain to disk.
   * Called after every step execution to persist state.
   */
  static async save(chain: TaskChain): Promise<void> {
    try {
      await AsyncStorage.setItem(CHAIN_STORAGE_KEY, JSON.stringify(chain));
    } catch (e) {
      console.error('[TaskChain] Failed to save chain:', e);
    }
  }

  /**
   * Load the current chain from disk.
   * Used by ExecutionLoop to resume after crash/restart.
   */
  static async load(): Promise<TaskChain | null> {
    try {
      const raw = await AsyncStorage.getItem(CHAIN_STORAGE_KEY);
      if (!raw) return null;
      return JSON.parse(raw);
    } catch (e) {
      console.error('[TaskChain] Failed to load chain:', e);
      return null;
    }
  }

  /**
   * Clear the chain (after task completion or abort).
   */
  static async clear(): Promise<void> {
    try {
      await AsyncStorage.removeItem(CHAIN_STORAGE_KEY);
    } catch (e) {
      console.error('[TaskChain] Failed to clear chain:', e);
    }
  }

  /**
   * Create a new chain from decomposed steps.
   */
  static create(goal: string, steps: TaskStep[]): TaskChain {
    return {
      id: `task_${Date.now()}`,
      goal,
      head: 0,
      steps,
      createdAt: Date.now(),
      completedAt: null,
      finalResponse: null,
      tokensUsed: 0,
    };
  }

  /**
   * Get the current step (the one the head pointer points to).
   */
  static getCurrentStep(chain: TaskChain): TaskStep | null {
    if (chain.head < 0 || chain.head >= chain.steps.length) return null;
    return chain.steps[chain.head];
  }

  /**
   * Advance the head pointer to the next step.
   * Returns false if we've reached the end (next === null).
   */
  static advanceHead(chain: TaskChain): boolean {
    const current = chain.steps[chain.head];
    if (!current || current.next === null) {
      return false; // End of chain
    }
    chain.head = current.next;
    return true;
  }

  /**
   * Get a 1-line summary of a step result (for passing minimal context).
   */
  static getStepSummary(step: TaskStep): string {
    if (step.status === 'done') {
      return `✅ ${step.result || 'Completed'}`;
    } else if (step.status === 'failed') {
      return `❌ ${step.result || 'Failed'}`;
    }
    return '⏳ Pending';
  }

  /**
   * Get all completed step summaries (for the Synthesizer).
   */
  static getAllResults(chain: TaskChain): string[] {
    return chain.steps
      .filter(s => s.status === 'done' || s.status === 'failed')
      .map((s, i) => `Step ${i + 1}: ${TaskChainStorage.getStepSummary(s)}`);
  }
}
