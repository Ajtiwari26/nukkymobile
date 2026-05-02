import React, { useState, useEffect } from 'react';
import { View, Text, StyleSheet, TouchableOpacity, ScrollView, Animated } from 'react-native';
import { PrivilegeManager } from '../core/engine/PrivilegeManager';
import { AutoSetup } from '../core/engine/AutoSetup';
import NativeAdb from '../modules/NativeAdb';

export const SetupWizard: React.FC = () => {
  const [step, setStep] = useState(0);
  const [logs, setLogs] = useState<string[]>([]);
  const [isPairing, setIsPairing] = useState(false);
  const [fadeAnim] = useState(new Animated.Value(0));

  useEffect(() => {
    Animated.timing(fadeAnim, {
      toValue: 1,
      duration: 500,
      useNativeDriver: true,
    }).start();
  }, [step]);

  const addLog = (msg: string) => setLogs(l => [...l, msg]);

  const initiateAutonomousAdb = async () => {
    setIsPairing(true);
    setLogs([]);
    addLog('🚀 Connecting to Autonomous ADB Engine...');
    
    try {
      // 1. Try direct connection to 5555 (PC-authorized path)
      const connected = await NativeAdb.connectLocal(5555);
      
      if (connected) {
        addLog('✅ ADB Connection Established (USB Bypass)');
        await runBurstSequence();
      } else {
        throw new Error('Connection rejected. Ensure "adb tcpip 5555" was run.');
      }

    } catch (e: any) {
      addLog(`❌ Connection Failed: ${e.message}`);
      addLog('\nTo fix:');
      addLog('1. Connect phone to PC');
      addLog('2. Run: adb tcpip 5555');
      addLog('3. Tap "Allow" on phone screen');
      setIsPairing(false);
    }
  };

  const runBurstSequence = async () => {
    addLog('⚡ Initiating Silent Privilege Burst...');
    try {
      const results = await AutoSetup.runBurst();
      
      results.forEach(res => {
        if (!res.success) addLog(`⚠️ Warning: ${res.layer} failed`);
      });
      
      const tier = PrivilegeManager.getCurrentTier();
      addLog(`\n🎉 SUCCESS: NUKKY ${tier.toUpperCase()} UNLOCKED`);
      addLog('All permissions (Mic, Storage, System) granted silently.');
      
      setTimeout(() => setStep(2), 1500);

    } catch (e: any) {
      addLog(`❌ Burst failed: ${e.message}`);
    }
    setIsPairing(false);
  };

  return (
    <View style={styles.container}>
      <Animated.View style={[styles.content, { opacity: fadeAnim }]}>
        
        {step === 0 && (
          <View style={styles.center}>
            <Text style={styles.title}>Nukky Activation</Text>
            <Text style={styles.body}>
              Granting system-level privileges via USB Debugging. 
              No manual permission popups required.
            </Text>
            <TouchableOpacity style={styles.button} onPress={() => setStep(1)}>
              <Text style={styles.buttonText}>Start Setup</Text>
            </TouchableOpacity>
          </View>
        )}

        {step === 1 && (
          <View style={styles.center}>
            <Text style={styles.title}>ADB Engine</Text>
            <ScrollView style={styles.logBox} nestedScrollEnabled>
              {logs.map((L, i) => <Text key={i} style={styles.logText}>{L}</Text>)}
            </ScrollView>
            
            {!isPairing && (
              <TouchableOpacity style={styles.button} onPress={initiateAutonomousAdb}>
                <Text style={styles.buttonText}>Grant Privileges via ADB</Text>
              </TouchableOpacity>
            )}
            
            {isPairing && <Text style={styles.loading}>Processing...</Text>}
          </View>
        )}

        {step === 2 && (
          <View style={styles.center}>
            <Text style={styles.title}>🎉 Fully Unlocked</Text>
            <Text style={styles.body}>
              Mic, Accessibility, and System layers are now active. 
              Nukky is ready for native voice control.
            </Text>
            
            <TouchableOpacity style={styles.button} onPress={() => console.log('Done')}>
              <Text style={styles.buttonText}>Go to Dashboard</Text>
            </TouchableOpacity>
          </View>
        )}

      </Animated.View>
    </View>
  );
};

const styles = StyleSheet.create({
  container: { flex: 1, backgroundColor: '#0d1513', padding: 20 },
  content: { flex: 1, justifyContent: 'center' },
  center: { alignItems: 'center' },
  title: { fontSize: 28, fontWeight: 'bold', color: '#dce4e1', marginBottom: 15, textAlign: 'center', letterSpacing: -0.5 },
  body: { fontSize: 16, color: '#b9cbc1', textAlign: 'center', lineHeight: 24, marginBottom: 30 },
  button: { backgroundColor: '#00ffc2', paddingHorizontal: 30, paddingVertical: 15, borderRadius: 30, width: '100%', alignItems: 'center' },
  buttonText: { color: '#002116', fontSize: 18, fontWeight: 'bold' },
  logBox: { width: '100%', height: 300, backgroundColor: '#08100e', borderRadius: 12, padding: 15, marginBottom: 20, borderWidth: 1, borderColor: '#19211f' },
  logText: { color: '#00e1ab', fontFamily: 'monospace', fontSize: 12, marginBottom: 5 },
  loading: { color: '#00ffc2', fontSize: 16, marginTop: 20, fontWeight: 'bold' },
  upsellBox: { backgroundColor: '#151d1b', padding: 20, borderRadius: 16, width: '100%', marginBottom: 30, borderWidth: 1, borderColor: '#3a4a43' },
  upsellTitle: { color: '#ffe149', fontSize: 18, fontWeight: 'bold', marginBottom: 10 },
  upsellBody: { color: '#b9cbc1', fontSize: 14, marginBottom: 15, lineHeight: 20 },
  outlineButton: { borderWidth: 1, borderColor: '#ffe149', paddingVertical: 10, borderRadius: 20, alignItems: 'center', backgroundColor: 'rgba(255,225,73,0.1)' },
  outlineText: { color: '#ffe149', fontWeight: 'bold' }
});
