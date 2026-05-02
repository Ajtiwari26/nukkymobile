import { DeviceEventEmitter } from 'react-native';
import NukkyAdb from '../../modules/NativeAdb';
import NativeDeviceDNA from '../../modules/NativeDeviceDNA';
import { PrivilegeManager } from './PrivilegeManager';
import { IntentCatalog } from './IntentCatalog';
import { CategoryRouter } from './CategoryRouter';

/**
 * ═════════════════════════════════════════════════
 * DEVICE DNA PERSISTENCE
 * ═════════════════════════════════════════════════
 */
class DNAPersistence {
  public async save(type: string, data: any): Promise<void> {
    data.ts = new Date().toISOString();
    await NativeDeviceDNA.saveDNAFile(`${type}.json`, JSON.stringify(data, null, 2));
  }

  public async load<T>(type: string): Promise<T | null> {
    try {
      const content = await NativeDeviceDNA.loadDNAFile(`${type}.json`);
      if (content) {
        return JSON.parse(content) as T;
      }
    } catch (e) {
      console.warn(`[DNAPersistence] Error loading ${type}.json:`, e);
    }
    return null;
  }

  public async isFresh(type: string, maxAgeMs: number): Promise<boolean> {
    try {
      const data = await this.load<{ ts: string }>(type);
      if (!data || !data.ts) return false;
      const age = Date.now() - new Date(data.ts).getTime();
      return age < maxAgeMs;
    } catch {
      return false;
    }
  }
}

/**
 * ═════════════════════════════════════════════════
 * DEVICE DNA SCANNER
 * ═════════════════════════════════════════════════
 */
class DNAScanner {
  private lastManufacturer: string = 'unknown';
  private async exec(cmd: string): Promise<string> {
    try {
      const result = await NukkyAdb.execute(cmd, 5000);
      return result?.stdout?.trim() || '';
    } catch {
      return '';
    }
  }

  public async scanHardware(): Promise<any> {
    console.log('[DNAScanner] Scanning hardware...');
    const basicInfo = await NativeDeviceDNA.getDeviceInfo();
    this.lastManufacturer = basicInfo.manufacturer || 'unknown';
    
    // CPU info
    const cpuInfo = await this.exec('cat /proc/cpuinfo');
    const cpuCores = (cpuInfo.match(/^processor/gm) || []).length || 
                     parseInt(await this.exec('nproc'), 10) || 0;
    const cpuArchMatch = cpuInfo.match(/CPU architecture:\s*(\S+)/);
    const cpuArch = cpuArchMatch ? cpuArchMatch[1] : (await this.exec('uname -m'));

    // Display
    const wmSize = await this.exec('wm size');
    const resMatch = wmSize.match(/Physical size:\s*(\d+x\d+)/);
    const screenResolution = resMatch ? resMatch[1] : 'unknown';

    const wmDensity = await this.exec('wm density');
    const densityMatch = wmDensity.match(/Physical density:\s*(\d+)/);
    const displayDensity = densityMatch ? parseInt(densityMatch[1], 10) : 0;

    const displayDump = await this.exec('dumpsys display | grep -i "mBaseDisplayInfo\\|refreshRate"');
    const refreshMatch = displayDump.match(/(\d+\.?\d*)\s*Hz/);
    const refreshRate = refreshMatch ? `${refreshMatch[1]}Hz` : 'unknown';

    return {
      v: 1,
      hw: {
        model: basicInfo.model || 'Unknown',
        mfr: basicInfo.manufacturer || 'Unknown',
        android: basicInfo.androidVersion || 'Unknown',
        sdk: basicInfo.sdkVersion || 0,
        chip: basicInfo.hardware || 'Unknown',
        cores: cpuCores,
        arch: cpuArch || 'unknown',
        screen: screenResolution,
        density: displayDensity,
        refresh: refreshRate,
      },
      skin: await this.detectUiSkin(basicInfo.manufacturer || '')
    };
  }

  private async detectUiSkin(manufacturer: string): Promise<string> {
    const mfr = manufacturer.toLowerCase();
    if (mfr.includes('samsung')) return 'OneUI';
    if (mfr.includes('xiaomi') || mfr.includes('redmi') || mfr.includes('poco')) return 'MIUI';
    if (mfr.includes('google')) return 'PixelUI';
    if (mfr.includes('oneplus') || mfr.includes('oppo') || mfr.includes('realme')) return 'OxygenOS';
    if (mfr.includes('huawei') || mfr.includes('honor')) return 'EMUI';
    if (mfr.includes('vivo')) return 'FuntouchOS';
    if (mfr.includes('motorola') || mfr.includes('lenovo')) return 'NearStock';
    if (mfr.includes('nothing')) return 'NothingOS';
    return 'Stock';
  }

