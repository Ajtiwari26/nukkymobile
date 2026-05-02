package com.nukky.mobile.blueprint

import android.content.BroadcastReceiver
import android.content.Context
import android.content.Intent
import android.content.IntentFilter
import android.os.Build
import com.facebook.react.bridge.Promise
import com.facebook.react.bridge.ReactApplicationContext
import com.facebook.react.bridge.ReactContextBaseJavaModule
import com.facebook.react.bridge.ReactMethod
import com.facebook.react.bridge.WritableMap
import com.facebook.react.bridge.Arguments
import com.facebook.react.module.annotations.ReactModule
import com.facebook.react.modules.core.DeviceEventManagerModule
import com.nukky.mobile.accessibility.NukkyAccessibilityService
import com.nukky.mobile.overlay.GhostOverlayService
import org.json.JSONArray

/**
 * ScannerModule — Native bridge for the Guided Blueprint Builder.
 *
 * Exposed to React Native as "NukkyScanner".
 * Coordinates between:
 *  - NukkyAccessibilityService (live element tree + interaction recording)
 *  - GhostOverlayService (highlight ring + HUD)
 *  - BlueprintScanner.ts (DFS orchestrator in JS)
 */
@ReactModule(name = ScannerModule.NAME)
class ScannerModule(private val reactContext: ReactApplicationContext) :
    ReactContextBaseJavaModule(reactContext) {

    companion object { const val NAME = "NukkyScanner" }
    override fun getName(): String = NAME

    private var hudReceiver: BroadcastReceiver? = null

    // ── Lifecycle ─────────────────────────────────────────────────────

    /**
     * Start a scan session for a given package. Registers HUD button
     * broadcast receiver and enables interaction recording.
     */
    @ReactMethod
    fun startSession(packageName: String, promise: Promise) {
        try {
            // Enable interaction recording in AccessibilityService
            NukkyAccessibilityService.instance.get()?.let {
                it.recordingPackage = packageName
                it.lastRecordedInteraction = null
            }

            // Register HUD button receiver → forward to JS as DeviceEventEmitter events
            val filter = IntentFilter().apply {
                addAction(GhostOverlayService.BROADCAST_EXPLORE)
                addAction(GhostOverlayService.BROADCAST_SKIP)
                addAction(GhostOverlayService.BROADCAST_BACK)
            }
            hudReceiver = object : BroadcastReceiver() {
                override fun onReceive(ctx: Context?, intent: Intent?) {
                    val event = when (intent?.action) {
                        GhostOverlayService.BROADCAST_EXPLORE -> "SCANNER_EXPLORE"
                        GhostOverlayService.BROADCAST_SKIP    -> "SCANNER_SKIP"
                        GhostOverlayService.BROADCAST_BACK    -> "SCANNER_BACK"
                        else -> return
                    }
                    sendJsEvent(event, Arguments.createMap())
                }
            }
            if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.TIRAMISU) {
                reactContext.registerReceiver(hudReceiver, filter, Context.RECEIVER_NOT_EXPORTED)
            } else {
                reactContext.registerReceiver(hudReceiver, filter)
            }

            promise.resolve(true)
        } catch (e: Exception) {
            promise.reject("SCANNER_START_ERROR", e.message, e)
        }
    }

    /** End session: stop recording, deregister receiver, clear overlays. */
    @ReactMethod
    fun endSession(promise: Promise) {
        try {
            NukkyAccessibilityService.instance.get()?.recordingPackage = null
            hudReceiver?.let {
                try { reactContext.unregisterReceiver(it) } catch (_: Exception) {}
            }
            hudReceiver = null
            clearHighlight(promise)
            hideHud(null)
        } catch (e: Exception) {
            promise.reject("SCANNER_END_ERROR", e.message, e)
        }
    }

    // ── Element Discovery ─────────────────────────────────────────────

    /**
     * Returns a JSON array of clickable/interactive elements on the current screen.
     * Calls NukkyAccessibilityService.getClickableNodes().
     */
    @ReactMethod
    fun getLiveClickableElements(promise: Promise) {
        val service = NukkyAccessibilityService.instance.get()
            ?: run { promise.reject("A11Y_NOT_ACTIVE", "Accessibility service not running."); return }
        try {
            val json = service.getClickableNodes()  // returns JSON string
            promise.resolve(json)
        } catch (e: Exception) {
            promise.reject("SCANNER_ELEMENTS_ERROR", e.message, e)
        }
    }

    /** Returns the current foreground activity package + class name. */
    @ReactMethod
    fun getCurrentActivity(promise: Promise) {
        val service = NukkyAccessibilityService.instance.get()
        val pkg = service?.getCurrentForegroundApp() ?: "unknown"
        // Also grab window title as activity hint via rootInActiveWindow
        val windowTitle = try {
            service?.rootInActiveWindow?.packageName?.toString() ?: pkg
        } catch (_: Exception) { pkg }
        val result = Arguments.createMap().apply {
            putString("packageName", pkg)
            putString("windowPackage", windowTitle)
        }
        promise.resolve(result)
    }

    // ── Highlight Ring ────────────────────────────────────────────────

    @ReactMethod
    fun highlightElement(left: Int, top: Int, right: Int, bottom: Int, promise: Promise) {
        try {
            reactContext.startService(
                Intent(reactContext, GhostOverlayService::class.java).apply {
                    action = GhostOverlayService.ACTION_HIGHLIGHT
                    putExtra(GhostOverlayService.EXTRA_HIGHLIGHT_LEFT,   left)
                    putExtra(GhostOverlayService.EXTRA_HIGHLIGHT_TOP,    top)
                    putExtra(GhostOverlayService.EXTRA_HIGHLIGHT_RIGHT,  right)
                    putExtra(GhostOverlayService.EXTRA_HIGHLIGHT_BOTTOM, bottom)
                }
            )
            promise.resolve(true)
        } catch (e: Exception) { promise.reject("HIGHLIGHT_ERROR", e.message, e) }
    }

    @ReactMethod
    fun clearHighlight(promise: Promise) {
        try {
            reactContext.startService(
                Intent(reactContext, GhostOverlayService::class.java).apply {
                    action = GhostOverlayService.ACTION_CLEAR_HIGHLIGHT
                }
            )
            promise.resolve(true)
        } catch (e: Exception) { promise.reject("CLEAR_HIGHLIGHT_ERROR", e.message, e) }
    }

    // ── HUD ───────────────────────────────────────────────────────────

    @ReactMethod
    fun showHud(label: String, type: String, dangerous: Boolean, promise: Promise?) {
        try {
            reactContext.startService(
                Intent(reactContext, GhostOverlayService::class.java).apply {
                    action = GhostOverlayService.ACTION_SHOW_HUD
                    putExtra(GhostOverlayService.EXTRA_HUD_LABEL, label)
                    putExtra(GhostOverlayService.EXTRA_HUD_TYPE, type)
                    putExtra(GhostOverlayService.EXTRA_HUD_DANGEROUS, dangerous)
                }
            )
            promise?.resolve(true)
        } catch (e: Exception) { promise?.reject("HUD_ERROR", e.message, e) }
    }

    @ReactMethod
    fun hideHud(promise: Promise?) {
        try {
            reactContext.startService(
                Intent(reactContext, GhostOverlayService::class.java).apply {
                    action = GhostOverlayService.ACTION_HIDE_HUD
                }
            )
            promise?.resolve(true)
        } catch (e: Exception) { promise?.reject("HUD_HIDE_ERROR", e.message, e) }
    }

    // ── Interaction Polling ───────────────────────────────────────────

    /**
     * Poll for the last user interaction recorded since the last call.
     * Returns null if no interaction has occurred yet.
     * JS should poll this after showing the highlight, waiting for the user to tap.
     */
    @ReactMethod
    fun consumeLastInteraction(promise: Promise) {
        val service = NukkyAccessibilityService.instance.get()
            ?: run { promise.resolve(null); return }
        val interaction = service.consumeLastInteraction()
        if (interaction == null) {
            promise.resolve(null)
            return
        }
        val map = Arguments.createMap().apply {
            putString("gesture",      interaction.gesture)
            putString("elementId",    interaction.elementId ?: "")
            putString("elementLabel", interaction.elementLabel ?: "")
            putInt("centerX",         interaction.centerX)
            putInt("centerY",         interaction.centerY)
            putDouble("timestamp",    interaction.timestamp.toDouble())
        }
        promise.resolve(map)
    }

    // ── Back Navigation ───────────────────────────────────────────────

    /** Press the system Back button via Accessibility global action. */
    @ReactMethod
    fun pressBack(promise: Promise) {
        val service = NukkyAccessibilityService.instance.get()
            ?: run { promise.reject("A11Y_NOT_ACTIVE", "Accessibility service not running."); return }
        try {
            val result = service.performGlobalAction(android.accessibilityservice.AccessibilityService.GLOBAL_ACTION_BACK)
            promise.resolve(result)
        } catch (e: Exception) {
            promise.reject("BACK_ERROR", e.message, e)
        }
    }

    // ── Internal ─────────────────────────────────────────────────────

    private fun sendJsEvent(eventName: String, params: WritableMap) {
        try {
            reactContext
                .getJSModule(DeviceEventManagerModule.RCTDeviceEventEmitter::class.java)
                ?.emit(eventName, params)
        } catch (e: Exception) {
            android.util.Log.e("ScannerModule", "sendJsEvent failed: $eventName", e)
        }
    }
}
