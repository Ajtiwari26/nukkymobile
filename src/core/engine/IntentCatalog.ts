/**
 * IntentCatalog — The Master Key Collection
 * 
 * Contains templates for Android Intents, deep links, and system commands.
 * At onboarding, only templates matching installed apps get activated.
 * 
 * All app deep links use NATIVE URI schemes (whatsapp://, tg://, instagram://)
 * + explicit package name — guaranteed to open in app, never browser.
 * 
 * Resolution priority:
 *   1. Shell command (svc wifi enable) — instant
 *   2. Standard Intent (am start -a android.settings.WIFI_SETTINGS) — instant
 *   3. App Deep Link (whatsapp://send?phone=...) — instant
 *   4. Intent + A11y (deep link + 1-2 taps) — fast
 *   5. LensStep fallback (live navigation) — last resort
 */

import AsyncStorage from '@react-native-async-storage/async-storage';

const CATALOG_KEY = '@nukky_intent_catalog_v5';

// ═══════════════════════════════════════════
//  Types
// ═══════════════════════════════════════════

export interface IntentTemplate {
  id: string;
  category: string;         // 'settings' | 'system' | 'messaging' | 'social' | 'media' | 'navigation' | 'apps'
  appPackage: string;       // 'com.whatsapp' or '*' for universal
  keywords: string[];       // For zero-LLM category routing
  description: string;      // Short label for micro-LLM menu
  command: string;          // Shell command template with {placeholders}
  postA11y?: string[];      // Optional post-launch A11y steps: ['findAndTap:Send']
  paramResolver?: 'contact' | 'none';
  params?: string[];        // Expected param names: ['number', 'text']
}

// ═══════════════════════════════════════════
//  SETTINGS INTENTS (universal, always active)
// ═══════════════════════════════════════════

