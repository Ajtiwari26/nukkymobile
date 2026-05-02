import React, { useState, useEffect, useCallback, useRef } from 'react';
import {
  View, Text, StyleSheet, ScrollView, TextInput, TouchableOpacity,
  Switch, StatusBar, Alert, ActivityIndicator, Linking, KeyboardAvoidingView, Platform, Keyboard, LogBox, Modal, Image,
  Animated, Easing
} from 'react-native';
import AsyncStorage from '@react-native-async-storage/async-storage';
import { usePermissions } from './src/hooks/usePermissions';
import { useNukkyConnection } from './src/hooks/useNukkyConnection';
import NativeOverlay from './src/modules/NativeOverlay';
import NativeAccessibility from './src/modules/NativeAccessibility';
import { ContentBlock, TaskChainStorage } from './src/core/agent/TaskChain';
import { TaskDecomposer } from './src/core/agent/TaskDecomposer';
import { CommandResolver } from './src/core/agent/CommandResolver';
import { ExecutionLoop } from './src/core/agent/ExecutionLoop';
import { ModelManager } from './src/core/api/ModelManager';
import { LoadBalancer, Provider, AgentRoutingConfig } from './src/core/api/LoadBalancer';
import { RichBubble } from './src/components/RichBubble';
import { DeviceDNA } from './src/core/engine/DeviceDNA';
import { SkillRegistry } from './src/core/skills/SkillRegistry';
import { ChatRepository } from './src/core/storage/ChatRepository';
import { LocalServerManager } from './src/core/api/LocalServerManager';
import { SettingsScreen } from './src/screens/SettingsScreen';
import VoiceController from './src/core/voice/VoiceController';
import { VoiceState } from './src/core/voice/VoiceEngine';

LogBox.ignoreLogs([
  'new NativeEventEmitter',
  'Failed to load API config', // Suppress AsyncStorage RAM fallback warning
]);

// ════════════════════════════════════════════════════════
//  Design Tokens — "Luminous Obsidian" (Mint Glaze Theme)
// ════════════════════════════════════════════════════════
const C = {
  bg: '#0d1513', surfLo: '#151d1b', surfHi: '#232c29', surfLow: '#08100e',
  surfWhite: '#19211f', surfBright: '#333b39', surfColor: '#2e3634',
  pri: '#36ffc4', priCont: '#00ffc2', priDim: '#00e1ab', priContLow: '#00543e',
  sec: '#8fd5b7', secCont: '#aaf1d3',
  tert: '#ffe253', tertCont: '#ffe149',
  on: '#dce4e1', onVar: '#b9cbc1',
  onPri: '#002116', onPriCont: '#003828',
  onSecCont: '#002116', onTertCont: '#211b00',
  outline: '#83958c', outVar: 'rgba(58, 74, 67, 0.15)',
  err: '#ffb4ab', errCont: '#93000a',
  glass: 'rgba(25,33,31,0.7)', glassSt: 'rgba(46,54,52,0.95)',
};
// Tonal shifts for depth
const shadow = {}; 
const glow = {};

// ════════════════════════════════════════════════════════
//  Thinking Bubble (shown while LLM is processing)
// ════════════════════════════════════════════════════════
const ThinkingBubble = ({ isAgentMode }: { isAgentMode: boolean }) => {
  const dot1 = useRef(new Animated.Value(0.3)).current;
  const dot2 = useRef(new Animated.Value(0.3)).current;
  const dot3 = useRef(new Animated.Value(0.3)).current;
  const pulse = useRef(new Animated.Value(1)).current;

  useEffect(() => {
    // Pulsing dots — staggered wave
    const createDotAnim = (dot: Animated.Value, delay: number) =>
      Animated.loop(
        Animated.sequence([
          Animated.delay(delay),
          Animated.timing(dot, { toValue: 1, duration: 400, easing: Easing.inOut(Easing.ease), useNativeDriver: true }),
          Animated.timing(dot, { toValue: 0.3, duration: 400, easing: Easing.inOut(Easing.ease), useNativeDriver: true }),
        ])
      );

    // Subtle glow pulse on the icon
    const glowAnim = Animated.loop(
      Animated.sequence([
        Animated.timing(pulse, { toValue: 1.08, duration: 1200, easing: Easing.inOut(Easing.ease), useNativeDriver: true }),
        Animated.timing(pulse, { toValue: 1, duration: 1200, easing: Easing.inOut(Easing.ease), useNativeDriver: true }),
      ])
    );

    const a1 = createDotAnim(dot1, 0);
    const a2 = createDotAnim(dot2, 150);
    const a3 = createDotAnim(dot3, 300);

    a1.start(); a2.start(); a3.start(); glowAnim.start();

    return () => { a1.stop(); a2.stop(); a3.stop(); glowAnim.stop(); };
  }, []);

  return (
    <View style={thinkStyles.container}>
      {/* Row: animated logo + status */}
      <View style={thinkStyles.row}>
        <Animated.View style={[thinkStyles.iconWrap, { transform: [{ scale: pulse }] }]}>
          <Text style={thinkStyles.iconText}>N</Text>
        </Animated.View>
        <View style={thinkStyles.textCol}>
          <Text style={thinkStyles.label}>
            {isAgentMode ? 'Nukky is working...' : 'Nukky is thinking...'}
          </Text>
          <Text style={thinkStyles.sub}>
            {isAgentMode ? 'Decomposing and executing your task' : 'Generating response'}
          </Text>
        </View>
      </View>
      {/* Animated dots */}
      <View style={thinkStyles.dotsRow}>
        {[dot1, dot2, dot3].map((dot, i) => (
          <Animated.View
            key={i}
            style={[
              thinkStyles.dot,
              { opacity: dot, transform: [{ scale: dot.interpolate({ inputRange: [0.3, 1], outputRange: [0.8, 1.2] }) }] },
            ]}
          />
        ))}
      </View>
    </View>
  );
};

const thinkStyles = StyleSheet.create({
  container: {
    paddingVertical: 2,
    paddingHorizontal: 0,
    gap: 10,
    overflow: 'hidden',
  },
  row: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 10,
  },
  iconWrap: {
    width: 32,
    height: 32,
    borderRadius: 16,
    backgroundColor: C.pri,
    justifyContent: 'center',
    alignItems: 'center',
  },
  iconText: {
    fontFamily: 'Manrope-Bold',
    fontSize: 16,
    color: C.onPri,
  },
  textCol: {
    flexShrink: 1,
    gap: 1,
  },
  label: {
    fontFamily: 'PlusJakartaSans-Bold',
    fontSize: 13,
    color: C.on,
  },
  sub: {
    fontFamily: 'PlusJakartaSans-Medium',
    fontSize: 10,
    color: C.onVar,
  },
  dotsRow: {
    flexDirection: 'row',
    gap: 5,
    paddingLeft: 42,
  },
  dot: {
    width: 7,
    height: 7,
    borderRadius: 4,
    backgroundColor: C.pri,
  },
});

// ════════════════════════════════════════════════════════
//  Shared Components
// ════════════════════════════════════════════════════════
const GlassCard = ({ children, style }: { children: React.ReactNode; style?: any }) => (
  <View style={[{ backgroundColor: C.surfLo, borderRadius: 24, padding: 20 }, style]}>{children}</View>
);

const StatusDot = ({ active }: { active: boolean }) => (
  <View style={{ width: 8, height: 8, borderRadius: 4, backgroundColor: active ? C.pri : C.err }} />
);

type TabName = 'chat' | 'tools' | 'health' | 'settings' | 'models';
const tabs: { id: TabName; label: string; icon: string }[] = [
  { id: 'chat', label: 'Chat', icon: '💬' },
  { id: 'tools', label: 'Tools', icon: '🧩' },
  { id: 'health', label: 'Health', icon: '🏥' },
  { id: 'models', label: 'Models', icon: '🧠' },
  { id: 'settings', label: 'Setup', icon: '⚙️' },
];

const BottomNavBar = ({ active, onChange }: { active: TabName; onChange: (t: TabName) => void }) => (
  <View style={nav.bar}>
    {tabs.map(t => (
      <TouchableOpacity accessibilityLabel={`tab-${t.id}`} key={t.id} style={[nav.tab, active === t.id && nav.on]} onPress={() => onChange(t.id)} activeOpacity={0.8}>
        <Text style={{ fontSize: 20 }}>{t.icon}</Text>
        <Text style={[nav.label, active === t.id && nav.onLabel]}>{t.label}</Text>
      </TouchableOpacity>
    ))}
  </View>
);
const nav = StyleSheet.create({
  bar: { flexDirection: 'row', justifyContent: 'space-around', alignItems: 'center', paddingHorizontal: 16, paddingBottom: 24, paddingTop: 12, backgroundColor: C.bg, borderTopWidth: 1, borderColor: C.outVar },
  tab: { flexDirection: 'column', alignItems: 'center', paddingHorizontal: 20, paddingVertical: 8, borderRadius: 24 },
  on: { backgroundColor: C.surfHi },
  label: { fontFamily: 'PlusJakartaSans-SemiBold', fontSize: 11, color: C.onVar, letterSpacing: 0.5, marginTop: 4 },
  onLabel: { color: C.pri, fontFamily: 'PlusJakartaSans-Bold' },
});

// ════════════════════════════════════════════════════════
//  Voice State Indicator Component
// ════════════════════════════════════════════════════════
const VoiceIndicator = ({ state }: { state: VoiceState }) => {
  const [pulse] = useState(new Animated.Value(1));

  useEffect(() => {
    if (state === VoiceState.LISTENING || state === VoiceState.SPEAKING) {
      Animated.loop(
        Animated.sequence([
          Animated.timing(pulse, { toValue: 1.2, duration: 800, useNativeDriver: true }),
          Animated.timing(pulse, { toValue: 1, duration: 800, useNativeDriver: true }),
        ])
      ).start();
    } else {
      pulse.setValue(1);
    }
  }, [state]);

  if (state === VoiceState.IDLE) return null;

  const getLabel = () => {
    switch (state) {
      case VoiceState.LISTENING: return 'Listening...';
      case VoiceState.THINKING: return 'Thinking...';
      case VoiceState.SPEAKING: return 'Speaking...';
      default: return '';
    }
  };

  const getColor = () => {
    switch (state) {
      case VoiceState.LISTENING: return C.pri;
      case VoiceState.THINKING: return '#f59e0b';
      case VoiceState.SPEAKING: return '#10b981';
      default: return C.pri;
    }
  };

  return (
    <Animated.View style={{
      position: 'absolute',
      top: 100,
      alignSelf: 'center',
      backgroundColor: 'rgba(0,0,0,0.85)',
      paddingHorizontal: 20,
      paddingVertical: 10,
      borderRadius: 30,
      flexDirection: 'row',
      alignItems: 'center',
      gap: 12,
      zIndex: 9999,
      borderWidth: 1,
      borderColor: getColor(),
      transform: [{ scale: pulse }]
    }}>
      <View style={{ width: 10, height: 10, borderRadius: 5, backgroundColor: getColor() }} />
      <Text style={{ color: '#fff', fontFamily: 'PlusJakartaSans-Bold', fontSize: 14 }}>{getLabel()}</Text>
    </Animated.View>
  );
};

