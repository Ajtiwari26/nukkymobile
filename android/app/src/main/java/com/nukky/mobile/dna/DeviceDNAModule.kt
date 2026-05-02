package com.nukky.mobile.dna

import android.content.Context
import android.content.Intent
import android.content.IntentFilter
import android.content.BroadcastReceiver
import android.content.pm.ApplicationInfo
import android.content.pm.PackageInfo
import android.content.pm.PackageManager
import android.net.Uri
import android.os.Build
import android.provider.MediaStore
import android.provider.Settings
import android.provider.Telephony
import com.facebook.react.bridge.*
import com.facebook.react.modules.core.DeviceEventManagerModule
import com.facebook.react.module.annotations.ReactModule
import java.io.File
import java.io.FileReader
import java.io.FileWriter

@ReactModule(name = DeviceDNAModule.NAME)
class DeviceDNAModule(private val reactContext: ReactApplicationContext) :
    ReactContextBaseJavaModule(reactContext) {

    companion object {
        const val NAME = "NukkyDeviceDNA"
    }

    override fun getName(): String = NAME

    /**
     * Gets a map of packageName -> human-readable label for all installed user apps.
     */
    @ReactMethod
    fun getAppLabels(promise: Promise) {
        try {
            val pm = reactContext.packageManager
            val intent = Intent(Intent.ACTION_MAIN, null)
            intent.addCategory(Intent.CATEGORY_LAUNCHER)
            
            // Get all apps that appear in the app drawer (have a launch intent)
            val apps = pm.queryIntentActivities(intent, 0)
            val map = Arguments.createMap()
            
            for (resolveInfo in apps) {
                val pkgName = resolveInfo.activityInfo.packageName
                val label = resolveInfo.loadLabel(pm).toString()
                map.putString(pkgName, label)
            }
            promise.resolve(map)
        } catch (e: Exception) {
            promise.reject("DNA_APP_LABELS_ERROR", e)
        }
    }

    /**
     * Gets default apps using RoleManager (Android 10+).
     */
    @ReactMethod
    fun getDefaultApps(promise: Promise) {
        val map = Arguments.createMap()
        try {
            val pm = reactContext.packageManager

            // Browser
            val browserIntent = Intent(Intent.ACTION_VIEW, Uri.parse("https://www.google.com"))
            val browserInfo = pm.resolveActivity(browserIntent, PackageManager.MATCH_DEFAULT_ONLY)
            browserInfo?.activityInfo?.packageName?.let { map.putString("browser", it) }

            // SMS
            try {
                val smsPackage = Telephony.Sms.getDefaultSmsPackage(reactContext)
                if (smsPackage != null) map.putString("sms", smsPackage)
            } catch (_: Exception) {}

            // Dialer
            val dialerIntent = Intent(Intent.ACTION_DIAL)
            val dialerInfo = pm.resolveActivity(dialerIntent, PackageManager.MATCH_DEFAULT_ONLY)
            dialerInfo?.activityInfo?.packageName?.let { map.putString("dialer", it) }

            // Home launcher
            val homeIntent = Intent(Intent.ACTION_MAIN).apply { addCategory(Intent.CATEGORY_HOME) }
            val homeInfo = pm.resolveActivity(homeIntent, PackageManager.MATCH_DEFAULT_ONLY)
            homeInfo?.activityInfo?.packageName?.let { map.putString("home", it) }

            // Camera
            val camIntent = Intent(MediaStore.ACTION_IMAGE_CAPTURE)
            val camInfo = pm.resolveActivity(camIntent, PackageManager.MATCH_DEFAULT_ONLY)
            camInfo?.activityInfo?.packageName?.let { map.putString("camera", it) }

            // Gallery / Photos
            val galleryIntent = Intent(Intent.ACTION_VIEW).apply { type = "image/*" }
            val galleryInfo = pm.resolveActivity(galleryIntent, PackageManager.MATCH_DEFAULT_ONLY)
            galleryInfo?.activityInfo?.packageName?.let { map.putString("gallery", it) }

            promise.resolve(map)
        } catch (e: Exception) {
            promise.reject("DNA_DEFAULT_APPS_ERROR", e)
        }
    }

    /**
     * Gets granted permissions for the Nukky app.
     */
    @ReactMethod
    fun getGrantedPermissions(promise: Promise) {
        try {
            val pm = reactContext.packageManager
            val packageInfo = pm.getPackageInfo(
                reactContext.packageName,
                PackageManager.GET_PERMISSIONS
            )
            val array = Arguments.createArray()

            val requestedPermissions = packageInfo.requestedPermissions
            val requestedPermissionsFlags = packageInfo.requestedPermissionsFlags

            if (requestedPermissions != null && requestedPermissionsFlags != null) {
                for (i in requestedPermissions.indices) {
                    if ((requestedPermissionsFlags[i] and PackageInfo.REQUESTED_PERMISSION_GRANTED) != 0) {
                        array.pushString(requestedPermissions[i])
                    }
                }
            }
            promise.resolve(array)
        } catch (e: Exception) {
            promise.reject("DNA_PERMISSIONS_ERROR", e)
        }
    }

    @ReactMethod
    fun isAccessibilityEnabled(promise: Promise) {
        try {
            var accessibilityEnabled = 0
            try {
                accessibilityEnabled = Settings.Secure.getInt(
                    reactContext.contentResolver,
                    Settings.Secure.ACCESSIBILITY_ENABLED
                )
            } catch (e: Settings.SettingNotFoundException) {
                // Ignore
            }

            if (accessibilityEnabled == 1) {
                val settingValue = Settings.Secure.getString(
                    reactContext.contentResolver,
                    Settings.Secure.ENABLED_ACCESSIBILITY_SERVICES
                )
                if (settingValue != null && settingValue.contains(reactContext.packageName)) {
                    promise.resolve(true)
                    return
                }
            }
            promise.resolve(false)
        } catch (e: Exception) {
            promise.reject("DNA_A11Y_ERROR", e)
        }
    }

    @ReactMethod
    fun getDeviceInfo(promise: Promise) {
        try {
            val map = Arguments.createMap()
            map.putString("model", Build.MODEL)
            map.putString("manufacturer", Build.MANUFACTURER)
            map.putString("androidVersion", Build.VERSION.RELEASE)
            map.putInt("sdkVersion", Build.VERSION.SDK_INT)
            map.putString("brand", Build.BRAND)
            map.putString("device", Build.DEVICE)
            map.putString("hardware", Build.HARDWARE)
            promise.resolve(map)
        } catch (e: Exception) {
            promise.reject("DNA_DEVICE_INFO_ERROR", e)
        }
    }

    private fun getDNADirectory(): File {
        val dir = File(reactContext.filesDir, "nukky_dna")
        if (!dir.exists()) {
            dir.mkdirs()
        }
        return dir
    }

    @ReactMethod
    fun saveDNAFile(filename: String, content: String, promise: Promise) {
        try {
            val file = File(getDNADirectory(), filename)
            FileWriter(file).use { it.write(content) }
            promise.resolve(true)
        } catch (e: Exception) {
            promise.reject("DNA_SAVE_ERROR", e)
        }
    }

    @ReactMethod
    fun loadDNAFile(filename: String, promise: Promise) {
        try {
            val file = File(getDNADirectory(), filename)
            if (file.exists()) {
                val content = FileReader(file).use { it.readText() }
                promise.resolve(content)
            } else {
                promise.resolve(null)
            }
        } catch (e: Exception) {
            promise.reject("DNA_LOAD_ERROR", e)
        }
    }

    private var packageReceiver: BroadcastReceiver? = null

    @ReactMethod
    fun startPackageListener(promise: Promise) {
        if (packageReceiver == null) {
            packageReceiver = object : BroadcastReceiver() {
                override fun onReceive(context: Context, intent: Intent) {
                    val packageName = intent.data?.encodedSchemeSpecificPart ?: return
                    val eventName = if (intent.action == Intent.ACTION_PACKAGE_ADDED) {
                        "onPackageAdded"
                    } else if (intent.action == Intent.ACTION_PACKAGE_REMOVED) {
                        "onPackageRemoved"
                    } else {
                        return
                    }

                    val params = Arguments.createMap()
                    params.putString("packageName", packageName)

                    reactContext
                        .getJSModule(DeviceEventManagerModule.RCTDeviceEventEmitter::class.java)
                        .emit(eventName, params)
                }
            }
            val filter = IntentFilter().apply {
                addAction(Intent.ACTION_PACKAGE_ADDED)
                addAction(Intent.ACTION_PACKAGE_REMOVED)
                addDataScheme("package")
            }
            reactContext.registerReceiver(packageReceiver, filter)
        }
        promise.resolve(true)
    }

    @ReactMethod
    fun stopPackageListener(promise: Promise) {
        packageReceiver?.let {
            reactContext.unregisterReceiver(it)
            packageReceiver = null
        }
        promise.resolve(true)
    }
}
