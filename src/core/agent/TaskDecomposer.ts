/**
 * TaskDecomposer — LLM-Powered Intent Decomposition (~250 tokens)
 * 
 * The ONLY component that calls the LLM for planning.
 * Sends a micro skill-menu prompt (just skill names, no descriptions)
 * and receives back a JSON array of skill IDs + params.
 * 
 * This is where the LLM's 99% language accuracy shines:
 * "go to" = open_app, "snap a pic" = take_screenshot, etc.
 * No keyword system can match this — attention mechanisms can.
 * 
 * Token budget: ~250 tokens total (system + user + response).
 */

import { ChatMessage, ModelManager } from '../api/ModelManager';
import { SkillRegistry } from '../skills/SkillRegistry';

// ═══════════════════════════════════════════
//  Skill Menu Builder
// ═══════════════════════════════════════════

/**
 * Build the compact skill menu for the system prompt.
 * Lists ONLY skill IDs grouped by category — no descriptions, no commands.
 * This keeps the prompt under 200 tokens.
 */
function buildSkillMenu(): string {
  const allSkills = SkillRegistry.getAllSkills();
  const grouped: Record<string, string[]> = {};

  for (const skill of allSkills) {
    const cat = skill.category || 'general';
    if (!grouped[cat]) grouped[cat] = [];
    grouped[cat].push(skill.id);
  }

  let menu = '';
  for (const [category, ids] of Object.entries(grouped)) {
    menu += `${category.toUpperCase()}: ${ids.join(', ')}\n`;
  }
  return menu.trim();
}

// ═══════════════════════════════════════════
//  Decomposed Step (raw LLM output)
// ═══════════════════════════════════════════

export interface DecomposedStep {
  skill: string;          // Skill ID from SkillRegistry (e.g., "open_app")
  params: Record<string, string>;  // Parameters (e.g., { target: "instagram" })
}

// ═══════════════════════════════════════════
//  The Decomposer
// ═══════════════════════════════════════════

class TaskDecomposerService {

