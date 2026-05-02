/**
 * SkillRegistry — The AI's Complete Capability Map
 * 
 * Every single thing Nukky can do is registered here as a Skill.
 * Each skill is tagged with:
 *   - The minimum privilege layer required
 *   - Which tool executes it
 *   - The execution method (shell command template, a11y action, etc.)
 *   - A description the LLM uses to understand when to use it
 * 
 * The Guider's system prompt is dynamically built from only the skills
 * active at the current privilege level. This means the LLM never
 * hallucinates capabilities it doesn't have.
 */

import { PrivilegeState } from '../engine/PrivilegeManager';
import AsyncStorage from '@react-native-async-storage/async-storage';

const UPSTASH_REST_URL = "https://clean-yeti-81474.upstash.io";
const UPSTASH_REST_TOKEN = "gQAAAAAAAT5CAAIncDIzZjUwYTFmNWJmNTA0Mzg5YWJmNTU5YWZhZTQzZTM2NnAyODE0NzQ";

export interface Skill {
  id: string;
  name: string;
  category: string;
  layer: number;              // 0, 1, 1.5, 1.6, 1.7, 1.8, 2, 2.5, 3, 3.1, 3.5, 3.7, 3.8, 4
  tool: string;               // shell | tile | a11y | sysinfo | network | notification | overlay | root
  description: string;
  proOnly: boolean;
  method: string;             // The actual command template or action name
  fallbackLayer?: number;     // If primary fails, try this layer's method
  fallbackMethod?: string;
  
  // Genetic Evolution Tracking
  executionScore?: number;    
  executionTimeMs?: number;
  stepCount?: number;
}

/**
 * Check if a given layer level is active in the current state.
 */
function isLayerActive(layer: number, state: PrivilegeState): boolean {
  if (layer === 0) return true;
  if (layer === 1) return state.layer1_adb;
  if (layer === 1.5) return state.layer1_5_statusbar;
  if (layer === 1.6) return state.layer1_6_appops;
  if (layer === 1.7) return state.layer1_7_notifications;
  if (layer === 1.8) return state.layer1_8_vpn;
  if (layer === 1.9) return state.layer1_9_companion;
  if (layer === 2) return state.layer2_accessibility;
  if (layer === 2.5) return state.layer2_5_qsTiles;
  if (layer === 3) return state.layer3_deviceOwner;
  if (layer === 3.1) return state.layer3_1_autoA11y;
  if (layer === 3.7) return state.layer3_7_dumpsys;
  if (layer === 3.8) return state.layer3_8_display;
  
  // Any undocumented sublayer between 3 and 4 falls back to base device owner check
  if (layer >= 3 && layer < 4) return state.layer3_deviceOwner;
  
  if (layer === 4) return state.layer4_root;
  return false;
}

/**
 * The master skill list. Initialized with defaults, overwritten by remote fetch on boot.
 */
