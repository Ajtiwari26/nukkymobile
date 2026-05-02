import React, { useState, useEffect } from 'react';
import { View, Text, StyleSheet, ScrollView, TouchableOpacity, Switch, TextInput, Alert, ActivityIndicator } from 'react-native';
import { LocalServerManager, LocalServerConfig, InferenceRuntime } from '../core/api/LocalServerManager';
import { ModelSettingsPage } from './ModelSettingsPage';

interface ModelProps {
  id: string;
  name: string;
  sizeGb: number;
  description: string;
  purpose: string;
  benchmarkScore: number;
  url: string;
  runtime: InferenceRuntime; // 'mediapipe' for .task, 'litert' for .litertlm
}

const RECOMMENDED_MODELS: ModelProps[] = [
  { id: 'gemma_2b_en_cpu_int4.task', name: 'Gemma 2B (MediaPipe Test)', sizeGb: 1.35, purpose: 'System Test', benchmarkScore: 75, description: 'Google Official MediaPipe Sandbox Model', runtime: 'mediapipe', url: 'https://storage.googleapis.com/mediapipe-models/llm/gemma_2b_en_cpu_int4/float16/latest/gemma_2b_en_cpu_int4.task' },
  { id: 'gemma3-1b-it-int4.task', name: 'Gemma 3 1B IT', sizeGb: 0.55, purpose: 'Text / General', benchmarkScore: 82, description: 'Google Gemma 3 1B — lightweight, fast', runtime: 'mediapipe', url: 'https://huggingface.co/litert-community/Gemma3-1B-IT/resolve/main/gemma3-1b-it-int4.task' },
  { id: 'deepseek_q8_ekv1280.task', name: 'DeepSeek R1 Distill Qwen 1.5B', sizeGb: 1.86, purpose: 'Advanced Reasoning', benchmarkScore: 90, description: 'DeepSeek R1 distilled reasoning model', runtime: 'mediapipe', url: 'https://huggingface.co/litert-community/DeepSeek-R1-Distill-Qwen-1.5B/resolve/main/deepseek_q8_ekv1280.task' },
  { id: 'gemma-4-E2B-it.litertlm', name: 'Gemma 4 E2B IT ⚡', sizeGb: 2.58, purpose: 'General Agent', benchmarkScore: 92, description: 'Gemma 4 E2B — LiteRT-LM engine (mixed quant)', runtime: 'litert', url: 'https://huggingface.co/litert-community/gemma-4-E2B-it-litert-lm/resolve/main/gemma-4-E2B-it.litertlm' },
  { id: 'gemma-4-E4B-it.litertlm', name: 'Gemma 4 E4B IT 🔥', sizeGb: 3.65, purpose: 'Reasoning Agent', benchmarkScore: 94, description: 'Gemma 4 E4B — LiteRT-LM engine (best quality)', runtime: 'litert', url: 'https://huggingface.co/litert-community/gemma-4-E4B-it-litert-lm/resolve/main/gemma-4-E4B-it.litertlm' },
];