const SETTINGS_TEMPLATES: IntentTemplate[] = [
  { id: 'settings_main', category: 'settings', appPackage: 'com.android.settings',
    keywords: ['settings','setting','preferences'],
    description: 'Open main Settings', command: 'am start -a android.settings.SETTINGS' },
  { id: 'settings_wifi', category: 'settings', appPackage: 'com.android.settings',
    keywords: ['wifi','wi-fi','wireless','internet','network'],
    description: 'Open WiFi settings', command: 'am start -a android.settings.WIFI_SETTINGS' },
  { id: 'settings_bluetooth', category: 'settings', appPackage: 'com.android.settings',
    keywords: ['bluetooth','bt','pair','pairing','device'],
    description: 'Open Bluetooth settings', command: 'am start -a android.settings.BLUETOOTH_SETTINGS' },
  { id: 'settings_display', category: 'settings', appPackage: 'com.android.settings',
    keywords: ['display','screen','brightness','dark mode','theme'],
    description: 'Open Display settings', command: 'am start -a android.settings.DISPLAY_SETTINGS' },
  { id: 'settings_sound', category: 'settings', appPackage: 'com.android.settings',
    keywords: ['sound','volume','ring','ringtone','vibrate','audio'],
    description: 'Open Sound settings', command: 'am start -a android.settings.SOUND_SETTINGS' },
  { id: 'settings_battery', category: 'settings', appPackage: 'com.android.settings',
    keywords: ['battery','power','charge','saver'],
    description: 'Open Battery settings', command: 'am start -a android.settings.BATTERY_SAVER_SETTINGS' },
  { id: 'settings_storage', category: 'settings', appPackage: 'com.android.settings',
    keywords: ['storage','space','memory','disk','files'],
    description: 'Open Storage settings', command: 'am start -a android.settings.INTERNAL_STORAGE_SETTINGS' },
  { id: 'settings_apps', category: 'settings', appPackage: 'com.android.settings',
    keywords: ['apps','applications','installed','manage'],
    description: 'Open all Apps list', command: 'am start -a android.settings.MANAGE_APPLICATIONS_SETTINGS' },
  { id: 'settings_app_info', category: 'settings', appPackage: 'com.android.settings',
    keywords: ['app info','app details','permissions','app settings'],
    description: 'Open specific app info page', command: 'am start -a android.settings.APPLICATION_DETAILS_SETTINGS -d package:{package}',
    params: ['package'] },
  { id: 'settings_location', category: 'settings', appPackage: 'com.android.settings',
    keywords: ['location','gps'],
    description: 'Open Location settings', command: 'am start -a android.settings.LOCATION_SOURCE_SETTINGS' },
  { id: 'settings_security', category: 'settings', appPackage: 'com.android.settings',
    keywords: ['security','lock','password','pin','fingerprint','biometric'],
    description: 'Open Security settings', command: 'am start -a android.settings.SECURITY_SETTINGS' },
  { id: 'settings_privacy', category: 'settings', appPackage: 'com.android.settings',
    keywords: ['privacy'],
    description: 'Open Privacy settings', command: 'am start -a android.settings.PRIVACY_SETTINGS' },
  { id: 'settings_date', category: 'settings', appPackage: 'com.android.settings',
    keywords: ['date','time','timezone','clock'],
    description: 'Open Date & Time settings', command: 'am start -a android.settings.DATE_SETTINGS' },
  { id: 'settings_accessibility', category: 'settings', appPackage: 'com.android.settings',
    keywords: ['accessibility','talkback','magnify'],
    description: 'Open Accessibility settings', command: 'am start -a android.settings.ACCESSIBILITY_SETTINGS' },
  { id: 'settings_keyboard', category: 'settings', appPackage: 'com.android.settings',
    keywords: ['keyboard','input','typing','language'],
    description: 'Open Keyboard settings', command: 'am start -a android.settings.INPUT_METHOD_SETTINGS' },
  { id: 'settings_notification', category: 'settings', appPackage: 'com.android.settings',
    keywords: ['notification','alerts','notify'],
    description: 'Open Notification settings', command: 'am start -a android.settings.NOTIFICATION_SETTINGS' },
  { id: 'settings_data_usage', category: 'settings', appPackage: 'com.android.settings',
    keywords: ['data usage','mobile data','cellular'],
    description: 'Open Data Usage settings', command: 'am start -a android.settings.DATA_USAGE_SETTINGS' },
  { id: 'settings_vpn', category: 'settings', appPackage: 'com.android.settings',
    keywords: ['vpn'],
    description: 'Open VPN settings', command: 'am start -a android.settings.VPN_SETTINGS' },
  { id: 'settings_airplane', category: 'settings', appPackage: 'com.android.settings',
    keywords: ['airplane','flight mode'],
    description: 'Open Airplane mode settings', command: 'am start -a android.settings.AIRPLANE_MODE_SETTINGS' },
  { id: 'settings_nightlight', category: 'settings', appPackage: 'com.android.settings',
    keywords: ['night light','eye comfort','blue light','night mode'],
    description: 'Open Night Light settings', command: 'am start -a android.settings.NIGHT_DISPLAY_SETTINGS' },
  { id: 'settings_nfc', category: 'settings', appPackage: 'com.android.settings',
    keywords: ['nfc','near field','tap pay'],
    description: 'Open NFC settings', command: 'am start -a android.settings.NFC_SETTINGS' },
  { id: 'settings_cast', category: 'settings', appPackage: 'com.android.settings',
    keywords: ['cast','mirror','screen cast','chromecast'],
    description: 'Open Cast settings', command: 'am start -a android.settings.CAST_SETTINGS' },
  { id: 'settings_default_apps', category: 'settings', appPackage: 'com.android.settings',
    keywords: ['default apps','default browser','default launcher'],
    description: 'Open Default apps settings', command: 'am start -a android.settings.MANAGE_DEFAULT_APPS_SETTINGS' },
  { id: 'settings_about', category: 'settings', appPackage: 'com.android.settings',
    keywords: ['about phone','device info','model','android version','build number'],
    description: 'Open About Phone', command: 'am start -a android.settings.DEVICE_INFO_SETTINGS' },
  { id: 'settings_developer', category: 'settings', appPackage: 'com.android.settings',
    keywords: ['developer','dev options','usb debug'],
    description: 'Open Developer Options', command: 'am start -a android.settings.APPLICATION_DEVELOPMENT_SETTINGS' },
  { id: 'settings_hotspot', category: 'settings', appPackage: 'com.android.settings',
    keywords: ['hotspot','tethering','portable wifi'],
    description: 'Open Hotspot settings', command: 'am start -a android.settings.TETHER_SETTINGS' },
];

