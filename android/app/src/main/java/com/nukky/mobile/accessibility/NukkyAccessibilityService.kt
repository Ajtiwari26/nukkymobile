package com.nukky.mobile.accessibility

import android.accessibilityservice.AccessibilityService
import android.accessibilityservice.GestureDescription
import android.content.Context
import android.content.Intent
import android.graphics.Path
import android.graphics.Rect
import android.os.Build
import android.view.accessibility.AccessibilityEvent
import android.view.accessibility.AccessibilityNodeInfo
import org.json.JSONArray
import org.json.JSONObject
import java.util.concurrent.atomic.AtomicReference

/** Recorded user interaction during a Blueprint Scan session */
data class RecordedInteraction(
    val gesture: String,         // "tap" | "scroll" | "longPress" | "doubleTap" | "toggle"
    val elementId: String?,
    val elementLabel: String?,
    val centerX: Int,
    val centerY: Int,
    val timestamp: Long
)

class NukkyAccessibilityService : AccessibilityService() {

    companion object {
        val instance = AtomicReference<NukkyAccessibilityService?>(null)
        private const val MAX_TREE_DEPTH = 15
        private const val MAX_NODES = 500

        // Widget class name fragments that are always interactive
        private val ALWAYS_INTERACTIVE = listOf(
            "Button", "EditText", "Switch", "CheckBox", "RadioButton",
            "Spinner", "SeekBar", "RatingBar", "ToggleButton", "ImageButton",
            "FloatingActionButton", "ChipGroup", "Chip", "TabLayout"
        )
    }

    private var nodeCount = 0
    private var currentForegroundPackage: String = ""

    // ── Scanner session state ──────────────────────────────────────────
    @Volatile var recordingPackage: String? = null
    @Volatile var lastClickTimestamp: Long = 0L
    @Volatile var lastRecordedInteraction: RecordedInteraction? = null

    // Broadcast Receiver for ADB pipeline A11y execution
    private val adbReceiver = object : android.content.BroadcastReceiver() {
        override fun onReceive(context: android.content.Context?, intent: Intent?) {
            if (intent?.action == "com.nukky.action.A11Y_COMMAND") {
                val action = intent.getStringExtra("action")
                val target = intent.getStringExtra("target") ?: ""
                android.util.Log.i("NukkyA11y", "Received ADB A11y Command: $action($target)")
                if (action == "findAndTap" && target.isNotEmpty()) {
                    findAndTap(target, 1) { success ->
                        android.util.Log.i("NukkyA11y", "ADB A11y findAndTap('$target') success: $success")
                    }
                }
            }
        }
    }

    private var lastVolDownTimestamp: Long = 0L