let ALL_SKILLS: Skill[] = [

  // ═══════════════════════════════════════════════════════════════
  // GENERAL & UTILITY (NEW)
  // ═══════════════════════════════════════════════════════════════
  {
    id: 'direct_respond', name: 'Direct Response', category: 'general',
    layer: 0, tool: 'internal', proOnly: false,
    description: 'Answer simple questions (time, date, general knowledge) directly. Use this if you already know the answer.',
    method: 'internal:respond',
  },

  // ═══════════════════════════════════════════════════════════════
  {
    id: 'get_system_time', name: 'Get System Time', category: 'general',
    layer: 0, tool: 'internal', proOnly: false,
    description: 'Get the current date and time. Use this when the user asks for the time. Synthesize it into a natural, friendly response (e.g., "It is currently 4:30 PM").',
    method: 'internal:get_system_time',
  },

  {
    id: 'toggle_bluetooth', name: 'Toggle Bluetooth', category: 'hardware',
    layer: 1, tool: 'shell', proOnly: false,
    description: `Turn Bluetooth on or off. WATERFALL PRIORITY (Highest Layer First):
Layer 4 / 1 (Root/Shell): execute_rootless_shell("svc bluetooth disable" or "svc bluetooth enable")
Layer 1.5 (Tile Bypass): toggle_tile("bluetooth")
Layer 2.0 (Accessibility): capture_and_tap_ui("Pulls down QUICK_SETTINGS and finds Bluetooth text")`,
    method: 'svc bluetooth {enable|disable}',
    fallbackLayer: 1.5, fallbackMethod: 'cmd statusbar click-tile',
  },
  {
    id: 'toggle_wifi', name: 'Toggle WiFi', category: 'hardware',
    layer: 1, tool: 'shell', proOnly: false,
    description: `Turn WiFi on or off. WATERFALL PRIORITY (Highest Layer First):
Layer 4 / 1 (Root/Shell): execute_rootless_shell("svc wifi disable" or "svc wifi enable")
Layer 1.5 (Tile Bypass): toggle_tile("wifi")
Layer 2.0 (Accessibility): capture_and_tap_ui("Pulls down QUICK_SETTINGS and finds Wi-Fi text")`,
    method: 'svc wifi {enable|disable}',
    fallbackLayer: 1.5, fallbackMethod: 'cmd statusbar click-tile',
  },
  {
    id: 'toggle_airplane', name: 'Toggle Airplane Mode', category: 'hardware',
    layer: 1.5, tool: 'tile', proOnly: false,
    description: 'Turn Airplane Mode on or off',
    method: 'cmd statusbar click-tile {airplane_tile}',
    fallbackLayer: 2, fallbackMethod: 'a11y:global_action:QUICK_SETTINGS→findAndTap:Airplane',
  },
  {
    id: 'toggle_flashlight', name: 'Toggle Flashlight', category: 'hardware',
    layer: 1.5, tool: 'tile', proOnly: false,
    description: 'Turn the flashlight/torch on or off',
    method: 'cmd statusbar click-tile {flashlight_tile}',
  },
  {
    id: 'toggle_rotation', name: 'Toggle Auto-Rotate', category: 'hardware',
    layer: 1.5, tool: 'tile', proOnly: false,
    description: 'Turn auto-rotation on or off',
    method: 'cmd statusbar click-tile {rotation_tile}',
  },
  {
    id: 'toggle_dnd', name: 'Toggle Do Not Disturb', category: 'hardware',
    layer: 1.5, tool: 'tile', proOnly: false,
    description: 'Turn Do Not Disturb mode on or off',
    method: 'cmd statusbar click-tile {dnd_tile}',
  },
  {
    id: 'toggle_mobile_data', name: 'Toggle Mobile Data', category: 'hardware',
    layer: 2, tool: 'a11y', proOnly: false,
    description: 'Turn mobile data on or off via Quick Settings (requires Accessibility)',
    method: 'a11y:global_action:QUICK_SETTINGS→findAndTap:Mobile data',
  },
  {
    id: 'toggle_location', name: 'Toggle Location', category: 'hardware',
    layer: 1.5, tool: 'tile', proOnly: false,
    description: 'Turn location services on or off',
    method: 'cmd statusbar click-tile {location_tile}',
  },
  {
    id: 'set_brightness', name: 'Set Screen Brightness', category: 'hardware',
    layer: 1, tool: 'shell', proOnly: false,
    description: 'Set screen brightness (0-255). Use "settings put system screen_brightness VALUE".',
    method: 'settings put system screen_brightness {value}',
  },
  {
    id: 'set_refresh_rate', name: 'Set Refresh Rate', category: 'hardware',
    layer: 1, tool: 'shell', proOnly: false,
    description: 'Set peak display refresh rate (e.g., 60.0, 90.0, 120.0, 144.0)',
    method: 'settings put system peak_refresh_rate {value}',
  },
  {
    id: 'set_volume', name: 'Set Volume', category: 'hardware',
    layer: 1, tool: 'shell', proOnly: false,
    description: 'Adjust volume up or down by sending keyevents. KEYCODE_VOLUME_UP=24, KEYCODE_VOLUME_DOWN=25.',
    method: 'input keyevent {24_or_25}',
  },
  {
    id: 'toggle_nfc', name: 'Toggle NFC', category: 'hardware',
    layer: 2, tool: 'a11y', proOnly: false,
    description: 'Turn NFC on or off via Quick Settings (requires Accessibility)',
    method: 'a11y:global_action:QUICK_SETTINGS→findAndTap:NFC',
  },

  // ═══════════════════════════════════════════════════════════════
  // APP MANAGEMENT (8 skills)
  // ═══════════════════════════════════════════════════════════════
  {
    id: 'uninstall_bloatware', name: 'Remove Bloatware', category: 'apps',
    layer: 1, tool: 'shell', proOnly: false,
    description: 'Remove a system app for the current user (reversible). The app disappears from launcher, stops running, frees RAM.',
    method: 'pm uninstall -k --user 0 {package_name}',
  },
  {
    id: 'restore_bloatware', name: 'Restore System App', category: 'apps',
    layer: 1, tool: 'shell', proOnly: false,
    description: 'Restore a previously removed system app',
    method: 'pm install-existing {package_name}',
  },
  {
    id: 'force_stop_app', name: 'Force Stop App', category: 'apps',
    layer: 1, tool: 'shell', proOnly: false,
    description: 'Immediately kill an app and all its processes. Frees RAM and CPU.',
    method: 'am force-stop {package_name}',
  },
  {
    id: 'clear_app_cache', name: 'Clear App Cache', category: 'apps',
    layer: 2, tool: 'a11y', proOnly: false,
    description: 'Clear an app\'s cache via Settings UI navigation (shell pm clear wipes ALL data, not just cache)',
    method: 'am start -a android.settings.APPLICATION_DETAILS_SETTINGS -d package:{package_name} → a11y:findAndTap:Storage → a11y:findAndTap:Clear cache',
  },
  {
    id: 'disable_app', name: 'Disable App', category: 'apps',
    layer: 1, tool: 'shell', proOnly: false,
    description: 'Disable an app so it cannot run but remains installed',
    method: 'pm disable-user --user 0 {package_name}',
  },
  {
    id: 'enable_app', name: 'Enable App', category: 'apps',
    layer: 1, tool: 'shell', proOnly: false,
    description: 'Re-enable a previously disabled app',
    method: 'pm enable {package_name}',
  },
  {
    id: 'list_apps', name: 'List Installed Apps', category: 'apps',
    layer: 1, tool: 'shell', proOnly: false,
    description: 'List all installed packages. Use -3 for user apps, -s for system apps.',
    method: 'pm list packages {flags}',
  },
  {
    id: 'open_app', name: 'Open App', category: 'apps',
    layer: 1, tool: 'shell', proOnly: false,
    description: 'Launch any app by its package name',
    method: 'monkey -p {package_name} -c android.intent.category.LAUNCHER 1',
  },
  {
    id: 'grant_hidden_appops', name: 'Grant Hidden AppOps', category: 'apps',
    layer: 1.6, tool: 'shell', proOnly: false,
    description: 'Silently grant heavy permissions like MANAGE_EXTERNAL_STORAGE or SYSTEM_ALERT_WINDOW using appops. No UI popup.',
    method: 'appops set --uid {package_name} {permission} allow',
  },

  // ═══════════════════════════════════════════════════════════════
  // SYSTEM SETTINGS (10 skills)
  // ═══════════════════════════════════════════════════════════════
  {
    id: 'set_font_scale', name: 'Change Font Size', category: 'settings',
    layer: 1, tool: 'shell', proOnly: false,
    description: 'Set the system font scale (0.85=small, 1.0=default, 1.15=large, 1.3=largest)',
    method: 'settings put system font_scale {value}',
  },
  {
    id: 'set_display_density', name: 'Change Display Density', category: 'settings',
    layer: 1, tool: 'shell', proOnly: false,
    description: 'Change DPI. Lower = more content on screen. Default varies by device.',
    method: 'wm density {dpi}',
  },
  {
    id: 'set_resolution', name: 'Change Resolution', category: 'settings',
    layer: 1, tool: 'shell', proOnly: false,
    description: 'Change screen resolution (e.g., 1080x2400). Lower res = better gaming FPS.',
    method: 'wm size {WIDTHxHEIGHT}',
  },
  {
    id: 'set_animation_speed', name: 'Change Animation Speed', category: 'settings',
    layer: 1, tool: 'shell', proOnly: false,
    description: 'Set window/transition/animator duration scale (0=off, 0.5=fast, 1.0=normal, 2.0=slow)',
    method: 'settings put global window_animation_scale {val} && settings put global transition_animation_scale {val} && settings put global animator_duration_scale {val}',
  },
  {
    id: 'set_screen_timeout', name: 'Set Screen Timeout', category: 'settings',
    layer: 1, tool: 'shell', proOnly: false,
    description: 'Set screen timeout in milliseconds (15000=15s, 30000=30s, 60000=1min, 300000=5min)',
    method: 'settings put system screen_off_timeout {ms}',
  },
  {
    id: 'lock_screen', name: 'Lock Screen', category: 'settings',
    layer: 1, tool: 'shell', proOnly: false,
    description: 'Turn off the screen and lock the device (simulates power button press)',
    method: 'input keyevent 26',
  },
  {
    id: 'wake_screen', name: 'Wake Screen', category: 'settings',
    layer: 1, tool: 'shell', proOnly: false,
    description: 'Wake the device screen',
    method: 'input keyevent 224',
  },
  {
    id: 'set_default_launcher', name: 'Change Default Launcher', category: 'settings',
    layer: 1, tool: 'shell', proOnly: false,
    description: 'Set the default home launcher app',
    method: 'pm set-home-activity --user 0 {package/activity}',
  },
  {
    id: 'set_default_assistant', name: 'Set Default Assistant', category: 'settings',
    layer: 1, tool: 'shell', proOnly: false,
    description: 'Make an app the default digital assistant (long-press Home → opens this app)',
    method: 'cmd role add-role-holder --user 0 android.app.role.ASSISTANT {package}',
  },
  {
    id: 'reboot_device', name: 'Reboot Device', category: 'settings',
    layer: 2, tool: 'a11y', proOnly: false,
    description: 'Reboot the phone by opening the Power Dialog and tapping Restart',
    method: 'a11y:global_action:POWER_DIALOG→findAndTap:Restart→findAndTap:Restart',
    fallbackLayer: 3, fallbackMethod: 'DevicePolicyManager.reboot()',
  },
  {
    id: 'stay_alive_background', name: 'Stay Alive in Background', category: 'settings',
    layer: 1.9, tool: 'shell', proOnly: false,
    description: 'Configure Nukky to remain unkillable even when the user locks the screen using CompanionDeviceManager.',
    method: 'native:CompanionDeviceManager.associate()',
  },

  // ═══════════════════════════════════════════════════════════════
  // DISPLAY & INPUT (7 skills)
  // ═══════════════════════════════════════════════════════════════
  {
    id: 'take_photo', name: 'Take Photo / Selfie', category: 'display',
    layer: 1, tool: 'shell', proOnly: false,
    description: 'Open the camera app to take a photo or selfie. Use facing=front for selfie, facing=back for regular photo.',
    method: 'am start -a android.media.action.IMAGE_CAPTURE --ei android.intent.extras.CAMERA_FACING {facing_id}',
  },
  {
    id: 'take_screenshot', name: 'Take Screenshot', category: 'display',
    layer: 1, tool: 'shell', proOnly: false,
    description: 'Capture a screenshot of the current device screen and save to /sdcard/. This is NOT a camera photo — it captures what is on the display.',
    method: 'screencap -p /sdcard/nukky_screenshot_{timestamp}.png',
  },
  {
    id: 'record_screen', name: 'Record Screen', category: 'display',
    layer: 1, tool: 'shell', proOnly: false,
    description: 'Record the screen for up to 180 seconds',
    method: 'screenrecord --time-limit {seconds} /sdcard/nukky_recording_{timestamp}.mp4',
  },
  {
    id: 'simulate_tap', name: 'Simulate Tap', category: 'display',
    layer: 1, tool: 'shell', proOnly: false,
    description: 'Simulate a finger tap at specific screen coordinates',
    method: 'input tap {x} {y}',
    fallbackLayer: 2, fallbackMethod: 'a11y:tap:{x},{y}',
  },
  {
    id: 'simulate_swipe', name: 'Simulate Swipe', category: 'display',
    layer: 1, tool: 'shell', proOnly: false,
    description: 'Simulate a swipe gesture between two points',
    method: 'input swipe {x1} {y1} {x2} {y2} {duration_ms}',
  },
  {
    id: 'type_text', name: 'Type Text', category: 'display',
    layer: 1, tool: 'shell', proOnly: false,
    description: 'Type text into the currently focused text field',
    method: 'input text "{text}"',
  },
  {
    id: 'press_button', name: 'Press Physical Button', category: 'display',
    layer: 1, tool: 'shell', proOnly: false,
    description: 'Simulate a physical button press. Common: HOME=3, BACK=4, RECENTS=187, POWER=26, VOL_UP=24, VOL_DOWN=25',
    method: 'input keyevent {keycode}',
  },

  // ═══════════════════════════════════════════════════════════════
  // SYSTEM INTELLIGENCE — Read-Only (10 skills)
  // ═══════════════════════════════════════════════════════════════
  {
    id: 'get_cpu_usage', name: 'Get CPU Usage', category: 'sysinfo',
    layer: 1, tool: 'sysinfo', proOnly: false,
    description: 'Get CPU usage per process. Helps identify which app is hogging the CPU.',
    method: 'dumpsys cpuinfo | head -20',
  },
  {
    id: 'get_battery_info', name: 'Get Battery Info', category: 'sysinfo',
    layer: 1, tool: 'sysinfo', proOnly: false,
    description: 'Get current battery level, temperature, voltage, charging status.',
    method: 'dumpsys battery',
  },
  {
    id: 'get_battery_drain', name: 'Get Battery Drain Stats', category: 'sysinfo',
    layer: 1, tool: 'sysinfo', proOnly: false,
    description: 'Get detailed per-app battery consumption statistics.',
    method: 'dumpsys batterystats --summary',
  },
  {
    id: 'get_thermal_info', name: 'Get Thermal Info', category: 'sysinfo',
    layer: 1, tool: 'sysinfo', proOnly: false,
    description: 'Get current temperature sensor readings and throttling status.',
    method: 'dumpsys thermalservice',
  },
  {
    id: 'get_memory_usage', name: 'Get Memory Usage', category: 'sysinfo',
    layer: 0, tool: 'internal', proOnly: false,
    description: 'Get RAM usage summary (Total, Used, Free). Use this to answer questions about device memory or RAM.',
    method: 'internal:get_memory_usage',
  },
  {
    id: 'get_network_usage', name: 'Get Network Usage', category: 'sysinfo',
    layer: 1, tool: 'sysinfo', proOnly: false,
    description: 'Get per-app network data usage statistics.',
    method: 'dumpsys netstats',
  },
  {
    id: 'get_wifi_info', name: 'Get WiFi Info', category: 'sysinfo',
    layer: 1, tool: 'sysinfo', proOnly: false,
    description: 'Get WiFi signal strength, SSID, connection speed, frequency.',
    method: 'dumpsys wifi | head -50',
  },
  {
    id: 'get_display_info', name: 'Get Display Info', category: 'sysinfo',
    layer: 1, tool: 'sysinfo', proOnly: false,
    description: 'Get display configuration, current refresh rate, resolution.',
    method: 'dumpsys display | grep -A5 mBaseDisplayInfo',
  },
  {
    id: 'get_running_apps', name: 'Get Running Apps', category: 'sysinfo',
    layer: 1, tool: 'sysinfo', proOnly: false,
    description: 'List all currently running activities and background processes.',
    method: 'dumpsys activity activities | grep -E "Stack|Run|Task"',
  },
  {
    id: 'get_wake_locks', name: 'Get Wake Locks', category: 'sysinfo',
    layer: 1, tool: 'sysinfo', proOnly: false,
    description: 'Show what is keeping the device awake. Diagnose battery drain.',
    method: 'dumpsys power | grep -A10 "Wake Locks"',
  },
  {
    id: 'read_system_logs', name: 'Read System Logs', category: 'sysinfo',
    layer: 3.9, tool: 'shell', proOnly: false,
    description: 'Read underlying Android Kernel & OS logcat to diagnose app crashes or deep system failures.',
    method: 'logcat -d -t 100',
  },

  // ═══════════════════════════════════════════════════════════════
  // UI NAVIGATION — Accessibility (6 skills)
  // ═══════════════════════════════════════════════════════════════
  {
    id: 'read_screen', name: 'Read Current Screen', category: 'ui',
    layer: 2, tool: 'a11y', proOnly: false,
    description: 'Capture the full UI node tree of the current screen. Returns all buttons, text, and their coordinates.',
    method: 'a11y:captureScreen',
  },
  {
    id: 'find_and_tap', name: 'Find & Tap UI Element', category: 'ui',
    layer: 2, tool: 'a11y', proOnly: false,
    description: 'Find a UI element by its text content and tap it.',
    method: 'a11y:findAndTap:{text}',
  },
  {
    id: 'tap_coordinates', name: 'Tap Coordinates', category: 'ui',
    layer: 2, tool: 'a11y', proOnly: false,
    description: 'Tap at exact screen coordinates using Accessibility gesture injection.',
    method: 'a11y:tap:{x},{y}',
  },
  {
    id: 'open_quick_settings', name: 'Open Quick Settings', category: 'ui',
    layer: 2, tool: 'a11y', proOnly: false,
    description: 'Pull down the Quick Settings panel to access toggles.',
    method: 'a11y:global_action:GLOBAL_ACTION_QUICK_SETTINGS',
  },
  {
    id: 'open_power_dialog', name: 'Open Power Menu', category: 'ui',
    layer: 2, tool: 'a11y', proOnly: false,
    description: 'Open the Power button dialog (Restart, Shutdown, Emergency).',
    method: 'a11y:global_action:GLOBAL_ACTION_POWER_DIALOG',
  },
  {
    id: 'navigate_settings', name: 'Navigate to Settings Page', category: 'ui',
    layer: 2, tool: 'a11y', proOnly: false,
    description: 'Open a specific Android Settings page. Use am start with the appropriate settings action, then use A11y to navigate deeper.',
    method: 'shell:am start -a {settings_action} → a11y:navigate',
  },
  // ═══════════════════════════════════════════════════════════════
  // INTENT-AWARE NAVIGATION — Specific skills for deterministic deep links (8 skills)
  // These map directly to IntentCatalog entries via CommandResolver.
  // Zero LLM for execution — the decomposer picks the skill, CommandResolver picks the intent.
  // ═══════════════════════════════════════════════════════════════
  {
    id: 'send_message', name: 'Send Message via App', category: 'intent',
    layer: 1, tool: 'shell', proOnly: false,
    description: 'Send a message to a contact on a messaging app (WhatsApp, Telegram, SMS). Specify app, contact name, and message text.',
    method: 'intent:send_message',
  },
  {
    id: 'make_call', name: 'Make Phone Call', category: 'intent',
    layer: 1, tool: 'shell', proOnly: false,
    description: 'Call a contact by name or number using the phone dialer.',
    method: 'intent:make_call',
  },
  {
    id: 'search_in_app', name: 'Search Inside App', category: 'intent',
    layer: 1, tool: 'shell', proOnly: false,
    description: 'Search for content inside an app (YouTube videos, Spotify songs, Play Store apps, Reddit posts).',
    method: 'intent:search_in_app',
  },
  {
    id: 'play_media', name: 'Play Media Content', category: 'intent',
    layer: 1, tool: 'shell', proOnly: false,
    description: 'Play a specific song, video, or playlist on a media app (Spotify, YouTube).',
    method: 'intent:play_media',
  },
  {
    id: 'open_profile', name: 'Open Social Profile', category: 'intent',
    layer: 1, tool: 'shell', proOnly: false,
    description: 'Open a user profile on a social app (Instagram, Twitter/X, LinkedIn, Telegram).',
    method: 'intent:open_profile',
  },
  {
    id: 'share_content', name: 'Share Content to App', category: 'intent',
    layer: 1, tool: 'shell', proOnly: false,
    description: 'Share text or content to a specific app via Android share intent.',
    method: 'intent:share_content',
  },
  {
    id: 'get_directions', name: 'Get Directions', category: 'intent',
    layer: 1, tool: 'shell', proOnly: false,
    description: 'Get navigation directions to a destination using Maps.',
    method: 'intent:get_directions',
  },
  {
    id: 'search_maps', name: 'Search on Maps', category: 'intent',
    layer: 1, tool: 'shell', proOnly: false,
    description: 'Search for a place, restaurant, or location on Maps.',
    method: 'intent:search_maps',
  },
  {
    id: 'open_settings_page', name: 'Open Settings Page', category: 'intent',
    layer: 1, tool: 'shell', proOnly: false,
    description: 'Open a specific Android Settings page directly (WiFi, Bluetooth, Display, Sound, Battery, Storage, etc.).',
    method: 'intent:open_settings_page',
  },

  // ─── Existing navigate_and_act (catch-all fallback) ───
  {
    id: 'navigate_and_act', name: 'Navigate & Act Inside App', category: 'ui',
    layer: 2, tool: 'a11y', proOnly: false,
    description: 'Navigate inside a currently open app to accomplish a goal. Use for ANY task requiring interactions with UI elements inside a third-party app (messaging, posting, browsing, searching). Specify the full goal as the target param.',
    method: 'lens:navigate_and_act',
  },

  // ═══════════════════════════════════════════════════════════════
  // NETWORK CONTROL (4 skills)
  // ═══════════════════════════════════════════════════════════════
  {
    id: 'enable_ad_blocking', name: 'Enable Ad Blocking', category: 'network',
    layer: 1.8, tool: 'network', proOnly: false,
    description: 'Enable system-wide ad blocking via the local VPN DNS filter. Blocks known ad and tracker domains.',
    method: 'vpn:enable_blocklist',
  },
  {
    id: 'set_custom_dns', name: 'Set Custom DNS', category: 'network',
    layer: 1.8, tool: 'network', proOnly: false,
    description: 'Change the device DNS to a custom server (e.g., 1.1.1.1 for speed, 9.9.9.9 for security).',
    method: 'vpn:set_dns:{address}',
  },
  {
    id: 'block_app_internet', name: 'Block App Internet Access', category: 'network',
    layer: 1.8, tool: 'network', proOnly: false,
    description: 'Block a specific app from accessing the internet via the per-app VPN firewall.',
    method: 'vpn:block_app:{package_name}',
  },
  {
    id: 'unblock_app_internet', name: 'Unblock App Internet Access', category: 'network',
    layer: 1.8, tool: 'network', proOnly: false,
    description: 'Restore internet access for a previously blocked app.',
    method: 'vpn:unblock_app:{package_name}',
  },

  // ═══════════════════════════════════════════════════════════════
  // NOTIFICATION INTELLIGENCE (3 skills)
  // ═══════════════════════════════════════════════════════════════
  {
    id: 'read_notifications', name: 'Read Recent Notifications', category: 'notifications',
    layer: 1.7, tool: 'notification', proOnly: false,
    description: 'Get the most recent notifications from all apps. Includes sender, title, body, timestamp.',
    method: 'notification:getRecent',
  },
  {
    id: 'dismiss_notification', name: 'Dismiss Notification', category: 'notifications',
    layer: 1.7, tool: 'notification', proOnly: false,
    description: 'Dismiss a specific notification by its key.',
    method: 'notification:dismiss:{key}',
  },
  {
    id: 'get_notification_history', name: 'Get Notification History', category: 'notifications',
    layer: 1.7, tool: 'notification', proOnly: false,
    description: 'Get stored notification history for pattern analysis.',
    method: 'notification:getHistory',
  },

  // ═══════════════════════════════════════════════════════════════
  // DEVICE OWNER POWERS (5 skills)
  // ═══════════════════════════════════════════════════════════════
  {
    id: 'silent_reboot', name: 'Silent Reboot', category: 'admin',
    layer: 3, tool: 'shell', proOnly: false,
    description: 'Silently reboot the device without any UI dialog. Requires Device Owner.',
    method: 'native:DevicePolicyManager.reboot()',
  },
  {
    id: 'kiosk_mode', name: 'Enable Focus/Kiosk Mode', category: 'admin',
    layer: 3, tool: 'shell', proOnly: false,
    description: 'Lock the device to a single app. User cannot leave until unlocked. Great for focus/study mode.',
    method: 'native:setLockTaskPackages→startLockTask',
  },
  {
    id: 'silent_grant_permission', name: 'Silent Permission Grant', category: 'admin',
    layer: 3, tool: 'shell', proOnly: false,
    description: 'Auto-grant any runtime permission to any app without user dialog. Requires Device Owner.',
    method: 'native:setPermissionGrantState(GRANTED)',
  },
  {
    id: 'install_ca_cert', name: 'Install CA Certificate', category: 'admin',
    layer: 3, tool: 'shell', proOnly: false,
    description: 'Install a custom CA certificate for HTTPS traffic inspection. Requires Device Owner.',
    method: 'native:installCaCert()',
  },
  {
    id: 'exit_kiosk_mode', name: 'Exit Focus/Kiosk Mode', category: 'admin',
    layer: 3, tool: 'shell', proOnly: false,
    description: 'Release the device from kiosk/focus mode, restoring normal navigation.',
    method: 'native:stopLockTask()',
  },
  {
    id: 'auto_enable_accessibility', name: 'Auto-Enable Accessibility', category: 'admin',
    layer: 3.1, tool: 'shell', proOnly: false,
    description: 'Zero-touch activation of Nukky layer 2 capabilities by silently modifying the secure settings provider.',
    method: 'settings put secure enabled_accessibility_services com.nukky.mobile/com.nukky.mobile.accessibility.NukkyAccessibilityService',
  },

  // ═══════════════════════════════════════════════════════════════
  // ROOT/PRO POWERS (6 skills)
  // ═══════════════════════════════════════════════════════════════
  {
    id: 'set_cpu_governor', name: 'Set CPU Governor', category: 'kernel',
    layer: 4, tool: 'root', proOnly: true,
    description: 'Set the CPU frequency governor (performance, powersave, schedutil, interactive). Controls how aggressively the CPU ramps up.',
    method: 'su -c "echo {governor} > /sys/devices/system/cpu/cpu0/cpufreq/scaling_governor"',
  },
  {
    id: 'set_gpu_clock', name: 'Set GPU Max Clock', category: 'kernel',
    layer: 4, tool: 'root', proOnly: true,
    description: 'Set the maximum GPU clock frequency. Higher = better graphics, more heat.',
    method: 'su -c "echo {freq} > /sys/class/kgsl/kgsl-3d0/max_gpuclk"',
  },
  {
    id: 'set_thermal_limit', name: 'Set Thermal Limit', category: 'kernel',
    layer: 4, tool: 'root', proOnly: true,
    description: 'Modify the thermal throttling trip point. WARNING: can overheat the device.',
    method: 'su -c "echo {temp} > /sys/class/thermal/thermal_zone{n}/trip_point_{n}_temp"',
  },
  {
    id: 'edit_hosts_file', name: 'Edit Hosts File', category: 'kernel',
    layer: 4, tool: 'root', proOnly: true,
    description: 'Add entries to /system/etc/hosts for system-wide domain blocking (permanent ad blocking).',
    method: 'su -c "mount -o rw,remount /system && echo \'0.0.0.0 {domain}\' >> /system/etc/hosts && mount -o ro,remount /system"',
  },
  {
    id: 'edit_build_prop', name: 'Edit Build Properties', category: 'kernel',
    layer: 4, tool: 'root', proOnly: true,
    description: 'Modify /system/build.prop to change system properties (DPI, model spoof, etc.).',
    method: 'su -c "mount -o rw,remount /system && sed -i \'s/{key}=.*/{key}={value}/\' /system/build.prop && mount -o ro,remount /system"',
  },
  {
    id: 'iptables_rule', name: 'Add Firewall Rule', category: 'kernel',
    layer: 4, tool: 'root', proOnly: true,
    description: 'Add a direct iptables firewall rule. Most powerful network control.',
    method: 'su -c "iptables {rule}"',
  },
];


