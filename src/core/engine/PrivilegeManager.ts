/**
 * PrivilegeManager — The heart of Nukky's layered privilege system.
 * 
 * Probes all 15+ layers on boot, maintains live state, and exposes
 * the current capability set to the AI via getActiveSkills().
 * 
 * Tiers:
 *   mini      = Layers 0-2 (ADB Wireless Debug loopback + Accessibility)
 *              → Realistic for 95% of users. One-time pairing.
 *   lite_plus = Layers 3.x (Device Owner powers)
 *              → IMPRACTICAL: Requires factory reset + dpm provisioning.
 *              → Cannot be set on a device the user is already using.
 *   pro       = Layer 4 (Root/Kernel)
 *              → Requires rooted device (Magisk/KernelSU).
 */

import NukkyAdb from '../../modules/NativeAdb';
import { NativeModules } from 'react-native';
import { SkillRegistry, Skill } from '../skills/SkillRegistry';
import NativeRoot from '../../modules/NativeRoot';

export type NukkyTier = 'mini' | 'lite_plus' | 'pro';

export interface DeviceProfile {
  model: string;
  manufacturer: string;
  androidVersion: string;
  sdkVersion: number;
  chipset: string;
  cpuCores: number;
  cpuArch: string;
  screenResolution: string;
  refreshRate: string;
  thermalZones: string[];
  uiSkin: string; // "OneUI", "MIUI", "PixelUI", "OxygenOS", "Stock"
  isRooted: boolean;
  isDeviceOwner: boolean;
}

export interface PrivilegeState {
  layer0_app: true;
  layer1_adb: boolean;
  layer1_5_statusbar: boolean;
  layer1_6_appops: boolean;
  layer1_7_notifications: boolean;
  layer1_8_vpn: boolean;
  layer1_9_companion: boolean;
  layer2_accessibility: boolean;
  layer2_5_qsTiles: boolean;
  layer3_deviceOwner: boolean;
  layer3_1_autoA11y: boolean;
  layer3_7_dumpsys: boolean;
  layer3_8_display: boolean;
  layer4_root: boolean;
  deviceProfile: DeviceProfile | any | null;
}

class PrivilegeManagerService {
  private state: PrivilegeState = {
    layer0_app: true,
    layer1_adb: false,
    layer1_5_statusbar: false,
    layer1_6_appops: false,
    layer1_7_notifications: false,
    layer1_8_vpn: false,
    layer1_9_companion: false,
    layer2_accessibility: false,
    layer2_5_qsTiles: false,
    layer3_deviceOwner: false,
    layer3_1_autoA11y: false,
    layer3_7_dumpsys: false,
    layer3_8_display: false,
    layer4_root: false,
    deviceProfile: null,
  };

  private listeners: ((state: PrivilegeState) => void)[] = [];

  /**
   * Run a full probe of all layers. Call this on app boot and after
   * setup events (ADB connect, accessibility enabled, etc.).
   */
  public async probe(): Promise<PrivilegeState> {
    console.log('[PrivilegeManager] Probing all layers and syncing remote skills...');
    
    // Check for updated dynamic skills from Edge/Cache
    await SkillRegistry.init();

    // Layer 1: ADB connection
    try {
      const adbStatus = await NukkyAdb.getStatus();
      this.state.layer1_adb = adbStatus?.connected === true;
    } catch {
      this.state.layer1_adb = false;
    }

    // Only probe shell-dependent layers if ADB is connected
    if (this.state.layer1_adb) {
      await this.probeShellLayers();
    }

    // Layer 2: Accessibility - check via NativeModule
    try {
      const { NukkyAccessibility } = NativeModules;
      if (NukkyAccessibility) {
        const enabled = await NukkyAccessibility.isEnabled();
        this.state.layer2_accessibility = enabled === true;
      }
    } catch {
      this.state.layer2_accessibility = false;
    }

    // Layer 1.7: Notification Listener
    try {
      const { NukkyNotifications } = NativeModules;
      if (NukkyNotifications) {
        const active = await NukkyNotifications.isListening();
        this.state.layer1_7_notifications = active === true;
      }
    } catch {
      this.state.layer1_7_notifications = false;
    }

    // Layer 1.8: VPN
    try {
      const { NukkyVpn } = NativeModules;
      if (NukkyVpn) {
        const vpnActive = await NukkyVpn.isRunning();
        this.state.layer1_8_vpn = vpnActive === true;
      }
    } catch {
      this.state.layer1_8_vpn = false;
    }

    // Layer 3: Device Owner
    try {
      const { NukkyAdmin } = NativeModules;
      if (NukkyAdmin) {
        const isOwner = await NukkyAdmin.isDeviceOwner();
        this.state.layer3_deviceOwner = isOwner === true;
      }
    } catch {
      this.state.layer3_deviceOwner = false;
    }

    // Layer 4: Native Root
    try {
        const isRooted = await NativeRoot.checkRootAccess();
        this.state.layer4_root = isRooted === true;
    } catch {
        this.state.layer4_root = false;
    }

    this.notifyListeners();
    console.log('[PrivilegeManager] Probe complete:', JSON.stringify(this.getCurrentTier()));
    return this.state;
  }