// ════════════════════════════════════════════════════════
//  Dashboard Screen (Chat Hub)
// ════════════════════════════════════════════════════════
const DashboardScreen = () => {
  const [input, setInput] = useState('');
  const { state: wsState, messages, sendMessage } = useNukkyConnection();
  const { permissions, requestMic } = usePermissions();
  const [chatLog, setChatLog] = useState<{ role: 'user' | 'nukky'; blocks: ContentBlock[]; ts: number }[]>([]);
  const [sending, setSending] = useState(false);
  const [output, setOutput] = useState('');
  const [isAgentMode, setIsAgentMode] = useState(true);
  const abortControllerRef = React.useRef<AbortController | null>(null);
  const THREAD_ID = 'main_nukky_chat';
  const [voiceState, setVoiceState] = useState<VoiceState>(VoiceState.IDLE);

  // Load persistent history on mount
  useEffect(() => {
    ChatRepository.getThread(THREAD_ID).then(thread => {
      if (thread && thread.messages.length > 0) {
        // Convert plain string content back to ContentBlocks for RichBubble
        const loadedLog = thread.messages.map((m, i) => ({
          role: (m.role === 'assistant' ? 'nukky' : 'user') as 'user' | 'nukky',
          blocks: [{ type: 'text', value: m.content }] as ContentBlock[],
          ts: thread.updatedAt + i
        }));
        setChatLog(loadedLog);
      }
    });
  }, []);

  const handleVoiceCommand = useCallback(async (text: string) => {
    // Pass true for isVoice to enable TTS feedback
    await performChatAction(text, true);
  }, [performChatAction]);

  // Initialize Voice Controller
  useEffect(() => {
    const vc = VoiceController.getInstance();
    vc.setCallbacks({
      onVoiceStateChange: (state) => setVoiceState(state),
      onTranscription: (text, isFinal) => {
        // Show live transcription in the input box
        setInput(text);
        
        // If it's the final transcript, execute the command
        if (isFinal) {
          handleVoiceCommand(text);
        }
      },
    });
    
    requestMic().then(granted => {
      if (granted) {
        vc.startWakeWordListening();
      }
    });
    
    return () => {
      vc.stop();
    };
  }, [handleVoiceCommand, requestMic]);

  const saveToStorage = useCallback(async (newLog: typeof chatLog) => {
    // Only save text blocks to keep storage lightweight
    const msgs = newLog.map(l => ({
      role: (l.role === 'nukky' ? 'assistant' : 'user') as 'assistant' | 'user',
      content: l.blocks.filter(b => b.type === 'text').map(b => b.value).join('\n'),
    }));
    await ChatRepository.saveThread({
      id: THREAD_ID,
      title: 'Main Nukky Chat',
      messages: msgs,
      updatedAt: Date.now()
    });
  }, []);

  const clearChat = useCallback(async () => {
    Alert.alert(
      "Clear Chat",
      "Are you sure you want to start a new chat? This will remove current messages.",
      [
        { text: "Cancel", style: "cancel" },
        { 
          text: "Clear", 
          style: "destructive",
          onPress: async () => {
            setChatLog([]);
            await ChatRepository.saveThread({
              id: THREAD_ID,
              title: 'Main Nukky Chat',
              messages: [],
              updatedAt: Date.now()
            });
          }
        }
      ]
    );
  }, []);

  const performChatAction = useCallback(async (textOverride?: string, isVoice: boolean = false) => {
    const msg = textOverride !== undefined ? textOverride.trim() : input.trim();
    if (!msg) return;
    if (textOverride === undefined) setInput('');
    const newEntry: {role: 'user', blocks: ContentBlock[], ts: number} = { role: 'user', blocks: [{ type: 'text', value: msg }], ts: Date.now() };
    setChatLog(prev => {
        const updated = [...prev, newEntry];
        saveToStorage(updated);
        return updated;
    });

    setSending(true);
    const trackingTs = Date.now() + 1;
    setChatLog(prev => [...prev, { role: 'nukky', blocks: [], ts: trackingTs }]);

    // Buffer for streaming TTS
    let fullResponseText = '';
    let spokenText = '';
    const vc = VoiceController.getInstance();

    const processTTS = (text: string) => {
      if (!isVoice) return;
      const unpoken = text.substring(spokenText.length);
      // Split by sentence endings: . ! ?
      const sentences = unpoken.split(/([\.\!\?])/g);
      
      let currentBatch = '';
      for (let i = 0; i < sentences.length - 1; i += 2) {
        const sentence = sentences[i] + sentences[i+1];
        vc.speak(sentence);
        spokenText += sentence;
      }
    };

    try {
      abortControllerRef.current = new AbortController();

      const onUpdate = (block: ContentBlock) => {
        setChatLog(prev => {
          const newLog = [...prev];
          const targetIdx = newLog.findIndex(m => m.ts === trackingTs);
          if (targetIdx === -1) return newLog;

          const currentBlocks = [...newLog[targetIdx].blocks];
          
          // Streaming logic: If this is a text block, and the last block was also text, REPLACE it.
          // This creates the "typewriter" effect for synthesis and chat.
          if (block.type === 'text') {
            const lastIdx = currentBlocks.length - 1;
            if (lastIdx >= 0 && currentBlocks[lastIdx].type === 'text') {
              currentBlocks[lastIdx] = block;
            } else {
              currentBlocks.push(block);
            }
            fullResponseText = block.value;
            processTTS(fullResponseText);
          } else {
            // Thoughts or images always append
            currentBlocks.push(block);
          }

          newLog[targetIdx] = { ...newLog[targetIdx], blocks: currentBlocks };
          return newLog;
        });
      };

      if (isAgentMode) {
        onUpdate({ type: 'think', value: 'Decomposing intent...' });
        const decomposed = await TaskDecomposer.decompose(msg);

        onUpdate({ type: 'think', value: `Resolved ${decomposed.length} step(s)` });
        const steps = await CommandResolver.resolve(decomposed, msg);
        const chain = TaskChainStorage.create(msg, steps);
        await TaskChainStorage.save(chain);

        const completed = await ExecutionLoop.run(chain, onUpdate, abortControllerRef.current.signal);

        // Final UI sync: Ensure finalResponse is the last text block
        if (completed.finalResponse) {
          setChatLog(prev => {
            const newLog = [...prev];
            const targetIdx = newLog.findIndex(m => m.ts === trackingTs);
            if (targetIdx !== -1) {
              const currentBlocks = [...newLog[targetIdx].blocks];
              const lastIdx = currentBlocks.length - 1;
              if (lastIdx >= 0 && currentBlocks[lastIdx].type === 'text') {
                currentBlocks[lastIdx] = { type: 'text', value: completed.finalResponse };
              } else {
                currentBlocks.push({ type: 'text', value: completed.finalResponse });
              }
              newLog[targetIdx] = { ...newLog[targetIdx], blocks: currentBlocks };
            }
            return newLog;
          });
          // Also process TTS for the final clean text if not already fully spoken
          processTTS(completed.finalResponse + ' ');
        }

        // Check for images in step results
        const finalBlocks: ContentBlock[] = [];
        const seenPaths = new Set<string>();
        for (const step of completed.steps) {
          if (step.result) {
            const imagePaths = step.result.match(/\/sdcard\/[^\s\n]+\.(png|jpg|jpeg|webp|gif)/gi);
            if (imagePaths) {
              for (const p of imagePaths) {
                const cleaned = p.trim();
                if (!seenPaths.has(cleaned)) {
                  seenPaths.add(cleaned);
                  finalBlocks.push({ type: 'image', path: cleaned, caption: 'Captured' });
                }
              }
            }
          }
        }

        if (finalBlocks.length > 0) {
          setChatLog(prev => {
            const newLog = [...prev];
            const targetIdx = newLog.findIndex(m => m.ts === trackingTs);
            if (targetIdx !== -1) {
              newLog[targetIdx] = { 
                ...newLog[targetIdx], 
                blocks: [...newLog[targetIdx].blocks, ...finalBlocks] 
              };
            }
            return newLog;
          });
        }
        await TaskChainStorage.clear();
      } else {
        // Direct Chat Streaming
        await ModelManager.streamChat(
          [{ role: 'user', content: msg }], // Simple history for now
          (delta) => {
            fullResponseText += delta;
            onUpdate({ type: 'text', value: fullResponseText });
          },
          abortControllerRef.current.signal
        );
      }

      // Final speak for any remaining text that didn't end in punctuation
      if (isVoice && fullResponseText.substring(spokenText.length).trim()) {
        vc.speak(fullResponseText.substring(spokenText.length));
      }

      setChatLog(prev => {
        saveToStorage(prev);
        return prev;
      });

    } catch (e: any) {
      const errMsg = e?.message || String(e) || 'Unknown error';
      if (!errMsg.includes('AbortError')) {
        console.error('[Chat] Error:', errMsg);
        onUpdate({ type: 'text', value: `❌ ${errMsg}` });
      }
    } finally {
      setSending(false);
      abortControllerRef.current = null;
    }
  }, [input, isAgentMode, saveToStorage]);

  const handleSend = useCallback(() => performChatAction(), [performChatAction]);

  const handleStop = useCallback(() => {
    if (abortControllerRef.current) {
      abortControllerRef.current.abort();
    }
  }, []);

  // We no longer append raw WS messages to the chat log to prevent technical noise leakage.
  // The ExecutionLoop handles specific chat updates.

  const wsColor = wsState === 'connected' ? C.pri : wsState === 'disconnected' ? C.err : '#f59e0b';

  const scrollRef = React.useRef<ScrollView>(null);

  // Auto-scroll to bottom when new messages arrive
  React.useEffect(() => {
    setTimeout(() => scrollRef.current?.scrollToEnd({ animated: true }), 150);
  }, [chatLog.length, sending]);

  return (
    <KeyboardAvoidingView
      style={{ flex: 1, backgroundColor: C.bg }}
      behavior={Platform.OS === 'ios' ? 'padding' : 'height'}
      keyboardVerticalOffset={0}
    >
      <VoiceIndicator state={voiceState} />
      {/* Header */}
      <View style={ds.header}>
        <View style={{ flexDirection: 'row', alignItems: 'center', gap: 12 }}>
          <View style={ds.logo}><Text style={ds.logoTxt}>N</Text></View>
          <View>
            <Text style={ds.title}>Nukky Mini</Text>
            <View style={{ flexDirection: 'row', alignItems: 'center', gap: 6 }}>
              <View style={{ width: 6, height: 6, borderRadius: 3, backgroundColor: permissions.adbConnected ? C.pri : C.err, ...glow }} />
              <Text style={{ fontSize: 11, color: C.onVar, textTransform: 'uppercase', letterSpacing: 1, fontFamily: 'PlusJakartaSans-Bold' }}>
                {permissions.adbConnected ? 'LOCAL ENGINE' : 'DISCONNECTED'}
              </Text>
            </View>
          </View>
        </View>
        <View style={{ flexDirection: 'row', alignItems: 'center', gap: 8 }}>
          <TouchableOpacity
            accessibilityLabel="btn-toggle-agent"
            style={[ds.toggleBtn, isAgentMode ? ds.toggleActive : ds.toggleInactive]}
            onPress={() => setIsAgentMode(!isAgentMode)}
          >
            <Text style={{ fontFamily: 'PlusJakartaSans-Bold', fontSize: 12, color: isAgentMode ? C.onPri : C.onVar }}>
              {isAgentMode ? 'AGENT' : 'CHAT'}
            </Text>
          </TouchableOpacity>
          <TouchableOpacity
            accessibilityLabel="btn-clear-chat"
            style={ds.sensorBtn}
            onPress={clearChat}
          >
            <Text style={{ fontSize: 18 }}>🗑️</Text>
          </TouchableOpacity>
          <TouchableOpacity
            style={ds.sensorBtn}
            onPress={() => NativeOverlay.showBubble().catch(() => Alert.alert('Overlay', 'Grant overlay permission first'))}
          >
            <Text style={{ fontSize: 18 }}>👻</Text>
          </TouchableOpacity>
        </View>
      </View>

      {/* Chat Feed */}
      <ScrollView
        ref={scrollRef}
        style={{ flex: 1 }}
        contentContainerStyle={{ padding: 16, paddingBottom: 24, gap: 16 }}
        keyboardShouldPersistTaps="handled"
        onContentSizeChange={() => scrollRef.current?.scrollToEnd({ animated: true })}
      >
        {chatLog.length === 0 && (
          <View style={{ alignItems: 'center', paddingTop: 80, gap: 16 }}>
            <Image source={require('./logo.png')} style={{ width: 80, height: 80, borderRadius: 24 }} />
            <Text style={{ fontFamily: 'Manrope-Bold', fontSize: 20, color: C.on }}>Hello! I'm Nukky</Text>
            <Text style={{ fontFamily: 'PlusJakartaSans-Medium', fontSize: 14, color: C.onVar, textAlign: 'center', lineHeight: 22 }}>
              Send me a task and I'll execute it across your devices.{'\n'}
              You are running the autonomous on-device Agent.
            </Text>
          </View>
        )}
        {chatLog.map((m, i) => (
          <View key={i} style={{ alignItems: m.role === 'user' ? 'flex-end' : 'flex-start', maxWidth: '88%', alignSelf: m.role === 'user' ? 'flex-end' : 'flex-start' }}>
            <View style={m.role === 'user' ? ds.userBub : ds.nukkyBub}>
              {m.role === 'nukky' && m.blocks.length === 0 && sending ? (
                <ThinkingBubble isAgentMode={isAgentMode} />
              ) : (
                <RichBubble blocks={m.blocks} isUser={m.role === 'user'} />
              )}
            </View>
            <Text style={ds.ts}>{m.role === 'user' ? 'YOU' : 'NUKKY'} • {new Date(m.ts).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })}</Text>
          </View>
        ))}
      </ScrollView>

      {/* Input */}
      <View style={ds.inputWrap}>
        <View style={ds.inputPill}>
          <TouchableOpacity
            style={{ marginRight: 8, paddingHorizontal: 4 }}
            onPress={() => {
              Alert.alert(
                "Coming Soon 🚧", 
                "Google's current local Edge SDK is strictly Text-To-Text. Native image parsing for Gemma Vision is launching shortly!\n\n(For now, use Cloud Mode to process images)"
              );
            }}
          >
            <Text style={{ fontSize: 22, color: C.onVar, fontFamily: 'PlusJakartaSans-Bold' }}>+</Text>
          </TouchableOpacity>
          <TextInput
            accessibilityLabel="input-chat-query"
            style={ds.input}
            placeholder="Talk with Nukky or say 'Wake up Nukky'..."
            placeholderTextColor={C.onVar}
            value={input}
            onChangeText={setInput}
            onSubmitEditing={sending ? handleStop : handleSend}
            returnKeyType="send"
          />
          <TouchableOpacity
            style={{ marginRight: 8, padding: 4 }}
            onPress={() => VoiceController.getInstance().record()}
          >
            <Text style={{ fontSize: 20 }}>{voiceState === VoiceState.LISTENING ? '🛑' : '🎙️'}</Text>
          </TouchableOpacity>
          {sending ? (
            <TouchableOpacity accessibilityLabel="btn-stop-message" style={[ds.sendBtn, { backgroundColor: C.err }]} onPress={handleStop} activeOpacity={0.8}>
              <Text style={{ color: C.onPri, fontSize: 14, fontFamily: 'PlusJakartaSans-Bold' }}>⏹</Text>
            </TouchableOpacity>
          ) : (
            <TouchableOpacity accessibilityLabel="btn-send-message" style={ds.sendBtn} onPress={handleSend} activeOpacity={0.8}>
              <Text style={{ color: C.onPri, fontSize: 18, fontFamily: 'PlusJakartaSans-Bold' }}>↑</Text>
            </TouchableOpacity>
          )}
        </View>
      </View>
    </KeyboardAvoidingView>
  );
};