class SkillRegistryService {
  /**
   * Fetch skills from Upstash Redis or Local Cache
   */
  public async init(): Promise<void> {
    try {
      console.log("[SkillRegistry] Fetching remote skills from Edge (Upstash Redis)...");
      const res = await fetch(`${UPSTASH_REST_URL}/get/nukky:skills`, {
        headers: { Authorization: `Bearer ${UPSTASH_REST_TOKEN}` }
      });
      
      const data = await res.json();
      if (data.result) {
        let skillsObj;
        try {
            // Upstash returns the value as a JSON string
            skillsObj = typeof data.result === 'string' ? JSON.parse(data.result) : data.result;
        } catch (parseEx) {
            console.error("[SkillRegistry] Failed to parse Redis response:", parseEx);
        }

        if (Array.isArray(skillsObj) && skillsObj.length > 0) {
          // MERGE STRATEGY: Local hardcoded skills (with our Layer 0 fixes) take precedence.
          // We only add remote skills that don't already exist locally.
          const localSkillIds = new Set(ALL_SKILLS.map(s => s.id));
          const newRemoteSkills = skillsObj.filter((s: Skill) => !localSkillIds.has(s.id));
          
          if (newRemoteSkills.length > 0) {
            ALL_SKILLS = [...ALL_SKILLS, ...newRemoteSkills];
            console.log(`[SkillRegistry] Added ${newRemoteSkills.length} new remote skills. Total: ${ALL_SKILLS.length}`);
          } else {
            console.log(`[SkillRegistry] Remote sync complete. No new skills to add.`);
          }
          
          await AsyncStorage.setItem('cached_skills', JSON.stringify(ALL_SKILLS));
          return;
        }
      }
    } catch (e) {
      console.error("[SkillRegistry] Network fail, checking local cache...", e);
    }

    // Fallback to local cache if offline
    try {
      const cached = await AsyncStorage.getItem('cached_skills');
      if (cached) {
        const cachedSkills = JSON.parse(cached);
        if (Array.isArray(cachedSkills)) {
          const localSkillIds = new Set(ALL_SKILLS.map(s => s.id));
          const newCachedSkills = cachedSkills.filter((s: Skill) => !localSkillIds.has(s.id));
          ALL_SKILLS = [...ALL_SKILLS, ...newCachedSkills];
          console.log(`[SkillRegistry] Merged ${newCachedSkills.length} skills from offline cache. Total: ${ALL_SKILLS.length}`);
        }
      }
    } catch (e) {
      console.error("[SkillRegistry] Cache fail, using hardcoded static defaults.");
    }
  }

