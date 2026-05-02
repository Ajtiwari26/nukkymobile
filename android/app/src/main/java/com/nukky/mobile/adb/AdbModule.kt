package com.nukky.mobile.adb

import android.util.Log
import com.facebook.react.bridge.*
import io.github.muntashirakon.adb.AbsAdbConnectionManager
import kotlinx.coroutines.*

/**
 * AdbModule — Wireless Debugging ADB Client (React Native Bridge)
 *
 * Uses MuntashirAkon's libadb-android to pair with and connect to the
 * device's OWN ADB daemon over a TLS socket on localhost (127.0.0.1).
 *
 * Commands execute as UID 2000 (SHELL) — same privilege as `adb shell`
 * from a PC. This is NOT Runtime.exec() (which would run as the app's
 * unprivileged UID 10xxx and get Permission Denied).
 *
 * Setup Flow:
 *   1. startDiscovery() → mDNS scan for _adb-tls-pairing._tcp
 *   2. startPairing(code, port) → TLS handshake + RSA key exchange
 *   3. connect() / connectLocal() → Authenticated shell session
 *   4. execute(cmd) → openStream("shell:cmd") → results
 *
 * RSA keys persist in SharedPreferences for auto-reconnect.
 */
class AdbModule(private val reactContext: ReactApplicationContext) : ReactContextBaseJavaModule(reactContext) {
    private val scope = CoroutineScope(Dispatchers.IO + SupervisorJob())
    private var isConnected = false
    private var scanner: DnsPortScanner? = null

    override fun getName(): String = "NukkyAdb"

    @ReactMethod
    fun getStatus(promise: Promise) {
        val map = Arguments.createMap()
        map.putBoolean("connected", isConnected)
        val prefs = reactContext.getSharedPreferences("nukky_adb_keys", android.content.Context.MODE_PRIVATE)
        map.putBoolean("paired", prefs.getBoolean("has_paired", false))
        map.putBoolean("usb_bypass", prefs.getBoolean("has_usb_bypass", false))
        promise.resolve(map)
    }

    @ReactMethod
    fun startDiscovery(promise: Promise) {
        scanner?.stop()
        var resolved = false
        scanner = DnsPortScanner(reactContext) { port ->
            if (!resolved) {
                resolved = true
                scanner?.stop()
                val map = Arguments.createMap()
                map.putInt("port", port)
                promise.resolve(map)
            }
        }
        scanner?.start()
        
        // Timeout discovery after 15 seconds
        scope.launch {
            delay(15000)
            if (!resolved) {
                resolved = true
                scanner?.stop()
                promise.reject("DISCOVERY_FAILED", "Could not find Wireless Debugging pairing port. Ensure it is enabled.")
            }
        }
    }

    @ReactMethod
    fun stopDiscovery() {
        scanner?.stop()
        scanner = null
    }

    @ReactMethod
    fun startPairing(code: String, port: Int, promise: Promise) {
        scope.launch {
            try {
                val cm = NukkyAdbConnectionManager.getInstance(reactContext)
                // Wireless debugging always pairs over TLS on localhost
                // The device itself is localhost (127.0.0.1) but sometimes we need the local wlan0 IP
                // Let's rely on libadb's internal resolution or explicitly try localhost
                val success = cm.pair("127.0.0.1", port, code)
                if (success) {
                    val prefs = reactContext.getSharedPreferences("nukky_adb_keys", android.content.Context.MODE_PRIVATE)
                    prefs.edit().putBoolean("has_paired", true).apply()
                    promise.resolve(true)
                } else {
                    promise.reject("PAIRING_FAILED", "Pairing rejected by device.")
                }
            } catch (e: Exception) {
                promise.reject("PAIRING_ERROR", e.message, e)
            }
        }
    }

    @ReactMethod
    fun connect(promise: Promise) {
        scope.launch {
            try {
                val cm = NukkyAdbConnectionManager.getInstance(reactContext)
                // Use autoConnect to discover the _adb-tls-connect port and connect
                cm.autoConnect(reactContext, 10000)
                isConnected = true
                Log.i("NukkyAdb", "ADB Connected successfully.")
                promise.resolve(true)
            } catch (e: Exception) {
                isConnected = false
                promise.reject("CONNECTION_FAILED", e.message, e)
            }
        }
    }

    @ReactMethod
    fun connectLocal(port: Int, promise: Promise) {
        scope.launch {
            try {
                val cm = NukkyAdbConnectionManager.getInstance(reactContext)
                // Direct connect to localhost for adb tcpip bypass
                cm.connect("127.0.0.1", port)
                isConnected = true
                
                // Persist the choice so we reconnect automatically on restart
                val prefs = reactContext.getSharedPreferences("nukky_adb_keys", android.content.Context.MODE_PRIVATE)
                prefs.edit().putBoolean("has_usb_bypass", true).apply()
                
                Log.i("NukkyAdb", "ADB Connected to local tcpip successfully.")
                promise.resolve(true)
            } catch (e: Exception) {
                isConnected = false
                promise.reject("LOCAL_CONNECTION_FAILED", e.message, e)
            }
        }
    }

    @ReactMethod
    fun disconnect() {
        isConnected = false
        try {
            NukkyAdbConnectionManager.getInstance(reactContext).disconnect()
        } catch (e: Exception) {
            e.printStackTrace()
        }
    }

