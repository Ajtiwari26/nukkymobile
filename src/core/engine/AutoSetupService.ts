import NativeAdb from '../../modules/NativeAdb';
import { PrivilegeManager } from './PrivilegeManager';

export class AutoSetupService {
  /**
   * Executes the 3-second permission burst immediately after ADB pairs.
   * This silently unlocks Layer 1.6, 1.7, 1.9, and 3.1 capabilities.
   */
  public static async runLayerEscalationBurst(onProgress?: (msg: string) => void): Promise<void> {
    const pkg = 'com.nukky.mobile';

    const execSilent = async (cmd: string) => {
      try {
        await NativeAdb.execute(cmd, 2500);
      } catch (e) {
        console.warn(`[AutoSetup] Failed: ${cmd}`, e);
      }
    };

    onProgress?.('Granting Core Layer 1 Permissions...');
    await execSilent(`pm grant ${pkg} android.permission.WRITE_SECURE_SETTINGS`);
    await execSilent(`pm grant ${pkg} android.permission.DUMP`);
    await execSilent(`pm grant ${pkg} android.permission.PACKAGE_USAGE_STATS`);
    await execSilent(`pm grant ${pkg} android.permission.CHANGE_CONFIGURATION`);

    onProgress?.('Bypassing AppOps (Layer 1.6)...');
    await execSilent(`appops set --uid ${pkg} SYSTEM_ALERT_WINDOW allow`);
    await execSilent(`appops set --uid ${pkg} RUN_IN_BACKGROUND allow`);
    await execSilent(`appops set --uid ${pkg} GET_USAGE_STATS allow`);
    await execSilent(`appops set --uid ${pkg} MANAGE_EXTERNAL_STORAGE allow`);

    onProgress?.('Enabling AI Hearing (Layer 1.7)...');
    await execSilent(`cmd notification allow_listener ${pkg}/${pkg}.notifications.NukkyNotificationListener`);

    onProgress?.('Activating Zero-Click Eyes & Hands (Layer 3.1)...');
    // Force Enable Accessibility Service without Settings UI
    await execSilent(`settings put secure enabled_accessibility_services ${pkg}/${pkg}.accessibility.NukkyAccessibilityService`);
    await execSilent(`settings put secure accessibility_enabled 1`);

    onProgress?.('Refreshing Brain State...');
    // Re-probe everything to update the LLM's capability prompt instantly
    await PrivilegeManager.probe();
  }
}
