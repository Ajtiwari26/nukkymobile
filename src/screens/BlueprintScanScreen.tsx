/**
 * BlueprintScanScreen.tsx — App Orienteering Entry Point
 *
 * Lets the user select an installed app from the native Android launcher
 * app list and start a Guided Blueprint Builder session.
 *
 * This screen lives in Settings. During the actual scan, the target app
 * is in the foreground — Nukky drives via the GhostOverlayService HUD.
 */

import React, { useState, useEffect, useCallback } from 'react';
import {
  View,
  Text,
  StyleSheet,
  TouchableOpacity,
  ScrollView,
  ActivityIndicator,
  NativeModules,
  Alert,
  DeviceEventEmitter,
} from 'react-native';
import { BlueprintScanner, ScanEvent, ScanState, ScannedScreen } from '../core/engine/BlueprintScanner';
import { AppBlueprintDB } from '../core/engine/AppBlueprintDB';

const { NukkyScanner, AdbModule } = NativeModules;

interface InstalledApp {
  packageName: string;
  label: string;
  isRuntimeScanned: boolean;
  scannedAt?: number;
  screenCount?: number;
  edgeCount?: number;
}

export default function BlueprintScanScreen() {
  const [apps, setApps]               = useState<InstalledApp[]>([]);
  const [loading, setLoading]         = useState(true);
  const [scanState, setScanState]     = useState<ScanState>('IDLE');
  const [activeApp, setActiveApp]     = useState<string | null>(null);
  const [sessionLog, setSessionLog]   = useState<string[]>([]);
  const [stackDepth, setStackDepth]   = useState(0);
  const [screensFound, setScreensFound] = useState(0);

  // ── Load installed apps ─────────────────────────────────────────────

  useEffect(() => {
    loadInstalledApps();
  }, []);

  const loadInstalledApps = async () => {
    setLoading(true);
    try {
      // Get launcher apps via shell (pm list packages -3 lists 3rd party apps)
      // We use a curated list + adb shell pm list packages for real apps
      const result = await AdbModule?.executeShell('pm list packages -3');
      const lines: string[] = (result || '').split('\n');
      const packages = lines
        .map((l: string) => l.replace('package:', '').trim())
        .filter((p: string) => p.length > 0 && !p.includes('com.nukky'));

      const runtimeApps = AppBlueprintDB.getRuntimeProfiledApps();

      const appList: InstalledApp[] = packages.map((pkg: string) => {
        const rtBp = AppBlueprintDB.getRuntimeBlueprint(pkg);
        return {
          packageName: pkg,
          label: pkg.split('.').pop() || pkg,
          isRuntimeScanned: runtimeApps.includes(pkg),
          scannedAt: rtBp?.scannedAt,
          screenCount: rtBp?.totalScreens,
          edgeCount: rtBp?.confirmedEdges,
        };
      });

      // Put scanned apps first
      appList.sort((a, b) => (b.isRuntimeScanned ? 1 : 0) - (a.isRuntimeScanned ? 1 : 0));
      setApps(appList);
    } catch (e) {
      addLog('⚠️ Could not load app list');
    } finally {
      setLoading(false);
    }
  };

  // ── Scanner event listener ──────────────────────────────────────────

  useEffect(() => {
    const unsubscribe = BlueprintScanner.addListener((event: ScanEvent) => {
      switch (event.type) {
        case 'STATE_CHANGE':
          setScanState(event.state);
          if (event.state === 'DONE') {
            setActiveApp(null);
            loadInstalledApps(); // reload to show updated scan stats
          }
          break;
        case 'ELEMENT_SUGGESTED':
          setStackDepth(event.depth);
          addLog(`🔍 [Depth ${event.depth}] Suggesting: "${event.element.label || event.element.id}" (${event.element.type})`);
          break;
        case 'SCREEN_SCANNED':
          setScreensFound(s => s + 1);
          addLog(`📱 Screen scanned: ${event.screen.activityPackage} — ${event.screen.elements.length} elements`);
          break;
        case 'SESSION_DONE':
          addLog(`\n✅ Session complete!`);
          addLog(`   ${event.blueprint.totalScreens} screens mapped`);
          addLog(`   ${event.blueprint.confirmedEdges} navigation edges confirmed`);
          addLog(`   ${event.blueprint.totalElements} interactive elements recorded`);
          addLog(`   Blueprint saved to library ✅`);
          break;
        case 'ERROR':
          addLog(`❌ Error: ${event.message}`);
          break;
      }
    });
    return unsubscribe;
  }, []);

  // ── Actions ─────────────────────────────────────────────────────────

  const startScan = async (app: InstalledApp) => {
    if (scanState !== 'IDLE') return;

    if (app.isRuntimeScanned) {
      Alert.alert(
        'Re-scan App?',
        `${app.label} already has a blueprint with ${app.screenCount} screens. Starting a new scan will merge new discoveries.`,
        [
          { text: 'Cancel', style: 'cancel' },
          { text: 'Re-scan', onPress: () => doStartScan(app) },
        ]
      );
    } else {
      doStartScan(app);
    }
  };

  const doStartScan = async (app: InstalledApp) => {
    setActiveApp(app.packageName);
    setSessionLog([]);
    setScreensFound(0);
    setStackDepth(0);
    addLog(`🚀 Starting orientation for ${app.label}`);
    addLog(`   Opening app...`);
    addLog(`   The app will launch in a moment.`);
    addLog(`   Follow the green arrow pointer to explore.`);
    await BlueprintScanner.startSession(app.packageName);
  };

  const addLog = (msg: string) => {
    setSessionLog(prev => [...prev.slice(-50), msg]); // keep last 50 lines
  };

  // ── Render ──────────────────────────────────────────────────────────

  const isScanning = scanState !== 'IDLE' && scanState !== 'DONE';

  return (
    <View style={styles.container}>
      {/* Header */}
      <View style={styles.header}>
        <Text style={styles.title}>🧭 App Orienteering</Text>
        <Text style={styles.subtitle}>
          Guide Nukky through any app to build a perfect navigation blueprint
        </Text>
      </View>

      {/* Active Session Panel */}
      {isScanning && (
        <View style={styles.sessionPanel}>
          <View style={styles.sessionHeader}>
            <ActivityIndicator color="#00E676" size="small" />
            <Text style={styles.sessionTitle}>
              {'  '}Scanning{activeApp ? ` · ${activeApp.split('.').pop()}` : ''}
            </Text>
            <View style={styles.sessionStats}>
              <Text style={styles.statBadge}>Depth {stackDepth}</Text>
              <Text style={styles.statBadge}>{screensFound} screens</Text>
            </View>
          </View>
          <Text style={styles.sessionHint}>
            📱 The target app is now in your foreground.{'\n'}
            Follow the green arrow → tap elements → use the HUD buttons to explore or skip.
          </Text>
          <ScrollView style={styles.logArea} ref={ref => ref?.scrollToEnd()}>
            {sessionLog.map((line, i) => (
              <Text key={i} style={styles.logLine}>{line}</Text>
            ))}
          </ScrollView>
        </View>
      )}

      {/* App List */}
      {!isScanning && (
        <>
          <View style={styles.sectionHeader}>
            <Text style={styles.sectionTitle}>Installed Apps</Text>
            <TouchableOpacity onPress={loadInstalledApps}>
              <Text style={styles.refreshBtn}>↻ Refresh</Text>
            </TouchableOpacity>
          </View>

          {loading ? (
            <ActivityIndicator color="#00E676" style={{ marginTop: 32 }} />
          ) : (
            <ScrollView style={styles.appList}>
              {apps.map(app => (
                <TouchableOpacity
                  key={app.packageName}
                  style={[styles.appCard, app.isRuntimeScanned && styles.appCardScanned]}
                  onPress={() => startScan(app)}
                >
                  <View style={styles.appIcon}>
                    <Text style={styles.appIconText}>
                      {app.isRuntimeScanned ? '✅' : '⚪'}
                    </Text>
                  </View>
                  <View style={styles.appInfo}>
                    <Text style={styles.appLabel}>{app.label}</Text>
                    <Text style={styles.appPkg}>{app.packageName}</Text>
                    {app.isRuntimeScanned && (
                      <Text style={styles.appScanned}>
                        {app.screenCount} screens · {app.edgeCount} nav edges · Last: {
                          app.scannedAt ? new Date(app.scannedAt).toLocaleDateString() : '?'
                        }
                      </Text>
                    )}
                    {!app.isRuntimeScanned && (
                      <Text style={styles.appNotScanned}>Not yet scanned</Text>
                    )}
                  </View>
                  <Text style={styles.startBtn}>
                    {app.isRuntimeScanned ? 'Re-scan' : 'Start →'}
                  </Text>
                </TouchableOpacity>
              ))}
              {apps.length === 0 && (
                <Text style={styles.emptyText}>No installed apps found</Text>
              )}
            </ScrollView>
          )}
        </>
      )}
    </View>
  );
}