export const SettingsScreen = () => {
  const [deviceRamGb, setDeviceRamGb] = useState<number>(3.0); // Assume 3GB available RAM for mockup
  const [localServerEnabled, setLocalServerEnabled] = useState<boolean>(false);
  const [serverPort, setServerPort] = useState<string>('8080');
  const [temperature, setTemperature] = useState<string>('0.7');
  const [systemPrompt, setSystemPrompt] = useState<string>('You are a helpful AI assistant running on device.');
  
  const [downloadingModelId, setDownloadingModelId] = useState<string | null>(null);
  const [downloadInfo, setDownloadInfo] = useState<{
    id: string;
    nativeDownloadId: string;
    bytesDownloaded: number;
    bytesTotal: number;
    speedMBps: number;
    lastUpdateMs: number;
  } | null>(null);
  const [downloadedModels, setDownloadedModels] = useState<string[]>([]);
  const [activeModelId, setActiveModelId] = useState<string | null>(null);
  const [isServerRunning, setIsServerRunning] = useState<boolean>(false);
  const [isServerLoading, setIsServerLoading] = useState<boolean>(false);
  const [showModelSettings, setShowModelSettings] = useState<boolean>(false);

  useEffect(() => {
    if (!downloadInfo?.nativeDownloadId) return;

    const interval = setInterval(async () => {
      try {
        const status = await LocalServerManager.getDownloadStatus(downloadInfo.nativeDownloadId);
        if (status) {
          // DownloadManager Status codes: 8 = SUCCESSFUL, 16 = FAILED, 2 = RUNNING
          if (status.status === 8) {
             setDownloadedModels(prev => [...prev, downloadInfo.id]);
             setDownloadInfo(null);
             setDownloadingModelId(null);
             Alert.alert("Download Complete", "Model has been securely saved to app storage and is ready to load.");
          } else if (status.status === 16) {
             setDownloadInfo(null);
             setDownloadingModelId(null);
             Alert.alert("Download Failed", "There was a network or storage error while downloading.");
          } else {
             setDownloadInfo(prev => {
               if (!prev) return null;
               const now = Date.now();
               const bytesDiff = status.bytesDownloaded - prev.bytesDownloaded;
               
               let speedMBps = prev.speedMBps;
               let updatedTime = prev.lastUpdateMs;

               if (bytesDiff > 0) {
                   const timeDiffS = (now - prev.lastUpdateMs) / 1000;
                   const currentSpeedMBps = (bytesDiff / (1024 * 1024)) / timeDiffS; // MB/s
                   // Apply exponential smoothing to prevent jumping
                   speedMBps = prev.speedMBps === 0 ? currentSpeedMBps : (currentSpeedMBps * 0.5) + (prev.speedMBps * 0.5);
                   updatedTime = now;
               }

               return {
                 ...prev,
                 bytesDownloaded: status.bytesDownloaded,
                 bytesTotal: status.bytesTotal,
                 speedMBps,
                 lastUpdateMs: updatedTime
               };
             });
          }
        }
      } catch (e) {}
    }, 1000);

    return () => clearInterval(interval);
  }, [downloadInfo?.nativeDownloadId]);

  useEffect(() => {
    LocalServerManager.initialize();

    const checkDownloads = async () => {
      const existing = [];
      for (const model of RECOMMENDED_MODELS) {
        if (await LocalServerManager.checkModelExists(model.id)) {
          existing.push(model.id);
        }
      }
      setDownloadedModels(existing);
    };
    checkDownloads();

    LocalServerManager.getConfig().then(config => {
      setLocalServerEnabled(config.enabled);
      setServerPort(config.port.toString());
      setTemperature(config.temperature.toString());
      if (config.modelPath) {
         setActiveModelId(config.modelPath.split('/').pop() || null);
      }
    });

    LocalServerManager.isRunning().then(setIsServerRunning);
  }, []);

  const saveConfigAndToggle = async (enabled: boolean, port: string, temp: string, modelId: string | null) => {
    // Look up the runtime for the selected model
    const selectedModel = RECOMMENDED_MODELS.find(m => m.id === modelId);
    const runtime: InferenceRuntime = selectedModel?.runtime || 'mediapipe';

    // Resolve the correct storage path via native module
    const modelPath = modelId ? await LocalServerManager.getModelPath(modelId) : '';

    // IMPORTANT: Merge with existing config to preserve user's Model Settings
    // (maxOutputTokens, contextWindowSize, systemPrompt, extendedThinking, serverMode, useGpu)
    const existing = await LocalServerManager.getConfig();
    const config: LocalServerConfig = {
      ...existing,
      enabled,
      port: parseInt(port, 10) || 8080,
      modelPath,
      temperature: parseFloat(temp) || existing.temperature,
      runtime,
    };
    await LocalServerManager.saveConfig(config);
    return config;
  };

  const handleToggleServer = async (val: boolean) => {
    setLocalServerEnabled(val);
    const config = await saveConfigAndToggle(val, serverPort, temperature, activeModelId);
    
    if (val) {
      if (!config.modelPath) {
         Alert.alert("Missing Model", "Please download or import a model first.");
         setLocalServerEnabled(false);
         return;
      }
      setIsServerRunning(false);
      setIsServerLoading(true);
      const started = await LocalServerManager.startServer(config);
      setIsServerLoading(false);
      setIsServerRunning(started);
      if (started) {
         Alert.alert("Server Started", `Local LLM listening on port ${config.port}`);
      } else {
         Alert.alert("Server Error", "Failed to start local daemon. Check ADB logs.");
         setLocalServerEnabled(false);
      }
    } else {
      await LocalServerManager.stopServer();
      setIsServerRunning(false);
      Alert.alert("Warning", "Server will shutdown. Groq fallback will be used.");
    }
  };

  const handleDownload = async (model: ModelProps) => {
    try {
      setDownloadingModelId(model.id);
      const nativeId = await LocalServerManager.downloadModelNative(model.url, model.id);
      
      setDownloadInfo({
        id: model.id,
        nativeDownloadId: nativeId,
        bytesDownloaded: 0,
        bytesTotal: 0,
        speedMBps: 0,
        lastUpdateMs: Date.now()
      });
    } catch (e) {
      Alert.alert("Error", "Failed to queue download. Ensure storage permissions.");
      setDownloadingModelId(null);
    }
  };

  const handleActivate = (modelId: string) => {
    setActiveModelId(modelId);
    saveConfigAndToggle(localServerEnabled, serverPort, temperature, modelId);
    Alert.alert("Model Configured", "Settings updated. Toggle Native Server above to start.");
  };

  const handlePickLocalModel = async () => {
    // try {
    //   const result = await DocumentPicker.pick({
    //     type: [types.allFiles],
    //   });
    //   if (result[0].name.endsWith('.task')) {
    //       Alert.alert("Model Imported", `Successfully imported ${result[0].name}`);
    //   } else {
    //       Alert.alert("Invalid Format", "MediaPipe only supports .task formats! No .gguf allowed.");
    //   }
    // } catch (err) {
    //   if (!DocumentPicker.isCancel(err)) {
    //     console.error(err);
    //   }
    // }
    Alert.alert("Feature Stub", "DocumentPicker requires react-native-document-picker to be installed and linked. Restricts to .task files.");
  };

  const renderModelCard = (model: ModelProps) => {
    const isDownloading = downloadingModelId === model.id;
    const isActive = activeModelId === model.id;
    const isRamWarning = model.sizeGb > deviceRamGb * 0.8; // Warn if model takes > 80% RAM

    return (
      <View key={model.id} style={[styles.modelCard, isActive && styles.modelCardActive]}>
        <View style={styles.cardHeader}>
          <Text style={styles.modelName} numberOfLines={2}>{model.name}</Text>
          <View style={styles.badgesWrapper}>
            <Text style={[styles.runtimeBadge, model.runtime === 'litert' ? styles.runtimeLiteRT : styles.runtimeMediaPipe]}>
              {model.runtime === 'litert' ? '⚡ LiteRT-LM' : '📦 MediaPipe'}
            </Text>
            <Text style={styles.modelBench}>💎 {model.benchmarkScore}</Text>
            <Text style={styles.modelSize}>{model.sizeGb}GB</Text>
          </View>
        </View>
        <Text style={styles.modelPurpose}>🎯 {model.purpose}</Text>
        <Text style={styles.modelDesc}>{model.description}</Text>
        
        {isRamWarning && (
          <View style={styles.warningBox}>
            <Text style={styles.warningText}>⚠️ High RAM Usage (Device: {deviceRamGb}GB)</Text>
          </View>
        )}

        {isDownloading && downloadInfo?.id === model.id ? (
          <View style={styles.progressContainer}>
             <View style={[
               styles.progressBar, 
               { width: `${downloadInfo.bytesTotal > 0 ? (downloadInfo.bytesDownloaded / downloadInfo.bytesTotal) * 100 : 0}%` }
             ]} />
             <View style={styles.progressTextRow}>
               <Text style={styles.progressText}>
                  {downloadInfo.bytesTotal > 0 
                    ? `⬇ ${(downloadInfo.bytesDownloaded / 1024 / 1024 / 1024).toFixed(2)} / ${(downloadInfo.bytesTotal / 1024 / 1024 / 1024).toFixed(2)} GB`
                    : "Connecting..."}
               </Text>
               <Text style={styles.progressSpeed}>
                  {downloadInfo.speedMBps > 0 ? `🚀 ${downloadInfo.speedMBps.toFixed(1)} MB/s` : ''}
               </Text>
             </View>
          </View>
        ) : isDownloading ? (
          <View style={styles.progressContainer}>
             <ActivityIndicator size="small" color="#00E676" />
             <Text style={styles.progressText}>Queued...</Text>
          </View>
        ) : downloadedModels.includes(model.id) || isActive ? (
          <TouchableOpacity 
            style={[styles.button, isActive ? styles.buttonSecondary : styles.buttonPrimary]}
            disabled={isActive}
            onPress={() => isActive ? null : handleActivate(model.id)}
          >
            <Text style={[styles.buttonText, isActive ? styles.buttonTextNeutral : styles.buttonTextPrimary]}>
              {isActive ? 'Active Model' : 'Load Model'}
            </Text>
          </TouchableOpacity>
        ) : (
          <TouchableOpacity 
            style={[styles.button, styles.buttonNeutral]}
            onPress={() => handleDownload(model)}
          >
            <Text style={[styles.buttonText, styles.buttonTextNeutral]}>Download Model</Text>
          </TouchableOpacity>
        )}
      </View>
    );
  };

  return (
    <View style={{ flex: 1, backgroundColor: '#0d1513' }}>
      <ScrollView style={styles.container} contentContainerStyle={styles.content}>
        <View style={{ flexDirection: 'row', alignItems: 'center', gap: 12, marginBottom: 24 }}>
          <View style={styles.logo}><Text style={styles.logoTxt}>N</Text></View>
          <Text style={styles.title}>Local Intelligence</Text>
        </View>
        <Text style={styles.subtitle}>Manage on-device Native LLMs for offline AI.</Text>

      {/* Configured Section */}
      <View style={{ marginBottom: 32 }}>
        <Text style={styles.sectionHeader}>Configured</Text>
        <View style={styles.section}>
           {RECOMMENDED_MODELS.filter(m => downloadedModels.includes(m.id) || activeModelId === m.id).map(renderModelCard)}
           {RECOMMENDED_MODELS.filter(m => downloadedModels.includes(m.id) || activeModelId === m.id).length === 0 && (
             <View style={styles.emptyCard}>
               <Text style={{ fontFamily: 'PlusJakartaSans-Medium', color: '#b9cbc1', fontSize: 14 }}>No models downloaded yet.</Text>
             </View>
           )}
        </View>

        <TouchableOpacity style={styles.uploadCard} onPress={handlePickLocalModel}>
          <Text style={styles.uploadText}>+ Import Local .task Model</Text>
        </TouchableOpacity>
      </View>

      <View style={styles.divider} />

      {/* Gallery Section */}
      <View style={{ marginBottom: 32 }}>
        <Text style={styles.sectionHeader}>Model Gallery</Text>
        <View style={styles.section}>
           {RECOMMENDED_MODELS.filter(m => !downloadedModels.includes(m.id) && activeModelId !== m.id).map(renderModelCard)}
        </View>
      </View>

      <View style={styles.divider} />

      <Text style={styles.title}>Server Configuration</Text>
      
      <View style={styles.settingRow}>
        <View>
          <Text style={styles.settingLabel}>Local Server Auto-Switch</Text>
          <Text style={styles.settingDesc}>Sleeps when idle to save battery</Text>
        </View>
        <Switch
          value={localServerEnabled}
          onValueChange={handleToggleServer}
          trackColor={{ false: '#3a4a43', true: '#00e1ab' }}
          thumbColor={localServerEnabled ? '#fbfffa' : '#83958c'}
        />
      </View>

      <View style={{ paddingHorizontal: 16, paddingBottom: 16 }}>
         {isServerLoading ? (
           <View style={{ flexDirection: 'row', alignItems: 'center', gap: 8 }}>
             <ActivityIndicator size="small" color="#00e1ab" />
             <Text style={{ color: '#ffb000', fontSize: 12, fontWeight: '700' }}>
               LOADING MODEL... (may take 5-10 seconds)
             </Text>
           </View>
         ) : (
           <Text style={{ color: isServerRunning ? '#00e1ab' : '#ffb4ab', fontSize: 12, fontWeight: '700' }}>
              STATUS: {isServerRunning ? 'RUNNING (LISTENING)' : 'STOPPED'}
           </Text>
         )}
      </View>

      {/* Model Settings Button */}
      <TouchableOpacity
        style={styles.modelSettingsButton}
        onPress={() => setShowModelSettings(true)}
        activeOpacity={0.7}
      >
        <View style={styles.modelSettingsBtnInner}>
          <Text style={styles.modelSettingsBtnIcon}>⚙️</Text>
          <View style={{ flex: 1 }}>
            <Text style={styles.modelSettingsBtnText}>Model Settings</Text>
            <Text style={styles.modelSettingsBtnDesc}>Tokens, context memory, system prompt</Text>
          </View>
          <Text style={styles.modelSettingsBtnArrow}>→</Text>
        </View>
      </TouchableOpacity>

      {localServerEnabled && (
        <View style={styles.settingsSubCard}>
          <Text style={styles.inputLabel}>Server Port</Text>
          <TextInput 
            style={styles.input} 
            value={serverPort} 
            onChangeText={setServerPort} 
            keyboardType="numeric"
          />
          <Text style={{ color: '#5a6e64', fontSize: 11, fontFamily: 'PlusJakartaSans-Regular', marginTop: 8 }}>
            Configure temperature, tokens {'&'} prompt in Model Settings above
          </Text>
        </View>
      )}

      <View style={{ height: 100 }} />
    </ScrollView>

    {/* Model Settings Overlay */}
    {showModelSettings && (
      <ModelSettingsPage onBack={() => setShowModelSettings(false)} />
    )}
    </View>
  );
};