    @ReactMethod
    fun execute(command: String, timeoutMs: Int, promise: Promise) {
        scope.launch {
            // AUTO-RECONNECT: If not connected, try to resurrect from persisted keys
            if (!isConnected) {
                Log.i("NukkyAdb", "Not connected — attempting auto-reconnect...")
                val reconnected = attemptAutoReconnect()
                if (!reconnected) {
                    promise.reject("NOT_CONNECTED", "ADB is not connected and auto-reconnect failed. Open Nukky and wait for reconnection.")
                    return@launch
                }
                Log.i("NukkyAdb", "Auto-reconnect succeeded!")
            }

            var output = StringBuilder()
            try {
                Log.d("NukkyAdb", "Executing: $command")
                val cm = NukkyAdbConnectionManager.getInstance(reactContext)
                
                val stream = cm.openStream("shell:$command")
                
                val readJob = async(Dispatchers.IO) {
                    try {
                        val inputStream = stream.openInputStream()
                        val buffer = ByteArray(4096)
                        var bytesRead = inputStream.read(buffer)
                        while (bytesRead != -1) {
                            output.append(String(buffer, 0, bytesRead))
                            bytesRead = inputStream.read(buffer)
                        }
                    } catch (e: Exception) {
                        Log.e("NukkyAdb", "Ignored read error: " + e.message)
                    }
                }
                
                try {
                    withTimeout(timeoutMs.toLong()) {
                        readJob.await()
                    }
                } catch (e: TimeoutCancellationException) {
                    try { stream.close() } catch (ignored: Exception) {}
                    throw e
                }
                
                var finalOutput = output.toString().trim()
                if (finalOutput.length > 8192) {
                    finalOutput = finalOutput.substring(0, 8192) + "\n...[OUTPUT TRUNCATED BY ADB ENGINE]..."
                }

                val map = Arguments.createMap()
                map.putString("stdout", finalOutput)
                map.putString("stderr", "") 
                map.putInt("exitCode", 0)
                
                promise.resolve(map)
            } catch (e: TimeoutCancellationException) {
                Log.w("NukkyAdb", "Execution timed out", e)
                promise.reject("TIMEOUT", "Command timed out after $timeoutMs ms")
            } catch (e: java.lang.IllegalStateException) {
                // Connection was stale despite isConnected=true — try reconnect once
                Log.w("NukkyAdb", "Connection stale, attempting reconnect and retry...", e)
                isConnected = false
                val reconnected = attemptAutoReconnect()
                if (reconnected) {
                    // Retry the command once after reconnect
                    try {
                        val cm = NukkyAdbConnectionManager.getInstance(reactContext)
                        val retryStream = cm.openStream("shell:$command")
                        val retryOutput = StringBuilder()
                        val retryJob = async(Dispatchers.IO) {
                            try {
                                val inputStream = retryStream.openInputStream()
                                val buffer = ByteArray(4096)
                                var bytesRead = inputStream.read(buffer)
                                while (bytesRead != -1) {
                                    retryOutput.append(String(buffer, 0, bytesRead))
                                    bytesRead = inputStream.read(buffer)
                                }
                            } catch (ignored: Exception) {}
                        }
                        withTimeout(timeoutMs.toLong()) { retryJob.await() }
                        var finalOutput = retryOutput.toString().trim()
                        if (finalOutput.length > 8192) {
                            finalOutput = finalOutput.substring(0, 8192) + "\n...[TRUNC]"
                        }
                        val map = Arguments.createMap()
                        map.putString("stdout", finalOutput)
                        map.putString("stderr", "")
                        map.putInt("exitCode", 0)
                        promise.resolve(map)
                    } catch (retryEx: Exception) {
                        Log.e("NukkyAdb", "Retry after reconnect also failed", retryEx)
                        promise.reject("EXECUTION_ERROR", "Reconnect succeeded but command failed: ${retryEx.message}", retryEx)
                    }
                } else {
                    promise.reject("CONNECTION_LOST", "ADB connection lost and auto-reconnect failed: ${e.message}", e)
                }
            } catch (e: java.io.IOException) {
                val finalOutput = output.toString().trim()
                val map = Arguments.createMap()
                map.putString("stdout", if (finalOutput.length > 8192) finalOutput.substring(0, 8192) + "\n...[TRUNC]" else finalOutput)
                map.putString("stderr", "")
                map.putInt("exitCode", 0)
                promise.resolve(map)
            } catch (e: Exception) {
                Log.e("NukkyAdb", "Execution Exception: ", e)
                promise.reject("EXECUTION_ERROR", e.message, e)
            }
        }
    }

    /**
     * Attempt to auto-reconnect using persisted pairing keys.
     * Tries USB bypass (port 5555) first, then wireless autoConnect.
     * Returns true if reconnection succeeded.
     */
    private suspend fun attemptAutoReconnect(): Boolean {
        val prefs = reactContext.getSharedPreferences("nukky_adb_keys", android.content.Context.MODE_PRIVATE)
        val cm = NukkyAdbConnectionManager.getInstance(reactContext)

        // Try 1: USB bypass (fastest — direct localhost:5555)
        if (prefs.getBoolean("has_usb_bypass", false)) {
            try {
                cm.connect("127.0.0.1", 5555)
                isConnected = true
                Log.i("NukkyAdb", "Auto-reconnect via USB bypass succeeded")
                return true
            } catch (e: Exception) {
                Log.w("NukkyAdb", "USB bypass reconnect failed: ${e.message}")
            }
        }

        // Try 2: Wireless debugging autoConnect (uses mDNS to find port)
        if (prefs.getBoolean("has_paired", false)) {
            try {
                cm.autoConnect(reactContext, 10000)
                isConnected = true
                Log.i("NukkyAdb", "Auto-reconnect via wireless debugging succeeded")
                return true
            } catch (e: Exception) {
                Log.w("NukkyAdb", "Wireless reconnect failed: ${e.message}")
            }
        }

        return false
    }
}
