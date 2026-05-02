package com.nukky.mobile.server

import android.app.DownloadManager
import android.content.Context
import android.net.Uri
import com.facebook.react.bridge.Promise
import com.facebook.react.bridge.ReactApplicationContext
import com.facebook.react.bridge.ReactContextBaseJavaModule
import com.facebook.react.bridge.ReactMethod
import java.io.File

/**
 * Native module for downloading AI model files.
 *
 * ALL models (both .task and .litertlm) are stored in app-private external
 * storage: getExternalFilesDir("models"). This is required because:
 *   1. LiteRT-LM's native JNI code cannot access scoped storage paths
 *   2. MediaPipe also struggles with /sdcard/Download on Android 11+
 *   3. App-private storage doesn't need runtime permissions
 */
class ModelDownloaderModule(reactContext: ReactApplicationContext) : ReactContextBaseJavaModule(reactContext) {

    override fun getName(): String {
        return "ModelDownloader"
    }

    @ReactMethod
    fun startDownload(url: String, filename: String, promise: Promise) {
        try {
            val downloadManager = reactApplicationContext.getSystemService(Context.DOWNLOAD_SERVICE) as DownloadManager
            val uri = Uri.parse(url)

            // All models go to app-private external storage.
            // This path is owned by our app's UID → no permission issues for JNI.
            val modelsDir = reactApplicationContext.getExternalFilesDir("models")
            val existingFile = File(modelsDir, filename)
            if (existingFile.exists()) existingFile.delete()

            val request = DownloadManager.Request(uri)
                .setTitle("Downloading $filename")
                .setDescription("Nukky Local AI Model")
                .setNotificationVisibility(DownloadManager.Request.VISIBILITY_VISIBLE_NOTIFY_COMPLETED)
                .setDestinationInExternalFilesDir(reactApplicationContext, "models", filename)

            val downloadId = downloadManager.enqueue(request)
            promise.resolve(downloadId.toString())
        } catch (e: Exception) {
            promise.reject("DOWNLOAD_ERROR", e.message)
        }
    }

    @ReactMethod
    fun checkModelExists(filename: String, promise: Promise) {
        try {
            val modelsDir = reactApplicationContext.getExternalFilesDir("models")
            val file = File(modelsDir, filename)
            promise.resolve(file.exists())
        } catch (e: Exception) {
            promise.resolve(false)
        }
    }

    @ReactMethod
    fun getDownloadStatus(downloadIdStr: String, promise: Promise) {
        try {
            val downloadId = downloadIdStr.toLong()
            val downloadManager = reactApplicationContext.getSystemService(Context.DOWNLOAD_SERVICE) as DownloadManager
            val query = DownloadManager.Query().setFilterById(downloadId)
            val cursor = downloadManager.query(query)

            if (cursor != null && cursor.moveToFirst()) {
                val statusIndex = cursor.getColumnIndex(DownloadManager.COLUMN_STATUS)
                val bytesDownloadedIndex = cursor.getColumnIndex(DownloadManager.COLUMN_BYTES_DOWNLOADED_SO_FAR)
                val bytesTotalIndex = cursor.getColumnIndex(DownloadManager.COLUMN_TOTAL_SIZE_BYTES)

                if (statusIndex >= 0 && bytesDownloadedIndex >= 0 && bytesTotalIndex >= 0) {
                    val status = cursor.getInt(statusIndex)
                    val bytesDownloaded = cursor.getLong(bytesDownloadedIndex)
                    val bytesTotal = cursor.getLong(bytesTotalIndex)

                    val map = com.facebook.react.bridge.Arguments.createMap()
                    map.putInt("status", status)
                    map.putDouble("bytesDownloaded", bytesDownloaded.toDouble())
                    map.putDouble("bytesTotal", bytesTotal.toDouble())
                    promise.resolve(map)
                } else {
                    promise.reject("CURSOR_ERROR", "Could not get columns")
                }
                cursor.close()
            } else {
                promise.reject("NOT_FOUND", "Download not found")
                cursor?.close()
            }
        } catch (e: Exception) {
            promise.reject("STATUS_ERROR", e.message)
        }
    }

    /**
     * Returns the correct absolute path for a model file.
     * All models are in the unified app-private "models" directory.
     */
    @ReactMethod
    fun getModelPath(filename: String, promise: Promise) {
        try {
            val modelsDir = reactApplicationContext.getExternalFilesDir("models")
            promise.resolve(File(modelsDir, filename).absolutePath)
        } catch (e: Exception) {
            promise.reject("PATH_ERROR", e.message)
        }
    }
}