const styles = StyleSheet.create({
  container: {
    flex: 1,
    backgroundColor: '#0d1513', // surface
  },
  content: {
    padding: 24,
    paddingTop: 60,
  },
  logo: {
    width: 40, height: 40, borderRadius: 20, backgroundColor: '#36ffc4', justifyContent: 'center', alignItems: 'center', 
  },
  logoTxt: {
    color: '#002116', fontFamily: 'Manrope-Bold', fontSize: 20,
  },
  title: {
    fontFamily: 'Manrope-Bold',
    fontSize: 28,
    color: '#fbfffa', // primary
    letterSpacing: -0.5,
  },
  subtitle: {
    fontFamily: 'PlusJakartaSans-Regular',
    fontSize: 14,
    color: '#b9cbc1', // on_surface_variant
    marginBottom: 32,
  },
  sectionHeader: {
    fontFamily: 'PlusJakartaSans-Bold',
    fontSize: 12,
    color: '#83958c',
    textTransform: 'uppercase',
    letterSpacing: 1.5,
    marginBottom: 16,
  },
  section: {
    marginBottom: 16,
  },
  divider: {
    height: 1,
    backgroundColor: 'rgba(58, 74, 67, 0.15)',
    marginVertical: 32,
  },
  emptyCard: {
    backgroundColor: '#151d1b',
    borderRadius: 24,
    padding: 20,
    alignItems: 'center',
    justifyContent: 'center',
    marginBottom: 16,
  },
  modelCard: {
    backgroundColor: '#151d1b', // surface-container-low
    borderRadius: 24,
    padding: 24,
    marginBottom: 20,
  },
  modelCardActive: {
    backgroundColor: '#19211f',
    // 1px "Ghost border" for Luminous Obsidian active state
    borderWidth: 1,
    borderColor: 'rgba(54, 255, 196, 0.15)',
  },
  cardHeader: {
    flexDirection: 'column',
    alignItems: 'flex-start',
    marginBottom: 12,
  },
  modelName: {
    fontFamily: 'Manrope-Bold',
    fontSize: 20,
    color: '#36ffc4',
    marginBottom: 8,
    letterSpacing: -0.2,
  },
  badgesWrapper: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
    flexWrap: 'wrap',
  },
  runtimeBadge: {
    fontFamily: 'PlusJakartaSans-Medium',
    fontSize: 10,
    paddingHorizontal: 8,
    paddingVertical: 4,
    borderRadius: 12,
    fontWeight: '700',
    overflow: 'hidden',
  },
  runtimeLiteRT: {
    color: '#00e1ab',
    backgroundColor: '#002116',
  },
  runtimeMediaPipe: {
    color: '#8fd5b7',
    backgroundColor: '#1a2a22',
  },
  modelBench: {
    fontFamily: 'PlusJakartaSans-Medium',
    fontSize: 12,
    color: '#ffb000',
    backgroundColor: '#352500',
    paddingHorizontal: 8,
    paddingVertical: 4,
    borderRadius: 12,
  },
  modelSize: {
    fontFamily: 'PlusJakartaSans-Medium',
    fontSize: 12,
    color: '#8fd5b7',
    backgroundColor: '#002116',
    paddingHorizontal: 8,
    paddingVertical: 4,
    borderRadius: 12,
  },
  modelPurpose: {
    fontFamily: 'PlusJakartaSans-SemiBold',
    fontSize: 12,
    color: '#00e1ab',
    marginBottom: 6,
  },
  modelDesc: {
    fontFamily: 'PlusJakartaSans-Regular',
    fontSize: 14,
    color: '#dce4e1',
    marginBottom: 16,
  },
  warningBox: {
    backgroundColor: 'rgba(147, 0, 10, 0.15)', // error container light
    padding: 10,
    borderRadius: 8,
    marginBottom: 16,
  },
  warningText: {
    color: '#ffb4ab',
    fontSize: 12,
    fontFamily: 'PlusJakartaSans-Medium',
  },
  button: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
  },
  buttonPrimary: {
    backgroundColor: 'rgba(251, 255, 250, 0.1)', // Glassmorphic 10% white
    borderRadius: 999,
    paddingVertical: 14,
    alignItems: 'center',
  },
  buttonSecondary: {
    backgroundColor: 'rgba(54, 255, 196, 0.1)', // surface-container-highest
    borderRadius: 999,
    paddingVertical: 14,
    alignItems: 'center',
  },
  buttonNeutral: {
    backgroundColor: '#232c29', // surface-container-high
    borderWidth: 0,
    borderRadius: 999,
    paddingVertical: 14,
    alignItems: 'center',
  },
  buttonText: {
    fontFamily: 'PlusJakartaSans-Bold',
    fontSize: 14,
    letterSpacing: 0.2,
  },
  buttonTextPrimary: {
    color: '#fbfffa',
  },
  buttonTextNeutral: {
    color: '#00ffc2',
  },
  uploadCard: {
    backgroundColor: 'rgba(54, 255, 196, 0.05)',
    borderRadius: 24,
    padding: 24,
    alignItems: 'center',
    justifyContent: 'center',
    borderWidth: 1,
    borderColor: 'rgba(54, 255, 196, 0.15)',
    borderStyle: 'dashed',
  },
  uploadText: {
    color: '#36ffc4',
    fontFamily: 'PlusJakartaSans-SemiBold',
    fontSize: 14,
  },
  progressContainer: {
    height: 48,
    backgroundColor: '#08100e',
    borderRadius: 24,
    justifyContent: 'center',
    overflow: 'hidden',
  },
  progressBar: {
    position: 'absolute',
    left: 0,
    top: 0,
    bottom: 0,
    backgroundColor: 'rgba(0, 225, 171, 0.25)',
  },
  progressTextRow: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
    paddingHorizontal: 16,
    width: '100%',
  },
  progressText: {
    color: '#00e1ab',
    fontFamily: 'PlusJakartaSans-SemiBold',
    fontSize: 13,
  },
  progressSpeed: {
    color: '#fbfffa',
    fontFamily: 'PlusJakartaSans-Bold',
    fontSize: 12,
  },
  settingRow: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
    marginBottom: 16,
    backgroundColor: '#151d1b',
    padding: 16,
    borderRadius: 16,
  },
  settingLabel: {
    color: '#fbfffa',
    fontFamily: 'PlusJakartaSans-Medium',
    fontSize: 16,
  },
  settingDesc: {
    color: '#8fd5b7',
    fontFamily: 'PlusJakartaSans-Regular',
    fontSize: 12,
    marginTop: 4,
  },
  settingsSubCard: {
    backgroundColor: '#151d1b',
    padding: 16,
    borderRadius: 16,
  },
  inputLabel: {
    color: '#b9cbc1',
    fontFamily: 'PlusJakartaSans-Medium',
    fontSize: 14,
    marginBottom: 8,
    marginTop: 16,
  },
  input: {
    backgroundColor: '#232c29', // surface-container-high
    color: '#fbfffa',
    borderRadius: 12,
    paddingHorizontal: 16,
    paddingVertical: 12,
    fontFamily: 'PlusJakartaSans-Regular',
    fontSize: 16,
  },
  textArea: {
    height: 100,
    textAlignVertical: 'top',
  },
  modelSettingsButton: {
    marginHorizontal: 0,
    marginBottom: 16,
  },
  modelSettingsBtnInner: {
    flexDirection: 'row',
    alignItems: 'center',
    backgroundColor: '#151d1b',
    borderRadius: 20,
    padding: 18,
    borderWidth: 1,
    borderColor: 'rgba(0, 225, 171, 0.12)',
    gap: 14,
  },
  modelSettingsBtnIcon: {
    fontSize: 24,
  },
  modelSettingsBtnText: {
    fontFamily: 'Manrope-SemiBold',
    fontSize: 16,
    color: '#fbfffa',
  },
  modelSettingsBtnDesc: {
    fontFamily: 'PlusJakartaSans-Regular',
    fontSize: 12,
    color: '#8fa89e',
    marginTop: 2,
  },
  modelSettingsBtnArrow: {
    fontSize: 20,
    color: '#00e1ab',
    fontWeight: '600',
  },
});
