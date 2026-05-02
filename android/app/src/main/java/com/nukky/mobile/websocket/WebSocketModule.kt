package com.nukky.mobile.websocket

import com.facebook.react.bridge.*
import com.facebook.react.module.annotations.ReactModule
import com.facebook.react.modules.core.DeviceEventManagerModule
import org.json.JSONObject

@ReactModule(name = WebSocketModule.NAME)
class WebSocketModule(private val reactContext: ReactApplicationContext) :
    ReactContextBaseJavaModule(reactContext) {

    companion object {
        const val NAME = "NukkyWebSocket"
        const val EVENT_MESSAGE = "NukkyWS_onMessage"
        const val EVENT_STATE_CHANGE = "NukkyWS_onStateChange"
        const val EVENT_ERROR = "NukkyWS_onError"
    }

    override fun getName(): String = NAME
    private val wsClient = A2AWebSocketClient()

    init {
        wsClient.onMessageReceived = { type, payload ->
            emitEvent(EVENT_MESSAGE, Arguments.createMap().apply { putString("type", type); putString("payload", payload.toString()) })
        }
        wsClient.onConnectionStateChanged = { state ->
            val name = when (state) {
                A2AWebSocketClient.ConnectionState.CONNECTED -> "connected"
                A2AWebSocketClient.ConnectionState.CONNECTING -> "connecting"
                A2AWebSocketClient.ConnectionState.RECONNECTING -> "reconnecting"
                A2AWebSocketClient.ConnectionState.DISCONNECTED -> "disconnected"
            }
            emitEvent(EVENT_STATE_CHANGE, Arguments.createMap().apply { putString("state", name) })
        }
        wsClient.onError = { msg -> emitEvent(EVENT_ERROR, Arguments.createMap().apply { putString("error", msg) }) }
    }

    override fun onCatalystInstanceDestroy() { wsClient.disconnect(); super.onCatalystInstanceDestroy() }

    @ReactMethod fun connect(url: String, promise: Promise) { try { wsClient.connect(url); promise.resolve(true) } catch (e: Exception) { promise.reject("WS_ERROR", e.message, e) } }
    @ReactMethod fun disconnect(promise: Promise) { try { wsClient.disconnect(); promise.resolve(true) } catch (e: Exception) { promise.reject("WS_ERROR", e.message, e) } }

    @ReactMethod fun getConnectionState(promise: Promise) {
        promise.resolve(when (wsClient.getConnectionState()) {
            A2AWebSocketClient.ConnectionState.CONNECTED -> "connected"
            A2AWebSocketClient.ConnectionState.CONNECTING -> "connecting"
            A2AWebSocketClient.ConnectionState.RECONNECTING -> "reconnecting"
            A2AWebSocketClient.ConnectionState.DISCONNECTED -> "disconnected"
        })
    }

    @ReactMethod fun sendTaskSheet(jsonString: String, promise: Promise) {
        try { promise.resolve(wsClient.sendTaskSheet(JSONObject(jsonString))) } catch (e: Exception) { promise.reject("WS_SEND_ERROR", e.message, e) }
    }

    @ReactMethod fun sendMessage(message: String, promise: Promise) {
        try { promise.resolve(wsClient.sendMessage(message)) } catch (e: Exception) { promise.reject("WS_SEND_ERROR", e.message, e) }
    }

    // Required for React Native NativeEventEmitter
    @ReactMethod
    fun addListener(eventName: String) {
        // Keep: Required for RN built in Event Emitter Calls.
    }

    @ReactMethod
    fun removeListeners(count: Int) {
        // Keep: Required for RN built in Event Emitter Calls.
    }

    private fun emitEvent(name: String, params: WritableMap) {
        try { reactContext.getJSModule(DeviceEventManagerModule.RCTDeviceEventEmitter::class.java).emit(name, params) } catch (_: Exception) {}
    }
}
