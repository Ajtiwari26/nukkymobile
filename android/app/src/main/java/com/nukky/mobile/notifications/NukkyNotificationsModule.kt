package com.nukky.mobile.notifications

import com.facebook.react.bridge.*
import android.service.notification.StatusBarNotification
import android.app.Notification

class NukkyNotificationsModule(private val reactContext: ReactApplicationContext) :
    ReactContextBaseJavaModule(reactContext) {

    override fun getName(): String {
        return "NukkyNotifications"
    }

    @ReactMethod
    fun isListening(promise: Promise) {
        promise.resolve(NukkyNotificationListener.isListening)
    }
    
    @ReactMethod
    fun getActiveCount(promise: Promise) {
        promise.resolve(NukkyNotificationListener.activeNotifs.size)
    }

    @ReactMethod
    fun getRecent(count: Int, promise: Promise) {
        try {
            val arr = WritableNativeArray()
            
            // Limit count to map size
            val limit = if (count > 0 && count < NukkyNotificationListener.activeNotifs.size) 
                       count else NukkyNotificationListener.activeNotifs.size
            
            // Get values collection and convert to array for iteration
            val notifications = NukkyNotificationListener.activeNotifs.values.toTypedArray()
            
            // Loop over up to `limit` active notifications
            for (i in 0 until limit) {
                if(i < notifications.size) {
                    val sbn = notifications[i]
                    val map = WritableNativeMap()
                    
                    map.putString("key", sbn.key)
                    map.putString("packageName", sbn.packageName)
                    map.putDouble("timestamp", sbn.postTime.toDouble())
                    
                    val extras = sbn.notification.extras
                    map.putString("title", extras.getString(Notification.EXTRA_TITLE) ?: "")
                    map.putString("body", extras.getCharSequence(Notification.EXTRA_TEXT)?.toString() ?: "")
                    
                    arr.pushMap(map)
                }
            }
            promise.resolve(arr)
        } catch (e: Exception) {
            promise.reject("NOTIFICATION_ERROR", "Failed to format notifications", e)
        }
    }

    @ReactMethod
    fun getHistory(count: Int, promise: Promise) {
        try {
            val arr = WritableNativeArray()
            val limit = if (count > 0 && count < NukkyNotificationListener.notificationHistory.size) 
                       count else NukkyNotificationListener.notificationHistory.size
            
            for (i in 0 until limit) {
                if (i < NukkyNotificationListener.notificationHistory.size) {
                    val sbn = NukkyNotificationListener.notificationHistory[i]
                    val map = WritableNativeMap()
                    
                    map.putString("key", sbn.key)
                    map.putString("packageName", sbn.packageName)
                    map.putDouble("timestamp", sbn.postTime.toDouble())
                    
                    val extras = sbn.notification.extras
                    map.putString("title", extras.getString(Notification.EXTRA_TITLE) ?: "")
                    map.putString("body", extras.getCharSequence(Notification.EXTRA_TEXT)?.toString() ?: "")
                    
                    arr.pushMap(map)
                }
            }
            promise.resolve(arr)
        } catch (e: Exception) {
             promise.reject("HISTORY_ERROR", "Failed to retrieve history", e)
        }
    }

    @ReactMethod
    fun dismiss(key: String, promise: Promise) {
       // Only accessible if running as a NotificationListenerService
       // Normally we'd need a reference to the active service instance to call cancelNotification(key)
       // This can be wired up via a singleton pattern in NukkyNotificationListener if needed.
       promise.resolve(false) // Placeholder - implementing proper cancel requires static reference
    }
}