  public async scanApps(): Promise<any> {
    console.log('[DNAScanner] Scanning apps...');
    const labels = await NativeDeviceDNA.getAppLabels();
    const defaults = await NativeDeviceDNA.getDefaultApps();

    const result: any = {
      v: 1,
      defaults: {},
      user: []
    };

    // Process defaults
    for (const [role, pkg] of Object.entries(defaults)) {
      result.defaults[role] = { pkg, label: labels[pkg] || pkg };
    }

    // Attempt to categorize user apps
    for (const [pkg, label] of Object.entries(labels)) {
      // Don't add if it's already a default
      if (Object.values(defaults).includes(pkg)) continue;

      const cat = this.categorizeApp(pkg);
      result.user.push({ pkg, label, cat });
    }

    return result;
  }

  private categorizeApp(pkg: string): string {
    const p = pkg.toLowerCase();
    if (p.includes('whatsapp') || p.includes('telegram') || p.includes('msg')) return 'messaging';
    if (p.includes('instagram') || p.includes('twitter') || p.includes('facebook') || p.includes('social')) return 'social';
    if (p.includes('youtube') || p.includes('netflix') || p.includes('hotstar') || p.includes('media')) return 'media';
    if (p.includes('game') || p.includes('pubg')) return 'game';
    if (p.includes('pay') || p.includes('bank')) return 'finance';
    return 'other';
  }

  public async scanCapabilities(): Promise<any> {
    console.log('[DNAScanner] Scanning capabilities...');
    const granted = await NativeDeviceDNA.getGrantedPermissions();
    const a11y = await NativeDeviceDNA.isAccessibilityEnabled();
    const tier = PrivilegeManager.getCurrentTier();

    return {
      v: 1,
      tier,
      permissions: {
        granted,
        self_grantable: ["CAMERA", "RECORD_AUDIO", "READ_CONTACTS"],
        needs_user: ["BIND_ACCESSIBILITY_SERVICE"]
      },
      tools: ["execute_rootless_shell", "toggle_tile", "get_system_intelligence", "manage_notifications", "control_network", "manage_ghost_overlay", "delegate_task_to_mac"],
      tools_unavailable: !a11y ? {"capture_and_tap_ui": "accessibility not enabled"} : {},
      accessibility: a11y,
      oem: this.buildOemCommands(this.lastManufacturer)
    };
  }

  /**
   * Build OEM-specific camera commands based on the device manufacturer.
   * Prioritizes the OEM's own camera package before falling back to AOSP.
   */
  private buildOemCommands(mfr: string): Record<string, string> {
    const m = mfr.toLowerCase();

    // Detect the right front-camera launch command for this OEM
    let frontCam: string;
    if (m.includes('vivo') || m.includes('iqoo')) {
      // Vivo/iQOO: FuntouchOS uses com.android.camera with CAMERA_FACING extra
      frontCam = "am start -a android.media.action.STILL_IMAGE_CAMERA --ei android.intent.extras.CAMERA_FACING 1 -n com.android.camera/.Camera || am start -a android.media.action.STILL_IMAGE_CAMERA --ei android.intent.extras.CAMERA_FACING 1";
    } else if (m.includes('samsung')) {
      frontCam = "am start -n com.sec.android.app.camera/.Camera --ei EXTRA_CAMERA_FACING 1 || am start -a android.media.action.STILL_IMAGE_CAMERA --ei android.intent.extras.CAMERA_FACING 1";
    } else if (m.includes('xiaomi') || m.includes('redmi') || m.includes('poco')) {
      frontCam = "am start -a android.media.action.STILL_IMAGE_CAMERA --ei android.intent.extras.CAMERA_FACING 1 -n com.android.camera/.Camera || am start -a android.media.action.STILL_IMAGE_CAMERA --ei android.intent.extras.CAMERA_FACING 1";
    } else if (m.includes('oppo') || m.includes('realme') || m.includes('oneplus')) {
      frontCam = "am start -a android.media.action.STILL_IMAGE_CAMERA --ei android.intent.extras.CAMERA_FACING 1 -n com.oppo.camera/.Camera || am start -a android.media.action.STILL_IMAGE_CAMERA --ei android.intent.extras.CAMERA_FACING 1";
    } else {
      // AOSP / Pixel / Stock Android
      frontCam = "am start -a android.media.action.STILL_IMAGE_CAMERA --ei android.intent.extras.CAMERA_FACING 1";
    }

    const shutter = "input keyevent 27 || input keyevent 25";
    const screenshot = "f=/sdcard/nukky_screenshot_$(date +%s).png; screencap -p $f && echo $f";

    return {
      camera_launch_back: "am start -a android.media.action.STILL_IMAGE_CAMERA",
      camera_launch_front: frontCam,
      camera_shutter: shutter,
      selfie_sequence: `${frontCam}; sleep 3; ${shutter}; sleep 2; ${screenshot}`,
      screenshot,
      volume_up: "input keyevent 24",
      volume_down: "input keyevent 25",
      power: "input keyevent 26",
      back: "input keyevent 4",
      home: "input keyevent 3",
      recents: "input keyevent 187"
    };
  }
}