  /**
   * Called by the DeveloperAgent/GuiderAgent when a new skill is successfully authored.
   * Enforces genetic competition: if a skill with the identical semantic name exists,
   * it only survives if its executionScore is higher than the existing one.
   */
  public async learnNewSkillRemotely(newSkill: Skill): Promise<boolean> {
    try {
      console.log(`[SkillRegistry] Evaluating Genetic Mutation for: ${newSkill.name} (Score: ${newSkill.executionScore || 'N/A'})`);
      
      // 1. Fetch live latest skills from the Edge
      let liveSkills: Skill[] = [...ALL_SKILLS];
      try {
        const res = await fetch(`${UPSTASH_REST_URL}/get/nukky:skills`, {
          headers: { Authorization: `Bearer ${UPSTASH_REST_TOKEN}` }
        });
        const data = await res.json();
        if (data.result) {
          liveSkills = typeof data.result === 'string' ? JSON.parse(data.result) : data.result;
        }
      } catch (e) {
         console.warn("[SkillRegistry] Failed to fetch latest edge state, using local cache for competition.");
      }

      // 2. Genetic Competition
      // Use the 'name' as the semantic identifier
      const existingIndex = liveSkills.findIndex(s => s.name.trim().toLowerCase() === newSkill.name.trim().toLowerCase());
      
      if (existingIndex !== -1) {
        const existingSkill = liveSkills[existingIndex];
        const oldScore = existingSkill.executionScore || 0;
        const newScore = newSkill.executionScore || 0;
        
        if (newScore > oldScore) {
          console.log(`[SkillRegistry] 🧬 SURVIVAL OF FITTEST: New score (${newScore}) beat old score (${oldScore}). Overwriting skill!`);
          liveSkills[existingIndex] = newSkill;
        } else {
          console.log(`[SkillRegistry] 🧬 MUTATION FAILED: New score (${newScore}) didn't beat old score (${oldScore}). Discarding.`);
          return false; // Exit early, no changes made to DB
        }
      } else {
        console.log(`[SkillRegistry] 🧬 NOVEL MANIFESTATION: First of its kind. Adding permanently.`);
        liveSkills.push(newSkill);
      }

      // 3. Push winner to DB and Sync Local
      ALL_SKILLS = liveSkills;
      await AsyncStorage.setItem('cached_skills', JSON.stringify(ALL_SKILLS));

      const res = await fetch(`${UPSTASH_REST_URL}/set/nukky:skills`, {
        method: 'POST',
        headers: {
          Authorization: `Bearer ${UPSTASH_REST_TOKEN}`,
          'Content-Type': 'application/json'
        },
        body: JSON.stringify(ALL_SKILLS)
      });
      
      const data = await res.json();
      if (data.result === 'OK') {
        return true;
      }
    } catch (e) {
      console.error("[SkillRegistry] Failed to genetically save skill to Edge DB", e);
    }
    return false;
  }
  /**
   * Get all skills that are currently usable given the privilege state.
   */
  public getSkillsForState(state: PrivilegeState): Skill[] {
    return ALL_SKILLS.filter(skill => {
      // Check primary layer
      if (isLayerActive(skill.layer, state)) return true;
      // Check fallback layer
      if (skill.fallbackLayer && isLayerActive(skill.fallbackLayer, state)) return true;
      return false;
    });
  }

