/**
 * LensPlanner — In-App Intent Decomposition + Blueprint Resolution
 * 
 * Mirrors the top-level TaskDecomposer → CommandResolver pattern:
 * 
 *   1. LensDecomposer (1 LLM call, ~300 tokens):
 *      Takes the goal ("Send 'hi' to contact Ravi Shukla") and produces
 *      abstract intent steps: ["search_contact", "select_contact", "type_message", "send_message"]
 * 
 *   2. LensResolver (0 LLM calls):
 *      Takes each intent step and resolves it to a concrete A11y action
 *      by matching against the app blueprint's UI elements.
 *      "search_contact" + blueprint → findAndTap("Search") + findAndType("Search", "Ravi Shukla")
 * 
 * Total LLM cost: ~300 tokens (ONE call). Execution: ZERO tokens.
 */

import { ChatMessage, ModelManager } from '../api/ModelManager';
import { AppBlueprintDB, AppBlueprint, UIElement, AppScreen } from '../engine/AppBlueprintDB';
import { RuntimeBlueprint, ScannedScreen, LiveElement } from '../engine/BlueprintScanner';

// ═══════════════════════════════════════════
//  Types
// ═══════════════════════════════════════════

/** Raw intent step from LLM decomposition */
export interface LensIntent {
  intent: string;          // "search_contact", "select_contact", "type_message", "send_message"
  target?: string;         // What to look for: "Ravi Shukla", "hi"
  description?: string;    // LLM's description of what this step does
}

/** Resolved concrete A11y action (ready for execution) */
export interface LensMicroTask {
  action: 'findAndTap' | 'findAndType' | 'scroll' | 'globalAction';
  target: string;          // UI element label/text to find
  text?: string;           // Text to type (for findAndType)
  fromIntent: string;      // Which intent this was resolved from (for debugging)
  settleMs: number;        // How long to wait after this action (UI transition time)
}

/** The full cheat sheet: planned route through the app */
export interface LensRoute {
  tasks: LensMicroTask[];
  totalTokens: number;     // Tokens consumed by the planning call
  planMethod: 'blueprint' | 'llm_direct';  // How the route was created
}

// ═══════════════════════════════════════════
//  LensPlanner
// ═══════════════════════════════════════════

class LensPlannerService {

  /**
   * Plan a navigation route through an app to achieve a goal.
   * 
   * Strategy:
   *   1. Try structured blueprint (runtime/static) → decompose + resolve
   *   2. Try text context from getContextForApp() → LLM direct plan
   *   3. No blueprint at all → LLM direct plan with generic prompt
   * 
   * All paths use exactly 1 LLM call, then 0 LLM for execution.
   */
  public async plan(goal: string, appPackage: string): Promise<LensRoute | null> {
    // ── Try structured blueprint first ──
    const bpContext = this.getBlueprintElements(appPackage);
    if (bpContext) {
      console.log(`[LensPlanner] Structured blueprint found for ${appPackage} (${bpContext.elements.length} elements)`);
      const { intents, tokens } = await this.decompose(goal, bpContext.elementSummary);
      if (intents && intents.length > 0) {
        console.log(`[LensPlanner] Decomposed into ${intents.length} intents: ${intents.map(i => i.intent).join(' → ')} (${tokens} tokens)`);
        const tasks = this.resolve(intents, bpContext.elements, goal);
        console.log(`[LensPlanner] Resolved into ${tasks.length} micro-tasks`);
        return { tasks, totalTokens: tokens, planMethod: 'blueprint' };
      }
    }

    // ── Fallback: text context from getContextForApp() ──
    const textContext = AppBlueprintDB.getContextForApp(appPackage);
    if (textContext) {
      console.log(`[LensPlanner] Using text blueprint context for ${appPackage} (${textContext.length} chars)`);
      return this.planDirect(goal, textContext);
    }

    // ── No blueprint at all → still try a direct plan with generic knowledge ──
    console.log(`[LensPlanner] No blueprint for ${appPackage}, using generic direct plan`);
    return this.planDirect(goal, null);
  }

  // ═══════════════════════════════════════════
  //  DIRECT PLAN (1 LLM call → concrete actions)
  //  Used when structured elements aren't available
  // ═══════════════════════════════════════════