const ds = StyleSheet.create({
  header: { flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center', paddingHorizontal: 20, paddingTop: 48, paddingBottom: 16, backgroundColor: C.bg },
  logo: { width: 40, height: 40, borderRadius: 20, backgroundColor: C.pri, justifyContent: 'center', alignItems: 'center', ...glow },
  logoTxt: { color: C.onPri, fontFamily: 'Manrope-Bold', fontSize: 20 },
  title: { fontSize: 20, fontFamily: 'Manrope-Bold', color: C.pri, letterSpacing: -0.5 },
  toggleBtn: { paddingHorizontal: 12, paddingVertical: 6, borderRadius: 16, borderWidth: 1 },
  toggleActive: { backgroundColor: C.pri, borderColor: C.pri, ...glow },
  toggleInactive: { backgroundColor: C.surfHi, borderColor: C.outVar },
  sensorBtn: { width: 44, height: 44, borderRadius: 22, backgroundColor: C.surfHi, justifyContent: 'center', alignItems: 'center', borderWidth: 1, borderColor: C.outVar },
  userBub: { backgroundColor: C.surfWhite, paddingHorizontal: 20, paddingVertical: 14, borderRadius: 24, borderTopRightRadius: 2 },
  nukkyBub: { backgroundColor: C.priContLow, paddingHorizontal: 16, paddingVertical: 12, borderRadius: 24, borderTopLeftRadius: 2, overflow: 'hidden' },
  ts: { fontSize: 10, fontFamily: 'PlusJakartaSans-Bold', color: C.onVar, letterSpacing: 0.5, textTransform: 'uppercase', paddingHorizontal: 4, marginTop: 4 },
  inputWrap: { paddingHorizontal: 20, paddingTop: 12, paddingBottom: 20, backgroundColor: C.bg },
  inputPill: { backgroundColor: C.surfLo, borderRadius: 24, flexDirection: 'row', alignItems: 'center', paddingLeft: 20, paddingRight: 8, paddingVertical: 8 },
  input: { flex: 1, fontSize: 15, color: C.on, paddingVertical: 12, fontFamily: 'PlusJakartaSans-Medium' },
  sendBtn: { width: 44, height: 44, borderRadius: 22, backgroundColor: C.pri, justifyContent: 'center', alignItems: 'center', ...glow },
});

// ════════════════════════════════════════════════════════
//  Health Screen (Live Node Diagnostics)
// ════════════════════════════════════════════════════════
const HealthScreen = () => {
  const { permissions } = usePermissions();
  const { state: wsState } = useNukkyConnection();
  const [dnaViewerVisible, setDnaViewerVisible] = useState(false);
  const [dnaViewerTitle, setDnaViewerTitle] = useState('');
  const [dnaViewerContent, setDnaViewerContent] = useState('');
  const [, forceUpdate] = useState(0);

  const wsColor = wsState === 'connected' ? C.pri : wsState === 'disconnected' ? C.err : '#f59e0b';
  const wsLabel = wsState.charAt(0).toUpperCase() + wsState.slice(1);

  const openDnaViewer = (title: string, fileName: string, data: any) => {
    setDnaViewerTitle(`${title}  ·  ${fileName}`);
    setDnaViewerContent(data ? JSON.stringify(data, null, 2) : 'No data loaded yet.');
    setDnaViewerVisible(true);
  };

  return (
    <ScrollView style={{ flex: 1, backgroundColor: C.bg }} contentContainerStyle={{ padding: 20, paddingTop: 60, paddingBottom: 120, gap: 16 }}>
      <View style={{ gap: 6, marginBottom: 8 }}>
        <Text style={{ fontFamily: 'Manrope-Bold', fontSize: 32, color: C.on, letterSpacing: -0.5 }}>Node Health</Text>
        <Text style={{ fontFamily: 'PlusJakartaSans-Medium', fontSize: 15, color: C.onVar }}>Live system status and connection diagnostics.</Text>
      </View>

      {/* Permission Cards */}
      <GlassCard>
        <View style={{ flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between' }}>
          <View style={{ flexDirection: 'row', alignItems: 'center', gap: 16, flex: 1 }}>
            <View style={{ width: 56, height: 56, borderRadius: 20, backgroundColor: C.secCont, justifyContent: 'center', alignItems: 'center' }}><Text style={{ fontSize: 24 }}>🔋</Text></View>
            <View>
              <Text style={{ fontFamily: 'Manrope-SemiBold', fontSize: 17, color: C.on }}>Autonomous ADB</Text>
              <View style={{ flexDirection: 'row', alignItems: 'center', gap: 6, marginTop: 4 }}>
                <StatusDot active={permissions.adbConnected} />
                <Text style={{ fontFamily: 'PlusJakartaSans-SemiBold', fontSize: 12, color: permissions.adbConnected ? C.pri : C.err, textTransform: 'uppercase' }}>
                  {permissions.adbConnected ? 'Connected' : permissions.adbPaired ? 'Paired (Disconnected)' : 'Not Paired'}
                </Text>
              </View>
            </View>
          </View>
          <Switch
            value={permissions.adbConnected}
            trackColor={{ false: C.surfHi, true: C.pri }}
            thumbColor={C.surfWhite}
            disabled
          />
        </View>
      </GlassCard>

      <GlassCard>
        <View style={{ flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between' }}>
          <View style={{ flexDirection: 'row', alignItems: 'center', gap: 16, flex: 1 }}>
            <View style={{ width: 56, height: 56, borderRadius: 20, backgroundColor: C.priCont, justifyContent: 'center', alignItems: 'center' }}><Text style={{ fontSize: 24 }}>👁️</Text></View>
            <View>
              <Text style={{ fontFamily: 'Manrope-SemiBold', fontSize: 17, color: C.on }}>Accessibility</Text>
              <View style={{ flexDirection: 'row', alignItems: 'center', gap: 6, marginTop: 4 }}>
                <StatusDot active={permissions.accessibilityEnabled} />
                <Text style={{ fontFamily: 'PlusJakartaSans-SemiBold', fontSize: 12, color: permissions.accessibilityEnabled ? C.pri : C.err, textTransform: 'uppercase' }}>
                  {permissions.accessibilityEnabled ? 'Active' : 'Disabled'}
                </Text>
              </View>
            </View>
          </View>
          <Switch
            value={permissions.accessibilityEnabled}
            trackColor={{ false: C.surfHi, true: C.pri }}
            thumbColor={C.surfWhite}
            disabled
          />
        </View>
      </GlassCard>

      <GlassCard>
        <View style={{ flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between' }}>
          <View style={{ flexDirection: 'row', alignItems: 'center', gap: 16, flex: 1 }}>
            <View style={{ width: 56, height: 56, borderRadius: 20, backgroundColor: C.tertCont, justifyContent: 'center', alignItems: 'center' }}><Text style={{ fontSize: 24 }}>💫</Text></View>
            <View>
              <Text style={{ fontFamily: 'Manrope-SemiBold', fontSize: 17, color: C.on }}>Overlay</Text>
              <View style={{ flexDirection: 'row', alignItems: 'center', gap: 6, marginTop: 4 }}>
                <StatusDot active={permissions.overlayPermission} />
                <Text style={{ fontFamily: 'PlusJakartaSans-SemiBold', fontSize: 12, color: permissions.overlayPermission ? C.pri : C.err, textTransform: 'uppercase' }}>
                  {permissions.overlayPermission ? 'Granted' : 'Denied'}
                </Text>
              </View>
            </View>
          </View>
          <Switch
            value={permissions.overlayPermission}
            trackColor={{ false: C.surfHi, true: C.pri }}
            thumbColor={C.surfWhite}
            disabled
          />
        </View>
      </GlassCard>

      {/* Connection Cards */}
      <View style={{ flexDirection: 'row', gap: 12 }}>
        <GlassCard style={{ flex: 1, padding: 20 }}>
          <View style={{ flexDirection: 'row', justifyContent: 'space-between', marginBottom: 20 }}>
            <View style={{ width: 44, height: 44, borderRadius: 22, backgroundColor: C.tertCont, justifyContent: 'center', alignItems: 'center' }}><Text style={{ fontSize: 18 }}>🔗</Text></View>
            <View style={{ paddingHorizontal: 10, paddingVertical: 4, borderRadius: 999, backgroundColor: `${wsColor}15` }}>
              <Text style={{ fontFamily: 'PlusJakartaSans-Bold', fontSize: 11, color: wsColor }}>{wsLabel}</Text>
            </View>
          </View>
          <Text style={{ fontFamily: 'Manrope-SemiBold', fontSize: 16, color: C.on, marginBottom: 8 }}>NukkyLapy</Text>
          <Text style={{ fontFamily: 'PlusJakartaSans-Medium', fontSize: 12, color: C.onVar }}>WebSocket A2A link</Text>
        </GlassCard>

        <GlassCard style={{ flex: 1, padding: 20 }}>
          <View style={{ flexDirection: 'row', justifyContent: 'space-between', marginBottom: 20 }}>
            <View style={{ width: 44, height: 44, borderRadius: 22, backgroundColor: C.priCont, justifyContent: 'center', alignItems: 'center' }}><Text style={{ fontSize: 18 }}>📊</Text></View>
          </View>
          <Text style={{ fontFamily: 'Manrope-SemiBold', fontSize: 16, color: C.on, marginBottom: 8 }}>Permissions</Text>
          <Text style={{ fontFamily: 'Manrope-Bold', fontSize: 28, color: C.pri }}>{permissions.grantedCount}<Text style={{ fontSize: 14, color: C.onVar }}>/3</Text></Text>
        </GlassCard>
      </View>

      {/* DNA File Status */}
      <GlassCard>
        <View style={{ flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center', marginBottom: 16 }}>
          <Text style={{ fontFamily: 'Manrope-SemiBold', fontSize: 15, color: C.on }}>Device DNA Profile</Text>
          <TouchableOpacity
            style={{ paddingHorizontal: 12, paddingVertical: 6, borderRadius: 8, backgroundColor: C.surfHi }}
            onPress={async () => {
              try {
                const oldHw = JSON.stringify(DeviceDNA.data.hardware);
                const oldApps = DeviceDNA.data.apps?.user?.length || 0;
                await DeviceDNA.boot();
                forceUpdate(n => n + 1);
                const newApps = DeviceDNA.data.apps?.user?.length || 0;
                const hwChanged = JSON.stringify(DeviceDNA.data.hardware) !== oldHw;
                const diff = [
                  hwChanged ? '✅ Hardware profile updated' : '— Hardware unchanged',
                  newApps !== oldApps ? `✅ Apps: ${oldApps} → ${newApps}` : `— Apps unchanged (${newApps})`,
                  '✅ Capabilities refreshed'
                ].join('\n');
                Alert.alert('DNA Regenerated', diff);
              } catch (e: any) {
                Alert.alert('Error', e.message);
              }
            }}
          >
            <Text style={{ fontFamily: 'PlusJakartaSans-Bold', fontSize: 11, color: C.pri }}>REGENERATE</Text>
          </TouchableOpacity>
        </View>

        <View style={{ gap: 4 }}>
          <TouchableOpacity
            activeOpacity={0.7}
            onPress={() => openDnaViewer('Hardware Matrix', 'device_dna.json', DeviceDNA.data.hardware)}
            style={{ flexDirection: 'row', alignItems: 'center', gap: 12, opacity: DeviceDNA.data.hardware ? 1 : 0.4, paddingVertical: 8, paddingHorizontal: 4, borderRadius: 12 }}
          >
            <View style={{ width: 32, height: 32, borderRadius: 16, backgroundColor: DeviceDNA.data.hardware ? C.priContLow : C.surfHi, justifyContent: 'center', alignItems: 'center' }}><Text style={{ fontSize: 14 }}>📱</Text></View>
            <View style={{ flex: 1 }}><Text style={{ fontFamily: 'PlusJakartaSans-SemiBold', color: C.on, fontSize: 14 }}>Hardware Matrix</Text><Text style={{ fontFamily: 'PlusJakartaSans-Regular', color: C.onVar, fontSize: 12 }}>{DeviceDNA.data.hardware ? 'device_dna.json · Tap to view' : 'Missing'}</Text></View>
            {DeviceDNA.data.hardware && <Text style={{ fontSize: 16, color: C.outline }}>›</Text>}
          </TouchableOpacity>

          <View style={{ height: 1, backgroundColor: `${C.outline}15`, marginLeft: 44 }} />

          <TouchableOpacity
            activeOpacity={0.7}
            onPress={() => openDnaViewer('App Registry', 'app_registry.json', DeviceDNA.data.apps)}
            style={{ flexDirection: 'row', alignItems: 'center', gap: 12, opacity: DeviceDNA.data.apps ? 1 : 0.4, paddingVertical: 8, paddingHorizontal: 4, borderRadius: 12 }}
          >
            <View style={{ width: 32, height: 32, borderRadius: 16, backgroundColor: DeviceDNA.data.apps ? C.priContLow : C.surfHi, justifyContent: 'center', alignItems: 'center' }}><Text style={{ fontSize: 14 }}>📦</Text></View>
            <View style={{ flex: 1 }}><Text style={{ fontFamily: 'PlusJakartaSans-SemiBold', color: C.on, fontSize: 14 }}>App Registry</Text><Text style={{ fontFamily: 'PlusJakartaSans-Regular', color: C.onVar, fontSize: 12 }}>{DeviceDNA.data.apps ? `app_registry.json · ${DeviceDNA.data.apps.user?.length || 0} apps · Tap to view` : 'Missing'}</Text></View>
            {DeviceDNA.data.apps && <Text style={{ fontSize: 16, color: C.outline }}>›</Text>}
          </TouchableOpacity>

          <View style={{ height: 1, backgroundColor: `${C.outline}15`, marginLeft: 44 }} />

          <TouchableOpacity
            activeOpacity={0.7}
            onPress={() => openDnaViewer('Capability Map', 'capability_map.json', DeviceDNA.data.capabilities)}
            style={{ flexDirection: 'row', alignItems: 'center', gap: 12, opacity: DeviceDNA.data.capabilities ? 1 : 0.4, paddingVertical: 8, paddingHorizontal: 4, borderRadius: 12 }}
          >
            <View style={{ width: 32, height: 32, borderRadius: 16, backgroundColor: DeviceDNA.data.capabilities ? C.priContLow : C.surfHi, justifyContent: 'center', alignItems: 'center' }}><Text style={{ fontSize: 14 }}>🔑</Text></View>
            <View style={{ flex: 1 }}><Text style={{ fontFamily: 'PlusJakartaSans-SemiBold', color: C.on, fontSize: 14 }}>Capability Map</Text><Text style={{ fontFamily: 'PlusJakartaSans-Regular', color: C.onVar, fontSize: 12 }}>{DeviceDNA.data.capabilities ? `capability_map.json · ${DeviceDNA.data.capabilities.tier} · Tap to view` : 'Missing'}</Text></View>
            {DeviceDNA.data.capabilities && <Text style={{ fontSize: 16, color: C.outline }}>›</Text>}
          </TouchableOpacity>

          <View style={{ height: 1, backgroundColor: `${C.outline}15`, marginLeft: 44 }} />

          <TouchableOpacity
            activeOpacity={0.7}
            onPress={() => openDnaViewer('Task Learnings', 'task_learnings.json', DeviceDNA.data.learnings)}
            style={{ flexDirection: 'row', alignItems: 'center', gap: 12, opacity: DeviceDNA.data.learnings ? 1 : 0.4, paddingVertical: 8, paddingHorizontal: 4, borderRadius: 12 }}
          >
            <View style={{ width: 32, height: 32, borderRadius: 16, backgroundColor: DeviceDNA.data.learnings ? C.priContLow : C.surfHi, justifyContent: 'center', alignItems: 'center' }}><Text style={{ fontSize: 14 }}>🧠</Text></View>
            <View style={{ flex: 1 }}><Text style={{ fontFamily: 'PlusJakartaSans-SemiBold', color: C.on, fontSize: 14 }}>Task Learnings</Text><Text style={{ fontFamily: 'PlusJakartaSans-Regular', color: C.onVar, fontSize: 12 }}>{DeviceDNA.data.learnings?.learnings?.length ? `task_learnings.json · ${DeviceDNA.data.learnings.learnings.length} entries · Tap to view` : 'No learnings yet'}</Text></View>
            {DeviceDNA.data.learnings?.learnings?.length > 0 && <Text style={{ fontSize: 16, color: C.outline }}>›</Text>}
          </TouchableOpacity>

          <View style={{ height: 1, backgroundColor: `${C.outline}15`, marginLeft: 44 }} />

          <TouchableOpacity
            activeOpacity={0.7}
            onPress={() => {
              const allSkills = SkillRegistry.getAllSkills();
              const grouped: Record<string, any[]> = {};
              for (const s of allSkills) {
                const cat = s.category || 'general';
                if (!grouped[cat]) grouped[cat] = [];
                grouped[cat].push({ id: s.id, name: s.name, layer: s.layer, tool: s.tool });
              }
              openDnaViewer('Skill Registry', `${allSkills.length} skills loaded`, grouped);
            }}
            style={{ flexDirection: 'row', alignItems: 'center', gap: 12, paddingVertical: 8, paddingHorizontal: 4, borderRadius: 12 }}
          >
            <View style={{ width: 32, height: 32, borderRadius: 16, backgroundColor: C.priContLow, justifyContent: 'center', alignItems: 'center' }}><Text style={{ fontSize: 14 }}>⚡</Text></View>
            <View style={{ flex: 1 }}><Text style={{ fontFamily: 'PlusJakartaSans-SemiBold', color: C.on, fontSize: 14 }}>Skill Registry</Text><Text style={{ fontFamily: 'PlusJakartaSans-Regular', color: C.onVar, fontSize: 12 }}>{`${SkillRegistry.getAllSkills().length} skills · Tap to view`}</Text></View>
            <Text style={{ fontSize: 16, color: C.outline }}>›</Text>
          </TouchableOpacity>
        </View>
      </GlassCard>

      {/* DNA Viewer Modal */}
      <Modal visible={dnaViewerVisible} transparent={true} animationType="slide">
        <View style={{ flex: 1, backgroundColor: 'rgba(13,21,19,0.96)', paddingTop: 60, paddingHorizontal: 16 }}>
          <View style={{ flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center', marginBottom: 16 }}>
            <View style={{ flex: 1 }}>
              <Text style={{ fontFamily: 'Manrope-Bold', fontSize: 20, color: C.on }}>{dnaViewerTitle.split('  ·  ')[0]}</Text>
              <Text style={{ fontFamily: 'PlusJakartaSans-Medium', fontSize: 12, color: C.outline, marginTop: 2 }}>{dnaViewerTitle.split('  ·  ')[1] || ''}</Text>
            </View>
            <TouchableOpacity onPress={() => setDnaViewerVisible(false)} style={{ padding: 8 }}>
              <Text style={{ fontFamily: 'PlusJakartaSans-Bold', fontSize: 18, color: C.err }}>✕</Text>
            </TouchableOpacity>
          </View>
          <ScrollView style={{ flex: 1, backgroundColor: C.surfLo, borderRadius: 16, padding: 16, marginBottom: 20 }}>
            <Text style={{ fontFamily: 'monospace', fontSize: 11, color: C.sec, lineHeight: 18 }} selectable>{dnaViewerContent}</Text>
          </ScrollView>
        </View>
      </Modal>

      {/* Layer Privileges List */}
      <GlassCard>
        <View style={{ flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center', marginBottom: 12 }}>
          <Text style={{ fontFamily: 'Manrope-SemiBold', fontSize: 15, color: C.on }}>Action Sandbox</Text>
          <Text style={{ fontFamily: 'PlusJakartaSans-Bold', fontSize: 10, color: C.pri, letterSpacing: 1, textTransform: 'uppercase' }}>Available Layers</Text>
        </View>
        
        <View style={{ gap: 12 }}>
          <View style={{ flexDirection: 'row', alignItems: 'center', gap: 12 }}>
            <View style={{ width: 32, height: 32, borderRadius: 16, backgroundColor: C.priContLow, justifyContent: 'center', alignItems: 'center' }}><Text style={{ fontFamily: 'Manrope-Bold', color: C.pri, fontSize: 16 }}>0</Text></View>
            <View><Text style={{ fontFamily: 'PlusJakartaSans-SemiBold', color: C.on, fontSize: 14 }}>Base Intelligence</Text><Text style={{ fontFamily: 'PlusJakartaSans-Medium', color: C.onVar, fontSize: 12 }}>Calculations, general chat.</Text></View>
          </View>
          
          
          <View style={{ flexDirection: 'row', alignItems: 'center', gap: 12, opacity: permissions.accessibilityEnabled ? 1 : 0.4 }}>
            <View style={{ width: 32, height: 32, borderRadius: 16, backgroundColor: permissions.accessibilityEnabled ? C.priContLow : C.surfHi, justifyContent: 'center', alignItems: 'center' }}><Text style={{ fontFamily: 'Manrope-Bold', color: C.pri, fontSize: 16 }}>1</Text></View>
            <View><Text style={{ fontFamily: 'PlusJakartaSans-SemiBold', color: C.on, fontSize: 14 }}>User Imitation</Text><Text style={{ fontFamily: 'PlusJakartaSans-Medium', color: C.onVar, fontSize: 12 }}>UI clicking and screen reading.</Text></View>
          </View>

          <View style={{ flexDirection: 'row', alignItems: 'center', gap: 12, opacity: permissions.adbConnected ? 1 : 0.4 }}>
            <View style={{ width: 32, height: 32, borderRadius: 16, backgroundColor: permissions.adbConnected ? C.priContLow : C.surfHi, justifyContent: 'center', alignItems: 'center' }}><Text style={{ fontFamily: 'Manrope-Bold', color: C.pri, fontSize: 16 }}>2</Text></View>
            <View><Text style={{ fontFamily: 'PlusJakartaSans-SemiBold', color: C.on, fontSize: 14 }}>Shell Executive</Text><Text style={{ fontFamily: 'PlusJakartaSans-Medium', color: C.onVar, fontSize: 12 }}>App managers and global settings.</Text></View>
          </View>

          <View style={{ flexDirection: 'row', alignItems: 'center', gap: 12, opacity: permissions.isRooted ? 1 : 0.4 }}>
            <View style={{ width: 32, height: 32, borderRadius: 16, backgroundColor: permissions.isRooted ? C.priContLow : C.surfHi, justifyContent: 'center', alignItems: 'center' }}><Text style={{ fontFamily: 'Manrope-Bold', color: C.pri, fontSize: 16 }}>3</Text></View>
            <View><Text style={{ fontFamily: 'PlusJakartaSans-SemiBold', color: C.on, fontSize: 14 }}>Deep Orchestration</Text><Text style={{ fontFamily: 'PlusJakartaSans-Medium', color: C.onVar, fontSize: 12 }}>Zero-latency tuning & root control.</Text></View>
          </View>
        </View>
      </GlassCard>
    </ScrollView>
  );
};

// ════════════════════════════════════════════════════════
//  Tools Screen (Quick Actions + Deep App DNA)
// ════════════════════════════════════════════════════════
const ToolsScreen = () => {
  const { permissions } = usePermissions();
  const [output, setOutput] = useState<string | null>(null);

  // Deep App DNA State
  const [showAppPicker, setShowAppPicker] = useState(false);
  const [installedApps, setInstalledApps] = useState<{ pkg: string; label: string }[]>([]);
  const [profiledApps, setProfiledApps] = useState<{ pkg: string; label: string; screens: number; elements: number; routes: number; layouts: number; lastProfiled: string }[]>([]);
  const [profilingPkg, setProfilingPkg] = useState<string | null>(null);
  const [profilingStatus, setProfilingStatus] = useState<string>('');
  const [blueprintViewerVisible, setBlueprintViewerVisible] = useState(false);
  const [blueprintViewerTitle, setBlueprintViewerTitle] = useState('');
  const [blueprintViewerContent, setBlueprintViewerContent] = useState('');

  // Load profiled apps on mount
  useEffect(() => {
    loadProfiledApps();
  }, []);

  const loadProfiledApps = async () => {
    const { AppBlueprintDB } = await import('./src/core/engine/AppBlueprintDB');
    await AppBlueprintDB.boot();
    const all = AppBlueprintDB.getAll();
    const list = Object.values(all).map(bp => ({
      pkg: bp.packageName,
      label: bp.appLabel,
      screens: bp.screens.length,
      elements: bp.screens.reduce((sum, s) => sum + s.elements.length, 0),
      routes: bp.routes?.activities?.length || 0,
      layouts: bp.ui_dictionary ? Object.keys(bp.ui_dictionary).length : 0,
      lastProfiled: new Date(bp.lastProfiledAt).toLocaleDateString()
    }));
    setProfiledApps(list);
  };

  const [scanningApps, setScanningApps] = useState(false);

  const loadInstalledApps = async () => {
    try {
      setScanningApps(true);
      setShowAppPicker(true);

      const labels = await import('./src/modules/NativeDeviceDNA').then(m => m.default.getAppLabels());
      const { AppBlueprintDB } = await import('./src/core/engine/AppBlueprintDB');
      const alreadyProfiled = AppBlueprintDB.getProfiledApps();

      // Filter out already-profiled ones and basic system launchers
      const candidates = Object.entries(labels)
        .filter(([pkg]) => !alreadyProfiled.includes(pkg))
        .filter(([pkg]) => !pkg.includes('launcher') && !pkg.includes('systemui'));

      // ── On-Device Framework Detection via apk-parser (Kotlin) ──
      // Single batch call that checks ALL APKs for cross-platform signatures.
      const NativeBlueprint = (await import('./src/modules/NativeBlueprint')).default;
      const frameworks = await NativeBlueprint.batchDetectFrameworks();

      const nativeApps = candidates
        .filter(([pkg]) => {
          const fw = frameworks[pkg];
          return !fw || fw === 'NATIVE';
        })
        .map(([pkg, label]) => ({ pkg, label: label as string }))
        .sort((a, b) => a.label.localeCompare(b.label));

      setInstalledApps(nativeApps);
      setScanningApps(false);
    } catch (e: any) {
      setScanningApps(false);
      Alert.alert('Error', `Failed to load apps: ${e.message}`);
    }
  };

  const handleProfileApp = async (pkg: string, label: string) => {
    setShowAppPicker(false);
    setProfilingPkg(pkg);
    setProfilingStatus(`Starting DNA scan for ${label}...`);

    try {
      const { ProfilerAgent } = await import('./src/core/agent/ProfilerAgent');
      const blueprint = await ProfilerAgent.profileApp(pkg, label, (msg) => {
        setProfilingStatus(msg);
      });

      if (blueprint) {
        Alert.alert('Deep DNA Complete', `${label}: ${blueprint.screens.length} screen(s) mapped with ${blueprint.screens.reduce((s, sc) => s + sc.elements.length, 0)} interactive elements.`);
      }
      await loadProfiledApps();
    } catch (e: any) {
      Alert.alert('Profiling Failed', e.message);
    } finally {
      setProfilingPkg(null);
      setProfilingStatus('');
    }
  };

  const handleRemoveProfile = async (pkg: string) => {
    Alert.alert('Remove DNA Profile', `Delete the blueprint for this app? This cannot be undone.`, [
      { text: 'Cancel', style: 'cancel' },
      {
        text: 'Delete', style: 'destructive', onPress: async () => {
          const { AppBlueprintDB } = await import('./src/core/engine/AppBlueprintDB');
          await AppBlueprintDB.removeBlueprint(pkg);
          await loadProfiledApps();
        }
      }
    ]);
  };

  const openBlueprintViewer = async (pkg: string, label: string) => {
    try {
      const { AppBlueprintDB } = await import('./src/core/engine/AppBlueprintDB');
      const bp = AppBlueprintDB.getBlueprint(pkg);
      setBlueprintViewerTitle(`${label}  ·  ${pkg}`);
      setBlueprintViewerContent(bp ? JSON.stringify(bp, null, 2) : 'No blueprint data found.');
      setBlueprintViewerVisible(true);
    } catch (e: any) {
      Alert.alert('Error', `Failed to load blueprint: ${e.message}`);
    }
  };

  const actions = [
    {
      icon: '📸', title: 'Capture Screen', desc: 'Snapshot current UI node tree',
      enabled: permissions.accessibilityEnabled,
      run: async () => {
        try {
          const tree = await NativeAccessibility.captureScreen();
          const parsed = JSON.parse(tree);
          setOutput(`✅ Captured ${Object.keys(parsed).length} root nodes\n\nFirst 500 chars:\n${tree.substring(0, 500)}...`);
        } catch (e: any) { setOutput(`❌ ${e.message}`); }
      },
    },
    {
      icon: '👻', title: 'Show Ghost Bubble', desc: 'Launch floating overlay assistant',
      enabled: permissions.overlayPermission,
      run: async () => {
        try { await NativeOverlay.showBubble(); setOutput('✅ Ghost bubble launched'); }
        catch (e: any) { setOutput(`❌ ${e.message}`); }
      },
    },
    {
      icon: '🫥', title: 'Hide Ghost Bubble', desc: 'Remove overlay from screen',
      enabled: permissions.overlayPermission,
      run: async () => {
        try { await NativeOverlay.hideBubble(); setOutput('✅ Ghost bubble hidden'); }
        catch (e: any) { setOutput(`❌ ${e.message}`); }
      },
    },
    {
      icon: '⚙️', title: 'Start Auto Setup Override', desc: 'Regrant all permissions and fix features.',
      enabled: permissions.adbConnected,
      run: async () => {
        try {
          setOutput('Running privilege burst...');
          const { AutoSetup } = await import('./src/core/engine/AutoSetup');
          const results = await AutoSetup.runBurst(true);
          const successes = results.filter((r: any) => r.success).length || 0;
          setOutput(`✅ Burst Finished. ${successes}/${results.length} succeeded.`);
          Alert.alert('Auto Setup Finished', `${successes} commands succeeded.`);
        } catch (e: any) { setOutput(`❌ ${e.message}`); }
      },
    },
  ];

  return (
    <ScrollView style={{ flex: 1, backgroundColor: C.bg }} contentContainerStyle={{ padding: 20, paddingTop: 60, paddingBottom: 120, gap: 16 }}>
      <View style={{ gap: 6, marginBottom: 8 }}>
        <Text style={{ fontFamily: 'Manrope-Bold', fontSize: 32, color: C.on, letterSpacing: -0.5 }}>Quick Tools</Text>
        <Text style={{ fontFamily: 'PlusJakartaSans-Medium', fontSize: 15, color: C.onVar }}>Test native module capabilities.</Text>
      </View>

      {actions.map((a, i) => (
        <TouchableOpacity key={i} activeOpacity={a.enabled ? 0.8 : 1} onPress={a.enabled ? a.run : undefined}>
          <GlassCard style={{ opacity: a.enabled ? 1 : 0.5 }}>
            <View style={{ flexDirection: 'row', alignItems: 'center', gap: 16 }}>
              <View style={{ width: 52, height: 52, borderRadius: 20, backgroundColor: C.surfHi, justifyContent: 'center', alignItems: 'center' }}><Text style={{ fontSize: 24 }}>{a.icon}</Text></View>
              <View style={{ flex: 1 }}>
                <Text style={{ fontFamily: 'Manrope-SemiBold', fontSize: 17, color: C.on }}>{a.title}</Text>
                <Text style={{ fontFamily: 'PlusJakartaSans-Regular', fontSize: 13, color: C.onVar, marginTop: 2 }}>{a.desc}</Text>
              </View>
              {a.enabled ? (
                 <Switch value={true} trackColor={{ true: C.priDim }} disabled />
              ) : (
                 <Text style={{ fontFamily: 'PlusJakartaSans-Bold', fontSize: 10, color: C.err }}>NEEDS PERMISSION</Text>
              )}
            </View>
          </GlassCard>
        </TouchableOpacity>
      ))}

      {output && (
        <GlassCard style={{ backgroundColor: C.surfWhite }}>
          <Text style={{ fontFamily: 'PlusJakartaSans-Bold', fontSize: 12, color: C.onVar, marginBottom: 8, textTransform: 'uppercase', letterSpacing: 1 }}>Output</Text>

          <Text style={{ fontSize: 13, color: C.on, fontFamily: 'monospace', lineHeight: 20 }}>{output}</Text>
        </GlassCard>
      )}

      {/* ═══════════════════════════════════════════ */}
      {/*  Deep App DNA Section                       */}
      {/* ═══════════════════════════════════════════ */}
      <View style={{ height: 1, backgroundColor: 'rgba(58, 74, 67, 0.15)', marginVertical: 16 }} />

      <View style={{ gap: 6, marginBottom: 8 }}>
        <View style={{ flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center' }}>
          <View>
            <Text style={{ fontFamily: 'Manrope-Bold', fontSize: 28, color: C.on, letterSpacing: -0.5 }}>🧬 Deep App DNA</Text>
            <Text style={{ fontFamily: 'PlusJakartaSans-Medium', fontSize: 13, color: C.onVar, marginTop: 4 }}>Profile apps so Nukky knows exactly where every button is.</Text>
          </View>
        </View>
      </View>

      {/* Profiling in progress indicator */}
      {profilingPkg && (
        <GlassCard>
          <View style={{ flexDirection: 'row', alignItems: 'center', gap: 12 }}>
            <ActivityIndicator color={C.pri} />
            <View style={{ flex: 1 }}>
              <Text style={{ fontFamily: 'Manrope-SemiBold', fontSize: 14, color: C.pri }}>Profiling in Progress...</Text>
              <Text style={{ fontFamily: 'PlusJakartaSans-Regular', fontSize: 12, color: C.onVar, marginTop: 4 }}>{profilingStatus}</Text>
            </View>
          </View>
        </GlassCard>
      )}

      {/* Profiled Apps List */}
      {profiledApps.length > 0 ? (
        profiledApps.map((app) => (
          <GlassCard key={app.pkg}>
            <TouchableOpacity activeOpacity={0.8} onPress={() => openBlueprintViewer(app.pkg, app.label)}>
              <View style={{ flexDirection: 'row', alignItems: 'center', gap: 16 }}>
                <View style={{ width: 52, height: 52, borderRadius: 20, backgroundColor: C.priContLow, justifyContent: 'center', alignItems: 'center' }}>
                  <Text style={{ fontSize: 22 }}>🧬</Text>
                </View>
                <View style={{ flex: 1 }}>
                  <Text style={{ fontFamily: 'Manrope-Bold', fontSize: 17, color: C.on }}>{app.label}</Text>
                  <Text style={{ fontFamily: 'PlusJakartaSans-Regular', fontSize: 12, color: C.onVar, marginTop: 2 }}>{app.pkg}</Text>
                  <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 8, marginTop: 6 }}>
                    {app.routes > 0 && (
                      <View style={{ flexDirection: 'row', alignItems: 'center', gap: 4 }}>
                        <View style={{ width: 6, height: 6, borderRadius: 3, backgroundColor: '#4CAF50' }} />
                        <Text style={{ fontFamily: 'PlusJakartaSans-SemiBold', fontSize: 11, color: '#81C784' }}>{app.routes} routes</Text>
                      </View>
                    )}
                    {app.layouts > 0 && (
                      <View style={{ flexDirection: 'row', alignItems: 'center', gap: 4 }}>
                        <View style={{ width: 6, height: 6, borderRadius: 3, backgroundColor: '#FF9800' }} />
                        <Text style={{ fontFamily: 'PlusJakartaSans-SemiBold', fontSize: 11, color: '#FFB74D' }}>{app.layouts} layouts</Text>
                      </View>
                    )}
                    {app.screens > 0 && (
                      <View style={{ flexDirection: 'row', alignItems: 'center', gap: 4 }}>
                        <View style={{ width: 6, height: 6, borderRadius: 3, backgroundColor: C.pri }} />
                        <Text style={{ fontFamily: 'PlusJakartaSans-SemiBold', fontSize: 11, color: C.sec }}>{app.screens} live</Text>
                      </View>
                    )}
                    {app.elements > 0 && (
                      <View style={{ flexDirection: 'row', alignItems: 'center', gap: 4 }}>
                        <View style={{ width: 6, height: 6, borderRadius: 3, backgroundColor: C.tert }} />
                        <Text style={{ fontFamily: 'PlusJakartaSans-SemiBold', fontSize: 11, color: C.tert }}>{app.elements} elements</Text>
                      </View>
                    )}
                  </View>
                </View>
                <View style={{ alignItems: 'flex-end', gap: 6 }}>
                  <Text style={{ fontFamily: 'PlusJakartaSans-Bold', fontSize: 10, color: C.outline }}>{app.lastProfiled}</Text>
                  <View style={{ flexDirection: 'row', gap: 6 }}>
                    <TouchableOpacity
                      style={{ paddingHorizontal: 10, paddingVertical: 4, borderRadius: 8, backgroundColor: C.surfHi }}
                      onPress={() => handleProfileApp(app.pkg, app.label)}
                    >
                      <Text style={{ fontFamily: 'PlusJakartaSans-Bold', fontSize: 10, color: C.pri }}>RESCAN</Text>
                    </TouchableOpacity>
                    <TouchableOpacity
                      style={{ paddingHorizontal: 8, paddingVertical: 4, borderRadius: 8, backgroundColor: 'rgba(239,68,68,0.15)' }}
                      onPress={() => handleRemoveProfile(app.pkg)}
                    >
                      <Text style={{ fontSize: 12 }}>🗑</Text>
                    </TouchableOpacity>
                  </View>
                </View>
              </View>
            </TouchableOpacity>
            <View style={{ marginTop: 8, paddingTop: 8, borderTopWidth: 1, borderTopColor: `${C.outline}15` }}>
              <Text style={{ fontFamily: 'PlusJakartaSans-Medium', fontSize: 11, color: C.outline }}>Tap to view full blueprint JSON</Text>
            </View>
          </GlassCard>
        ))
      ) : !profilingPkg ? (
        <GlassCard style={{ alignItems: 'center', paddingVertical: 32 }}>
          <Text style={{ fontSize: 40, marginBottom: 12 }}>🔬</Text>
          <Text style={{ fontFamily: 'Manrope-SemiBold', fontSize: 16, color: C.onVar, textAlign: 'center' }}>No apps profiled yet</Text>
          <Text style={{ fontFamily: 'PlusJakartaSans-Medium', fontSize: 13, color: C.outline, textAlign: 'center', marginTop: 4 }}>Tap the + button below to give Nukky deep knowledge of your daily apps</Text>
        </GlassCard>
      ) : null}

      {/* Add App Button */}
      <TouchableOpacity
        activeOpacity={0.9}
        onPress={loadInstalledApps}
        disabled={!!profilingPkg}
        style={{ opacity: profilingPkg ? 0.5 : 1 }}
      >
        <View style={{
          borderWidth: 2, borderStyle: 'dashed', borderColor: C.priContLow,
          borderRadius: 20, paddingVertical: 18, alignItems: 'center',
          backgroundColor: `${C.pri}08`
        }}>
          <Text style={{ fontSize: 24, marginBottom: 4 }}>➕</Text>
          <Text style={{ fontFamily: 'Manrope-Bold', fontSize: 16, color: C.pri }}>Add App to Profile</Text>
          <Text style={{ fontFamily: 'PlusJakartaSans-Medium', fontSize: 12, color: C.onVar, marginTop: 2 }}>Select from installed apps</Text>
        </View>
      </TouchableOpacity>

      {/* App Picker Modal */}
      <Modal visible={showAppPicker} transparent={true} animationType="fade">
        <View style={{
          flex: 1,
          backgroundColor: 'rgba(13,21,19,0.92)',
          paddingTop: 80, paddingHorizontal: 20
        }}>
          <View style={{ flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center', marginBottom: 16 }}>
            <Text style={{ fontFamily: 'Manrope-Bold', fontSize: 24, color: C.on }}>Select App to Profile</Text>
            <TouchableOpacity onPress={() => setShowAppPicker(false)} style={{ padding: 8 }}>
              <Text style={{ fontFamily: 'PlusJakartaSans-Bold', fontSize: 18, color: C.err }}>✕</Text>
            </TouchableOpacity>
          </View>
          <Text style={{ fontFamily: 'PlusJakartaSans-Medium', fontSize: 13, color: C.onVar, marginBottom: 16 }}>
            {scanningApps
              ? '🔍 Scanning installed apps for Native framework compatibility...'
              : `Showing ${installedApps.length} Native apps ready for Blueprint extraction.`}
          </Text>
          {scanningApps ? (
            <View style={{ flex: 1, justifyContent: 'center', alignItems: 'center', gap: 16 }}>
              <ActivityIndicator size="large" color={C.pri} />
              <Text style={{ fontFamily: 'PlusJakartaSans-Medium', fontSize: 14, color: C.onVar, textAlign: 'center' }}>Detecting app frameworks via ADB...{'\n'}Only Native (Java/Kotlin) apps will be shown.</Text>
            </View>
          ) : (
          <ScrollView style={{ flex: 1 }} contentContainerStyle={{ gap: 8, paddingBottom: 60 }}>
            {installedApps.map(app => (
              <TouchableOpacity
                key={app.pkg}
                activeOpacity={0.8}
                onPress={() => handleProfileApp(app.pkg, app.label)}
              >
                <View style={{
                  backgroundColor: C.surfLo, borderRadius: 16, padding: 16,
                  flexDirection: 'row', alignItems: 'center', gap: 12
                }}>
                  <View style={{ width: 44, height: 44, borderRadius: 14, backgroundColor: C.surfHi, justifyContent: 'center', alignItems: 'center' }}>
                    <Text style={{ fontSize: 18 }}>📱</Text>
                  </View>
                  <View style={{ flex: 1 }}>
                    <View style={{ flexDirection: 'row', alignItems: 'center', gap: 6 }}>
                      <Text style={{ fontFamily: 'Manrope-SemiBold', fontSize: 15, color: C.on }}>{app.label}</Text>
                      <View style={{ backgroundColor: '#1B5E20', paddingHorizontal: 6, paddingVertical: 1, borderRadius: 4 }}>
                        <Text style={{ fontFamily: 'PlusJakartaSans-Bold', fontSize: 8, color: '#A5D6A7' }}>NATIVE</Text>
                      </View>
                    </View>
                    <Text style={{ fontFamily: 'PlusJakartaSans-Medium', fontSize: 11, color: C.outline, marginTop: 2 }}>{app.pkg}</Text>
                  </View>
                  <Text style={{ fontFamily: 'PlusJakartaSans-Bold', fontSize: 12, color: C.pri }}>BLUEPRINT →</Text>
                </View>
              </TouchableOpacity>
            ))}
          </ScrollView>
          )}
        </View>
      </Modal>

      {/* Blueprint Viewer Modal */}
      <Modal visible={blueprintViewerVisible} transparent={true} animationType="slide">
        <View style={{ flex: 1, backgroundColor: 'rgba(13,21,19,0.96)', paddingTop: 60, paddingHorizontal: 16 }}>
          <View style={{ flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center', marginBottom: 16 }}>
            <View style={{ flex: 1 }}>
              <Text style={{ fontFamily: 'Manrope-Bold', fontSize: 20, color: C.on }}>🧬 {blueprintViewerTitle.split('  ·  ')[0]}</Text>
              <Text style={{ fontFamily: 'PlusJakartaSans-Medium', fontSize: 12, color: C.outline, marginTop: 2 }}>{blueprintViewerTitle.split('  ·  ')[1] || ''}</Text>
            </View>
            <TouchableOpacity onPress={() => setBlueprintViewerVisible(false)} style={{ padding: 8 }}>
              <Text style={{ fontFamily: 'PlusJakartaSans-Bold', fontSize: 18, color: C.err }}>✕</Text>
            </TouchableOpacity>
          </View>
          <ScrollView style={{ flex: 1, backgroundColor: C.surfLo, borderRadius: 16, padding: 16, marginBottom: 20 }}>
            <Text style={{ fontFamily: 'monospace', fontSize: 11, color: C.sec, lineHeight: 18 }} selectable>{blueprintViewerContent}</Text>
          </ScrollView>
        </View>
      </Modal>

      <View style={{ height: 40 }} />
    </ScrollView>
  );
};

// ════════════════════════════════════════════════════════
//  Setup Screen (Permission Wizard)
// ════════════════════════════════════════════════════════
const SetupScreen = () => {
  const { permissions, enableAccessibility, enableOverlay } = usePermissions();
  const { state: wsState, connect } = useNukkyConnection();
  const [wsUrl, setWsUrl] = useState('ws://100.64.0.1:18789/a2a');
  const [groqKey, setGroqKey] = useState('');
  const [connecting, setConnecting] = useState(false);

  const steps = [
    {
      id: 'a11y', title: 'Accessibility Service', icon: '👁️',
      desc: 'Grant Nukky permission to read and interact with screen content.',
      done: permissions.accessibilityEnabled,
      available: true,
      onEnable: enableAccessibility,
      statusText: permissions.accessibilityEnabled ? 'Active' : 'Opens system settings',
    },
    {
      id: 'overlay', title: 'Floating Overlay', icon: '💫',
      desc: 'Allow Nukky to display its Ghost bubble on top of other apps.',
      done: permissions.overlayPermission,
      available: true,
      onEnable: enableOverlay,
      statusText: permissions.overlayPermission ? 'Granted' : 'Opens system settings',
    },
  ];

  const progress = permissions.grantedCount / 3;

  const handleConnect = async () => {
    if (!wsUrl.trim()) return;
    setConnecting(true);
    try {
      await connect(wsUrl.trim());
    } catch (e: any) {
      Alert.alert('Connection Failed', e.message);
    } finally {
      setConnecting(false);
    }
  };

  const [activeProv, setActiveProv] = useState<Provider>('groq');
  const [newKey, setNewKey] = useState('');
  const [fetchingM, setFetchingM] = useState(false);
  const [fetchedModels, setFetchedModels] = useState<string[]>([]);
  const [renderTrigger, setRenderTrigger] = useState(0);

  // ADB Pairing state
  const [adbCode, setAdbCode] = useState('');
  const [adbPort, setAdbPort] = useState('');
  const [adbConnecting, setAdbConnecting] = useState(false);

  useEffect(() => {
    if (!permissions.adbConnected && permissions.adbPaired) {
      // Auto connect if already paired
      import('./src/modules/NativeAdb').then(m => m.default.connect().catch(() => {}));
    } else if (!permissions.adbPaired && !adbPort) {
      // Auto discover port
      import('./src/modules/NativeAdb').then(m => {
        m.default.startDiscovery()
          .then((res: any) => setAdbPort(res.port.toString()))
          .catch((e: any) => console.log('DNS ADB Discovery fail:', e));
      });
    }
  }, [permissions.adbConnected, permissions.adbPaired]);

  const handleAdbPair = async () => {
    if (!adbCode || !adbPort) return Alert.alert('Error', 'Need both port and code to pair.');
    setAdbConnecting(true);
    try {
      const NativeAdb = (await import('./src/modules/NativeAdb')).default;
      await NativeAdb.startPairing(adbCode, parseInt(adbPort, 10));
      await NativeAdb.connect();
      
      // FIRE THE ZERO-TOUCH BURST!
      const { AutoSetup } = await import('./src/core/engine/AutoSetup');
      await AutoSetup.runBurst(true);
      
      Alert.alert('Success', 'ADB Engine paired. Nukky has silently escalated itself from Layer 1 to Layer 3.1!');
    } catch (e: any) {
      Alert.alert('Pairing Failed', e.message);
    } finally {
      setAdbConnecting(false);
    }
  };

  const handleAddKey = async () => {
    if (!newKey.trim()) return;
    
    // Split input by whitespace, comma, or newline to allow bulk pasting
    const keysToAdd = newKey.split(/[\s,]+/).map(k => k.trim()).filter(k => k.length > 5);
    
    if (keysToAdd.length === 0) return;
    
    let addedCount = 0;
    for (const k of keysToAdd) {
      // Skip if already exists
      const existing = LoadBalancer.getKeys(activeProv).find((existingKey: any) => existingKey.key === k);
      if (!existing) {
        const nextIdx = LoadBalancer.getKeys(activeProv).length + 1;
        await LoadBalancer.addKey(activeProv, k, `${activeProv.toUpperCase()} Key ${nextIdx}`);
        addedCount++;
      }
    }
    
    setNewKey('');
    setRenderTrigger(p => p + 1);
    Alert.alert('Keys Pooled', `Successfully extracted and added ${addedCount} keys to ${activeProv} LoadBalancer!`);
  };

  const handleFetchModels = async () => {
    const keys = LoadBalancer.getKeys(activeProv);
    if (!keys || keys.length === 0) {
      return Alert.alert('No Keys', `Add an API key for ${activeProv} first.`);
    }
    setFetchingM(true);
    const m = await ModelManager.fetchAvailableModels(activeProv, keys[0].key);
    setFetchedModels(m);
    setFetchingM(false);
  };

  return (
    <ScrollView style={{ flex: 1, backgroundColor: C.bg }} contentContainerStyle={{ padding: 20, paddingTop: 48, paddingBottom: 120, gap: 16 }}>
      {/* Hero */}
      <View style={{ alignItems: 'center', marginBottom: 16 }}>
        <Image source={require('./logo.png')} style={{ width: 64, height: 64, borderRadius: 16, marginBottom: 12 }} />
        <Text style={{ fontFamily: 'Manrope-Bold', fontSize: 30, color: C.on, marginBottom: 6 }}>Setup Nukky</Text>
        <Text style={{ fontFamily: 'PlusJakartaSans-Medium', fontSize: 15, color: C.onVar, textAlign: 'center' }}>Complete these steps to activate your AI assistant</Text>
      </View>

      {/* Progress */}
      <View style={{ width: '100%', height: 6, backgroundColor: C.surfHi, borderRadius: 999, overflow: 'hidden', marginBottom: 8 }}>
        <View style={{ height: '100%', width: `${progress * 100}%`, backgroundColor: C.pri, borderRadius: 999 }} />
      </View>
      <Text style={{ fontFamily: 'PlusJakartaSans-SemiBold', fontSize: 12, color: C.onVar, textAlign: 'center', marginBottom: 16 }}>
        {permissions.grantedCount}/3 permissions granted {permissions.allGranted ? '✓' : ''}
      </Text>

      {/* ADB Engine Card */}
      <GlassCard style={{ padding: 20, borderWidth: permissions.adbConnected ? 1 : 0, borderColor: permissions.adbConnected ? `${C.pri}30` : 'transparent' }}>
        <View style={{ flexDirection: 'row', gap: 16, marginBottom: 16 }}>
          <View style={{ width: 52, height: 52, borderRadius: 20, backgroundColor: permissions.adbConnected ? C.priCont : C.secCont, justifyContent: 'center', alignItems: 'center' }}>
            <Text style={{ fontSize: 24 }}>{permissions.adbConnected ? '🔋' : '🔌'}</Text>
          </View>
          <View style={{ flex: 1 }}>
            <Text style={{ fontFamily: 'Manrope-SemiBold', fontSize: 18, color: C.on, marginBottom: 4 }}>Autonomous ADB</Text>
            <Text style={{ fontFamily: 'PlusJakartaSans-Regular', fontSize: 13, color: C.onVar, lineHeight: 20 }}>
              {permissions.adbConnected 
                ? 'Local ADB daemon is running autonomously.' 
                : 'Enable Wireless Debugging in Settings and pair locally.'}
            </Text>
            <View style={{ flexDirection: 'row', alignItems: 'center', gap: 6, marginTop: 6 }}>
              <StatusDot active={permissions.adbConnected} />
              <Text style={{ fontFamily: 'PlusJakartaSans-Bold', fontSize: 11, color: permissions.adbConnected ? C.pri : C.onVar }}>
                {permissions.adbConnected ? 'Connected & Secured' : permissions.adbPaired ? 'Connecting...' : 'Awaiting Pair Code'}
              </Text>
            </View>
          </View>
        </View>

        {!permissions.adbConnected && (
          <View style={{ gap: 8, marginTop: 8 }}>
            <View style={{ flexDirection: 'row', gap: 8 }}>
              <TextInput
                style={{ flex: 1, backgroundColor: C.surfWhite, borderRadius: 12, paddingHorizontal: 16, paddingVertical: 12, fontSize: 13, color: C.on, fontFamily: 'PlusJakartaSans-Medium' }}
                placeholder="Pairing Port"
                placeholderTextColor={C.onVar}
                value={adbPort}
                onChangeText={setAdbPort}
                keyboardType="numeric"
              />
              <TextInput
                style={{ flex: 1, backgroundColor: C.surfWhite, borderRadius: 12, paddingHorizontal: 16, paddingVertical: 12, fontSize: 13, color: C.on, fontFamily: 'PlusJakartaSans-Medium' }}
                placeholder="6-Digit Code"
                placeholderTextColor={C.onVar}
                value={adbCode}
                onChangeText={setAdbCode}
                keyboardType="numeric"
                maxLength={6}
              />
            </View>
            <TouchableOpacity
              style={{ paddingVertical: 12, borderRadius: 12, backgroundColor: C.pri, alignItems: 'center' }}
              activeOpacity={0.9}
              onPress={handleAdbPair}
              disabled={adbConnecting}
            >
              {adbConnecting ? <ActivityIndicator color={C.onPri} size="small" /> : <Text style={{ fontFamily: 'PlusJakartaSans-Bold', fontSize: 14, color: C.onPri }}>Pair with Device</Text>}
            </TouchableOpacity>
          </View>
        )}
      </GlassCard>

      {/* Other Permission Steps */}
      {steps.map(s => (
        <GlassCard key={s.id} style={{ padding: 20, borderWidth: s.done ? 1 : 0, borderColor: s.done ? 'rgba(54,255,196,0.15)' : 'transparent' }}>
          <View style={{ flexDirection: 'row', gap: 16, marginBottom: 16 }}>
            <View style={{ width: 52, height: 52, borderRadius: 20, backgroundColor: s.done ? C.priContLow : C.surfHi, justifyContent: 'center', alignItems: 'center' }}>
              <Text style={{ fontSize: 24 }}>{s.done ? '✅' : s.icon}</Text>
            </View>
            <View style={{ flex: 1 }}>
              <Text style={{ fontFamily: 'Manrope-SemiBold', fontSize: 18, color: C.on, marginBottom: 4 }}>{s.title}</Text>
              <Text style={{ fontFamily: 'PlusJakartaSans-Regular', fontSize: 13, color: C.onVar, lineHeight: 20 }}>{s.desc}</Text>
              <View style={{ flexDirection: 'row', alignItems: 'center', gap: 6, marginTop: 6 }}>
                <StatusDot active={s.done} />
                <Text style={{ fontFamily: 'PlusJakartaSans-Bold', fontSize: 11, color: s.done ? C.pri : C.onVar }}>{s.statusText}</Text>
              </View>
            </View>
          </View>
          <View style={{ flexDirection: 'row', justifyContent: 'flex-end' }}>
            <TouchableOpacity
              style={{ paddingHorizontal: 24, paddingVertical: 10, borderRadius: 12, backgroundColor: s.done ? C.surfHi : C.pri, ...(!s.done ? glow : {}) }}
              activeOpacity={0.9}
              onPress={s.done ? undefined : s.onEnable}
              disabled={s.done || !s.available}
            >
              <Text style={{ fontFamily: 'PlusJakartaSans-Bold', fontSize: 14, color: s.done ? C.onVar : C.onPri }}>{s.done ? 'Enabled' : 'Enable'}</Text>
            </TouchableOpacity>
          </View>
        </GlassCard>
      ))}

      {/* Multi-Model Load Balancer Setup */}
      <GlassCard style={{ padding: 20, marginTop: 8 }}>
        <View style={{ flexDirection: 'row', gap: 16, marginBottom: 16 }}>
          <View style={{ width: 52, height: 52, borderRadius: 20, backgroundColor: C.secCont, justifyContent: 'center', alignItems: 'center' }}>
            <Text style={{ fontSize: 24 }}>⚖️</Text>
          </View>
          <View style={{ flex: 1 }}>
            <Text style={{ fontFamily: 'Manrope-SemiBold', fontSize: 18, color: C.on, marginBottom: 4 }}>Swarm Load Balancer</Text>
            <Text style={{ fontFamily: 'PlusJakartaSans-Regular', fontSize: 13, color: C.onVar, lineHeight: 20 }}>Distribute tasks across Groq, OpenAI, Anthropic, and Gemini.</Text>
          </View>
        </View>

        {/* Provider Tabs */}
        <View style={{ flexDirection: 'row', gap: 8, marginBottom: 12 }}>
          {(['groq', 'openai', 'anthropic', 'gemini'] as Provider[]).map(p => (
            <TouchableOpacity key={p} style={{ flex: 1, paddingVertical: 8, borderRadius: 8, backgroundColor: activeProv === p ? C.pri : C.surfHi, alignItems: 'center' }} onPress={() => { setActiveProv(p); setFetchedModels([]); }}>
              <Text style={{ fontFamily: 'PlusJakartaSans-Bold', fontSize: 11, color: activeProv === p ? C.onPri : C.onVar, textTransform: 'capitalize' }}>{p}</Text>
            </TouchableOpacity>
          ))}
        </View>

        <View style={{ gap: 12 }}>
          <View style={{ flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center' }}>
            <Text style={{ fontFamily: 'PlusJakartaSans-Bold', fontSize: 12, color: C.onVar }}>POOLED KEYS: {LoadBalancer.getKeys(activeProv)?.length || 0}</Text>
          </View>
          
          {/* Key List */}
          {LoadBalancer.getKeys(activeProv)?.map((item: any, idx: number) => {
            const isVisible = fetchedModels.includes(`visible_${item.key}`);
            const toggleVis = () => {
              if (isVisible) setFetchedModels(fetchedModels.filter(m => m !== `visible_${item.key}`));
              else setFetchedModels([...fetchedModels, `visible_${item.key}`]);
            };
            return (
              <View key={idx} style={{ flexDirection: 'row', alignItems: 'center', backgroundColor: C.surfLo, padding: 10, borderRadius: 8, gap: 10 }}>
                <Text style={{ fontSize: 16 }}>🔑</Text>
                <View style={{ flex: 1 }}>
                  <Text style={{ fontFamily: 'PlusJakartaSans-SemiBold', fontSize: 13, color: C.on }}>{item.label}</Text>
                  <Text style={{ fontFamily: 'PlusJakartaSans-Regular', fontSize: 11, color: C.onVar }}>
                    {isVisible ? item.key : `${item.key.substring(0, 4)}•••••••••••${item.key.slice(-4)}`}
                  </Text>
                </View>
                <TouchableOpacity onPress={toggleVis} style={{ padding: 6 }}>
                  <Text style={{ fontSize: 16 }}>{isVisible ? '🙈' : '👁️'}</Text>
                </TouchableOpacity>
                <TouchableOpacity onPress={async () => {
                  await LoadBalancer.removeKey(activeProv, item.key);
                  setRenderTrigger(p => p + 1);
                }}>
                  <View style={{ backgroundColor: `${C.err}20`, padding: 6, borderRadius: 6 }}>
                    <Text style={{ fontSize: 12, color: C.err, fontWeight: 'bold' }}>X</Text>
                  </View>
                </TouchableOpacity>
              </View>
            );
          })}

          <TextInput
            style={{ backgroundColor: C.surfWhite, borderRadius: 12, paddingHorizontal: 16, paddingVertical: 12, fontSize: 13, color: C.on, fontFamily: 'PlusJakartaSans-Medium' }}
            placeholder={`Paste single or multiple ${activeProv} keys...`}
            placeholderTextColor={C.onVar}
            value={newKey}
            onChangeText={setNewKey}
            secureTextEntry
          />
          <View style={{ flexDirection: 'row', gap: 8 }}>
            <TouchableOpacity style={{ paddingHorizontal: 16, paddingVertical: 12, borderRadius: 12, backgroundColor: C.surfHi, alignItems: 'center', justifyContent: 'center' }} onPress={async () => {
              const keys = LoadBalancer.getKeys(activeProv);
              for (const k of keys) await LoadBalancer.removeKey(activeProv, k.key);
              setRenderTrigger(p => p + 1);
              Alert.alert('Cleared', `All ${activeProv} keys removed.`);
            }}>
              <Text style={{ fontSize: 16 }}>🗑️</Text>
            </TouchableOpacity>
            <TouchableOpacity style={{ flex: 1, paddingVertical: 12, borderRadius: 12, backgroundColor: C.surfHi, alignItems: 'center' }} onPress={handleFetchModels}>
              <Text style={{ fontFamily: 'PlusJakartaSans-Bold', fontSize: 14, color: C.on }}>{fetchingM ? 'Fetching...' : 'Search Models'}</Text>
            </TouchableOpacity>
            <TouchableOpacity style={{ flex: 1, paddingVertical: 12, borderRadius: 12, backgroundColor: C.pri, alignItems: 'center' }} onPress={handleAddKey}>
              <Text style={{ fontFamily: 'PlusJakartaSans-Bold', fontSize: 14, color: C.onPri }}>Add Key</Text>
            </TouchableOpacity>
          </View>
        </View>

        {fetchedModels.length > 0 && (
          <View style={{ marginTop: 16, padding: 12, backgroundColor: C.surfLow, borderRadius: 12, maxHeight: 150 }}>
            <Text style={{ fontFamily: 'PlusJakartaSans-Bold', fontSize: 11, color: C.onVar, marginBottom: 8 }}>AVAILABLE MODELS</Text>
            <ScrollView nestedScrollEnabled>
              {fetchedModels.map(m => (
                <Text key={m} style={{ fontSize: 13, color: C.on, fontFamily: 'monospace', marginBottom: 4 }}>{m}</Text>
              ))}
            </ScrollView>
          </View>
        )}
      </GlassCard>

      {/* Root / Pro Access Upgrade */}
      <GlassCard style={{ padding: 20, marginTop: 8, borderWidth: permissions.isRooted ? 1 : 0, borderColor: permissions.isRooted ? `${C.pri}30` : 'transparent' }}>
        <View style={{ flexDirection: 'row', gap: 16, marginBottom: 16 }}>
          <View style={{ width: 52, height: 52, borderRadius: 20, backgroundColor: permissions.isRooted ? C.priCont : C.errCont, justifyContent: 'center', alignItems: 'center' }}>
            <Text style={{ fontSize: 24 }}>{permissions.isRooted ? '👑' : '🔒'}</Text>
          </View>
          <View style={{ flex: 1 }}>
            <Text style={{ fontFamily: 'Manrope-SemiBold', fontSize: 18, color: C.on, marginBottom: 4 }}>Nukky Pro (Root)</Text>
            <Text style={{ fontFamily: 'PlusJakartaSans-Regular', fontSize: 13, color: C.onVar, lineHeight: 20 }}>
              {permissions.isRooted
                ? 'Device rooted. Full Layer 3 capabilities unlocked.'
                : 'Grant Magisk/KernelSU access to unlock deep system orchestration.'}
            </Text>
            <View style={{ flexDirection: 'row', alignItems: 'center', gap: 6, marginTop: 6 }}>
              <StatusDot active={permissions.isRooted} />
              <Text style={{ fontFamily: 'PlusJakartaSans-Bold', fontSize: 11, color: permissions.isRooted ? C.pri : C.err, textTransform: 'uppercase' }}>
                {permissions.isRooted ? 'Pro Escalation Active' : 'Mini Tier Bound'}
              </Text>
            </View>
          </View>
        </View>
        {!permissions.isRooted && (
          <TouchableOpacity
            style={{ paddingVertical: 12, borderRadius: 12, backgroundColor: C.err, alignItems: 'center' }}
            activeOpacity={0.9}
            onPress={async () => {
                const NativeRoot = (await import('./src/modules/NativeRoot')).default;
                const ok = await NativeRoot.checkRootAccess();
                if(ok) Alert.alert("Success", "Nukky is now Pro Tier!");
                else Alert.alert("Root Denied", "su binary denied or not found on this device.");
            }}
          >
            <Text style={{ fontFamily: 'PlusJakartaSans-Bold', fontSize: 14, color: C.errCont }}>Attempt Escalation (su)</Text>
          </TouchableOpacity>
        )}
      </GlassCard>

      {/* WebSocket Connection */}
      <GlassCard style={{ padding: 20, marginTop: 8 }}>
        <View style={{ flexDirection: 'row', gap: 16, marginBottom: 16 }}>
          <View style={{ width: 52, height: 52, borderRadius: 20, backgroundColor: wsState === 'connected' ? C.priCont : C.tertCont, justifyContent: 'center', alignItems: 'center' }}>
            <Text style={{ fontSize: 24 }}>{wsState === 'connected' ? '✅' : '🔗'}</Text>
          </View>
          <View style={{ flex: 1 }}>
            <Text style={{ fontFamily: 'Manrope-SemiBold', fontSize: 18, color: C.on, marginBottom: 4 }}>NukkyLapy Connection</Text>
            <Text style={{ fontFamily: 'PlusJakartaSans-Regular', fontSize: 13, color: C.onVar, lineHeight: 20 }}>Connect to your Mac daemon via Tailscale for task execution.</Text>
            <View style={{ flexDirection: 'row', alignItems: 'center', gap: 6, marginTop: 6 }}>
              <StatusDot active={wsState === 'connected'} />
              <Text style={{ fontFamily: 'PlusJakartaSans-Bold', fontSize: 11, color: wsState === 'connected' ? C.pri : C.onVar, textTransform: 'capitalize' }}>{wsState}</Text>
            </View>
          </View>
        </View>
        <View style={{ gap: 12 }}>
          <TextInput
            style={{ backgroundColor: C.surfWhite, borderRadius: 12, paddingHorizontal: 16, paddingVertical: 12, fontSize: 13, color: C.on, fontFamily: 'PlusJakartaSans-Medium' }}
            placeholder="ws://100.64.0.1:18789/a2a"
            placeholderTextColor={C.outVar}
            value={wsUrl}
            onChangeText={setWsUrl}
            autoCapitalize="none"
            autoCorrect={false}
          />
          <TouchableOpacity
            style={{ paddingVertical: 12, borderRadius: 12, backgroundColor: wsState === 'connected' ? C.surfHi : C.pri, alignItems: 'center', ...(wsState !== 'connected' ? glow : {}) }}
            onPress={wsState === 'connected' ? undefined : handleConnect}
            disabled={wsState === 'connected' || connecting}
            activeOpacity={0.9}
          >
            {connecting ? (
              <ActivityIndicator color={C.onPri} size="small" />
            ) : (
              <Text style={{ fontFamily: 'PlusJakartaSans-Bold', fontSize: 14, color: wsState === 'connected' ? C.onVar : C.onPri }}>
                {wsState === 'connected' ? 'Connected' : 'Connect'}
              </Text>
            )}
          </TouchableOpacity>
        </View>
      </GlassCard>
    </ScrollView>
  );
};

// ════════════════════════════════════════════════════════
//  Onboarding Wizard (Mint Glaze UX)
// ════════════════════════════════════════════════════════
const OnboardingWizard = () => {
  const { permissions } = usePermissions();
  const [step, setStep] = useState(0);

  // ADB Pairing state
  const [adbCode, setAdbCode] = useState('');
  const [adbPort, setAdbPort] = useState('');
  const [adbConnecting, setAdbConnecting] = useState(false);

  useEffect(() => {
    if (!permissions.adbConnected && permissions.adbPaired) {
      import('./src/modules/NativeAdb').then(m => m.default.connect().catch(() => {}));
    } else if (!permissions.adbPaired && !adbPort) {
      import('./src/modules/NativeAdb').then(m => {
        m.default.startDiscovery()
          .then((res: any) => setAdbPort(res.port.toString()))
          .catch((e: any) => console.log('DNS ADB Discovery fail:', e));
      });
    }
  }, [permissions.adbConnected, permissions.adbPaired]);

  const handleAdbPair = async () => {
    if (!adbCode || !adbPort) return Alert.alert('Error', 'Need both port and code to pair.');
    setAdbConnecting(true);
    try {
      const NativeAdb = (await import('./src/modules/NativeAdb')).default;
      await NativeAdb.startPairing(adbCode, parseInt(adbPort, 10));
      await NativeAdb.connect();
    } catch (e: any) {
      Alert.alert('Pairing Failed', e.message);
    } finally {
      setAdbConnecting(false);
    }
  };

  const handleUsbBypass = async () => {
    setAdbConnecting(true);
    try {
      const NativeAdb = (await import('./src/modules/NativeAdb')).default;
      await NativeAdb.connectLocal(5555);
      
      Alert.alert(
        'Layer Escalation Initiated',
        'Nukky will now aggressively grant all hidden system permissions.\n\nNOTE: When Accessibility is granted, Android will cleanly FORCE RESTART the App for security.\n\nIf the app closes, simply re-open it to access your Dashboard!',
        [{ text: 'Execute Burst', onPress: async () => {
             const { AutoSetupService } = await import('./src/core/engine/AutoSetupService');
             await AutoSetupService.runLayerEscalationBurst();
        }}]
      );
    } catch (e: any) {
      Alert.alert('USB Connection Failed', 'Make sure you ran "adb tcpip 5555" from your computer first.\n\n' + e.message);
    } finally {
      setAdbConnecting(false);
    }
  };

  const stepsUi = [
    // Welcome
    <View key="welcome" style={{ flex: 1, justifyContent: 'center', alignItems: 'center' }}>
      <Image source={require('./logo.png')} style={{ width: 100, height: 100, borderRadius: 28, marginBottom: 32 }} />
      <Text style={{ fontFamily: 'Manrope-Bold', fontSize: 32, color: C.on, marginBottom: 16 }}>Welcome to Nukky</Text>
      <Text style={{ fontFamily: 'PlusJakartaSans-Medium', fontSize: 16, color: C.onVar, textAlign: 'center', lineHeight: 24, paddingHorizontal: 32 }}>
        Nukky requires deep system access to autonomously interact with your apps. Let's set it up securely, without external tools.
      </Text>
    </View>,
    // Step 1
    <View key="devopt" style={{ flex: 1, justifyContent: 'center' }}>
      <Text style={{ fontSize: 48, marginBottom: 16, textAlign: 'center' }}>📱</Text>
      <Text style={{ fontFamily: 'Manrope-Bold', fontSize: 24, color: C.on, marginBottom: 8, textAlign: 'center' }}>Find Build Number</Text>
      <Text style={{ fontFamily: 'PlusJakartaSans-Medium', fontSize: 15, color: C.onVar, textAlign: 'center', lineHeight: 22, paddingHorizontal: 20, marginBottom: 24 }}>
        We need Developer Options. Open your Settings, locate "About Phone", and scroll down to "Build Number".{'\n\n'}
        <Text style={{ fontFamily: 'PlusJakartaSans-Bold', color: C.pri }}>Tap it 7 times until you become a developer!</Text>
      </Text>
      <TouchableOpacity
        style={{ paddingVertical: 14, borderRadius: 16, backgroundColor: C.pri, alignItems: 'center', alignSelf: 'center', paddingHorizontal: 32, ...glow }}
        activeOpacity={0.9}
        onPress={() => Linking.sendIntent('android.settings.DEVICE_INFO_SETTINGS')}
      >
        <Text style={{ fontFamily: 'PlusJakartaSans-Bold', fontSize: 16, color: C.onPri }}>Open About Phone</Text>
      </TouchableOpacity>
    </View>,
    // Step 2 — Choose connection method
    <View key="method" style={{ flex: 1, justifyContent: 'center' }}>
      <Text style={{ fontSize: 48, marginBottom: 16, textAlign: 'center' }}>🔌</Text>
      <Text style={{ fontFamily: 'Manrope-Bold', fontSize: 24, color: C.on, marginBottom: 8, textAlign: 'center' }}>Choose Connection</Text>
      <Text style={{ fontFamily: 'PlusJakartaSans-Medium', fontSize: 15, color: C.onVar, textAlign: 'center', lineHeight: 22, paddingHorizontal: 20, marginBottom: 28 }}>
        Pick the method that matches your setup right now.
      </Text>
      <View style={{ gap: 16, paddingHorizontal: 32 }}>
        {/* Option A — USB cable already connected */}
        <TouchableOpacity
          style={{ paddingVertical: 16, paddingHorizontal: 20, borderRadius: 16, backgroundColor: C.pri, alignItems: 'center', ...glow }}
          activeOpacity={0.9}
          onPress={handleUsbBypass}
          disabled={adbConnecting}
        >
          {adbConnecting
            ? <ActivityIndicator color={C.onPri} />
            : <>
                <Text style={{ fontFamily: 'PlusJakartaSans-Bold', fontSize: 16, color: C.onPri, marginBottom: 4 }}>⚡ USB Connected (Recommended)</Text>
                <Text style={{ fontFamily: 'PlusJakartaSans-Medium', fontSize: 12, color: C.onPri, opacity: 0.8 }}>Phone plugged in via USB cable</Text>
              </>
          }
        </TouchableOpacity>
        {/* Option B — Wireless Debugging */}
        <TouchableOpacity
          style={{ paddingVertical: 16, paddingHorizontal: 20, borderRadius: 16, backgroundColor: C.surfHi, alignItems: 'center' }}
          activeOpacity={0.9}
          onPress={() => {
            Linking.sendIntent('android.settings.APPLICATION_DEVELOPMENT_SETTINGS');
            setStep(3);
          }}
        >
          <Text style={{ fontFamily: 'PlusJakartaSans-Bold', fontSize: 16, color: C.on, marginBottom: 4 }}>📡 Wireless Debugging</Text>
          <Text style={{ fontFamily: 'PlusJakartaSans-Medium', fontSize: 12, color: C.onVar }}>On same Wi-Fi network (not hotspot)</Text>
        </TouchableOpacity>
      </View>
    </View>,
    // Step 3 — Wireless pairing code entry (only if they chose wireless)
    <View key="pair" style={{ flex: 1, justifyContent: 'center' }}>
      <Text style={{ fontSize: 48, marginBottom: 16, textAlign: 'center' }}>🔑</Text>
      <Text style={{ fontFamily: 'Manrope-Bold', fontSize: 24, color: C.on, marginBottom: 8, textAlign: 'center' }}>Wireless Pairing</Text>
      <Text style={{ fontFamily: 'PlusJakartaSans-Medium', fontSize: 15, color: C.onVar, textAlign: 'center', lineHeight: 22, paddingHorizontal: 20, marginBottom: 24 }}>
        In Developer Options, enable "Wireless Debugging", then tap "Pair device with pairing code".{'\n\n'}Enter the port and 6-digit code shown on your screen.
      </Text>
      <View style={{ gap: 12, width: '100%', paddingHorizontal: 32 }}>
        <TextInput
          style={{ backgroundColor: C.surfWhite, borderRadius: 12, paddingHorizontal: 16, paddingVertical: 14, fontSize: 15, color: C.on, fontFamily: 'PlusJakartaSans-Medium' }}
          placeholder="Pairing Port"
          placeholderTextColor={C.onVar}
          value={adbPort}
          onChangeText={setAdbPort}
          keyboardType="numeric"
        />
        <TextInput
          style={{ backgroundColor: C.surfWhite, borderRadius: 12, paddingHorizontal: 16, paddingVertical: 14, fontSize: 15, color: C.on, fontFamily: 'PlusJakartaSans-Medium' }}
          placeholder="6-Digit Pair Code"
          placeholderTextColor={C.onVar}
          value={adbCode}
          onChangeText={setAdbCode}
          keyboardType="numeric"
          maxLength={6}
        />
        <TouchableOpacity
          style={{ paddingVertical: 14, borderRadius: 12, backgroundColor: C.pri, alignItems: 'center', marginTop: 8 }}
          activeOpacity={0.9}
          onPress={handleAdbPair}
          disabled={adbConnecting}
        >
          {adbConnecting ? <ActivityIndicator color={C.onPri} /> : <Text style={{ fontFamily: 'PlusJakartaSans-Bold', fontSize: 16, color: C.onPri }}>Autonomous Pair</Text>}
        </TouchableOpacity>
      </View>
    </View>
  ];

  return (
    <View style={{ flex: 1, backgroundColor: C.surfLow, padding: 24, paddingTop: 64 }}>
      <View style={{ flex: 1 }}>
        {stepsUi[step]}
      </View>
      <View style={{ flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center', paddingBottom: 32 }}>
        {step > 0 ? (
          <TouchableOpacity onPress={() => setStep(s => s - 1)} style={{ padding: 12 }}>
            <Text style={{ fontFamily: 'PlusJakartaSans-Bold', fontSize: 16, color: C.onVar }}>Back</Text>
          </TouchableOpacity>
        ) : <View style={{ width: 60 }} />}

        <View style={{ flexDirection: 'row', gap: 6 }}>
          {stepsUi.map((_, i) => (
            <View key={i} style={{ width: i === step ? 20 : 8, height: 8, borderRadius: 4, backgroundColor: i === step ? C.pri : C.surfHi }} />
          ))}
        </View>

        {step < stepsUi.length - 1 && (
          <TouchableOpacity onPress={() => setStep(s => s + 1)} style={{ padding: 12 }}>
            <Text style={{ fontFamily: 'PlusJakartaSans-Bold', fontSize: 16, color: C.pri }}>Next</Text>
          </TouchableOpacity>
        )}
      </View>
    </View>
  );
};

// ════════════════════════════════════════════════════════
//  Root App
// ════════════════════════════════════════════════════════
const App = () => {
  const [tab, setTab] = useState<TabName>('chat');
  const { permissions } = usePermissions();
  const [kbVisible, setKbVisible] = useState(false);
  const [isOnboardingCompleted, setIsOnboardingCompleted] = useState<boolean | null>(null);

  React.useEffect(() => {
    // Check if onboarding is complete or ADB already paired
    const checkOnboarding = async () => {
      const stored = await AsyncStorage.getItem('@nukky_onboarding_complete');
      if (stored === 'true' || permissions.adbPaired || permissions.adbConnected) {
        setIsOnboardingCompleted(true);
        // Guarantee we save it if adb was paired but flag wasn't set
        await AsyncStorage.setItem('@nukky_onboarding_complete', 'true');
      } else {
        setIsOnboardingCompleted(false);
      }
    };
    checkOnboarding();
  }, [permissions.adbConnected, permissions.adbPaired]);

  React.useEffect(() => {
    ModelManager.boot();
    DeviceDNA.boot();
    
    // Listen for keyboard to hide navbar on Android/iOS
    const kwShow = Keyboard.addListener('keyboardDidShow', () => setKbVisible(true));
    const kwHide = Keyboard.addListener('keyboardDidHide', () => setKbVisible(false));
    return () => { kwShow.remove(); kwHide.remove(); };
  }, []);

  const completeOnboarding = async () => {
    await AsyncStorage.setItem('@nukky_onboarding_complete', 'true');
    setIsOnboardingCompleted(true);
  };

  // Wait for async storage check
  if (isOnboardingCompleted === null) {
      return <View style={{ flex: 1, backgroundColor: C.bg }} />;
  }

  // Show onboarding if not completed AND not paired
  if (!isOnboardingCompleted) {
    return (
      <View style={{ flex: 1, backgroundColor: C.bg }}>
        <StatusBar barStyle="light-content" backgroundColor={C.bg} />
        <OnboardingWizard />
        {/* Skip Button so users aren't eternally trapped */}
        <TouchableOpacity style={{ position: 'absolute', bottom: 40, alignSelf: 'center', padding: 16 }} onPress={completeOnboarding}>
            <Text style={{ fontFamily: 'PlusJakartaSans-Bold', color: C.onVar, fontSize: 14 }}>Skip Setup for Now</Text>
        </TouchableOpacity>
      </View>
    );
  }

  const screen = () => {
    switch (tab) {
      case 'chat': return <DashboardScreen />;
      case 'tools': return <ToolsScreen />;
      case 'health': return <HealthScreen />;
      case 'models': return <SettingsScreen />;
      case 'settings': return <SetupScreen />;
    }
  };

  return (
    <KeyboardAvoidingView style={{ flex: 1, backgroundColor: C.bg }} behavior={Platform.OS === 'ios' ? 'padding' : undefined}>
      <StatusBar barStyle="light-content" backgroundColor={C.bg} />
      <View style={{ flex: 1 }}>
        {screen()}
      </View>
      {!kbVisible && <BottomNavBar active={tab} onChange={setTab} />}
    </KeyboardAvoidingView>
  );
};

export default App;
