package com.nukky.mobile.websocket

import android.os.Handler
import android.os.Looper
import okhttp3.*
import org.json.JSONObject
import java.util.concurrent.ConcurrentLinkedQueue
import java.util.concurrent.TimeUnit
import java.util.concurrent.atomic.AtomicBoolean
import java.util.concurrent.atomic.AtomicReference

class A2AWebSocketClient {
    companion object {
        private const val TAG = "NukkyA2A"
        private const val RECONNECT_DELAY_MS = 5_000L
        private const val MAX_RECONNECT_ATTEMPTS = 10
    }

    enum class ConnectionState { DISCONNECTED, CONNECTING, CONNECTED, RECONNECTING }

    private val client = OkHttpClient.Builder().connectTimeout(10, TimeUnit.SECONDS)
        .readTimeout(0, TimeUnit.MILLISECONDS).writeTimeout(10, TimeUnit.SECONDS)
        .pingInterval(30, TimeUnit.SECONDS).build()

    private var webSocket: WebSocket? = null
    private var serverUrl: String? = null
    private val state = AtomicReference(ConnectionState.DISCONNECTED)
    private val isIntentionalClose = AtomicBoolean(false)
    private var reconnectAttempts = 0
    private val mainHandler = Handler(Looper.getMainLooper())
    private val pendingMessages = ConcurrentLinkedQueue<String>()

    var onMessageReceived: ((type: String, payload: JSONObject) -> Unit)? = null
    var onConnectionStateChanged: ((ConnectionState) -> Unit)? = null
    var onError: ((String) -> Unit)? = null

    fun connect(url: String) {
        if (state.get() == ConnectionState.CONNECTED || state.get() == ConnectionState.CONNECTING) return
        serverUrl = url; isIntentionalClose.set(false); reconnectAttempts = 0; performConnect(url)
    }

    fun disconnect() { isIntentionalClose.set(true); webSocket?.close(1000, "Disconnecting"); webSocket = null; updateState(ConnectionState.DISCONNECTED) }
    fun getConnectionState(): ConnectionState = state.get()

    private fun performConnect(url: String) {
        updateState(ConnectionState.CONNECTING)
        webSocket = client.newWebSocket(Request.Builder().url(url).build(), object : WebSocketListener() {
            override fun onOpen(ws: WebSocket, response: Response) { reconnectAttempts = 0; updateState(ConnectionState.CONNECTED); flushPending() }
            override fun onMessage(ws: WebSocket, text: String) { handleMessage(text) }
            override fun onClosing(ws: WebSocket, code: Int, reason: String) { ws.close(code, reason) }
            override fun onClosed(ws: WebSocket, code: Int, reason: String) { handleDisconnect() }
            override fun onFailure(ws: WebSocket, t: Throwable, response: Response?) { onError?.invoke(t.message ?: "Unknown"); handleDisconnect() }
        })
    }

    fun sendTaskSheet(taskSheet: JSONObject): Boolean {
        val msg = JSONObject().apply { put("type", "TASK_SHEET"); put("payload", taskSheet); put("timestamp", System.currentTimeMillis()) }
        return sendMessage(msg.toString())
    }

    fun sendMessage(message: String): Boolean {
        if (state.get() == ConnectionState.CONNECTED) return webSocket?.send(message) ?: false.also { pendingMessages.add(message) }
        pendingMessages.add(message); return false
    }

    private fun handleMessage(raw: String) {
        try {
            val json = JSONObject(raw); val type = json.optString("type", "UNKNOWN"); val payload = json.optJSONObject("payload") ?: JSONObject()
            if (type != "PONG") mainHandler.post { onMessageReceived?.invoke(type, payload) }
        } catch (_: Exception) {}
    }

    private fun flushPending() { while (pendingMessages.isNotEmpty()) { webSocket?.send(pendingMessages.poll() ?: break) } }

    private fun handleDisconnect() {
        if (isIntentionalClose.get()) { updateState(ConnectionState.DISCONNECTED); return }
        val url = serverUrl ?: return
        if (reconnectAttempts >= MAX_RECONNECT_ATTEMPTS) { updateState(ConnectionState.DISCONNECTED); onError?.invoke("Max reconnects reached."); return }
        updateState(ConnectionState.RECONNECTING); reconnectAttempts++
        val delay = minOf(RECONNECT_DELAY_MS * (1L shl (reconnectAttempts - 1)), 60_000L)
        mainHandler.postDelayed({ if (!isIntentionalClose.get()) performConnect(url) }, delay)
    }

    private fun updateState(newState: ConnectionState) {
        val old = state.getAndSet(newState)
        if (old != newState) mainHandler.post { onConnectionStateChanged?.invoke(newState) }
    }
}