  /**
   * Single LLM call that outputs concrete A11y actions directly.
   * Works with or without text blueprint context.
   * The LLM uses its general knowledge of the app + any context provided.
   */
  private async planDirect(goal: string, textContext: string | null): Promise<LensRoute | null> {
    // Build a compact context hint (capped to ~600 chars)
    let contextHint = '';
    if (textContext) {
      contextHint = textContext.length > 600
        ? textContext.substring(0, 600) + '\n...'
        : textContext;
    }

    const messages: ChatMessage[] = [
      {
        role: 'system',
        content: `Plan the exact navigation steps to accomplish a goal inside an Android app.
${contextHint ? `\nAPP KNOWLEDGE:\n${contextHint}\n` : ''}
Output a JSON array of actions. Each action is one of:
- {"action":"findAndTap","target":"visible text/label to tap"}
- {"action":"findAndType","target":"field label","text":"text to type"}
- {"action":"scroll","target":"down"}
- {"action":"globalAction","target":"GLOBAL_ACTION_BACK"}

Use EXACT UI element labels users would see (e.g. "Search", "Type a message", "Send").
Reply with ONLY a JSON array. No markdown, no explanation.

EXAMPLE — Goal: "Send 'hello' to contact John" in WhatsApp:
[
  {"action":"findAndTap","target":"Search"},
  {"action":"findAndType","target":"Search","text":"John"},
  {"action":"findAndTap","target":"John"},
  {"action":"findAndTap","target":"Type a message"},
  {"action":"findAndType","target":"Type a message","text":"hello"},
  {"action":"findAndTap","target":"Send"}
]`
      },
      {
        role: 'user',
        content: goal
      }
    ];

    try {
      const response = await ModelManager.executeTask(messages, undefined, 'execute');
      const tokensUsed = response.rawResponse?.usage?.total_tokens || 400;
      const rawContent = response.message.content || '[]';

      const jsonMatch = rawContent.match(/\[[\s\S]*\]/);
      if (!jsonMatch) {
        console.warn('[LensPlanner] Direct plan: no JSON array in response');
        return null;
      }

      let parsed: any[];
      try {
        parsed = JSON.parse(jsonMatch[0]);
      } catch {
        const objects = jsonMatch[0].match(/\{[^{}]*\}/g);
        if (objects && objects.length > 0) {
          parsed = JSON.parse(`[${objects.join(',')}]`);
        } else {
          return null;
        }
      }

      // Convert to LensMicroTask format
      const tasks: LensMicroTask[] = parsed
        .filter(p => p.action && p.target)
        .map(p => ({
          action: p.action as LensMicroTask['action'],
          target: p.target,
          text: p.text,
          fromIntent: `direct:${p.action}`,
          settleMs: p.action === 'findAndType' ? 500 : 800,
        }));

      if (tasks.length === 0) return null;

      console.log(`[LensPlanner] Direct plan: ${tasks.length} micro-tasks (${tokensUsed} tokens)`);
      return { tasks, totalTokens: tokensUsed, planMethod: 'llm_direct' };

    } catch (e: any) {
      console.error('[LensPlanner] Direct plan LLM call failed:', e.message);
      return null;
    }
  }

  // ═══════════════════════════════════════════
  //  PHASE 1: Decompose (1 LLM call)
  // ═══════════════════════════════════════════