    override fun onServiceConnected() {
        super.onServiceConnected()
        instance.set(this)
        android.util.Log.i("NukkyA11y", "AccessibilityService connected — Nukky has eyes.")
        
        // Register ADB Receiver
        val filter = android.content.IntentFilter("com.nukky.action.A11Y_COMMAND")
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.TIRAMISU) {
            registerReceiver(adbReceiver, filter, Context.RECEIVER_EXPORTED)
        } else {
            registerReceiver(adbReceiver, filter)
        }
    }

    override fun onKeyEvent(event: android.view.KeyEvent?): Boolean {
        if (event?.keyCode == android.view.KeyEvent.KEYCODE_VOLUME_DOWN && event.action == android.view.KeyEvent.ACTION_DOWN) {
            val now = System.currentTimeMillis()
            if (now - lastVolDownTimestamp < 500L) {
                android.util.Log.i("NukkyA11y", "Volume Down double-tap detected! Triggering Nukky...")
                triggerNukkyVoice()
                lastVolDownTimestamp = 0L // reset
                return true // consume event
            }
            lastVolDownTimestamp = now
        }
        return super.onKeyEvent(event)
    }

    private fun triggerNukkyVoice() {
        val intent = Intent("com.nukky.action.VOICE_TRIGGER")
        intent.setPackage(packageName)
        sendBroadcast(intent)
    }

    override fun onAccessibilityEvent(event: AccessibilityEvent?) {
        val pkg = event?.packageName?.toString() ?: ""

        // Track foreground app
        if (event?.eventType == AccessibilityEvent.TYPE_WINDOW_STATE_CHANGED) {
            if (pkg.isNotEmpty() && pkg != "com.android.systemui") {
                currentForegroundPackage = pkg
            }
        }

        // ── Scanner: record user interactions on target package ──────────
        val targetPkg = recordingPackage ?: return
        if (pkg != targetPkg) return

        val source = event?.source
        val boundsRect = Rect()
        source?.getBoundsInScreen(boundsRect)
        val cx = boundsRect.centerX()
        val cy = boundsRect.centerY()
        val elemId = source?.viewIdResourceName?.substringAfterLast("/") ?: ""
        val elemLabel = (source?.text?.toString() ?: source?.contentDescription?.toString() ?: "").trim()
        val now = System.currentTimeMillis()

        when (event?.eventType) {
            AccessibilityEvent.TYPE_VIEW_CLICKED -> {
                val gesture = if (now - lastClickTimestamp < 300L) "doubleTap" else "tap"
                lastClickTimestamp = now
                lastRecordedInteraction = RecordedInteraction(
                    gesture = gesture,
                    elementId = elemId.ifEmpty { null },
                    elementLabel = elemLabel.ifEmpty { null },
                    centerX = cx, centerY = cy, timestamp = now
                )
            }
            AccessibilityEvent.TYPE_VIEW_LONG_CLICKED -> {
                lastRecordedInteraction = RecordedInteraction(
                    gesture = "longPress",
                    elementId = elemId.ifEmpty { null },
                    elementLabel = elemLabel.ifEmpty { null },
                    centerX = cx, centerY = cy, timestamp = now
                )
            }
            AccessibilityEvent.TYPE_VIEW_SCROLLED -> {
                lastRecordedInteraction = RecordedInteraction(
                    gesture = "scroll",
                    elementId = elemId.ifEmpty { null },
                    elementLabel = elemLabel.ifEmpty { null },
                    centerX = cx, centerY = cy, timestamp = now
                )
            }
        }
        source?.recycle()
    }

    fun getCurrentForegroundApp(): String = currentForegroundPackage

    override fun onInterrupt() {
        android.util.Log.w("NukkyA11y", "AccessibilityService interrupted.")
    }

    override fun onDestroy() {
        try { unregisterReceiver(adbReceiver) } catch (e: Exception) {}
        instance.set(null)
        super.onDestroy()
    }

    fun captureNodeTree(): String? {
        val rootNode = rootInActiveWindow ?: return null
        nodeCount = 0
        return try {
            val treeJson = nodeToJson(rootNode, 0)
            treeJson.toString(2)
        } catch (e: Exception) {
            android.util.Log.e("NukkyA11y", "Failed to capture node tree", e)
            null
        } finally {
            rootNode.recycle()
        }
    }

    /**
     * Returns a filtered JSON array of clickable/interactive nodes only.
     * Used by the Blueprint Scanner to get elements to suggest to the user.
     */
    fun getClickableNodes(): String {
        val rootNode = rootInActiveWindow ?: return "[]"
        val result = JSONArray()
        try {
            collectInteractiveNodes(rootNode, result, 0)
        } catch (e: Exception) {
            android.util.Log.e("NukkyA11y", "getClickableNodes failed", e)
        } finally {
            rootNode.recycle()
        }
        return result.toString()
    }

    private fun collectInteractiveNodes(node: AccessibilityNodeInfo, out: JSONArray, depth: Int) {
        if (depth > MAX_TREE_DEPTH || out.length() >= 100) return

        val className = node.className?.toString() ?: ""
        val isTypeInteractive = ALWAYS_INTERACTIVE.any { className.contains(it) }
        val isClickable = node.isClickable
        val isCheckable = node.isCheckable
        val hasLabel = !node.text.isNullOrBlank() || !node.contentDescription.isNullOrBlank()

        if ((isClickable || isTypeInteractive || isCheckable) && node.isEnabled && hasLabel) {
            val rect = Rect()
            node.getBoundsInScreen(rect)
            if (rect.width() > 0 && rect.height() > 0) {  // skip zero-size nodes
                val obj = JSONObject()
                obj.put("id", node.viewIdResourceName?.substringAfterLast("/") ?: "")
                obj.put("label", node.text?.toString() ?: node.contentDescription?.toString() ?: "")
                obj.put("type", className.substringAfterLast("."))
                obj.put("isClickable", isClickable)
                obj.put("isCheckable", isCheckable)
                obj.put("isChecked", node.isChecked)
                val boundsObj = JSONObject()
                boundsObj.put("left", rect.left)
                boundsObj.put("top", rect.top)
                boundsObj.put("right", rect.right)
                boundsObj.put("bottom", rect.bottom)
                boundsObj.put("centerX", rect.centerX())
                boundsObj.put("centerY", rect.centerY())
                obj.put("bounds", boundsObj)
                // Warn on dangerous elements
                val labelLower = (node.text?.toString() ?: node.contentDescription?.toString() ?: "").lowercase()
                val isDangerous = listOf("delete", "remove", "logout", "sign out", "uninstall", "call", "buy", "purchase").any { labelLower.contains(it) }
                obj.put("isDangerous", isDangerous)
                out.put(obj)
            }
        }

        for (i in 0 until node.childCount) {
            val child = node.getChild(i) ?: continue
            collectInteractiveNodes(child, out, depth + 1)
            child.recycle()
        }
    }

    /** Consume and return the last recorded interaction, then clear it. */
    fun consumeLastInteraction(): RecordedInteraction? {
        val result = lastRecordedInteraction
        lastRecordedInteraction = null
        return result
    }

    private fun nodeToJson(node: AccessibilityNodeInfo, depth: Int): JSONObject {
        val json = JSONObject()
        nodeCount++
        json.put("className", node.className?.toString() ?: "")
        json.put("text", node.text?.toString() ?: "")
        json.put("contentDescription", node.contentDescription?.toString() ?: "")
        json.put("viewId", node.viewIdResourceName ?: "")
        val rect = Rect()
        node.getBoundsInScreen(rect)
        json.put("bounds", JSONObject().apply {
            put("left", rect.left); put("top", rect.top)
            put("right", rect.right); put("bottom", rect.bottom)
            put("centerX", rect.centerX()); put("centerY", rect.centerY())
        })
        json.put("isClickable", node.isClickable)
        json.put("isScrollable", node.isScrollable)
        json.put("isEditable", node.isEditable)
        json.put("isEnabled", node.isEnabled)
        json.put("isFocused", node.isFocused)
        json.put("isChecked", node.isChecked)
        json.put("isCheckable", node.isCheckable)
        if (depth < MAX_TREE_DEPTH && nodeCount < MAX_NODES) {
            val children = JSONArray()
            for (i in 0 until node.childCount) {
                val child = node.getChild(i) ?: continue
                if (nodeCount < MAX_NODES) children.put(nodeToJson(child, depth + 1))
                child.recycle()
            }
            json.put("children", children)
        }
        return json
    }

    fun performTap(x: Float, y: Float, callback: (Boolean) -> Unit) {
        if (Build.VERSION.SDK_INT < Build.VERSION_CODES.N) { callback(false); return }
        val path = Path().apply { moveTo(x, y) }
        val gesture = GestureDescription.Builder()
            .addStroke(GestureDescription.StrokeDescription(path, 0, 100)).build()
        dispatchGesture(gesture, object : GestureResultCallback() {
            override fun onCompleted(g: GestureDescription?) { callback(true) }
            override fun onCancelled(g: GestureDescription?) { callback(false) }
        }, null)
    }

    fun performSwipe(x1: Float, y1: Float, x2: Float, y2: Float, durationMs: Long, callback: (Boolean) -> Unit) {
        if (Build.VERSION.SDK_INT < Build.VERSION_CODES.N) { callback(false); return }
        val path = Path().apply { moveTo(x1, y1); lineTo(x2, y2) }
        val gesture = GestureDescription.Builder()
            .addStroke(GestureDescription.StrokeDescription(path, 0, durationMs)).build()
        dispatchGesture(gesture, object : GestureResultCallback() {
            override fun onCompleted(g: GestureDescription?) { callback(true) }
            override fun onCancelled(g: GestureDescription?) { callback(false) }
        }, null)
    }

    fun findAndTap(text: String, tapCount: Int = 1, callback: (Boolean) -> Unit) {
        val rootNode = rootInActiveWindow ?: run { callback(false); return }
        val matchingNodes = rootNode.findAccessibilityNodeInfosByText(text)
        if (matchingNodes.isNullOrEmpty()) { rootNode.recycle(); callback(false); return }
        val targetNode = matchingNodes.first()
        val rect = Rect(); targetNode.getBoundsInScreen(rect)
        performSequentialTaps(rect.centerX().toFloat(), rect.centerY().toFloat(), tapCount, 0, callback)
        matchingNodes.forEach { it.recycle() }; rootNode.recycle()
    }

    private fun performSequentialTaps(x: Float, y: Float, remaining: Int, completed: Int, callback: (Boolean) -> Unit) {
        if (remaining <= 0) { callback(true); return }
        performTap(x, y) { success ->
            if (!success) { callback(false); return@performTap }
            android.os.Handler(android.os.Looper.getMainLooper()).postDelayed({
                performSequentialTaps(x, y, remaining - 1, completed + 1, callback)
            }, 150)
        }
    }

    fun performLongPress(x: Float, y: Float, callback: (Boolean) -> Unit) {
        if (Build.VERSION.SDK_INT < Build.VERSION_CODES.N) { callback(false); return }
        val path = Path().apply { moveTo(x, y) }
        val gesture = GestureDescription.Builder()
            .addStroke(GestureDescription.StrokeDescription(path, 0, 1000)).build()
        dispatchGesture(gesture, object : GestureResultCallback() {
            override fun onCompleted(g: GestureDescription?) { callback(true) }
            override fun onCancelled(g: GestureDescription?) { callback(false) }
        }, null)
    }
}