// ═══════════════════════════════════════════
//  ACTION INTENTS (universal, always active)
// ═══════════════════════════════════════════

const ACTION_TEMPLATES: IntentTemplate[] = [
  { id: 'action_dial', category: 'system', appPackage: '*',
    keywords: ['call','dial','phone','ring'],
    description: 'Open dialer with number',
    command: 'am start -a android.intent.action.DIAL -d "tel:{number}"',
    paramResolver: 'contact', params: ['number'] },
  { id: 'action_sms', category: 'system', appPackage: '*',
    keywords: ['sms','text message','mms'],
    description: 'Compose SMS message',
    command: 'am start -a android.intent.action.SENDTO -d "sms:{number}" --es sms_body "{text}"',
    paramResolver: 'contact', params: ['number', 'text'] },
  { id: 'action_email', category: 'system', appPackage: '*',
    keywords: ['email','mail','gmail'],
    description: 'Compose email',
    command: 'am start -a android.intent.action.SENDTO -d "mailto:{email}" --es android.intent.extra.SUBJECT "{subject}" --es android.intent.extra.TEXT "{text}"',
    params: ['email', 'subject', 'text'] },
  { id: 'action_browser', category: 'system', appPackage: '*',
    keywords: ['browse','website','url','web','open link'],
    description: 'Open URL in browser',
    command: 'am start -a android.intent.action.VIEW -d "{url}"',
    params: ['url'] },
  { id: 'action_camera', category: 'system', appPackage: '*',
    keywords: ['camera','photo','picture','capture'],
    description: 'Open camera app',
    command: 'am start -a android.media.action.STILL_IMAGE_CAMERA' },
  { id: 'action_video_cam', category: 'system', appPackage: '*',
    keywords: ['video camera','record video','film'],
    description: 'Open video camera',
    command: 'am start -a android.media.action.VIDEO_CAPTURE' },
  { id: 'action_gallery', category: 'system', appPackage: '*',
    keywords: ['gallery','photos','images','pictures'],
    description: 'Open gallery / photos',
    command: 'am start -t image/* -a android.intent.action.VIEW' },
  { id: 'action_contacts', category: 'system', appPackage: '*',
    keywords: ['contacts','address book','phonebook'],
    description: 'Open contacts list',
    command: 'am start -a android.intent.action.VIEW -d "content://contacts/people"' },
  { id: 'action_add_contact', category: 'system', appPackage: '*',
    keywords: ['add contact','new contact','save contact'],
    description: 'Add new contact',
    command: 'am start -a android.intent.action.INSERT -t "vnd.android.cursor.dir/contact" --es name "{name}" --es phone "{number}"',
    params: ['name', 'number'] },
  { id: 'action_maps_search', category: 'navigation', appPackage: '*',
    keywords: ['maps','location','find','near','restaurant','place'],
    description: 'Search on Maps',
    command: 'am start -a android.intent.action.VIEW -d "geo:0,0?q={query}"',
    params: ['query'] },
  { id: 'action_maps_directions', category: 'navigation', appPackage: '*',
    keywords: ['directions','navigate','route','drive','walk'],
    description: 'Get directions',
    command: 'am start -a android.intent.action.VIEW -d "google.navigation:q={destination}"',
    params: ['destination'] },
  { id: 'action_share', category: 'system', appPackage: '*',
    keywords: ['share','send to'],
    description: 'Share text to any app',
    command: 'am start -a android.intent.action.SEND -t "text/plain" --es android.intent.extra.TEXT "{text}"',
    params: ['text'] },
  { id: 'action_playstore', category: 'system', appPackage: 'com.android.vending',
    keywords: ['play store','install app','download app','app store'],
    description: 'Open app in Play Store',
    command: 'am start -a android.intent.action.VIEW -d "market://details?id={package}" com.android.vending',
    params: ['package'] },
  { id: 'action_playstore_search', category: 'system', appPackage: 'com.android.vending',
    keywords: ['search play store','find app'],
    description: 'Search Play Store',
    command: 'am start -a android.intent.action.VIEW -d "market://search?q={query}" com.android.vending',
    params: ['query'] },
];

