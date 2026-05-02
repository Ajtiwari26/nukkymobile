import { DeviceDNA } from '../engine/DeviceDNA';

/**
 * ClerkAgent — Deterministic Context Provider
 * 
 * Provides "Just-in-Time" relevant Device DNA slice based on user keywords.
 * Zero API calls. Fast context injection.
 */
class ClerkAgentService {
  /**
   * Given a user request, extract the RELEVANT device context.
   */
  public getContextForTask(userInput: string): string {
    const input = userInput.toLowerCase();
    const sections: string[] = [];

    // 1. Core Profile
    sections.push(this.getCoreContext());

    // 2. Apps Context
    if (this.mentionsApp(input)) {
      sections.push(this.getAppContext(input));
    }

    // 3. Camera Operations
    if (this.mentionsCamera(input)) {
      sections.push(this.getCameraContext());
    }

    // 4. Media/Screenshot
    if (this.mentionsMedia(input)) {
      sections.push(this.getMediaContext());
    }

    // 5. Hardware specific 
    if (this.mentionsHardware(input)) {
      sections.push(this.getHardwareContext());
    }

    // 6. Learnings
    sections.push(this.getRelevantLearnings(input));

    return sections.filter(Boolean).join('\n\n');
  }

  private getCoreContext(): string {
    const caps = DeviceDNA.data.capabilities;
    const hw = DeviceDNA.data.hardware;
    
    if (!caps || !hw) return 'DEVICE PROFILE: Not fully generated.';

    let context = `DEVICE PROFILE:\n`;
    context += `- Model: ${hw.hw.mfr} ${hw.hw.model} (Android ${hw.hw.android}, SDK ${hw.hw.sdk})\n`;
    context += `- UI Skin: ${hw.skin}\n`;
    context += `- Tier: ${caps.tier}\n`;
    context += `- Available Tools: ${caps.tools.join(', ')}\n`;
    
    if (Object.keys(caps.tools_unavailable).length > 0) {
      context += `- UNAVAILABLE Tools: `;
      for (const [tool, reason] of Object.entries(caps.tools_unavailable)) {
        context += `${tool} (Reason: ${reason}), `;
      }
      context += `\n`;
    }
    
    context += `- OEM Keycodes: Back(${caps.oem.back}), Home(${caps.oem.home}), Power(${caps.oem.power})`;
    return context;
  }

  private mentionsApp(input: string): boolean {
    const appTerms = ['app', 'open', 'launch', 'run', 'start', 'browser', 'instagram', 'whatsapp', 'chrome'];
    return appTerms.some(term => input.includes(term));
  }

  private getAppContext(input: string): string {
    const apps = DeviceDNA.data.apps;
    if (!apps) return '';

    let res = `SOFTWARE REGISTRY:\n`;
    
    // Look for defaults
    if (input.includes('browser') || input.includes('web') || input.includes('chrome')) {
       res += `- Browser: ${apps.defaults.browser?.pkg || 'unknown'} (${apps.defaults.browser?.label || ''})\n`;
    }
    if (input.includes('message') || input.includes('sms')) {
       res += `- SMS: ${apps.defaults.sms?.pkg || 'unknown'}\n`;
    }
    if (input.includes('gallery') || input.includes('photo')) {
       res += `- Gallery: ${apps.defaults.gallery?.pkg || 'unknown'}\n`;
    }

    // Naive fuzzy matching user apps
    const foundUserApps = [];
    if (apps.user && Array.isArray(apps.user)) {
       for (const app of apps.user) {
         if (input.includes(app.label.toLowerCase())) {
           foundUserApps.push(app);
         }
       }
    }
    
    if (foundUserApps.length > 0) {
      res += `- matched user apps: \n`;
      foundUserApps.forEach(a => {
        res += `  - ${a.label}: ${a.pkg}\n`;
      });
    } else if (!this.mentionsCamera(input) && !input.includes('gallery') && !input.includes('browser')) {
      // If they asked to open something and we didn't find it, give a hint
      res += `* Note: App might not be in registry. Run "pm list packages -3" or search using dumpsys if needed.`;
    }

    return res;
  }

  private mentionsCamera(input: string): boolean {
    return input.includes('camera') || input.includes('photo') || input.includes('selfie') || input.includes('picture') || input.includes('snap') || input.includes('click') || input.includes('photograph') || input.includes('take');
  }

  private getCameraContext(): string {
    const apps = DeviceDNA.data.apps;
    const caps = DeviceDNA.data.capabilities;
    if (!apps || !caps) return '';

    return `CAMERA CONTEXT:\n` +
           `- Launch Front Camera: ${caps.oem.camera_launch_front}\n` +
           `- Launch Back Camera: ${caps.oem.camera_launch_back}\n` +
           `- Take Photo (Shutter Keycode): ${caps.oem.camera_shutter}\n` +
           `- Auto Selfie Sequence (Preferred): ${caps.oem.selfie_sequence}\n`;
  }

  private mentionsMedia(input: string): boolean {
    return input.includes('screenshot') || input.includes('record') || input.includes('video');
  }

  private getMediaContext(): string {
    const caps = DeviceDNA.data.capabilities;
    if (!caps) return '';
    return `MEDIA CONTEXT:\n` +
           `- Screenshot Command: ${caps.oem.screenshot}`;
  }

  private mentionsHardware(input: string): boolean {
    return input.includes('volume') || input.includes('power') || input.includes('hardware') || input.includes('button');
  }

  private getHardwareContext(): string {
    const caps = DeviceDNA.data.capabilities;
    if (!caps) return '';
    return `HARDWARE COMMANDS:\n` +
           `- Volume Up: ${caps.oem.volume_up}\n` +
           `- Volume Down: ${caps.oem.volume_down}\n` +
           `- Power: ${caps.oem.power}`;
  }

  private getRelevantLearnings(input: string): string {
    const learningsData = DeviceDNA.data.learnings;
    if (!learningsData || !learningsData.learnings || learningsData.learnings.length === 0) return '';
    
    const relevant = learningsData.learnings.filter((l: any) => 
      l.status === 'confirmed' && 
      input.split(' ').some(word => l.task.includes(word) || l.finding.includes(word))
    );

    if (relevant.length === 0) return '';

    let res = `PAST LEARNINGS FOR THIS DEVICE:\n`;
    relevant.forEach((l: any) => {
      res += `- ${l.finding}\n`;
    });
    
    return res;
  }
}

export const ClerkAgent = new ClerkAgentService();
