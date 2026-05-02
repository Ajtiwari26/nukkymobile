package com.nukky.mobile.accessibility

import android.content.ComponentName
import android.content.Intent
import android.provider.Settings
import com.facebook.react.bridge.Promise
import com.facebook.react.bridge.ReactApplicationContext
import com.facebook.react.bridge.ReactContextBaseJavaModule
import com.facebook.react.bridge.ReactMethod
import com.facebook.react.module.annotations.ReactModule

@ReactModule(name = AccessibilityModule.NAME)
class AccessibilityModule(private val reactContext: ReactApplicationContext) :
    ReactContextBaseJavaModule(reactContext) {

    companion object { const val NAME = "NukkyAccessibility" }
    override fun getName(): String = NAME

    @ReactMethod
    fun isServiceEnabled(promise: Promise) {
        try {
            val serviceName = "${reactContext.packageName}/${NukkyAccessibilityService::class.java.canonicalName}"
            val enabledServices = Settings.Secure.getString(reactContext.contentResolver, Settings.Secure.ENABLED_ACCESSIBILITY_SERVICES) ?: ""
            val isEnabled = enabledServices.split(":").any { ComponentName.unflattenFromString(it) == ComponentName.unflattenFromString(serviceName) }
            promise.resolve(isEnabled)
        } catch (e: Exception) { promise.reject("A11Y_CHECK_ERROR", e.message, e) }
    }

    @ReactMethod
    fun openAccessibilitySettings(promise: Promise) {
        try {
            reactContext.startActivity(Intent(Settings.ACTION_ACCESSIBILITY_SETTINGS).apply { addFlags(Intent.FLAG_ACTIVITY_NEW_TASK) })
            promise.resolve(true)
        } catch (e: Exception) { promise.reject("A11Y_SETTINGS_ERROR", e.message, e) }
    }

    @ReactMethod
    fun captureScreen(promise: Promise) {
        val service = NukkyAccessibilityService.instance.get()
            ?: run { promise.reject("A11Y_NOT_ACTIVE", "Accessibility service not running."); return }
        try {
            val nodeTree = service.captureNodeTree() ?: run { promise.reject("A11Y_NO_WINDOW", "No active window."); return }
            promise.resolve(nodeTree)
        } catch (e: Exception) { promise.reject("A11Y_CAPTURE_ERROR", e.message, e) }
    }

    @ReactMethod
    fun tap(x: Double, y: Double, promise: Promise) {
        val service = NukkyAccessibilityService.instance.get() ?: run { promise.reject("A11Y_NOT_ACTIVE", "Not running."); return }
        service.performTap(x.toFloat(), y.toFloat()) { promise.resolve(it) }
    }

    @ReactMethod
    fun swipe(x1: Double, y1: Double, x2: Double, y2: Double, durationMs: Double, promise: Promise) {
        val service = NukkyAccessibilityService.instance.get() ?: run { promise.reject("A11Y_NOT_ACTIVE", "Not running."); return }
        service.performSwipe(x1.toFloat(), y1.toFloat(), x2.toFloat(), y2.toFloat(), durationMs.toLong()) { promise.resolve(it) }
    }

    @ReactMethod
    fun findAndTap(text: String, tapCount: Double, promise: Promise) {
        val service = NukkyAccessibilityService.instance.get() ?: run { promise.reject("A11Y_NOT_ACTIVE", "Not running."); return }
        service.findAndTap(text, tapCount.toInt()) { promise.resolve(it) }
    }

    @ReactMethod
    fun longPress(x: Double, y: Double, promise: Promise) {
        val service = NukkyAccessibilityService.instance.get() ?: run { promise.reject("A11Y_NOT_ACTIVE", "Not running."); return }
        service.performLongPress(x.toFloat(), y.toFloat()) { promise.resolve(it) }
    }

    @ReactMethod
    fun getCurrentForegroundApp(promise: Promise) {
        val service = NukkyAccessibilityService.instance.get()
        promise.resolve(service?.getCurrentForegroundApp() ?: "unknown")
    }

    @ReactMethod
    fun performGlobalAction(actionId: Double, promise: Promise) {
        val service = NukkyAccessibilityService.instance.get() ?: run { promise.reject("A11Y_NOT_ACTIVE", "Not running."); return }
        try {
            val result = service.performGlobalAction(actionId.toInt())
            promise.resolve(result)
        } catch (e: Exception) { promise.reject("A11Y_GLOBAL_ERROR", e.message, e) }
    }

    @ReactMethod
    fun setTextInFocused(text: String, promise: Promise) {
        val service = NukkyAccessibilityService.instance.get() ?: run { promise.reject("A11Y_NOT_ACTIVE", "Not running."); return }
        try {
            val rootNode = service.rootInActiveWindow ?: run { promise.resolve(false); return }
            val focusedNode = rootNode.findFocus(android.view.accessibility.AccessibilityNodeInfo.FOCUS_INPUT)
            if (focusedNode != null) {
                val args = android.os.Bundle()
                args.putCharSequence(android.view.accessibility.AccessibilityNodeInfo.ACTION_ARGUMENT_SET_TEXT_CHARSEQUENCE, text)
                val result = focusedNode.performAction(android.view.accessibility.AccessibilityNodeInfo.ACTION_SET_TEXT, args)
                focusedNode.recycle()
                promise.resolve(result)
            } else {
                promise.resolve(false)
            }
            rootNode.recycle()
        } catch (e: Exception) { promise.reject("A11Y_TEXT_ERROR", e.message, e) }
    }

    @ReactMethod
    fun scrollForward(promise: Promise) {
        val service = NukkyAccessibilityService.instance.get() ?: run { promise.reject("A11Y_NOT_ACTIVE", "Not running."); return }
        try {
            val rootNode = service.rootInActiveWindow ?: run { promise.resolve(false); return }
            val scrollable = findScrollableNode(rootNode)
            val result = scrollable?.performAction(android.view.accessibility.AccessibilityNodeInfo.ACTION_SCROLL_FORWARD) ?: false
            scrollable?.recycle()
            rootNode.recycle()
            promise.resolve(result)
        } catch (e: Exception) { promise.reject("A11Y_SCROLL_ERROR", e.message, e) }
    }

    @ReactMethod
    fun scrollBackward(promise: Promise) {
        val service = NukkyAccessibilityService.instance.get() ?: run { promise.reject("A11Y_NOT_ACTIVE", "Not running."); return }
        try {
            val rootNode = service.rootInActiveWindow ?: run { promise.resolve(false); return }
            val scrollable = findScrollableNode(rootNode)
            val result = scrollable?.performAction(android.view.accessibility.AccessibilityNodeInfo.ACTION_SCROLL_BACKWARD) ?: false
            scrollable?.recycle()
            rootNode.recycle()
            promise.resolve(result)
        } catch (e: Exception) { promise.reject("A11Y_SCROLL_ERROR", e.message, e) }
    }

    private fun findScrollableNode(node: android.view.accessibility.AccessibilityNodeInfo): android.view.accessibility.AccessibilityNodeInfo? {
        if (node.isScrollable) return node
        for (i in 0 until node.childCount) {
            val child = node.getChild(i) ?: continue
            val found = findScrollableNode(child)
            if (found != null) return found
            child.recycle()
        }
        return null
    }
}