// ═══════════════════════════════════════════
//  APP DEEP LINKS (activated per-device)
// ═══════════════════════════════════════════

const APP_TEMPLATES: IntentTemplate[] = [
  // ─── WhatsApp ───
  { id: 'wa_send_number', category: 'messaging', appPackage: 'com.whatsapp',
    keywords: ['whatsapp','wa','message'],
    description: 'Send WhatsApp message to phone number',
    command: 'am start -a android.intent.action.VIEW -d "whatsapp://send?phone={number}&text={text}" com.whatsapp ; sleep 1.5 ; am broadcast -a com.nukky.action.A11Y_COMMAND --es action "findAndTap" --es target "Send"',
    paramResolver: 'contact', params: ['number', 'text'] },
  { id: 'wa_send_pick', category: 'messaging', appPackage: 'com.whatsapp',
    keywords: ['whatsapp','wa','share'],
    description: 'Share text via WhatsApp (pick contact in app)',
    command: 'am start -a android.intent.action.SEND -t "text/plain" --es android.intent.extra.TEXT "{text}" -p com.whatsapp',
    params: ['text'] },

  // ─── Telegram ───
  { id: 'tg_open_user', category: 'messaging', appPackage: 'org.telegram.messenger',
    keywords: ['telegram','tg'],
    description: 'Open Telegram chat by username',
    command: 'am start -a android.intent.action.VIEW -d "tg://resolve?domain={username}" org.telegram.messenger',
    params: ['username'] },
  { id: 'tg_send', category: 'messaging', appPackage: 'org.telegram.messenger',
    keywords: ['telegram','tg','message'],
    description: 'Share text to Telegram',
    command: 'am start -a android.intent.action.SEND -t "text/plain" --es android.intent.extra.TEXT "{text}" -p org.telegram.messenger',
    params: ['text'] },

  // ─── Instagram ───
  { id: 'ig_profile', category: 'social', appPackage: 'com.instagram.android',
    keywords: ['instagram','ig','insta','profile'],
    description: 'Open Instagram profile',
    command: 'am start -a android.intent.action.VIEW -d "instagram://user?username={username}" com.instagram.android',
    params: ['username'] },

  // ─── YouTube ───
  { id: 'yt_search', category: 'media', appPackage: 'com.google.android.youtube',
    keywords: ['youtube','yt','video','watch'],
    description: 'Search YouTube',
    command: 'am start -a android.intent.action.VIEW -d "vnd.youtube://results?search_query={query}" com.google.android.youtube',
    params: ['query'] },
  { id: 'yt_play', category: 'media', appPackage: 'com.google.android.youtube',
    keywords: ['youtube','yt','play video'],
    description: 'Play YouTube video by ID',
    command: 'am start -a android.intent.action.VIEW -d "vnd.youtube://{videoId}" com.google.android.youtube',
    params: ['videoId'] },

  // ─── Spotify ───
  { id: 'spotify_search', category: 'media', appPackage: 'com.spotify.music',
    keywords: ['spotify','music','song','playlist','album'],
    description: 'Search Spotify',
    command: 'am start -a android.intent.action.VIEW -d "spotify://search/{query}" com.spotify.music',
    params: ['query'] },

  // ─── Twitter / X ───
  { id: 'x_profile', category: 'social', appPackage: 'com.twitter.android',
    keywords: ['twitter','x','tweet'],
    description: 'Open Twitter/X profile',
    command: 'am start -a android.intent.action.VIEW -d "twitter://user?screen_name={username}" com.twitter.android',
    params: ['username'] },
  { id: 'x_compose', category: 'social', appPackage: 'com.twitter.android',
    keywords: ['twitter','x','tweet','post'],
    description: 'Compose a tweet',
    command: 'am start -a android.intent.action.VIEW -d "twitter://post?message={text}" com.twitter.android',
    params: ['text'] },

  // ─── LinkedIn ───
  { id: 'linkedin_profile', category: 'social', appPackage: 'com.linkedin.android',
    keywords: ['linkedin','professional'],
    description: 'Open LinkedIn profile',
    command: 'am start -a android.intent.action.VIEW -d "linkedin://profile/{username}" com.linkedin.android',
    params: ['username'] },

  // ─── Reddit ───
  { id: 'reddit_sub', category: 'social', appPackage: 'com.reddit.frontpage',
    keywords: ['reddit','subreddit'],
    description: 'Open subreddit',
    command: 'am start -a android.intent.action.VIEW -d "reddit://reddit.com/r/{subreddit}" com.reddit.frontpage',
    params: ['subreddit'] },

  // ─── Google Maps (explicit) ───
  { id: 'gmaps_search', category: 'navigation', appPackage: 'com.google.android.apps.maps',
    keywords: ['google maps','maps','nearby'],
    description: 'Search Google Maps',
    command: 'am start -a android.intent.action.VIEW -d "geo:0,0?q={query}" com.google.android.apps.maps',
    params: ['query'] },
  { id: 'gmaps_directions', category: 'navigation', appPackage: 'com.google.android.apps.maps',
    keywords: ['directions','navigate','route'],
    description: 'Get directions in Google Maps',
    command: 'am start -a android.intent.action.VIEW -d "google.navigation:q={destination}" com.google.android.apps.maps',
    params: ['destination'] },

  // ─── Gmail ───
  { id: 'gmail_compose', category: 'messaging', appPackage: 'com.google.android.gm',
    keywords: ['gmail','email','mail'],
    description: 'Compose Gmail',
    command: 'am start -a android.intent.action.SENDTO -d "mailto:{email}" --es android.intent.extra.SUBJECT "{subject}" --es android.intent.extra.TEXT "{text}" -p com.google.android.gm',
    params: ['email', 'subject', 'text'] },

  // ─── Chrome ───
  { id: 'chrome_open', category: 'system', appPackage: 'com.android.chrome',
    keywords: ['chrome','browse','web'],
    description: 'Open URL in Chrome',
    command: 'am start -a android.intent.action.VIEW -d "{url}" com.android.chrome',
    params: ['url'] },
];