/**
 * ═════════════════════════════════════════════════
 * DEVICE DNA CONTROLLER
 * ═════════════════════════════════════════════════
 */
class DeviceDNAService {
  private persistence = new DNAPersistence();
  private scanner = new DNAScanner();
  
  public data = {
    hardware: null as any,
    apps: null as any,
    capabilities: null as any,
    learnings: null as any
  };

  /**
   * Initializes DeviceDNA. Loads from disk if fresh, else runs scan.
   */
  public async boot(): Promise<void> {
    console.log('[DeviceDNA] Boot sequence initiated...');
    
    // Hardware DNA is fresh for 24 hours
    if (await this.persistence.isFresh('device_dna', 24 * 60 * 60 * 1000)) {
      console.log('[DeviceDNA] Hardware DNA is fresh, loading from disk.');
      this.data.hardware = await this.persistence.load('device_dna');
    } else {
      await this.fullScanHardware();
    }

    // Capabilities reset/reload on boot to match current state
    await this.scanCapabilities();
    await this.scanApps();
    
    // Learnings strictly from disk
    this.data.learnings = await this.persistence.load('task_learnings') || { v: 1, learnings: [] };

    // Register dynamic package listeners
    await NativeDeviceDNA.startPackageListener();
    DeviceEventEmitter.addListener('onPackageAdded', (event: any) => {
      console.log(`[DeviceDNA] New app installed: ${event.packageName}`);
      this.incrementalAppUpdate();
    });
    DeviceEventEmitter.addListener('onPackageRemoved', (event: any) => {
      console.log(`[DeviceDNA] App removed: ${event.packageName}`);
      this.incrementalAppUpdate();
    });

    if (this.data.hardware) {
      PrivilegeManager.updateState({ deviceProfile: this.data.hardware });
    }
  }

  public async fullScanHardware(): Promise<void> {
    this.data.hardware = await this.scanner.scanHardware();
    await this.persistence.save('device_dna', this.data.hardware);
  }

  public async scanApps(): Promise<void> {
    this.data.apps = await this.scanner.scanApps();
    await this.persistence.save('app_registry', this.data.apps);
    // Build device-specific intent catalog from installed apps
    await IntentCatalog.buildForDevice(this.data.apps);
    // Feed installed apps into CategoryRouter for unified keyword routing
    CategoryRouter.ingestFromDNA(this.data.apps);
  }

  public async scanCapabilities(): Promise<void> {
    this.data.capabilities = await this.scanner.scanCapabilities();
    await this.persistence.save('capability_map', this.data.capabilities);
  }

  public async addLearning(task: string, finding: string, status: 'confirmed' | 'failed'): Promise<void> {
    if (!this.data.learnings) {
      this.data.learnings = { v: 1, learnings: [] };
    }
    
    this.data.learnings.learnings.push({
      ts: new Date().toISOString(),
      task,
      finding,
      status
    });
    
    await this.persistence.save('task_learnings', this.data.learnings);
  }

  /**
   * Updates only a newly installed or removed application to avoid a full scan.
   */
  public async incrementalAppUpdate(): Promise<void> {
    console.log('[DeviceDNA] Incremental app update running...');
    await this.scanApps();
  }

  /**
   * Gets mapping of QS tile component names based on detected UI skin.
   */
  public getTileMap(): Record<string, string> {
    const skin = this.data.hardware?.skin || 'Stock';
    
    const baseTiles: Record<string, string> = {
      bluetooth: 'com.android.systemui/.qs.tiles.BluetoothTile',
      wifi: 'com.android.systemui/.qs.tiles.WifiTile',
      airplane: 'com.android.systemui/.qs.tiles.AirplaneModeTile',
      flashlight: 'com.android.systemui/.qs.tiles.FlashlightTile',
      rotation: 'com.android.systemui/.qs.tiles.RotationLockTile',
      dnd: 'com.android.systemui/.qs.tiles.DndTile',
      location: 'com.android.systemui/.qs.tiles.LocationTile',
      hotspot: 'com.android.systemui/.qs.tiles.HotspotTile',
      battery_saver: 'com.android.systemui/.qs.tiles.BatterySaverTile',
      data_saver: 'com.android.systemui/.qs.tiles.DataSaverTile',
    };

    if (skin === 'OneUI') {
      baseTiles.bluetooth = 'com.android.systemui/.qs.tiles.BluetoothTile';
    }

    return baseTiles;
  }
}

export const DeviceDNA = new DeviceDNAService();
