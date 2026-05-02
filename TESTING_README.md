# NukkyMobile Autonomous Swarm — Testing Guide

This document contains 5 end-to-end test scenarios designed to verify that the `GuiderAgent`, `WorkerAgent`, and Native Kotlin Modules (Shizuku + Accessibility) are functioning correctly on a physical Android device.

## Prerequisites
1. **Physical Android Device** connected and paired via ADB/Wireless Debugging.
2. **App Installed:** `adb install NukkyMobile-SwarmV1.apk`
3. **Metro Server Running:** `npm start` running in this directory so JS bundles update live.
4. **App Configured:** API Keys (Groq/OpenAI) added inside the Setup tab, and all 3 permissions (Shizuku, Overlay, Accessibility) granted.

---

### Test 1: System Settings via Shizuku (adb)
**The Prompt:**
> "Please turn on Developer Options for me."

**Expected Outcome:** 
The Guider Agent receives the command, determines it requires a system configuration change, and dispatches the `execute_rootless_shell` tool to the Worker Agent. The Worker executes the native Shizuku command (e.g., `settings put global development_settings_enabled 1`). Developer Options should instantly appear in your Android Settings.

---

### Test 2: File System Mining (Shizuku)
**The Prompt:**
> "Scan my Downloads folder and list out all the .pdf files."

**Expected Outcome:** 
The Worker Agent uses `execute_rootless_shell` to execute a shell command like `find /storage/emulated/0/Download -name "*.pdf"`. This proves the app can index local storage silently without prompting Android's standard permission dialogs.

---

### Test 3: "Eyes" on the Screen (Accessibility)
*Setup: Open a random app (like Spotify or X), pull down your notifications list, or leave a busy app open on screen before triggering Nukky.*

**The Prompt:**
> "Look at my screen and summarize what is happening on it right now."

**Expected Outcome:** 
The Worker triggers `capture_and_tap_ui({"action": "capture"})`. The native Kotlin module grabs the complex Android UI node tree and passes the raw JSON to the TypeScript thread. The `CheatSheetCreator.ts` intelligently compresses the heavy UI payload, enabling the Guider Agent to "see" your screen and summarize the UI state back to you in the Chat Hub.

---

### Test 4: Physical Touch Simulation (Accessibility)
*Setup: Go to your Android Home Screen.*

**The Prompt:**
> "Open the Settings app, wait a second, and then tap on the Network icon."

**Expected Outcome:** 
The Guider generates a multi-step execution plan:
1. Worker uses Shizuku (`am start -a android.settings.SETTINGS`) to force launch the Android Settings app.
2. Worker uses the Accessibility module (`capture_and_tap_ui({"action": "findAndTap", "text": "Network"})`) to physically simulate a screen tap on the target element. 

---

### Test 5: Triggering The Developer Agent (Self-Coding)
**The Prompt:**
> "Create a completely new skill to automatically turn off Bluetooth every day at midnight."

**Expected Outcome:** 
The Guider checks its existing tool schema, identifies a capability gap, and intelligently routes the request: `[ROUTE_TO: DEVELOPER]`. 
1. The **Developer Agent** spins up (routing its token generation to your heavy OpenAi `gpt-4o` key via the Load Balancer).
2. It writes a complete `SKILL.md` script utilizing Android `AlarmManager` or `cmd statusbar` shell logic.
3. The Developer auto-tests the script via the Worker.
4. Finally, the **PA Agent** takes over, rendering the Ghost Bubble Overlay on top of your screen asking for permission: *"Approve pushing this Bluetooth automation skill to the Nukky Library?"*
