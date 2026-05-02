import { NativeModules } from 'react-native';

const { NukkyDeviceDNA } = NativeModules;

export interface DeviceInfo {
  model: string;
  manufacturer: string;
  androidVersion: string;
  sdkVersion: number;
  brand: string;
  device: string;
  hardware: string;
}

export default {
  /**
   * Returns a map of package names to their human-readable app labels.
   */
  getAppLabels(): Promise<Record<string, string>> {
    return NukkyDeviceDNA.getAppLabels();
  },

  /**
   * Returns a map of system roles to the default package handles them (browser, sms, dialer, home).
   */
  getDefaultApps(): Promise<Record<string, string>> {
    return NukkyDeviceDNA.getDefaultApps();
  },

  /**
   * Returns a list of all permissions currently granted to the Nukky app.
   */
  getGrantedPermissions(): Promise<string[]> {
    return NukkyDeviceDNA.getGrantedPermissions();
  },

  /**
   * Checks if Nukky's Accessibility Service is currently enabled and running.
   */
  isAccessibilityEnabled(): Promise<boolean> {
    return NukkyDeviceDNA.isAccessibilityEnabled();
  },

  /**
   * Returns basic hardware identifiers from the Build class.
   */
  getDeviceInfo(): Promise<DeviceInfo> {
    return NukkyDeviceDNA.getDeviceInfo();
  },

  /**
   * Native file system access specifically for DNA JSON files so we don't need react-native-fs
   */
  saveDNAFile(filename: String, content: String): Promise<boolean> {
    return NukkyDeviceDNA.saveDNAFile(filename, content);
  },

  loadDNAFile(filename: String): Promise<string | null> {
    return NukkyDeviceDNA.loadDNAFile(filename);
  },

  startPackageListener(): Promise<boolean> {
    return NukkyDeviceDNA.startPackageListener();
  },

  stopPackageListener(): Promise<boolean> {
    return NukkyDeviceDNA.stopPackageListener();
  }
};