  /**
   * Probe layers that require shell (ADB) to detect.
   */
  private async probeShellLayers(): Promise<void> {
    const exec = async (cmd: string, timeout = 5000): Promise<string> => {
      try {
        const result = await NukkyAdb.execute(cmd, timeout);
        return result?.stdout?.trim() || '';
      } catch {
        return '';
      }
    };

    // Layer 1.5: cmd statusbar availability (SILENT CHECK without flashing the UI)
    const statusbarTest = await exec('cmd statusbar', 3000);
    // If no error/crash, statusbar commands work
    this.state.layer1_5_statusbar = statusbarTest.includes('Usage') || statusbarTest.includes('expand-notifications');

    // Layer 1.6: AppOps — check if SYSTEM_ALERT_WINDOW is already granted
    const appopsCheck = await exec('appops get com.nukky.mobile SYSTEM_ALERT_WINDOW');
    this.state.layer1_6_appops = appopsCheck.includes('allow');

    // Layer 2.5: QS Tiles
    const tileCheck = await exec('cmd statusbar check-tile com.nukky.mobile/.tiles.NukkyControlTile');
    this.state.layer2_5_qsTiles = !tileCheck.includes('not found') && tileCheck.length > 0;

    // Layer 3.7: dumpsys availability
    const dumpsysTest = await exec('dumpsys battery', 3000);
    this.state.layer3_7_dumpsys = dumpsysTest.includes('level');

    // Layer 3.8: display/input control
    const wmTest = await exec('wm size');
    this.state.layer3_8_display = wmTest.includes('Physical size') || wmTest.includes('Override size');

    // Layer 3.1: Check if accessibility was auto-enabled
    const a11yCheck = await exec('settings get secure enabled_accessibility_services');
    this.state.layer3_1_autoA11y = a11yCheck.includes('com.nukky.mobile');
  }

  /**
   * Returns the current tier based on active layers.
   */
  public getCurrentTier(): NukkyTier {
    if (this.state.layer4_root) return 'pro';
    if (this.state.layer3_deviceOwner || this.state.layer3_1_autoA11y || this.state.layer1_adb) return 'lite_plus';
    return 'mini';
  }

  /**
   * Returns only the skills available at the current privilege level.
   * This is injected into the Guider's system prompt.
   */
  public getActiveSkills(): Skill[] {
    return SkillRegistry.getSkillsForState(this.state);
  }

  /**
   * Returns a formatted string of ALL skills for the LLM prompt.
   * If a skill is outside the current privilege tier, it is tagged as [LOCKED].
   */
  public getSkillPromptBlock(): string {
    const allSkills = SkillRegistry.getAllSkills();
    const activeSkills = this.getActiveSkills();
    const activeSet = new Set(activeSkills.map(s => s.id));

    const grouped: Record<string, Skill[]> = {};

    for (const skill of allSkills) {
      const domain = skill.id.split('_')[0] || 'general';
      if (!grouped[domain]) grouped[domain] = [];
      grouped[domain].push(skill);
    }

    let block = '';
    for (const [domain, domainSkills] of Object.entries(grouped)) {
      block += `\n## ${domain.toUpperCase()}\n`;
      for (const s of domainSkills) {
        const status = activeSet.has(s.id) 
            ? '[AVAILABLE]' 
            : `[LOCKED - Requires Layer ${s.layer}${s.proOnly ? ' Pro' : ''}]`;
            
        block += `- ${status} [SKILL: ${s.id}] ${s.name} — ${s.description}\n`;
      }
    }
    return block;
  }

  /**
   * Get the raw privilege state.
   */
  public getState(): PrivilegeState {
    return { ...this.state };
  }

  /**
   * Subscribe to privilege state changes.
   */
  public onStateChange(listener: (state: PrivilegeState) => void): () => void {
    this.listeners.push(listener);
    return () => {
      this.listeners = this.listeners.filter(l => l !== listener);
    };
  }

  /**
   * Manually update state (used by AutoSetup after burst completes).
   */
  public updateState(partial: Partial<PrivilegeState>): void {
    this.state = { ...this.state, ...partial };
    this.notifyListeners();
  }

  private notifyListeners(): void {
    for (const listener of this.listeners) {
      try { listener(this.state); } catch {}
    }
  }
}

export const PrivilegeManager = new PrivilegeManagerService();
