package com.nukky.mobile.adb

import android.content.Context
import android.net.nsd.NsdManager
import android.net.nsd.NsdServiceInfo
import android.util.Log

class DnsPortScanner(private val context: Context, private val onPortFound: (Int) -> Unit) {
    private val nsdManager = context.getSystemService(Context.NSD_SERVICE) as NsdManager
    private var isDiscovering = false
    private var isResolving = false

    private val resolveListener = object : NsdManager.ResolveListener {
        override fun onResolveFailed(serviceInfo: NsdServiceInfo, errorCode: Int) {
            Log.e("NukkyDns", "Resolve failed: code $errorCode")
            isResolving = false
        }

        override fun onServiceResolved(serviceInfo: NsdServiceInfo) {
            Log.i("NukkyDns", "Resolved pairing service on port ${serviceInfo.port}")
            isResolving = false
            onPortFound(serviceInfo.port)
        }
    }

    private val discoveryListener = object : NsdManager.DiscoveryListener {
        override fun onDiscoveryStarted(regType: String) {
            Log.d("NukkyDns", "Discovery started for $regType")
            isDiscovering = true
        }

        override fun onServiceFound(service: NsdServiceInfo) {
            Log.i("NukkyDns", "Service found: ${service.serviceName}")
            if (!isResolving) {
                isResolving = true
                try {
                    nsdManager.resolveService(service, resolveListener)
                } catch (e: Exception) {
                    isResolving = false
                }
            }
        }

        override fun onServiceLost(service: NsdServiceInfo) {
            Log.e("NukkyDns", "Service lost: $service")
        }

        override fun onDiscoveryStopped(serviceType: String) {
            Log.i("NukkyDns", "Discovery stopped: $serviceType")
            isDiscovering = false
        }

        override fun onStartDiscoveryFailed(serviceType: String, errorCode: Int) {
            Log.e("NukkyDns", "Discovery failed code: $errorCode")
            nsdManager.stopServiceDiscovery(this)
            isDiscovering = false
        }

        override fun onStopDiscoveryFailed(serviceType: String, errorCode: Int) {
            nsdManager.stopServiceDiscovery(this)
            isDiscovering = false
        }
    }

    fun start() {
        if (!isDiscovering) {
            try {
                nsdManager.discoverServices("_adb-tls-pairing._tcp", NsdManager.PROTOCOL_DNS_SD, discoveryListener)
            } catch (e: Exception) {
                e.printStackTrace()
            }
        }
    }

    fun stop() {
        if (isDiscovering) {
            try {
                nsdManager.stopServiceDiscovery(discoveryListener)
            } catch (e: Exception) {
                e.printStackTrace()
            }
        }
    }
}
