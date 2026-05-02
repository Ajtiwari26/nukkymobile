package com.nukky.mobile

import com.facebook.react.ReactPackage
import com.facebook.react.bridge.NativeModule
import com.facebook.react.bridge.ReactApplicationContext
import com.facebook.react.uimanager.ViewManager
import com.nukky.mobile.accessibility.AccessibilityModule
import com.nukky.mobile.adb.AdbModule
import com.nukky.mobile.overlay.OverlayModule
import com.nukky.mobile.websocket.WebSocketModule
import com.nukky.mobile.notifications.NukkyNotificationsModule
import com.nukky.mobile.admin.NukkyAdminModule
import com.nukky.mobile.vpn.NukkyVpnModule
import com.nukky.mobile.root.RootModule
import com.nukky.mobile.dna.DeviceDNAModule
import com.nukky.mobile.blueprint.BlueprintModule
import com.nukky.mobile.blueprint.ScannerModule
import com.nukky.mobile.server.ServerModule
import com.nukky.mobile.server.ModelDownloaderModule
import com.nukky.mobile.NukkyContactResolver

class NukkyPackage : ReactPackage {
    override fun createNativeModules(reactContext: ReactApplicationContext): List<NativeModule> =
        listOf(
            AccessibilityModule(reactContext), 
            OverlayModule(reactContext), 
            WebSocketModule(reactContext), 
            AdbModule(reactContext),
            NukkyNotificationsModule(reactContext),
            NukkyAdminModule(reactContext),
            NukkyVpnModule(reactContext),
            RootModule(reactContext),
            DeviceDNAModule(reactContext),
            ServerModule(reactContext),
            ModelDownloaderModule(reactContext),
            BlueprintModule(reactContext),
            ScannerModule(reactContext),
            NukkyContactResolver(reactContext),
            com.nukky.mobile.voice.NukkyVoiceModule(reactContext)
        )
    override fun createViewManagers(reactContext: ReactApplicationContext): List<ViewManager<*, *>> = emptyList()
}
