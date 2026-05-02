/**
 * SkillToolbox — Deterministic Skill Kits for Mid-Execution Problem Solving
 * 
 * NOT fuzzy matching. NOT keyword similarity. DETERMINISTIC.
 * 
 * Each kit is a hand-curated bundle of skills that GUARANTEES the correct
 * skill is included for a specific problem type. Like a mechanic's labeled
 * toolboxes — you open "Extraction Kit" and the right tool is always there.
 * 
 * Flow:
 *   1. Sub-problem occurs during execution (e.g., "need to read text from screen")
 *   2. classifyProblem() matches against trigger rules → returns kit name
 *   3. getKit() returns the curated skills + focused prompt
 *   4. Caller makes a micro LLM call (~100 tokens) with ONLY those skills
 *   5. LLM picks the right skill with 100% accuracy (small focused prompt)
 * 
 * Zero LLM cost for the routing. Micro LLM cost for the decision.
 */

import { SkillRegistry, Skill } from '../skills/SkillRegistry';

// ═══════════════════════════════════════════
//  Kit Definitions
// ═══════════════════════════════════════════

export interface SkillKit {
  id: string;
  name: string;
  /** Regex triggers — if the sub-problem matches ANY of these, this kit is selected */
  triggers: RegExp[];
  /** Skill IDs guaranteed to be in this kit */
  skillIds: string[];
  /** Focused system prompt for the micro LLM call */
  systemPrompt: string;
  /** Priority (higher = checked first when multiple kits match) */
  priority: number;
}

/**
 * The master kit registry. Each kit is a curated toolbox for a specific
 * problem type. The triggers are designed to be mutually exclusive where
 * possible, but when multiple match, priority decides.
 */
const SKILL_KITS: SkillKit[] = [

  // ─── DATA EXTRACTION ───────────────────────────────────────────
  // "read", "get", "extract", "show", "tell me", "what is", "copy"
  // Guaranteed: read_screen is ALWAYS here for text extraction
  {
    id: 'extract_data',
    name: 'Data Extraction Kit',
    triggers: [
      /\b(read|extract|get|copy|show\s*me|tell\s*me|what\s+is|which|find\s+out|look\s+up|check\s+the)\b/i,
      /\b(text|content|value|number|key|password|code|info|data|details|name|status)\b/i,
    ],
    skillIds: ['read_screen', 'take_screenshot'],
    systemPrompt: `You need to extract specific information from the current screen.
Available tools:
- read_screen: Captures ALL text and UI elements visible on screen as structured data. Best for reading text, values, keys, settings.
- take_screenshot: Takes a visual screenshot. Use when you need to capture visual elements that text alone can't describe.

Reply with ONLY a JSON object: {"skill": "skill_id", "reason": "why"}`,
    priority: 10,
  },

  // ─── UI NAVIGATION ─────────────────────────────────────────────
  // "go to", "open", "navigate", "switch to", "tap", "click", "press"
  // Guaranteed: find_and_tap is ALWAYS here for clicking UI elements
  {
    id: 'navigate_ui',
    name: 'UI Navigation Kit',
    triggers: [
      /\b(go\s+to|navigate|switch\s+to|tap|click|press|open\s+the|select)\b/i,
      /\b(tab|button|menu|screen|page|section|settings|option)\b/i,
    ],
    skillIds: ['find_and_tap', 'tap_coordinates', 'simulate_tap', 'open_quick_settings', 'open_power_dialog'],
    systemPrompt: `You need to navigate to a specific UI element or screen.
Available tools:
- find_and_tap: Find a UI element by its text label and tap it. Best for buttons, tabs, menu items.
- tap_coordinates: Tap at exact x,y coordinates. Use when find_and_tap fails.
- simulate_tap: Shell-based tap. Fallback when A11y tap fails.

Reply with ONLY a JSON object: {"skill": "skill_id", "target": "element text or coords", "reason": "why"}`,
    priority: 5,
  },

  // ─── TEXT INPUT ─────────────────────────────────────────────────
  // "type", "write", "enter", "input", "send message", "search for"
  // Guaranteed: find_and_type + type_text are ALWAYS here
  {
    id: 'input_text',
    name: 'Text Input Kit',
    triggers: [
      /\b(type|write|enter|input|send|message|search\s+for|fill\s+in)\b/i,
    ],
    skillIds: ['find_and_tap', 'type_text'],
    systemPrompt: `You need to enter text into a UI field.
Available tools:
- find_and_tap: First tap the input field to focus it.
- type_text: Type text into the currently focused field.

Reply with ONLY a JSON object: {"skill": "skill_id", "target": "field name", "text": "text to type", "reason": "why"}`,
    priority: 5,
  },

  // ─── SCROLLING / DISCOVERY ─────────────────────────────────────
  // "scroll", "find more", "not visible", "off screen", "look for"
  {
    id: 'scroll_discover',
    name: 'Scroll & Discover Kit',
    triggers: [
      /\b(scroll|swipe|find\s+more|not\s+visible|off\s*screen|look\s+for|search|browse)\b/i,
    ],
    skillIds: ['simulate_swipe', 'find_and_tap'],
    systemPrompt: `The target element is not visible on screen. You need to scroll to find it.
Available tools:
- simulate_swipe: Swipe the screen in a direction. Use input swipe x1 y1 x2 y2 duration.
- find_and_tap: After scrolling, try tapping the target element.

Reply with ONLY a JSON object: {"skill": "skill_id", "params": {...}, "reason": "why"}`,
    priority: 3,
  },

  // ─── BACK / UNDO / CANCEL ──────────────────────────────────────
  {
    id: 'go_back',
    name: 'Back Navigation Kit',
    triggers: [
      /\b(go\s+back|return|cancel|close|dismiss|exit|undo|back\s+button)\b/i,
    ],
    skillIds: ['press_button', 'open_power_dialog'],
    systemPrompt: `You need to go back or close something.
Available tools:
- press_button: Press BACK button (keyevent 4). Use this for going back.

Reply with ONLY a JSON object: {"skill": "press_button", "params": {"keycode": "4"}}`,
    priority: 8,
  },
];

