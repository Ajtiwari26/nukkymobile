package com.nukky.mobile.overlay

import android.content.Intent
import android.net.Uri
import android.os.Build
import android.os.Environment
import android.provider.Settings
import android.webkit.MimeTypeMap
import androidx.core.content.FileProvider
import com.facebook.react.bridge.Promise
import com.facebook.react.bridge.ReactApplicationContext
import com.facebook.react.bridge.ReactContextBaseJavaModule
import com.facebook.react.bridge.ReactMethod
import com.facebook.react.module.annotations.ReactModule
import com.nukky.mobile.MainActivity
import java.io.File

@ReactModule(name = OverlayModule.NAME)
class OverlayModule(private val reactContext: ReactApplicationContext) :
    ReactContextBaseJavaModule(reactContext) {

    companion object { const val NAME = "NukkyOverlay" }
    override fun getName(): String = NAME

    @ReactMethod fun canDrawOverlays(promise: Promise) {
        promise.resolve(if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.M) Settings.canDrawOverlays(reactContext) else true)
    }

    @ReactMethod fun requestOverlayPermission(promise: Promise) {
        try {
            if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.M)
                reactContext.startActivity(Intent(Settings.ACTION_MANAGE_OVERLAY_PERMISSION, Uri.parse("package:${reactContext.packageName}")).apply { addFlags(Intent.FLAG_ACTIVITY_NEW_TASK) })
            promise.resolve(true)
        } catch (e: Exception) { promise.reject("OVERLAY_SETTINGS_ERROR", e.message, e) }
    }

    @ReactMethod fun showBubble(promise: Promise) {
        try {
            if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.M && !Settings.canDrawOverlays(reactContext)) { promise.reject("OVERLAY_DENIED", "Permission not granted."); return }
            val intent = Intent(reactContext, GhostOverlayService::class.java).apply { action = GhostOverlayService.ACTION_SHOW }
            if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) reactContext.startForegroundService(intent) else reactContext.startService(intent)
            promise.resolve(true)
        } catch (e: Exception) { promise.reject("OVERLAY_SHOW_ERROR", e.message, e) }
    }

    @ReactMethod fun hideBubble(promise: Promise) {
        try { reactContext.stopService(Intent(reactContext, GhostOverlayService::class.java)); promise.resolve(true) }
        catch (e: Exception) { promise.reject("OVERLAY_HIDE_ERROR", e.message, e) }
    }

    @ReactMethod fun setBubbleState(state: String, promise: Promise) {
        try {
            reactContext.startService(Intent(reactContext, GhostOverlayService::class.java).apply {
                action = GhostOverlayService.ACTION_SET_STATE; putExtra(GhostOverlayService.EXTRA_STATE, state)
            }); promise.resolve(true)
        } catch (e: Exception) { promise.reject("OVERLAY_STATE_ERROR", e.message, e) }
    }

    @ReactMethod fun nativeSleep(ms: Double, promise: Promise) {
        Thread {
            try {
                Thread.sleep(ms.toLong())
                promise.resolve(true)
            } catch (e: Exception) {
                promise.reject("SLEEP_ERROR", e.message, e)
            }
        }.start()
    }

    @ReactMethod fun setKeepAlive(enabled: Boolean, promise: Promise) {
        try {
            MainActivity.keepAlive = enabled
            android.util.Log.i("NukkyOverlay", "🛸 keepAlive set to $enabled")
            promise.resolve(true)
        } catch (e: Exception) {
            promise.reject("KEEPALIVE_ERROR", e.message, e)
        }
    }

    /**
     * Copy a file from /sdcard/ (or any path) to the app's cache directory.
     * Returns the cache path which React Native's Image component CAN load.
     * Uses MANAGE_EXTERNAL_STORAGE permission (granted via ADB appops).
     */
    @ReactMethod fun copyToCache(sourcePath: String, promise: Promise) {
        Thread {
            try {
                val source = File(sourcePath)
                if (!source.exists()) {
                    promise.reject("FILE_NOT_FOUND", "Source file not found: $sourcePath")
                    return@Thread
                }
                val destDir = File(reactContext.cacheDir, "media")
                destDir.mkdirs()
                val dest = File(destDir, source.name)
                source.copyTo(dest, overwrite = true)
                android.util.Log.i("NukkyOverlay", "Copied ${source.length()} bytes to cache: ${dest.absolutePath}")
                promise.resolve(dest.absolutePath)
            } catch (e: Exception) {
                android.util.Log.e("NukkyOverlay", "copyToCache failed", e)
                promise.reject("COPY_ERROR", e.message, e)
            }
        }.start()
    }

    /**
     * Open any media file in the system's default viewer (Gallery, Video Player, etc).
     * Uses FileProvider for secure intent-based sharing.
     */
    @ReactMethod fun openMediaFile(filePath: String, promise: Promise) {
        try {
            val file = File(filePath)
            if (!file.exists()) {
                promise.reject("FILE_NOT_FOUND", "File not found: $filePath")
                return
            }

            val uri = FileProvider.getUriForFile(reactContext, "com.nukky.mobile.fileprovider", file)
            val ext = file.extension.lowercase(java.util.Locale.ROOT)
            val mimeType = MimeTypeMap.getSingleton().getMimeTypeFromExtension(ext) ?: "*/*"

            val intent = Intent(Intent.ACTION_VIEW).apply {
                setDataAndType(uri, mimeType)
                addFlags(Intent.FLAG_GRANT_READ_URI_PERMISSION)
                addFlags(Intent.FLAG_ACTIVITY_NEW_TASK)
            }
            reactContext.startActivity(intent)
            promise.resolve(true)
        } catch (e: Exception) {
            android.util.Log.e("NukkyOverlay", "openMediaFile failed", e)
            promise.reject("OPEN_ERROR", e.message, e)
        }
    }

    /**
     * Check if MANAGE_EXTERNAL_STORAGE is granted (Android 11+).
     */
    @ReactMethod fun hasStorageAccess(promise: Promise) {
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.R) {
            promise.resolve(Environment.isExternalStorageManager())
        } else {
            promise.resolve(true)
        }
    }

    /**
     * Open the MANAGE_ALL_FILES settings page so user can grant full storage access.
     */
    @ReactMethod fun requestStorageAccess(promise: Promise) {
        try {
            if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.R) {
                val intent = Intent(Settings.ACTION_MANAGE_APP_ALL_FILES_ACCESS_PERMISSION).apply {
                    data = Uri.parse("package:${reactContext.packageName}")
                    addFlags(Intent.FLAG_ACTIVITY_NEW_TASK)
                }
                reactContext.startActivity(intent)
            }
            promise.resolve(true)
        } catch (e: Exception) {
            promise.reject("STORAGE_SETTINGS_ERROR", e.message, e)
        }
    }
}