  /**
   * Decompose a user command into a sequence of skill IDs + params.
   * 
   * Uses ONE LLM call with a ~250 token prompt.
   * The LLM understands "go to" = open_app with 99% accuracy.
   */
  public async decompose(userInput: string): Promise<DecomposedStep[]> {
    console.log('[Decomposer] Breaking down:', userInput);

    const skillMenu = buildSkillMenu();

    const messages: ChatMessage[] = [
      {
        role: 'system',
        content: `Break the user's command into sequential steps.
Each step must use ONE skill from this menu:

${skillMenu}

RULES:
- "go to" / "open" / "switch to" an app = open_app
- For SENDING MESSAGES on WhatsApp/Telegram/SMS: use "send_message" with {app, contact, text} params. Do NOT use navigate_and_act.
- For CALLING someone: use "make_call" with {contact} param.
- For SEARCHING inside an app (YouTube videos, Spotify songs, Play Store apps): use "search_in_app" with {app, query} params.
- For PLAYING media (song, video, playlist): use "play_media" with {app, query} params.
- For OPENING a social PROFILE (Instagram, Twitter, LinkedIn, Telegram): use "open_profile" with {app, username} params.
- For SHARING content to an app: use "share_content" with {app, text} params.
- For getting DIRECTIONS/NAVIGATION: use "get_directions" with {destination} param.
- For SEARCHING on Maps (restaurants, places nearby): use "search_maps" with {query} param.
- For opening a specific SETTINGS PAGE (wifi, bluetooth, display, etc.): use "open_settings_page" with {page} param.
- For ANY OTHER task inside a third-party app that doesn't match above: use "navigate_and_act" with the full goal.
- If the user asks to READ/FIND/GET info FROM a specific app: use "navigate_and_act" with the goal.
- "take a selfie" / "snap a pic" / "take a photo" = take_photo. Use {facing: "front", facing_id: "1"} for selfie, {facing: "back", facing_id: "0"} for regular photo.
- "take a screenshot" / "screenshot this" = take_screenshot. This captures the DEVICE SCREEN, NOT a camera photo.
- For "what time is it" or "current time": use "get_system_time".
- For simple greetings or non-device info: use "direct_respond" with {response} param.
- Always end multi-step device tasks with open_app back to nukky (target="nukky").

CRITICAL SCHEMA:
- ALWAYS include "params" object for EVERY step.
- JSON must be an array of objects.

EXAMPLES:
"send hello to john on whatsapp" →
[
  {"skill": "send_message", "params": {"app": "whatsapp", "contact": "john", "text": "hello"}},
  {"skill": "open_app", "params": {"target": "nukky"}}
]

"call mom" →
[
  {"skill": "make_call", "params": {"contact": "mom"}},
  {"skill": "open_app", "params": {"target": "nukky"}}
]

"search lofi music on youtube" →
[
  {"skill": "search_in_app", "params": {"app": "youtube", "query": "lofi music"}}
]

"open wifi settings" →
[
  {"skill": "open_settings_page", "params": {"page": "wifi"}}
]

"open john on instagram" →
[
  {"skill": "open_profile", "params": {"app": "instagram", "username": "john"}}
]

"navigate to central park" →
[
  {"skill": "get_directions", "params": {"destination": "central park"}}
]

"go to instagram and take a screenshot come back" →
[
  {"skill": "open_app", "params": {"target": "instagram"}},
  {"skill": "take_screenshot", "params": {}},
  {"skill": "open_app", "params": {"target": "nukky"}}
]

"take a selfie" →
[
  {"skill": "take_photo", "params": {"facing": "front", "facing_id": "1"}}
]

"take a photo" →
[
  {"skill": "take_photo", "params": {"facing": "back", "facing_id": "0"}}
]

"change my instagram bio" →
[
  {"skill": "open_app", "params": {"target": "instagram"}},
  {"skill": "navigate_and_act", "params": {"goal": "Navigate to profile settings and change the bio"}},
  {"skill": "open_app", "params": {"target": "nukky"}}
]

Reply with ONLY a strict JSON array. No markdown, no conversational text.`
      },
      {
        role: 'user',
        content: userInput
      }
    ];

    try {
      const response = await ModelManager.executeTask(messages, undefined, 'execute');
      let rawContent = response.message.content || '';
      
      console.log('[Decomposer] Raw content received:', rawContent.substring(0, 500));

      // Aggressively sanitize raw LLM output typical of 4B/local models:
      // 1. Remove markdown code blocks
      let sanitizedStr = rawContent.replace(/```[a-z]*\n?/gi, '').replace(/```/g, '').trim();
      
      // 2. Merge separated arrays: `], [` -> `, `
      sanitizedStr = sanitizedStr.replace(/\]\s*,\s*\[/g, ', ');
      
      const jsonMatch = sanitizedStr.match(/\[[\s\S]*\]/);
      if (!jsonMatch) {
        console.warn('[Decomposer] No JSON array found. Attempting to extract single objects.');
        // Try to find individual objects if array brackets are missing
        const objects = sanitizedStr.match(/\{[\s\S]*?\}/g);
        if (objects && objects.length > 0) {
          try {
            const parsed = JSON.parse(`[${objects.join(',')}]`);
            return parsed;
          } catch (e) {}
        }
        
        console.warn('[Decomposer] Failed to recover JSON. Falling back to chat.');
        return [{ skill: 'chat', params: { response: rawContent || "I'm sorry, I couldn't process that request." } }];
      }

      let parsed: DecomposedStep[];
      try {
        parsed = JSON.parse(jsonMatch[0]);
      } catch (e: any) {
        // Last resort: if parsing fails, assume the string was cut off, add brackets to valid matches
        const objects = jsonMatch[0].match(/\{[^{}]*\}/g);
        if (objects && objects.length > 0) {
          parsed = JSON.parse(`[${objects.join(',')}]`);
        } else {
          throw e; // Rethrow to fallback to chat
        }
      }

      // Normalize missing params object to prevent crashes
      for (const step of parsed) {
        if (!step.params) step.params = {};
      }

      if (!Array.isArray(parsed) || parsed.length === 0) {
        return [{ skill: 'chat', params: {} }];
      }

      console.log(`[Decomposer] Decomposed into ${parsed.length} steps:`, 
        parsed.map(s => s.skill).join(' → '));

      return parsed;

    } catch (e: any) {
      console.error('[Decomposer] LLM call failed:', e.message);
      // Fallback: treat as free-form chat
      return [{ skill: 'chat', params: {} }];
    }
  }
}

export const TaskDecomposer = new TaskDecomposerService();