// ═══════════════════════════════════════════
//  IntentCatalog Service
// ═══════════════════════════════════════════

class IntentCatalogService {

  private activeIntents: IntentTemplate[] = [];
  private categoryIndex: Map<string, IntentTemplate[]> = new Map();
  private loaded = false;

  /**
   * Build a device-specific intent catalog from installed apps.
   * Called during DeviceDNA.boot() after scanApps().
   */
  public async buildForDevice(appData: any): Promise<void> {
    const installedPackages = new Set<string>();

    // Collect all installed package names
    if (appData?.user && Array.isArray(appData.user)) {
      for (const app of appData.user) {
        installedPackages.add(app.pkg);
      }
    }
    if (appData?.defaults) {
      for (const info of Object.values(appData.defaults) as any[]) {
        if (info?.pkg) installedPackages.add(info.pkg);
      }
    }

    // Always include settings + system action intents
    this.activeIntents = [...SETTINGS_TEMPLATES, ...ACTION_TEMPLATES];

    // Only include app deep links for INSTALLED apps
    for (const template of APP_TEMPLATES) {
      if (template.appPackage === '*' || installedPackages.has(template.appPackage)) {
        this.activeIntents.push(template);
      }
    }

    // Build category index for fast lookup
    this.categoryIndex.clear();
    for (const intent of this.activeIntents) {
      if (!this.categoryIndex.has(intent.category)) {
        this.categoryIndex.set(intent.category, []);
      }
      this.categoryIndex.get(intent.category)!.push(intent);
    }

    // Persist to disk
    try {
      await AsyncStorage.setItem(CATALOG_KEY, JSON.stringify(this.activeIntents));
    } catch (e) {
      console.error('[IntentCatalog] Failed to persist:', e);
    }

    this.loaded = true;
    console.log(`[IntentCatalog] Built: ${this.activeIntents.length} active intents ` +
      `(${SETTINGS_TEMPLATES.length} settings, ${ACTION_TEMPLATES.length} actions, ` +
      `${this.activeIntents.length - SETTINGS_TEMPLATES.length - ACTION_TEMPLATES.length} app deep links) ` +
      `for ${installedPackages.size} installed apps`);
  }