  /**
   * One LLM call to decompose the in-app goal into abstract intent steps.
   * The prompt is TINY — just the goal + a compact list of available UI elements.
   */
  private async decompose(
    goal: string,
    elementSummary: string
  ): Promise<{ intents: LensIntent[]; tokens: number }> {

    const messages: ChatMessage[] = [
      {
        role: 'system',
        content: `Break the user's in-app goal into sequential navigation steps.

AVAILABLE UI ELEMENTS ON THIS APP:
${elementSummary}

For each step, specify:
- "intent": what needs to happen (e.g. "tap_search", "type_contact_name", "select_contact", "type_message", "tap_send")
- "target": the specific data for this step (e.g. the contact name, the message text)

Reply with ONLY a JSON array. No markdown, no explanation.

EXAMPLE — Goal: "Send 'hello' to contact John"
[
  {"intent":"tap_search","target":"Search"},
  {"intent":"type_search","target":"John"},
  {"intent":"select_contact","target":"John"},
  {"intent":"tap_message_input","target":"Type a message"},
  {"intent":"type_message","target":"hello"},
  {"intent":"tap_send","target":"Send"}
]`
      },
      {
        role: 'user',
        content: goal
      }
    ];

    try {
      const response = await ModelManager.executeTask(messages, undefined, 'execute');
      const tokensUsed = response.rawResponse?.usage?.total_tokens || 300;
      const rawContent = response.message.content || '[]';

      // Parse JSON from response
      const jsonMatch = rawContent.match(/\[[\s\S]*\]/);
      if (!jsonMatch) {
        console.warn('[LensPlanner] No JSON array in LLM response:', rawContent.substring(0, 200));
        return { intents: [], tokens: tokensUsed };
      }

      let parsed: LensIntent[];
      try {
        parsed = JSON.parse(jsonMatch[0]);
      } catch {
        // Try to extract individual objects
        const objects = jsonMatch[0].match(/\{[^{}]*\}/g);
        if (objects && objects.length > 0) {
          parsed = JSON.parse(`[${objects.join(',')}]`);
        } else {
          return { intents: [], tokens: tokensUsed };
        }
      }

      // Normalize
      for (const step of parsed) {
        if (!step.intent) step.intent = 'unknown';
        if (!step.target) step.target = '';
      }

      return { intents: parsed, tokens: tokensUsed };

    } catch (e: any) {
      console.error('[LensPlanner] Decompose LLM call failed:', e.message);
      return { intents: [], tokens: 0 };
    }
  }

  // ═══════════════════════════════════════════
  //  PHASE 2: Resolve (0 LLM calls)
  // ═══════════════════════════════════════════

  /**
   * Map each intent step to concrete A11y actions using the blueprint.
   * Pure string matching + heuristics — zero LLM tokens.
   */
  private resolve(
    intents: LensIntent[],
    elements: BlueprintElement[],
    goal: string
  ): LensMicroTask[] {
    const tasks: LensMicroTask[] = [];

    for (const intent of intents) {
      const intentLower = intent.intent.toLowerCase();
      const targetValue = intent.target || '';

      // ── Pattern: tap/click/select something ──
      if (intentLower.includes('tap') || intentLower.includes('click') || intentLower.includes('select') || intentLower.includes('press')) {
        const matchLabel = this.findBestMatch(targetValue, elements);
        tasks.push({
          action: 'findAndTap',
          target: matchLabel || targetValue,
          fromIntent: intent.intent,
          settleMs: 800,
        });
      }
      // ── Pattern: type/input/write something ──
      else if (intentLower.includes('type') || intentLower.includes('input') || intentLower.includes('write') || intentLower.includes('enter')) {
        const lastTask = tasks[tasks.length - 1];
        const needsTapFirst = !lastTask || lastTask.action !== 'findAndTap';

        if (needsTapFirst) {
          const inputField = this.findInputField(targetValue, elements);
          if (inputField) {
            tasks.push({
              action: 'findAndTap',
              target: inputField,
              fromIntent: `${intent.intent}_focus`,
              settleMs: 500,
            });
          }
        }

        tasks.push({
          action: 'findAndType',
          target: lastTask?.target || targetValue,
          text: targetValue,
          fromIntent: intent.intent,
          settleMs: 500,
        });
      }
      // ── Pattern: scroll ──
      else if (intentLower.includes('scroll')) {
        tasks.push({
          action: 'scroll',
          target: targetValue || 'down',
          fromIntent: intent.intent,
          settleMs: 800,
        });
      }
      // ── Pattern: back/navigate back ──
      else if (intentLower.includes('back') || intentLower.includes('return')) {
        tasks.push({
          action: 'globalAction',
          target: 'GLOBAL_ACTION_BACK',
          fromIntent: intent.intent,
          settleMs: 600,
        });
      }
      // ── Fallback: treat as a tap on the target text ──
      else {
        const matchLabel = this.findBestMatch(targetValue, elements);
        tasks.push({
          action: 'findAndTap',
          target: matchLabel || targetValue,
          fromIntent: intent.intent,
          settleMs: 800,
        });
      }
    }

    return tasks;
  }

  // ═══════════════════════════════════════════
  //  Blueprint Element Extraction
  // ═══════════════════════════════════════════