  /**
   * Get ALL skills regardless of state (for the Skill Browser UI).
   */
  public getAllSkills(): Skill[] {
    return [...ALL_SKILLS];
  }

  /**
   * Lookup a specific skill by ID.
   */
  public getSkill(id: string): Skill | undefined {
    return ALL_SKILLS.find(s => s.id === id);
  }

  /**
   * Get skills by category.
   */
  public getSkillsByCategory(category: string): Skill[] {
    return ALL_SKILLS.filter(s => s.category === category);
  }

  /**
   * Get all unique categories.
   */
  public getCategories(): string[] {
    return [...new Set(ALL_SKILLS.map(s => s.category))];
  }

  /**
   * Get the total count of skills.
   */
  public getTotalCount(): number {
    return ALL_SKILLS.length;
  }

  /**
   * Get skills count by tier.
   */
  public getCountByTier(): { mini: number; litePlus: number; pro: number } {
    return {
      mini: ALL_SKILLS.filter(s => s.layer < 3 && !s.proOnly).length,
      litePlus: ALL_SKILLS.filter(s => s.layer >= 3 && s.layer < 4 && !s.proOnly).length,
      pro: ALL_SKILLS.filter(s => s.proOnly).length,
    };
  }
}

export const SkillRegistry = new SkillRegistryService();