  /**
   * Load from disk (if not already built this session).
   */
  private async ensureLoaded(): Promise<void> {
    if (this.loaded) return;
    try {
      const raw = await AsyncStorage.getItem(CATALOG_KEY);
      if (raw) {
        this.activeIntents = JSON.parse(raw);
        this.categoryIndex.clear();
        for (const intent of this.activeIntents) {
          if (!this.categoryIndex.has(intent.category)) {
            this.categoryIndex.set(intent.category, []);
          }
          this.categoryIndex.get(intent.category)!.push(intent);
        }
        this.loaded = true;
        console.log(`[IntentCatalog] Loaded ${this.activeIntents.length} intents from disk`);
      }
    } catch (e) {
      console.error('[IntentCatalog] Failed to load from disk:', e);
    }
  }

  /**
   * Get all intents in a category.
   */
  public getByCategory(category: string): IntentTemplate[] {
    return this.categoryIndex.get(category) || [];
  }

  /**
   * Get all active intents.
   */
  public getAll(): IntentTemplate[] {
    return this.activeIntents;
  }

  /**
   * Find a specific intent by ID.
   */
  public getById(id: string): IntentTemplate | undefined {
    return this.activeIntents.find(i => i.id === id);
  }

  /**
   * Find intents matching an app package.
   */
  public getByApp(appPackage: string): IntentTemplate[] {
    return this.activeIntents.filter(i =>
      i.appPackage === appPackage || i.appPackage === '*'
    );
  }

  /**
   * Find intents matching keywords from user input.
   * Returns scored matches sorted by relevance.
   */
  public findByKeywords(input: string): IntentTemplate[] {
    const lower = input.toLowerCase();
    const scored: { intent: IntentTemplate; score: number }[] = [];

    for (const intent of this.activeIntents) {
      let score = 0;
      for (const kw of intent.keywords) {
        if (lower.includes(kw)) score++;
      }
      if (score > 0) {
        scored.push({ intent, score });
      }
    }

    return scored
      .sort((a, b) => b.score - a.score)
      .map(s => s.intent);
  }

  /**
   * Build a shell command from a template + params.
   * Replaces {placeholders} with actual values.
   */
  public buildCommand(template: IntentTemplate, params: Record<string, string>): string {
    let cmd = template.command;
    for (const [key, value] of Object.entries(params)) {
      // Escape special shell characters in values
      const safe = value.replace(/"/g, '\\"').replace(/'/g, "\\'");
      cmd = cmd.replace(new RegExp(`\\{${key}\\}`, 'g'), safe);
    }
    // Remove any unreplaced placeholders
    cmd = cmd.replace(/\{[^}]+\}/g, '');
    return cmd;
  }

  /**
   * Get stats for debugging.
   */
  public getStats(): { total: number; categories: Record<string, number> } {
    const categories: Record<string, number> = {};
    for (const [cat, intents] of this.categoryIndex.entries()) {
      categories[cat] = intents.length;
    }
    return { total: this.activeIntents.length, categories };
  }
}

export const IntentCatalog = new IntentCatalogService();