// ─────────────────────────────────────────────────────────────────────
//  Styles
// ─────────────────────────────────────────────────────────────────────

const styles = StyleSheet.create({
  container: {
    flex: 1,
    backgroundColor: '#0d1513',
    padding: 16,
  },
  header: {
    marginBottom: 20,
    marginTop: 10,
  },
  title: {
    fontFamily: 'Manrope-Bold',
    fontSize: 22,
    color: '#fbfffa',
    letterSpacing: -0.3,
  },
  subtitle: {
    fontFamily: 'PlusJakartaSans-Regular',
    fontSize: 13,
    color: '#8fa89e',
    marginTop: 4,
  },

  // Session panel
  sessionPanel: {
    backgroundColor: '#151d1b',
    borderRadius: 24,
    padding: 20,
    marginBottom: 16,
    flex: 1,
  },
  sessionHeader: {
    flexDirection: 'row',
    alignItems: 'center',
    marginBottom: 10,
  },
  sessionTitle: {
    fontFamily: 'Manrope-SemiBold',
    color: '#00e1ab',
    fontSize: 14,
    flex: 1,
  },
  sessionStats: {
    flexDirection: 'row',
    gap: 6,
  },
  statBadge: {
    backgroundColor: '#2e3634',
    color: '#b9cbc1',
    fontFamily: 'PlusJakartaSans-SemiBold',
    fontSize: 11,
    paddingHorizontal: 8,
    paddingVertical: 3,
    borderRadius: 12,
  },
  sessionHint: {
    fontFamily: 'PlusJakartaSans-Regular',
    color: '#8fa89e',
    fontSize: 12,
    lineHeight: 18,
    marginBottom: 12,
    backgroundColor: '#232c29',
    padding: 10,
    borderRadius: 12,
  },
  logArea: {
    flex: 1,
    backgroundColor: '#08100e',
    borderRadius: 12,
    padding: 12,
  },
  logLine: {
    color: '#dce4e1',
    fontSize: 11,
    fontFamily: 'monospace',
    lineHeight: 17,
  },

  // App list
  sectionHeader: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
    marginBottom: 12,
    marginTop: 8,
  },
  sectionTitle: {
    fontFamily: 'Manrope-SemiBold',
    color: '#8fa89e',
    fontSize: 14,
    textTransform: 'uppercase',
    letterSpacing: 0.8,
  },
  refreshBtn: {
    fontFamily: 'PlusJakartaSans-SemiBold',
    color: '#36ffc4',
    fontSize: 13,
  },
  appList: {
    flex: 1,
  },
  appCard: {
    flexDirection: 'row',
    alignItems: 'center',
    backgroundColor: '#151d1b',
    borderRadius: 20,
    padding: 16,
    marginBottom: 12,
  },
  appCardScanned: {
    backgroundColor: '#19211f',
  },
  appIcon: {
    width: 40,
    height: 40,
    borderRadius: 12,
    backgroundColor: '#2e3634',
    alignItems: 'center',
    justifyContent: 'center',
    marginRight: 14,
  },
  appIconText: {
    fontSize: 18,
  },
  appInfo: {
    flex: 1,
  },
  appLabel: {
    fontFamily: 'Manrope-SemiBold',
    color: '#fbfffa',
    fontSize: 16,
    textTransform: 'capitalize',
  },
  appPkg: {
    fontFamily: 'PlusJakartaSans-Medium',
    color: '#8fa89e',
    fontSize: 11,
    marginTop: 1,
  },
  appScanned: {
    fontFamily: 'PlusJakartaSans-SemiBold',
    color: '#00e1ab',
    fontSize: 11,
    marginTop: 4,
  },
  appNotScanned: {
    fontFamily: 'PlusJakartaSans-Medium',
    color: '#6b8078',
    fontSize: 11,
    marginTop: 4,
    fontStyle: 'italic',
  },
  startBtn: {
    fontFamily: 'PlusJakartaSans-Bold',
    color: '#36ffc4',
    fontSize: 13,
    backgroundColor: '#1a2a22',
    paddingHorizontal: 12,
    paddingVertical: 6,
    borderRadius: 16,
    overflow: 'hidden',
  },
  emptyText: {
    fontFamily: 'PlusJakartaSans-Medium',
    color: '#6b8078',
    textAlign: 'center',
    marginTop: 40,
    fontSize: 14,
  },
});