  /** Extract structured elements from runtime or static blueprints */
  private getBlueprintElements(appPackage: string): {
    elements: BlueprintElement[];
    elementSummary: string;
  } | null {
    const elements: BlueprintElement[] = [];
    let summary = '';

    // ── PRIORITY 1: Runtime blueprint (real bounds, confirmed) ──
    const runtime = AppBlueprintDB.getRuntimeBlueprint(appPackage);
    if (runtime && runtime.screens.length > 0) {
      for (const screen of runtime.screens) {
        for (const el of screen.elements) {
          if (el.isClickable || el.isCheckable || el.type.includes('EditText')) {
            elements.push({
              label: el.label,
              id: el.id,
              type: el.type,
              clickable: el.isClickable,
              editable: el.type.includes('EditText'),
              screen: screen.activityPackage,
            });
          }
        }
      }
      summary = elements
        .map(e => `${e.type}: "${e.label}"${e.editable ? ' [input]' : ''}`)
        .join('\n');
    }

    // ── PRIORITY 2: Static blueprint ──
    if (elements.length === 0) {
      const bp = AppBlueprintDB.getBlueprint(appPackage);
      if (!bp) return null;

      for (const screen of bp.screens) {
        for (const el of screen.elements) {
          if (el.clickable || el.type.includes('EditText')) {
            elements.push({
              label: el.text,
              id: el.id,
              type: el.type,
              clickable: el.clickable,
              editable: el.type.includes('EditText'),
              screen: screen.activityName,
            });
          }
        }
      }

      if (bp.ui_dictionary) {
        for (const [layout, layoutElements] of Object.entries(bp.ui_dictionary)) {
          for (const el of (layoutElements as any[])) {
            elements.push({
              label: el.text || '',
              id: el.id || '',
              type: el.type || 'View',
              clickable: true,
              editable: (el.type || '').includes('EditText'),
              screen: layout,
            });
          }
        }
      }

      summary = elements
        .filter(e => e.label.length > 0)
        .map(e => `${e.type}: "${e.label}"${e.editable ? ' [input]' : ''}`)
        .join('\n');
    }

    if (elements.length === 0) return null;

    // Cap summary to ~800 chars to keep the LLM prompt small
    if (summary.length > 800) {
      summary = summary.substring(0, 800) + '\n... (more elements available)';
    }

    return { elements, elementSummary: summary };
  }

  // ═══════════════════════════════════════════
  //  Element Matching (Zero LLM)
  // ═══════════════════════════════════════════

  /**
   * Find the best matching element label from the blueprint.
   * Uses fuzzy substring matching — no LLM needed.
   */
  private findBestMatch(target: string, elements: BlueprintElement[]): string | null {
    if (!target) return null;
    const targetLower = target.toLowerCase();

    // Exact match first
    const exact = elements.find(e => e.label.toLowerCase() === targetLower);
    if (exact) return exact.label;

    // Substring match (target appears in element label or vice versa)
    const substring = elements.find(e => {
      const labelLower = e.label.toLowerCase();
      return labelLower.includes(targetLower) || targetLower.includes(labelLower);
    });
    if (substring) return substring.label;

    // Word overlap match
    const targetWords = targetLower.split(/\s+/);
    let bestScore = 0;
    let bestLabel: string | null = null;

    for (const el of elements) {
      if (!el.label) continue;
      const elWords = el.label.toLowerCase().split(/\s+/);
      const overlap = targetWords.filter(w => elWords.some(ew => ew.includes(w) || w.includes(ew))).length;
      const score = overlap / Math.max(targetWords.length, 1);
      if (score > bestScore && score >= 0.5) {
        bestScore = score;
        bestLabel = el.label;
      }
    }

    return bestLabel;
  }

  /**
   * Find an input field (EditText) from the blueprint that relates to a target.
   */
  private findInputField(target: string, elements: BlueprintElement[]): string | null {
    const editTexts = elements.filter(e => e.editable);
    if (editTexts.length === 0) return null;

    // If only one input field, use it
    if (editTexts.length === 1) return editTexts[0].label;

    // Try to match by label
    const match = this.findBestMatch(target, editTexts);
    if (match) return match;

    // Return first input field as fallback
    return editTexts[0].label;
  }
}

/** Flat element for matching */
interface BlueprintElement {
  label: string;
  id: string;
  type: string;
  clickable: boolean;
  editable: boolean;
  screen: string;
}

export const LensPlanner = new LensPlannerService();
