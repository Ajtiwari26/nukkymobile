package com.nukky.mobile.admin

import android.app.admin.DevicePolicyManager
import android.content.Context
import com.facebook.react.bridge.*
import android.content.ComponentName
import android.util.Log

class NukkyAdminModule(private val reactContext: ReactApplicationContext) :
    ReactContextBaseJavaModule(reactContext) {

    private val dpm: DevicePolicyManager by lazy {
        reactContext.getSystemService(Context.DEVICE_POLICY_SERVICE) as DevicePolicyManager
    }

    private val adminComponent: ComponentName by lazy {
        ComponentName(reactContext, NukkyDeviceAdmin::class.java)
    }

    override fun getName(): String {
        return "NukkyAdmin"
    }

    @ReactMethod
    fun isDeviceOwner(promise: Promise) {
        try {
            val isOwner = dpm.isDeviceOwnerApp(reactContext.packageName)
            promise.resolve(isOwner)
        } catch (e: Exception) {
            promise.resolve(false)
        }
    }

    @ReactMethod
    fun isAdminActive(promise: Promise) {
        try {
            val isActive = dpm.isAdminActive(adminComponent)
            promise.resolve(isActive)
        } catch (e: Exception) {
            promise.resolve(false)
        }
    }

    // Requires Device Owner
    @ReactMethod
    fun setPermissionGrantState(packageName: String, permission: String, state: Int, promise: Promise) {
        try {
            if (dpm.isDeviceOwnerApp(reactContext.packageName)) {
                val result = dpm.setPermissionGrantState(adminComponent, packageName, permission, state)
                promise.resolve(result)
            } else {
                promise.reject("NOT_DEVICE_OWNER", "App is not Device Owner")
            }
        } catch (e: Exception) {
            promise.reject("GRANT_ERROR", e.message)
        }
    }

    // Requires Device Owner
    @ReactMethod
    fun reboot(promise: Promise) {
        try {
             if (dpm.isDeviceOwnerApp(reactContext.packageName)) {
                 dpm.reboot(adminComponent)
                 promise.resolve(true)
             } else {
                promise.reject("NOT_DEVICE_OWNER", "App is not Device Owner")
             }
        } catch (e: Exception) {
            promise.reject("REBOOT_ERROR", e.message)
        }
    }
}
