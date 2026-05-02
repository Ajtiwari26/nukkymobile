import { useState, useEffect, useCallback, useRef } from 'react';
import NativeAccessibility from '../modules/NativeAccessibility';
import NativeAdb from '../modules/NativeAdb';
import NativeOverlay from '../modules/NativeOverlay';
import NativeRoot from '../modules/NativeRoot';
import { PermissionsAndroid, Platform } from 'react-native';

export interface PermissionStates {
  adbPaired: boolean;
  adbConnected: boolean;
  usbBypass: boolean;
  accessibilityEnabled: boolean;
  overlayPermission: boolean;
  isRooted: boolean;
  micPermission: boolean;
  allGranted: boolean;
  grantedCount: number;
}

const POLL_INTERVAL_MS = 3000;

export function usePermissions(): {
  permissions: PermissionStates;
  refresh: () => Promise<void>;
  enableAccessibility: () => Promise<boolean>;
  enableOverlay: () => Promise<boolean>;
} {
  // Add ref to ensure we only probe the expensive shell layer ONCE per session
  const hasProbed = useRef(false);

  const [permissions, setPermissions] = useState<PermissionStates>({
    adbPaired: false,
    adbConnected: false,
    usbBypass: false,
    accessibilityEnabled: false,
    overlayPermission: false,
    isRooted: false,
    micPermission: false,
    allGranted: false,
    grantedCount: 0,
  });

  const refresh = useCallback(async () => {
    try {
      const [adbStatus, accessibilityEnabled, overlayPermission, isRooted] =
        await Promise.all([
          NativeAdb.getStatus().catch(() => ({ paired: false, connected: false, usb_bypass: false })),
          NativeAccessibility.isServiceEnabled().catch(() => false),
          NativeOverlay.canDrawOverlays().catch(() => false),
          NativeRoot.checkRootAccess().catch(() => false),
        ]);

      const micPermission = Platform.OS === 'android' 
        ? await PermissionsAndroid.check(PermissionsAndroid.PERMISSIONS.RECORD_AUDIO) 
        : true;

      // If ADB is connected, we consider permissions granted even if the OS-level check
      // is lagging, because we run the PM GRANT burst.
      const isAdbOnline = adbStatus.connected;

      const grantedCount =
        (isAdbOnline ? 1 : 0) +
        (accessibilityEnabled ? 1 : 0) +
        (overlayPermission ? 1 : 0) +
        (micPermission || isAdbOnline ? 1 : 0);
        
      // AUTO-RECONNECT LOGIC: if not connected, try resurrecting!
      if (!isAdbOnline) {
        if (adbStatus.usb_bypass) {
           NativeAdb.connectLocal(5555).catch(() => {});
        } else if (adbStatus.paired) {
           NativeAdb.connect().catch(() => {});
        }
      }

      setPermissions({
        adbPaired: adbStatus.paired,
        adbConnected: isAdbOnline,
        usbBypass: adbStatus.usb_bypass || false,
        accessibilityEnabled,
        overlayPermission,
        isRooted,
        micPermission: micPermission || isAdbOnline,
        allGranted: grantedCount >= 4,
        grantedCount,
      });
      
      // Keep the internal PrivilegeManager engine perfectly in sync with live status
      if (isAdbOnline && !hasProbed.current) {
         hasProbed.current = true;
         require('../core/engine/PrivilegeManager').PrivilegeManager.probe().catch(() => {});
      }
    } catch (e) {
      console.warn('[usePermissions] refresh error:', e);
    }
  }, []);

  useEffect(() => {
    refresh();
    const timer = setInterval(refresh, POLL_INTERVAL_MS);
    return () => clearInterval(timer);
  }, [refresh]);

  const enableAccessibility = useCallback(async () => {
    try {
      await NativeAccessibility.openAccessibilitySettings();
      return true; // user redirected to settings
    } catch (e) {
      console.warn('[usePermissions] enableAccessibility error:', e);
      return false;
    }
  }, []);

  const enableOverlay = useCallback(async () => {
    try {
      await NativeOverlay.requestOverlayPermission();
      return true; // user redirected to settings
    } catch (e) {
      console.warn('[usePermissions] enableOverlay error:', e);
      return false;
    }
  }, []);

  const requestMic = useCallback(async () => {
    // If ADB is connected, we've already granted this via pm grant in AutoSetup!
    if (permissions.adbConnected) return true;

    if (Platform.OS === 'android') {
      const granted = await PermissionsAndroid.request(PermissionsAndroid.PERMISSIONS.RECORD_AUDIO);
      await refresh();
      return granted === PermissionsAndroid.RESULTS.GRANTED;
    }
    return true;
  }, [permissions.adbConnected, refresh]);

  return { permissions, refresh, enableAccessibility, enableOverlay, requestMic };
}
