import React, { useState, useEffect, useRef } from 'react';
import {
  View, Text, StyleSheet, ScrollView, TouchableOpacity,
  TextInput, Animated, Dimensions, BackHandler,
} from 'react-native';
import { LocalServerManager, LocalServerConfig, ServerMode } from '../core/api/LocalServerManager';

const { width: SCREEN_WIDTH } = Dimensions.get('window');

// Preset configurations for quick setup
const OUTPUT_TOKEN_PRESETS = [
  { label: 'Quick', value: 512, icon: '⚡', desc: 'Short, snappy replies' },
  { label: 'Balanced', value: 1024, icon: '⚖️', desc: 'Good for most tasks' },
  { label: 'Detailed', value: 2048, icon: '📝', desc: 'Longer, thorough responses' },
  { label: 'Maximum', value: 4096, icon: '🔥', desc: 'Full context window' },
];

const CONTEXT_WINDOW_OPTIONS = [
  { label: 'None', value: 0, desc: 'No memory — each message is standalone' },
  { label: '1 Exchange', value: 1, desc: 'Remembers 1 previous Q&A pair' },
  { label: '2 Exchanges', value: 2, desc: 'Remembers 2 previous Q&A pairs' },
  { label: '3 Exchanges', value: 3, desc: 'Remembers 3 previous Q&A pairs' },
  { label: '5 Exchanges', value: 5, desc: 'Deep memory — may slow responses' },
];

interface Props {
  onBack: () => void;
}

