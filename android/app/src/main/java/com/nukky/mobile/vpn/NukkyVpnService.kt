package com.nukky.mobile.vpn

import android.content.Intent
import android.net.VpnService
import android.os.ParcelFileDescriptor
import android.util.Log
import java.io.FileInputStream
import java.io.FileOutputStream
import java.nio.ByteBuffer
import java.nio.channels.FileChannel

class NukkyVpnService : VpnService() {
    companion object {
        const val TAG = "NukkyVpnService"
        var isRunning = false
        var currentDns = "1.1.1.1" // Default Cloudflare
        val blockedApps = mutableSetOf<String>()
    }

    private var vpnInterface: ParcelFileDescriptor? = null
    private var vpnThread: Thread? = null

    override fun onStartCommand(intent: Intent?, flags: Int, startId: Int): Int {
        val action = intent?.action
        
        when (action) {
            "START" -> startVpn()
            "STOP" -> stopVpn()
            "SET_DNS" -> {
                val dns = intent.getStringExtra("DNS") ?: "1.1.1.1"
                currentDns = dns
                if (isRunning) {
                   // Restart to apply new route
                   stopVpn()
                   startVpn()
                }
            }
        }
        return START_NOT_STICKY
    }

    private fun startVpn() {
        if (isRunning) return
        
        Log.d(TAG, "Starting Nukky VPN Service with DNS $currentDns")
        
        try {
            val builder = Builder()
                .setSession("Nukky Firewall")
                .addAddress("10.0.0.2", 32)
                .addDnsServer(currentDns)
                .addRoute("0.0.0.0", 0) // Route all traffic

            // Per-app firewall setup (block listed apps)
            // Note: Since addDisallowedApplication excludes from VPN, if we want to BLOCK
            // we actually addAllowedApplication to ONLY route those, or we intercept and drop headers.
            // For now, setting up the basic virtual network interface.
            
            vpnInterface = builder.establish()
            
            if (vpnInterface != null) {
                isRunning = true
                Log.d(TAG, "VPN Interface established")
                
                // We'd start a separate thread here to read from vpnInterface?.fileDescriptor
                // and parse/forward IP packets if doing full inspection.
                // For simple DNS/per-app routing, Android's Builder does the heavy lifting
                // natively if we just define Allowed/Disallowed packages.
            } else {
                Log.e(TAG, "VPN Interface establish returned null")
            }
        } catch (e: Exception) {
            Log.e(TAG, "Failed to start VPN", e)
        }
    }

    private fun stopVpn() {
        Log.d(TAG, "Stopping Nukky VPN Service")
        try {
            vpnInterface?.close()
            vpnInterface = null
            isRunning = false
        } catch (e: Exception) {
            Log.e(TAG, "Error closing VPN interface", e)
        }
        stopSelf()
    }

    override fun onDestroy() {
        stopVpn()
        super.onDestroy()
    }
}
