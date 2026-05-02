/**
 * AutoSetup — The 3-Second Privilege Burst
 * 
 * When the user first pairs via Wireless Debugging, this module runs a
 * rapid sequence of ADB shell commands (via libadb-android TLS loopback)
 * that grant permissions, enable services, and activate privilege layers.
 * 
 * Commands execute as UID 2000 (SHELL) — the same as `adb shell` from
 * a PC. This is how pm grant, appops set, and cmd statusbar work without
 * root. The app sandbox (UID 10xxx) cannot do this alone.
 * 
 * After this burst, the user has full Nukky Mini power without tapping
 * a single additional button.
 */

import NukkyAdb from '../../modules/NativeAdb';
import { PrivilegeManager } from './PrivilegeManager';
import { DeviceDNA } from './DeviceDNA';

interface SetupResult {
  layer: string;
  command: string;
  success: boolean;
  output: string;
}

class AutoSetupService {
  private hasRunBurst = false;

  /**
   * Run the full privilege burst. Should be called once after the first
   * successful ADB connection.
   */
  public async runBurst(force = false): Promise<SetupResult[]> {
    if (this.hasRunBurst && !force) {
      console.log('[AutoSetup] Burst already completed. Skipping.');
      return [];
    }

    console.log('[AutoSetup] 🚀 Starting 3-second privilege burst...');
    const results: SetupResult[] = [];

    const exec = async (layer: string, cmd: string): Promise<SetupResult> => {
      try {
        const result = await NukkyAdb.execute(cmd, 5000);
        const output = result?.stdout?.trim() || result?.stderr?.trim() || '';
        const success = result?.exitCode === 0 || !output.includes('Error');
        const entry = { layer, command: cmd, success, output };
        results.push(entry);
        console.log(`[AutoSetup] ${success ? '✅' : '❌'} [${layer}] ${cmd}`);
        return entry;
      } catch (e: any) {
        const entry = { layer, command: cmd, success: false, output: e.message };
        results.push(entry);
        console.log(`[AutoSetup] ❌ [${layer}] ${cmd} → ${e.message}`);
        return entry;
      }
    };

    // ═══════════════════════════════════════════════
    // LAYER 1: Core Permission Grants
    // ═══════════════════════════════════════════════
    await exec('L1:WRITE_SECURE', 
      'pm grant com.nukky.mobile android.permission.WRITE_SECURE_SETTINGS');
    await exec('L1:DUMP', 
      'pm grant com.nukky.mobile android.permission.DUMP');
    await exec('L1:USAGE_STATS', 
      'pm grant com.nukky.mobile android.permission.PACKAGE_USAGE_STATS');
    await exec('L1:CHANGE_CONFIG', 
      'pm grant com.nukky.mobile android.permission.CHANGE_CONFIGURATION');
    await exec('L1:VOICE_INTERACT', 
      'pm grant com.nukky.mobile android.permission.BIND_VOICE_INTERACTION');

    // ═══════════════════════════════════════════════
    // LAYER 1.2: Media & Extra Permissions
    // ═══════════════════════════════════════════════
    await exec('L1.2:READ_CONTACTS', 
      'pm grant com.nukky.mobile android.permission.READ_CONTACTS');
    await exec('L1.2:MEDIA_IMAGES', 
      'pm grant com.nukky.mobile android.permission.READ_MEDIA_IMAGES');
    await exec('L1.2:MEDIA_VIDEO', 
      'pm grant com.nukky.mobile android.permission.READ_MEDIA_VIDEO');
    await exec('L1.2:MEDIA_AUDIO', 
      'pm grant com.nukky.mobile android.permission.READ_MEDIA_AUDIO');
    await exec('L1.2:RECORD_AUDIO', 
      'pm grant com.nukky.mobile android.permission.RECORD_AUDIO');
    await exec('L1.2:CAMERA', 
      'pm grant com.nukky.mobile android.permission.CAMERA');
    await exec('L1.2:READ_STORAGE', 
      'pm grant com.nukky.mobile android.permission.READ_EXTERNAL_STORAGE');
    await exec('L1.2:NOTIFICATIONS', 
      'pm grant com.nukky.mobile android.permission.POST_NOTIFICATIONS');
    await exec('L1.2:PHONE_STATE', 
      'pm grant com.nukky.mobile android.permission.READ_PHONE_STATE');

    // ═══════════════════════════════════════════════
    // LAYER 1.6: AppOps Hidden Permissions
    // ═══════════════════════════════════════════════
    await exec('L1.6:OVERLAY', 
      'appops set --uid com.nukky.mobile SYSTEM_ALERT_WINDOW allow');
    await exec('L1.6:STORAGE', 
      'appops set --uid com.nukky.mobile MANAGE_EXTERNAL_STORAGE allow');
    await exec('L1.6:BACKGROUND', 
      'appops set --uid com.nukky.mobile RUN_IN_BACKGROUND allow');
    await exec('L1.6:FG_START', 
      'appops set --uid com.nukky.mobile START_FOREGROUND allow');
    await exec('L1.6:USAGE', 
      'appops set --uid com.nukky.mobile GET_USAGE_STATS allow');

    // ═══════════════════════════════════════════════
    // LAYER 1.7: Notification Listener
    // ═══════════════════════════════════════════════
    await exec('L1.7:NOTIF_LISTENER', 
      'cmd notification allow_listener com.nukky.mobile/com.nukky.mobile.notifications.NukkyNotificationListener');

    // ═══════════════════════════════════════════════
    // LAYER 2.5: Custom Quick Settings Tiles
    // ═══════════════════════════════════════════════
    await exec('L2.5:ADD_TILE', 
      'cmd statusbar add-tile com.nukky.mobile/.tiles.NukkyControlTile');

    // ═══════════════════════════════════════════════
    // LAYER 3.1: Auto-Enable Accessibility Service
    // This is the biggest win — if it works on this OEM, the user
    // doesn't need to manually toggle anything in Settings.
    // ═══════════════════════════════════════════════
    const a11yResult = await exec('L3.1:AUTO_A11Y', 
      'settings put secure enabled_accessibility_services com.nukky.mobile/com.nukky.mobile.accessibility.NukkyAccessibilityService');
    
    if (a11yResult.success) {
      await exec('L3.1:A11Y_ENABLE', 
        'settings put secure accessibility_enabled 1');
    }

    // ═══════════════════════════════════════════════
    // LAYER 1.5: Discover QS Tile Component Names
    // Run dumpsys to find the actual tile class names for this OEM
    // ═══════════════════════════════════════════════
    await exec('L1.5:TILE_DISCOVERY', 
      'dumpsys activity service com.android.systemui | grep -i "tile" | head -30');

    // ═══════════════════════════════════════════════
    // DEVICE PROFILE: Generate hardware fingerprint
    // ═══════════════════════════════════════════════
    await DeviceDNA.boot();
    // Force a full scan since this is setup
    await DeviceDNA.fullScanHardware();
    await DeviceDNA.scanApps();
    await DeviceDNA.scanCapabilities();

    // ═══════════════════════════════════════════════
    // FINAL: Re-probe all layers to update state
    // ═══════════════════════════════════════════════
    await PrivilegeManager.probe();

    // ═══════════════════════════════════════════════
    // DNA VERIFICATION: Check all sections are populated
    // ═══════════════════════════════════════════════
    const dnaChecks = [
      { name: 'hardware', data: DeviceDNA.data.hardware, required: ['hw'] },
      { name: 'apps', data: DeviceDNA.data.apps, required: ['defaults', 'user'] },
      { name: 'capabilities', data: DeviceDNA.data.capabilities, required: ['tier', 'permissions', 'oem'] },
    ];

    for (const check of dnaChecks) {
      if (!check.data) {
        console.warn(`[AutoSetup] ⚠️ DNA SECTION MISSING: ${check.name} is null!`);
        results.push({ layer: 'DNA_CHECK', command: `verify_${check.name}`, success: false, output: `${check.name} section is null` });
      } else {
        for (const key of check.required) {
          if (!(key in check.data) || check.data[key] === null || check.data[key] === undefined) {
            console.warn(`[AutoSetup] ⚠️ DNA FIELD MISSING: ${check.name}.${key} is empty!`);
            results.push({ layer: 'DNA_CHECK', command: `verify_${check.name}.${key}`, success: false, output: `${check.name}.${key} is missing` });
          }
        }
      }
    }

    // Verify OEM commands are present
    const oem = DeviceDNA.data.capabilities?.oem;
    if (oem) {
      const requiredOemCmds = ['camera_launch_front', 'camera_shutter', 'selfie_sequence', 'screenshot'];
      for (const cmd of requiredOemCmds) {
        if (!oem[cmd]) {
          console.warn(`[AutoSetup] ⚠️ OEM COMMAND MISSING: oem.${cmd}`);
          results.push({ layer: 'DNA_CHECK', command: `verify_oem.${cmd}`, success: false, output: `oem.${cmd} not set` });
        }
      }
    }

    this.hasRunBurst = true;
    const successCount = results.filter(r => r.success).length;
    console.log(`[AutoSetup] ✅ Burst complete: ${successCount}/${results.length} succeeded`);
    console.log(`[AutoSetup] Current tier: ${PrivilegeManager.getCurrentTier()}`);
    
    return results;
  }

  /**
   * Check if the burst has already been executed this session.
   */
  public hasBurstCompleted(): boolean {
    return this.hasRunBurst;
  }

  /**
   * Reset the burst flag (for testing or re-setup).
   */
  public reset(): void {
    this.hasRunBurst = false;
  }
}

export const AutoSetup = new AutoSetupService();
