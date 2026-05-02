package com.nukky.mobile.vpn

import com.facebook.react.bridge.*
import android.content.Intent
import android.util.Log

class NukkyVpnModule(private val reactContext: ReactApplicationContext) :
    ReactContextBaseJavaModule(reactContext) {

    override fun getName(): String {
        return "NukkyVpn"
    }

    @ReactMethod
    fun isRunning(promise: Promise) {
        promise.resolve(NukkyVpnService.isRunning)
    }

    @ReactMethod
    fun startVpn(promise: Promise) {
        try {
            val intent = Intent(reactContext, NukkyVpnService::class.java).apply {
                action = "START"
            }
            reactContext.startService(intent)
            // Wait briefly to confirm start
            Thread.sleep(200)
            promise.resolve(NukkyVpnService.isRunning)
        } catch (e: Exception) {
            promise.reject("VPN_ERROR", "Failed to start VPN", e)
        }
    }

    @ReactMethod
    fun stopVpn(promise: Promise) {
        try {
            val intent = Intent(reactContext, NukkyVpnService::class.java).apply {
                action = "STOP"
            }
            reactContext.startService(intent)
            promise.resolve(true)
        } catch (e: Exception) {
             promise.reject("VPN_ERROR", "Failed to stop VPN", e)
        }
    }

    @ReactMethod
    fun setDns(dns: String, promise: Promise) {
        try {
            val intent = Intent(reactContext, NukkyVpnService::class.java).apply {
                action = "SET_DNS"
                putExtra("DNS", dns)
            }
            reactContext.startService(intent)
            promise.resolve(true)
        } catch (e: Exception) {
            promise.reject("VPN_ERROR", "Failed to set DNS", e)
        }
    }

    @ReactMethod
    fun blockApp(packageName: String, promise: Promise) {
       NukkyVpnService.blockedApps.add(packageName)
       // Requires VPN restart to apply Builder exclusion filtering, omitted here for brevity
       promise.resolve(true)
    }

    @ReactMethod
    fun unblockApp(packageName: String, promise: Promise) {
       NukkyVpnService.blockedApps.remove(packageName)
       promise.resolve(true)
    }

    @ReactMethod
    fun getBlockedApps(promise: Promise) {
        val arr = WritableNativeArray()
        NukkyVpnService.blockedApps.forEach { arr.pushString(it) }
        promise.resolve(arr)
    }

    @ReactMethod
    fun getCurrentDns(promise: Promise) {
       promise.resolve(NukkyVpnService.currentDns)
    }
}
