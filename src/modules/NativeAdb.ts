/**
 * NativeAdb — Wireless Debugging ADB Client (libadb-android)
 *
 * THIS IS NOT Runtime.exec(). Android apps cannot run privileged shell
 * commands from their own sandbox (UID 10xxx → Permission Denied).
 *
 * Instead, NukkyAdb uses MuntashirAkon's libadb-android library to act
 * as a full ADB client. It connects to the device's OWN ADB daemon over
 * a TLS socket on localhost (127.0.0.1). Commands execute as UID 2000
 * (SHELL) — the same privilege level as `adb shell` from a PC.
 *
 * Setup requires one-time Wireless Debugging pairing (Android 11+):
 *   1. User enables Developer Options → Wireless Debugging
 *   2. User enters 6-digit pairing code
 *   3. libadb-android performs TLS handshake + RSA key exchange
 *   4. RSA keypair saved to SharedPreferences for auto-reconnect
 *
 * After pairing, connect() reuses saved keys — no PC needed ever again.
 */
import { NativeModules } from 'react-native';

export interface ShellResult {
  stdout: string;
  stderr: string;
  exitCode: number;
}

export interface AdbStatus {
  connected: boolean;
  paired: boolean;
  usb_bypass?: boolean;
}

export interface AdbDiscoveryResult {
  port: number;
}

interface AdbModule {
  getStatus(): Promise<AdbStatus>;
  startDiscovery(): Promise<AdbDiscoveryResult>;
  stopDiscovery(): void;
  startPairing(code: string, port: number): Promise<boolean>;
  connect(): Promise<boolean>;
  connectLocal(port: number): Promise<boolean>;
  execute(command: string, timeoutMs: number): Promise<ShellResult>;
  disconnect(): void;
}

const { NukkyAdb } = NativeModules;
export default NukkyAdb as AdbModule;
