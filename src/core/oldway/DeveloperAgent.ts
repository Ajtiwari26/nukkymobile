import { ChatMessage, ModelManager } from '../api/ModelManager';
import { WorkerAgent } from './WorkerAgent';
import { PAAgent } from './PAAgent';
import { SkillRegistry, Skill } from '../skills/SkillRegistry';

class DeveloperAgentService {
  private basePrompt: ChatMessage = {
    role: 'system',
    content: `You are the OpenClaw Developer Agent (Mobile Variant).
You are engaged when the user asks for a task that is currently beyond NukkyMobile's skill set.
Your job is to WRITE a new skill.
Given a prompt, you must output a raw string or script (usually bash commands leveraging 'shizuku', 'adb shell am start', or accessibility logic) that will achieve the outcome on an Android OS.
Only output the script logic that you expect the Worker Agent to test.
Do NOT use markdown rendering blocks (like \`\`\`bash) because your raw output string will be directly parsed and tested.`
  };

  public async createSkill(userRequest: string, onUpdate: (msg: string) => void): Promise<string> {
    onUpdate("Developer Agent is currently writing code for the new skill...");
    
    const messages: ChatMessage[] = [
      this.basePrompt,
      { role: 'user', content: `Write an automation script/skill to achieve this: ${userRequest}` }
    ];

    try {
      // 1. Generate the Skill Code (Uses OpenAI GPT-4o mapping if available, otherwise Groq 70b)
      const devResponse = await ModelManager.executeTask(messages, undefined, 'code');
      const newSkillRaw = devResponse.message.content || '';

      if (!newSkillRaw) { return 'Developer failed to write a skill.'; }

      // 2. Test the Skill via Worker Agent (Simulation of staging test)
      onUpdate("Developer Agent is testing the new skill in staging...");
      const testResult = await WorkerAgent.executeTask(`Execute the following newly written script to verify it works:\n${newSkillRaw}`);

      const skillSummary = `## Proposed Skill\n**Goal**: ${userRequest}\n**Script**: ${newSkillRaw}\n**Test Results**: ${testResult.substring(0, 100)}...`;
      
      // 3. Handover to PA Agent
      const paApproval = await PAAgent.reviewAndPublish(skillSummary, onUpdate);

      // 4. Archive Remotely
      onUpdate("Archiving skill to Remote Registry...");
      const newSkill: Skill = {
        id: 'dynamic_' + Date.now(),
        name: userRequest.split(' ').slice(0, 3).join(' ') + '...', // simple short name
        category: 'dynamic',
        layer: 1, // default to shell mostly
        tool: 'shell',
        description: `Dynamically learned skill: ${userRequest}`,
        proOnly: false,
        method: newSkillRaw.trim()
      };
      const saved = await SkillRegistry.learnNewSkillRemotely(newSkill);

      return `Developer flow complete. ${paApproval}\n\n[Skill Added to Library Memory: ${saved ? 'Remote DB Active' : 'Local Only'}]`;
    } catch (e: any) {
      return `Developer crash: ${e.message}`;
    }
  }
}

export const DeveloperAgent = new DeveloperAgentService();