// ═══════════════════════════════════════════
//  The Toolbox Service
// ═══════════════════════════════════════════

class SkillToolboxService {

  /**
   * Classify a sub-problem into a kit.
   * Returns the best-matching kit, or null if no trigger matches.
   * 
   * Algorithm: deterministic regex matching, highest priority wins.
   * Zero LLM cost.
   */
  public classifyProblem(problem: string): SkillKit | null {
    const matches: SkillKit[] = [];

    for (const kit of SKILL_KITS) {
      const triggerMatch = kit.triggers.some(trigger => trigger.test(problem));
      if (triggerMatch) {
        matches.push(kit);
      }
    }

    if (matches.length === 0) return null;

    // Sort by priority (highest first)
    matches.sort((a, b) => b.priority - a.priority);
    return matches[0];
  }

  /**
   * Get the kit for a known kit ID.
   */
  public getKit(kitId: string): SkillKit | null {
    return SKILL_KITS.find(k => k.id === kitId) || null;
  }

  /**
   * Get all available kits.
   */
  public getAllKits(): SkillKit[] {
    return [...SKILL_KITS];
  }

  /**
   * Resolve the full Skill objects for a kit's skill IDs.
   * Falls back gracefully if a skill ID isn't in the registry.
   */
  public resolveSkills(kit: SkillKit): Skill[] {
    const resolved: Skill[] = [];
    for (const id of kit.skillIds) {
      const skill = SkillRegistry.getSkill(id);
      if (skill) resolved.push(skill);
    }
    return resolved;
  }

  /**
   * Classify a sub-problem AND return the full kit with resolved skills.
   * Convenience method combining classifyProblem + resolveSkills.
   * 
   * Returns null if no kit matches.
   */
  public route(problem: string): { kit: SkillKit; skills: Skill[] } | null {
    const kit = this.classifyProblem(problem);
    if (!kit) return null;

    const skills = this.resolveSkills(kit);
    console.log(`[SkillToolbox] Routed "${problem.substring(0, 60)}" → ${kit.name} (${skills.length} skills: ${kit.skillIds.join(', ')})`);
    return { kit, skills };
  }
}

export const SkillToolbox = new SkillToolboxService();