export const ModelSettingsPage: React.FC<Props> = ({ onBack }) => {
  const [maxOutputTokens, setMaxOutputTokens] = useState(2048);
  const [contextWindowSize, setContextWindowSize] = useState(2);
  const [systemPrompt, setSystemPrompt] = useState('You are Nukky, a helpful AI assistant running locally on this device. Be concise and helpful.');
  const [temperature, setTemperature] = useState(0.7);
  const [useGpu, setUseGpu] = useState(true);
  const [extendedThinking, setExtendedThinking] = useState(false);
  const [serverMode, setServerMode] = useState<ServerMode>('kill_on_close');
  const [hasChanges, setHasChanges] = useState(false);
  const [savedFeedback, setSavedFeedback] = useState(false);
  
  const slideAnim = useRef(new Animated.Value(SCREEN_WIDTH)).current;
  const saveFlashAnim = useRef(new Animated.Value(0)).current;

  useEffect(() => {
    Animated.spring(slideAnim, {
      toValue: 0,
      useNativeDriver: true,
      tension: 65,
      friction: 11,
    }).start();

    loadSettings();
  }, []);

  // Intercept Android hardware back button
  useEffect(() => {
    const backAction = () => {
      handleBack();
      return true; // Prevent default (app exit)
    };
    const sub = BackHandler.addEventListener('hardwareBackPress', backAction);
    return () => sub.remove();
  }, [maxOutputTokens, contextWindowSize, systemPrompt, temperature, useGpu, extendedThinking, serverMode]);

  const loadSettings = async () => {
    const config = await LocalServerManager.getConfig();
    setMaxOutputTokens(config.maxOutputTokens ?? 2048);
    setContextWindowSize(config.contextWindowSize ?? 2);
    setSystemPrompt(config.systemPrompt || 'You are Nukky, a helpful AI assistant running locally on this device. Be concise and helpful.');
    setTemperature(config.temperature ?? 0.7);
    setUseGpu(config.useGpu ?? true);
    setExtendedThinking(config.extendedThinking ?? false);
    setServerMode(config.serverMode || 'kill_on_close');
  };

  const handleSave = async () => {
    const config = await LocalServerManager.getConfig();
    const updated: LocalServerConfig = {
      ...config,
      maxOutputTokens,
      contextWindowSize,
      systemPrompt,
      temperature,
      useGpu,
      extendedThinking,
      serverMode,
    };
    await LocalServerManager.saveConfig(updated);
    setHasChanges(false);
    setSavedFeedback(true);
    
    Animated.sequence([
      Animated.timing(saveFlashAnim, { toValue: 1, duration: 200, useNativeDriver: true }),
      Animated.timing(saveFlashAnim, { toValue: 0, duration: 1500, useNativeDriver: true }),
    ]).start(() => setSavedFeedback(false));
  };

  const handleReset = async () => {
    setMaxOutputTokens(2048);
    setContextWindowSize(2);
    setSystemPrompt('You are Nukky, a helpful AI assistant running locally on this device. Be concise and helpful.');
    setTemperature(0.7);
    setUseGpu(true);
    setExtendedThinking(false);
    setServerMode('kill_on_close');
    setHasChanges(true);
  };

  const markChanged = () => setHasChanges(true);

  const handleBack = async () => {
    // Always save current state on back navigation
    try {
      const config = await LocalServerManager.getConfig();
      const updated: LocalServerConfig = {
        ...config,
        maxOutputTokens,
        contextWindowSize,
        systemPrompt,
        temperature,
        useGpu,
        extendedThinking,
        serverMode,
      };
      await LocalServerManager.saveConfig(updated);
      console.log('[ModelSettings] Saved on back:', JSON.stringify({ maxOutputTokens, contextWindowSize, temperature, extendedThinking, serverMode }));
    } catch (e) {
      console.error('[ModelSettings] Failed to save on back:', e);
    }
    Animated.timing(slideAnim, {
      toValue: SCREEN_WIDTH,
      duration: 250,
      useNativeDriver: true,
    }).start(() => onBack());
  };

  // Estimate tokens used by system prompt (~1 token per 4 chars)
  const estimatedSysTokens = Math.ceil(systemPrompt.length / 4);
  const estimatedContextTokens = contextWindowSize * 200; // ~200 tokens per exchange
  const availableOutputTokens = Math.max(0, 4096 - estimatedSysTokens - estimatedContextTokens);

  return (
    <Animated.View style={[styles.container, { transform: [{ translateX: slideAnim }] }]}>
      {/* Header */}
      <View style={styles.header}>
        <TouchableOpacity onPress={handleBack} style={styles.backButton} activeOpacity={0.7}>
          <Text style={styles.backArrow}>←</Text>
        </TouchableOpacity>
        <View style={styles.headerTextBlock}>
          <Text style={styles.headerTitle}>Model Settings</Text>
          <Text style={styles.headerSubtitle}>Fine-tune your local inference engine</Text>
        </View>
      </View>

      {/* Token Budget Indicator */}
      <View style={styles.budgetCard}>
        <Text style={styles.budgetTitle}>Token Budget</Text>
        <View style={styles.budgetBarContainer}>
          <View style={[styles.budgetSegment, styles.budgetSystem, { flex: estimatedSysTokens }]} />
          <View style={[styles.budgetSegment, styles.budgetContext, { flex: estimatedContextTokens || 1 }]} />
          <View style={[styles.budgetSegment, styles.budgetOutput, { flex: Math.min(maxOutputTokens, availableOutputTokens) }]} />
          <View style={[styles.budgetSegment, styles.budgetFree, { flex: Math.max(0, 4096 - estimatedSysTokens - estimatedContextTokens - maxOutputTokens) }]} />
        </View>
        <View style={styles.budgetLegend}>
          <View style={styles.legendItem}>
            <View style={[styles.legendDot, { backgroundColor: '#00e1ab' }]} />
            <Text style={styles.legendLabel}>System ({estimatedSysTokens})</Text>
          </View>
          <View style={styles.legendItem}>
            <View style={[styles.legendDot, { backgroundColor: '#7c4dff' }]} />
            <Text style={styles.legendLabel}>Context ({estimatedContextTokens})</Text>
          </View>
          <View style={styles.legendItem}>
            <View style={[styles.legendDot, { backgroundColor: '#ffb000' }]} />
            <Text style={styles.legendLabel}>Output ({maxOutputTokens})</Text>
          </View>
        </View>
      </View>

      <ScrollView
        style={styles.scrollBody}
        contentContainerStyle={styles.scrollContent}
        showsVerticalScrollIndicator={false}
      >
        {/* System Prompt */}
        <View style={styles.section}>
          <View style={styles.sectionHeader}>
            <Text style={styles.sectionIcon}>💬</Text>
            <View>
              <Text style={styles.sectionTitle}>System Prompt</Text>
              <Text style={styles.sectionDesc}>Instructions sent with every message</Text>
            </View>
          </View>

          <TextInput
            style={styles.promptInput}
            value={systemPrompt}
            onChangeText={(v) => { setSystemPrompt(v); markChanged(); }}
            multiline
            numberOfLines={4}
            placeholder="Enter system instructions..."
            placeholderTextColor="#5a6e64"
          />
          <Text style={styles.charCount}>
            {systemPrompt.length} chars · ~{estimatedSysTokens} tokens
          </Text>
        </View>

        {/* Section 1: Output Tokens */}
        <View style={styles.section}>
          <View style={styles.sectionHeader}>
            <Text style={styles.sectionIcon}>📊</Text>
            <View>
              <Text style={styles.sectionTitle}>Max Output Tokens</Text>
              <Text style={styles.sectionDesc}>Maximum length of generated responses</Text>
            </View>
          </View>

          <View style={styles.presetGrid}>
            {OUTPUT_TOKEN_PRESETS.map(preset => (
              <TouchableOpacity
                key={preset.value}
                style={[
                  styles.presetCard,
                  maxOutputTokens === preset.value && styles.presetCardActive,
                ]}
                onPress={() => { setMaxOutputTokens(preset.value); markChanged(); }}
                activeOpacity={0.7}
              >
                <Text style={styles.presetIcon}>{preset.icon}</Text>
                <Text style={[
                  styles.presetLabel,
                  maxOutputTokens === preset.value && styles.presetLabelActive,
                ]}>{preset.label}</Text>
                <Text style={styles.presetValue}>{preset.value}</Text>
                <Text style={styles.presetDesc}>{preset.desc}</Text>
              </TouchableOpacity>
            ))}
          </View>

          {/* Custom value input */}
          <View style={styles.customInputRow}>
            <Text style={styles.customLabel}>Custom Value</Text>
            <View style={{ alignItems: 'flex-end' }}>
              <TextInput
                accessibilityLabel="input-token-limit"
                style={styles.customInput}
                value={maxOutputTokens.toString()}
                onChangeText={(v) => {
                  const num = parseInt(v, 10);
                  if (!isNaN(num) && num > 0 && num <= 40960) {
                    setMaxOutputTokens(num);
                    markChanged();
                  }
                }}
                keyboardType="numeric"
                maxLength={5}
              />
              {maxOutputTokens > 8192 && (
                <Text style={{ fontSize: 10, color: '#ffb4ab', marginTop: -4 }}>
                  High RAM Usage Warning
                </Text>
              )}
            </View>
          </View>
        </View>

        {/* Section 2: Context Memory */}
        <View style={styles.section}>
          <View style={styles.sectionHeader}>
            <Text style={styles.sectionIcon}>🧠</Text>
            <View>
              <Text style={styles.sectionTitle}>Context Memory</Text>
              <Text style={styles.sectionDesc}>How many previous exchanges the model remembers</Text>
            </View>
          </View>

          {CONTEXT_WINDOW_OPTIONS.map(opt => (
            <TouchableOpacity
              key={opt.value}
              style={[
                styles.contextOption,
                contextWindowSize === opt.value && styles.contextOptionActive,
              ]}
              onPress={() => { setContextWindowSize(opt.value); markChanged(); }}
              activeOpacity={0.7}
            >
              <View style={styles.contextOptionLeft}>
                <View style={[
                  styles.radioOuter,
                  contextWindowSize === opt.value && styles.radioOuterActive,
                ]}>
                  {contextWindowSize === opt.value && <View style={styles.radioInner} />}
                </View>
                <View>
                  <Text style={[
                    styles.contextLabel,
                    contextWindowSize === opt.value && styles.contextLabelActive,
                  ]}>{opt.label}</Text>
                  <Text style={styles.contextDesc}>{opt.desc}</Text>
                </View>
              </View>
              <Text style={styles.contextTokenEst}>~{opt.value * 200} tok</Text>
            </TouchableOpacity>
          ))}
        </View>

        {/* Section 3: GPU/CPU Toggle */}
        <View style={styles.section}>
          <View style={styles.sectionHeader}>
            <Text style={styles.sectionIcon}>⚡</Text>
            <View>
              <Text style={styles.sectionTitle}>Hardware Backend</Text>
              <Text style={styles.sectionDesc}>Choose between Fast GPU or Stable CPU</Text>
            </View>
          </View>

          <View style={styles.rowToggle}>
            <TouchableOpacity
              accessibilityLabel="toggle-use-gpu"
              style={[styles.toggleBtn, useGpu && styles.toggleBtnActive]}
              onPress={() => { setUseGpu(true); markChanged(); }}
              activeOpacity={0.7}
            >
              <Text style={[styles.toggleBtnText, useGpu && styles.toggleBtnTextActive]}>GPU (Faster)</Text>
            </TouchableOpacity>
            <TouchableOpacity
              style={[styles.toggleBtn, !useGpu && styles.toggleBtnActive]}
              onPress={() => { setUseGpu(false); markChanged(); }}
              activeOpacity={0.7}
            >
              <Text style={[styles.toggleBtnText, !useGpu && styles.toggleBtnTextActive]}>CPU (Stable)</Text>
            </TouchableOpacity>
          </View>
        </View>

        {/* Section 4: Extended Thinking */}
        <View style={styles.section}>
          <View style={styles.sectionHeader}>
            <Text style={styles.sectionIcon}>🤔</Text>
            <View style={{ flex: 1 }}>
              <Text style={styles.sectionTitle}>Extended Thinking</Text>
              <Text style={styles.sectionDesc}>Forces the model to think step-by-step and streams thoughts live</Text>
            </View>
          </View>

          <TouchableOpacity
            accessibilityLabel="toggle-extended-thinking"
            style={[styles.switchTrack, extendedThinking && styles.switchTrackActive]}
            activeOpacity={0.8}
            onPress={() => { setExtendedThinking(!extendedThinking); markChanged(); }}
          >
            <View style={[styles.switchThumb, extendedThinking && styles.switchThumbActive]} />
          </TouchableOpacity>
        </View>

        {/* Section 5: Background Server Mode */}
        <View style={styles.section}>
          <View style={styles.sectionHeader}>
            <Text style={styles.sectionIcon}>🔋</Text>
            <View>
              <Text style={styles.sectionTitle}>Background Server Mode</Text>
              <Text style={styles.sectionDesc}>How the local AI treats background app close</Text>
            </View>
          </View>

          <View style={styles.rowToggle}>
            <TouchableOpacity
              accessibilityLabel="btn-server-kill"
              style={[styles.toggleBtn, serverMode === 'kill_on_close' && styles.toggleBtnActive]}
              onPress={() => { setServerMode('kill_on_close'); markChanged(); }}
              activeOpacity={0.7}
            >
              <Text style={styles.presetIcon}>⚡</Text>
              <Text style={[styles.toggleBtnText, serverMode === 'kill_on_close' && styles.toggleBtnTextActive]}>Instant Kill</Text>
            </TouchableOpacity>
            <TouchableOpacity
              accessibilityLabel="btn-server-sleep"
              style={[styles.toggleBtn, serverMode === 'auto_sleep' && styles.toggleBtnActive]}
              onPress={() => { setServerMode('auto_sleep'); markChanged(); }}
              activeOpacity={0.7}
            >
              <Text style={styles.presetIcon}>🌙</Text>
              <Text style={[styles.toggleBtnText, serverMode === 'auto_sleep' && styles.toggleBtnTextActive]}>Auto-Sleep</Text>
            </TouchableOpacity>
            <TouchableOpacity
              accessibilityLabel="btn-server-active"
              style={[styles.toggleBtn, serverMode === 'always_active' && styles.toggleBtnActive]}
              onPress={() => { setServerMode('always_active'); markChanged(); }}
              activeOpacity={0.7}
            >
              <Text style={styles.presetIcon}>🛡️</Text>
              <Text style={[styles.toggleBtnText, serverMode === 'always_active' && styles.toggleBtnTextActive]}>24/7 Active</Text>
            </TouchableOpacity>
          </View>
          {serverMode === 'kill_on_close' && <Text style={styles.contextDesc}>Saves max battery. Closes HTTP port instantly.</Text>}
          {serverMode === 'auto_sleep' && <Text style={styles.contextDesc}>Drops memory after 15m idle. "Cold starts" when needed.</Text>}
          {serverMode === 'always_active' && <Text style={styles.contextDesc}>Keeps 2GB+ model in RAM forever. Instant responses 24/7.</Text>}
        </View>

        {/* Section 6: Temperature */}
        <View style={styles.section}>
          <View style={styles.sectionHeader}>
            <Text style={styles.sectionIcon}>🌡️</Text>
            <View>
              <Text style={styles.sectionTitle}>Temperature</Text>
              <Text style={styles.sectionDesc}>Controls response randomness (0.0 = precise, 1.0 = creative)</Text>
            </View>
          </View>

          <View style={styles.tempRow}>
            {[0.1, 0.3, 0.5, 0.7, 0.9, 1.0].map(t => (
              <TouchableOpacity
                key={t}
                style={[styles.tempChip, temperature === t && styles.tempChipActive]}
                onPress={() => { setTemperature(t); markChanged(); }}
                activeOpacity={0.7}
              >
                <Text style={[styles.tempChipText, temperature === t && styles.tempChipTextActive]}>
                  {t.toFixed(1)}
                </Text>
              </TouchableOpacity>
            ))}
          </View>
        </View>



        {/* Reset Button */}
        <TouchableOpacity style={styles.resetButton} onPress={handleReset} activeOpacity={0.7}>
          <Text style={styles.resetText}>↺ Reset to Defaults</Text>
        </TouchableOpacity>

        <View style={{ height: 120 }} />
      </ScrollView>

      {/* Floating Save Button */}
      {hasChanges && (
        <TouchableOpacity
          style={styles.saveButton}
          onPress={handleSave}
          activeOpacity={0.8}
        >
          <Text style={styles.saveText}>Save Settings</Text>
        </TouchableOpacity>
      )}

      {/* Save Confirmation Flash */}
      {savedFeedback && (
        <Animated.View style={[styles.savedToast, { opacity: saveFlashAnim }]}>
          <Text style={styles.savedToastText}>✓ Settings Saved</Text>
        </Animated.View>
      )}
    </Animated.View>
  );
};

