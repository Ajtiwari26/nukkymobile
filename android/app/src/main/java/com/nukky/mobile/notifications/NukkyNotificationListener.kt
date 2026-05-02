package com.nukky.mobile.notifications

import android.service.notification.NotificationListenerService
import android.service.notification.StatusBarNotification
import android.content.Intent
import android.util.Log

class NukkyNotificationListener : NotificationListenerService() {
    companion object {
        private const val TAG = "NukkyNotificationListener"
        private const val MAX_HISTORY = 50
        val activeNotifs = mutableMapOf<String, StatusBarNotification>()
        val notificationHistory = mutableListOf<StatusBarNotification>()
        var isListening = false
    }

    override fun onListenerConnected() {
        super.onListenerConnected()
        isListening = true
        Log.d(TAG, "Notification Listener Connected")
        
        // Populate initial active notifications
        try {
            val currentNotifications = this.activeNotifications
            if (currentNotifications != null) {
                for (sbn in currentNotifications) {
                    activeNotifs[sbn.key] = sbn
                }
            }
        } catch (e: Exception) {
            Log.e(TAG, "Failed to get active notifications", e)
        }
    }

    override fun onListenerDisconnected() {
        super.onListenerDisconnected()
        isListening = false
        Log.d(TAG, "Notification Listener Disconnected")
    }

    override fun onNotificationPosted(sbn: StatusBarNotification) {
        activeNotifs[sbn.key] = sbn
        
        // Add to history, maintain size limit
        notificationHistory.add(0, sbn)
        if (notificationHistory.size > MAX_HISTORY) {
            notificationHistory.removeAt(MAX_HISTORY)
        }
        
        Log.d(TAG, "Notification Posted: ${sbn.packageName}")
        // Here we could broadcast to React Native if proactive AI is enabled
    }

    override fun onNotificationRemoved(sbn: StatusBarNotification) {
        activeNotifs.remove(sbn.key)
        Log.d(TAG, "Notification Removed: ${sbn.packageName}")
    }
}
