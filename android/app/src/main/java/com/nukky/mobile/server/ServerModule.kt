package com.nukky.mobile.server

import android.content.ComponentName
import android.content.Context
import android.content.Intent
import android.content.ServiceConnection
import android.os.IBinder
import com.facebook.react.bridge.Promise
import com.facebook.react.bridge.ReactApplicationContext
import com.facebook.react.bridge.ReactContextBaseJavaModule
import com.facebook.react.bridge.ReactMethod
import com.nukky.mobile.mediapipe.InferenceEngine
import com.nukky.mobile.mediapipe.MediaPipeInference
import com.nukky.mobile.mediapipe.LiteRTInference

class ServerModule(private val reactContext: ReactApplicationContext) : ReactContextBaseJavaModule(reactContext) {

    private var serverService: ServerLifecycleService? = null
    private var isBound = false
    private var initPromise: Promise? = null

    // Dual-engine: MediaPipe for .task models, LiteRT-LM for .litertlm models
    private val mediaPipeEngine = MediaPipeInference(reactContext)
    private val liteRTEngine = LiteRTInference(reactContext)
    private var activeEngine: InferenceEngine? = null
    private val connection = object : ServiceConnection {
        override fun onServiceConnected(className: ComponentName, service: IBinder) {
            val binder = service as ServerLifecycleService.LocalBinder
            serverService = binder.getService()
            isBound = true
            initPromise?.resolve("Service bound and initialized")
            initPromise = null
        }

        override fun onServiceDisconnected(arg0: ComponentName) {
            isBound = false
            serverService = null
        }
    }

    override fun getName(): String {
        return "NukkyLocalServer"
    }

    @ReactMethod
    fun initializeService(promise: Promise) {
        if (isBound) {
            promise.resolve("Service already bound")
            return
        }
        initPromise = promise
        val intent = Intent(reactContext, ServerLifecycleService::class.java)
        reactContext.startService(intent)
        reactContext.bindService(intent, connection, Context.BIND_AUTO_CREATE)
    }

    @ReactMethod
    fun startServer(port: Int, modelPath: String, maxTokens: Int, temp: Float, runtime: String, useGpu: Boolean, serverMode: String, promise: Promise) {
        if (!isBound || serverService == null) {
            promise.reject("SERVER_ERROR", "ServerLifecycleService is not bound. Call initializeService first.")
            return
        }
        try {
            // Select the correct engine based on runtime tag from React Native
            activeEngine = if (runtime == "litert") liteRTEngine else mediaPipeEngine
            serverService?.startModel(activeEngine!!, port, modelPath, maxTokens, temp, useGpu, serverMode, promise)
        } catch (e: Exception) {
            promise.reject("START_ERROR", "Failed to start server: ${e.message}")
        }
    }

    @ReactMethod
    fun stopServer(promise: Promise) {
        if (!isBound || serverService == null) {
            promise.reject("SERVER_ERROR", "ServerLifecycleService is not bound.")
            return
        }
        try {
            serverService?.stopModel()
            activeEngine = null
            promise.resolve("Server stopped and RAM cleared.")
        } catch (e: Exception) {
            promise.reject("STOP_ERROR", "Failed to stop server: ${e.message}")
        }
    }

    @ReactMethod
    fun getServerStatus(promise: Promise) {
        if (!isBound || serverService == null) {
            promise.resolve(false)
        } else {
            promise.resolve(serverService?.isServerActive ?: false)
        }
    }
}