const styles = StyleSheet.create({
  container: {
    position: 'absolute',
    top: 0, left: 0, right: 0, bottom: 0,
    backgroundColor: '#0d1513',
    zIndex: 100,
  },

  // Header
  header: {
    flexDirection: 'row',
    alignItems: 'center',
    paddingTop: 56,
    paddingHorizontal: 20,
    paddingBottom: 20,
    backgroundColor: '#111b18',
    borderBottomWidth: 1,
    borderBottomColor: 'rgba(0, 225, 171, 0.08)',
  },
  backButton: {
    width: 44,
    height: 44,
    borderRadius: 22,
    backgroundColor: 'rgba(255,255,255,0.06)',
    alignItems: 'center',
    justifyContent: 'center',
    marginRight: 16,
  },
  backArrow: {
    fontSize: 22,
    color: '#fbfffa',
    fontWeight: '600',
  },
  headerTextBlock: {
    flex: 1,
  },
  headerTitle: {
    fontFamily: 'Manrope-Bold',
    fontSize: 22,
    color: '#fbfffa',
    letterSpacing: -0.3,
  },
  headerSubtitle: {
    fontFamily: 'PlusJakartaSans-Regular',
    fontSize: 13,
    color: '#8fd5b7',
    marginTop: 2,
  },

  // Token Budget Visualizer
  budgetCard: {
    margin: 20,
    marginBottom: 0,
    backgroundColor: '#151d1b',
    borderRadius: 20,
    padding: 16,
    borderWidth: 1,
    borderColor: 'rgba(0, 225, 171, 0.08)',
  },
  budgetTitle: {
    fontFamily: 'PlusJakartaSans-SemiBold',
    fontSize: 13,
    color: '#b9cbc1',
    marginBottom: 12,
    textTransform: 'uppercase',
    letterSpacing: 1,
  },
  budgetBarContainer: {
    flexDirection: 'row',
    height: 8,
    borderRadius: 4,
    overflow: 'hidden',
    backgroundColor: '#232c29',
    marginBottom: 12,
  },
  budgetSegment: {
    height: '100%',
  },
  budgetSystem: {
    backgroundColor: '#00e1ab',
    borderTopLeftRadius: 4,
    borderBottomLeftRadius: 4,
  },
  budgetContext: {
    backgroundColor: '#7c4dff',
  },
  budgetOutput: {
    backgroundColor: '#ffb000',
  },
  budgetFree: {
    backgroundColor: 'transparent',
  },
  budgetLegend: {
    flexDirection: 'row',
    justifyContent: 'space-around',
  },
  legendItem: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
  },
  legendDot: {
    width: 8,
    height: 8,
    borderRadius: 4,
  },
  legendLabel: {
    fontFamily: 'PlusJakartaSans-Medium',
    fontSize: 11,
    color: '#8fa89e',
  },

  // Scroll Body
  scrollBody: {
    flex: 1,
  },
  scrollContent: {
    padding: 20,
  },

  // Sections
  section: {
    backgroundColor: '#151d1b',
    borderRadius: 20,
    padding: 20,
    marginBottom: 16,
  },
  sectionHeader: {
    flexDirection: 'row',
    alignItems: 'flex-start',
    gap: 12,
    marginBottom: 20,
  },
  sectionIcon: {
    fontSize: 24,
    marginTop: 2,
  },
  sectionTitle: {
    fontFamily: 'Manrope-SemiBold',
    fontSize: 17,
    color: '#fbfffa',
    letterSpacing: -0.2,
  },
  sectionDesc: {
    fontFamily: 'PlusJakartaSans-Regular',
    fontSize: 12,
    color: '#8fa89e',
    marginTop: 2,
  },

  // Preset Grid (Output Tokens)
  presetGrid: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    gap: 10,
    marginBottom: 16,
  },
  presetCard: {
    width: (SCREEN_WIDTH - 80) / 2 - 5,
    backgroundColor: '#1a2522',
    borderRadius: 16,
    padding: 14,
  },
  presetCardActive: {
    backgroundColor: 'rgba(0, 225, 171, 0.08)',
  },
  presetIcon: {
    fontSize: 20,
    marginBottom: 6,
  },
  presetLabel: {
    fontFamily: 'PlusJakartaSans-SemiBold',
    fontSize: 14,
    color: '#b9cbc1',
    marginBottom: 2,
  },
  presetLabelActive: {
    color: '#00e1ab',
  },
  presetValue: {
    fontFamily: 'Manrope-Bold',
    fontSize: 22,
    color: '#fbfffa',
    marginBottom: 4,
  },
  presetDesc: {
    fontFamily: 'PlusJakartaSans-Regular',
    fontSize: 10,
    color: '#6b8078',
    lineHeight: 14,
  },

  // Custom Input
  customInputRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    backgroundColor: '#1a2522',
    borderRadius: 12,
    paddingHorizontal: 16,
    paddingVertical: 4,
  },
  customLabel: {
    fontFamily: 'PlusJakartaSans-Medium',
    fontSize: 13,
    color: '#8fa89e',
  },
  customInput: {
    fontFamily: 'Manrope-Bold',
    fontSize: 18,
    color: '#fbfffa',
    textAlign: 'right',
    minWidth: 80,
    paddingVertical: 10,
  },

  // Context Memory Options
  contextOption: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    paddingVertical: 14,
    paddingHorizontal: 12,
    borderRadius: 14,
    marginBottom: 6,
    backgroundColor: 'transparent',
  },
  contextOptionActive: {
    backgroundColor: 'rgba(124, 77, 255, 0.08)',
  },
  contextOptionLeft: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 14,
    flex: 1,
  },
  radioOuter: {
    width: 22,
    height: 22,
    borderRadius: 11,
    borderWidth: 2,
    borderColor: '#3a4a43',
    alignItems: 'center',
    justifyContent: 'center',
  },
  radioOuterActive: {
    borderColor: '#7c4dff',
  },
  radioInner: {
    width: 10,
    height: 10,
    borderRadius: 5,
    backgroundColor: '#7c4dff',
  },
  contextLabel: {
    fontFamily: 'PlusJakartaSans-SemiBold',
    fontSize: 14,
    color: '#dce4e1',
  },
  contextLabelActive: {
    color: '#c7b2ff',
  },
  contextDesc: {
    fontFamily: 'PlusJakartaSans-Regular',
    fontSize: 11,
    color: '#6b8078',
    marginTop: 2,
  },
  contextTokenEst: {
    fontFamily: 'Manrope-SemiBold',
    fontSize: 11,
    color: '#5a6e64',
  },

  // Temperature Chips
  tempRow: {
    flexDirection: 'row',
    gap: 8,
    flexWrap: 'wrap',
  },
  tempChip: {
    paddingHorizontal: 16,
    paddingVertical: 10,
    borderRadius: 24,
    backgroundColor: '#1a2522',
  },
  tempChipActive: {
    backgroundColor: 'rgba(255, 176, 0, 0.1)',
  },
  tempChipText: {
    fontFamily: 'Manrope-SemiBold',
    fontSize: 15,
    color: '#8fa89e',
  },
  tempChipTextActive: {
    color: '#ffb000',
  },

  // Toggle Buttons (GPU/CPU)
  rowToggle: {
    flexDirection: 'row',
    backgroundColor: '#1a2522',
    borderRadius: 14,
    padding: 4,
  },
  toggleBtn: {
    flex: 1,
    paddingVertical: 12,
    alignItems: 'center',
    borderRadius: 10,
  },
  toggleBtnActive: {
    backgroundColor: 'rgba(0, 225, 171, 0.1)',
  },
  toggleBtnText: {
    fontFamily: 'Manrope-SemiBold',
    fontSize: 14,
    color: '#8fa89e',
  },
  toggleBtnTextActive: {
    color: '#00e1ab',
    fontFamily: 'Manrope-Bold',
  },

  // Switch Track (Extended Thinking)
  switchTrack: {
    width: 52,
    height: 32,
    borderRadius: 16,
    backgroundColor: '#1a2522',
    justifyContent: 'center',
    padding: 2,
    alignSelf: 'flex-start',
    marginTop: 8,
  },
  switchTrackActive: {
    backgroundColor: 'rgba(0, 225, 171, 0.4)',
  },
  switchThumb: {
    width: 28,
    height: 28,
    borderRadius: 14,
    backgroundColor: '#5a6e64',
  },
  switchThumbActive: {
    backgroundColor: '#00e1ab',
    transform: [{ translateX: 20 }],
  },

  // System Prompt
  promptInput: {
    backgroundColor: '#1a2522',
    borderRadius: 14,
    padding: 16,
    fontFamily: 'PlusJakartaSans-Regular',
    fontSize: 14,
    color: '#fbfffa',
    minHeight: 100,
    textAlignVertical: 'top',
  },
  charCount: {
    fontFamily: 'PlusJakartaSans-Regular',
    fontSize: 11,
    color: '#5a6e64',
    textAlign: 'right',
    marginTop: 8,
  },

  // Reset Button
  resetButton: {
    alignSelf: 'center',
    paddingHorizontal: 24,
    paddingVertical: 12,
    borderRadius: 24,
    backgroundColor: 'rgba(255, 180, 171, 0.08)',
    marginTop: 8,
  },
  resetText: {
    fontFamily: 'PlusJakartaSans-Medium',
    fontSize: 13,
    color: '#ffb4ab',
  },

  // Floating Save Button
  saveButton: {
    position: 'absolute',
    bottom: 32,
    left: 24,
    right: 24,
    backgroundColor: '#00e1ab',
    borderRadius: 28,
    paddingVertical: 16,
    alignItems: 'center',
    shadowColor: '#00e1ab',
    shadowOffset: { width: 0, height: 4 },
    shadowOpacity: 0.3,
    shadowRadius: 12,
    elevation: 8,
  },
  saveText: {
    fontFamily: 'Manrope-Bold',
    fontSize: 16,
    color: '#002116',
    letterSpacing: 0.3,
  },

  // Saved Toast
  savedToast: {
    position: 'absolute',
    top: 100,
    alignSelf: 'center',
    backgroundColor: 'rgba(0, 225, 171, 0.15)',
    borderRadius: 24,
    paddingHorizontal: 24,
    paddingVertical: 12,
  },
  savedToastText: {
    fontFamily: 'PlusJakartaSans-SemiBold',
    fontSize: 14,
    color: '#00e1ab',
  },
});
