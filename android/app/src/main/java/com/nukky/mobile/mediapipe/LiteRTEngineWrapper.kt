package com.nukky.mobile.mediapipe

import android.content.Context
import android.util.Log
import com.google.ai.edge.litertlm.Backend
import com.google.ai.edge.litertlm.Conversation
import com.google.ai.edge.litertlm.ConversationConfig
import com.google.ai.edge.litertlm.Engine
import com.google.ai.edge.litertlm.EngineConfig
import com.google.ai.edge.litertlm.SamplerConfig
import kotlinx.coroutines.flow.Flow
import java.io.File

/**
 * Direct Kotlin wrapper for the LiteRT-LM SDK.
 *
 * Replaces the old Java-reflection-based wrapper with the official API:
 *   1. Engine(EngineConfig) → engine.initialize() → engine.createConversation()
 *   2. conversation.sendMessage(text)        → sync
 *   3. conversation.sendMessageAsync(text)   → Flow<Message> streaming
 *
 * This matches exactly how Google AI Edge Gallery runs Gemma 4.
 */
class LiteRTEngineWrapper(private val context: Context) {

    companion object {
        private const val TAG = "LiteRTEngine"
    }

    private var engine: Engine? = null
    private var conversation: Conversation? = null

    /**
     * Load and initialize the LiteRT-LM engine with the given model path.
     *
     * IMPORTANT: engine.initialize() is the critical step that actually loads
     * the model weights into memory. Without it, the engine handle is null.
     * This can take 5–10 seconds — always call from a background thread.
     */
    fun loadModel(
        modelPath: String,
        temperature: Float = 0.7f,
        topK: Int = 40,
        maxTokens: Int = 2048,
        useGpu: Boolean = true
    ) {
        val file = File(modelPath)
        if (!file.exists()) {
            throw Exception("Model file not found at $modelPath")
        }
        if (!file.canRead()) {
            throw Exception("Model file not readable: $modelPath. Delete and re-download.")
        }

        Log.d(TAG, "Model path: $modelPath (${file.length() / 1024 / 1024}MB)")

        // 1. Create cache directory for faster subsequent loads
        val cacheDir = File(context.cacheDir, "litert_cache").apply { mkdirs() }
        Log.d(TAG, "Cache dir: ${cacheDir.absolutePath}")

        // 2. Select the user-requested backend. GPU requires libOpenCL.so
        val backend = if (useGpu) {
            try {
                Log.d(TAG, "Attempting explicit GPU backend...")
                Backend.GPU()
            } catch (e: Exception) {
                Log.w(TAG, "GPU backend failed, but user requested it. Proceeding with CPU: ${e.message}")
                Backend.CPU()
            }
        } else {
            Log.d(TAG, "Using explicit CPU backend")
            Backend.CPU()
        }
        Log.d(TAG, "Selected backend: ${backend.javaClass.simpleName}")

        val engineConfig = EngineConfig(
            modelPath = modelPath,
            backend = backend,
            cacheDir = cacheDir.absolutePath
        )
        Log.d(TAG, "EngineConfig created. Initializing engine...")

        // 3. Create Engine and call initialize() — THE CRITICAL STEP
        //    Edge Gallery does exactly this. Without initialize(), nothing works.
        val eng = Engine(engineConfig)
        try {
            eng.initialize()
        } catch (e: Exception) {
            eng.close()
            Log.e(TAG, "Engine.initialize() failed", e)
            throw Exception("LiteRT-LM Engine init failed: ${e.message}", e)
        }
        engine = eng
        Log.d(TAG, "Engine initialized successfully")

        // 4. Create a Conversation with sampling parameters
        val convConfig = ConversationConfig(
            samplerConfig = SamplerConfig(
                topK = topK,
                topP = 0.95,
                temperature = temperature.toDouble()
            )
        )
        conversation = eng.createConversation(convConfig)
        Log.d(TAG, "Conversation created. LiteRT-LM is ready to serve.")
    }

    /**
     * Send a message and get a complete synchronous response.
     * Used by the NanoHTTPD server for non-streaming requests.
     */
    fun sendMessageSync(prompt: String): String {
        val conv = conversation
            ?: throw IllegalStateException("Engine not loaded. Call loadModel() first.")

        return try {
            val response = conv.sendMessage(prompt)
            response.toString()
        } catch (e: Exception) {
            Log.e(TAG, "sendMessage failed", e)
            throw Exception("LiteRT sendMessage failed: ${e.message}", e)
        }
    }

    /**
     * Send a message and stream the response as a Kotlin Flow.
     * Used by the NanoHTTPD server for SSE streaming requests.
     */
    fun sendMessageStream(prompt: String): Flow<String> {
        val conv = conversation
            ?: throw IllegalStateException("Engine not loaded. Call loadModel() first.")

        return kotlinx.coroutines.flow.flow {
            conv.sendMessageAsync(prompt).collect { message ->
                val text = message.toString()
                if (text.isNotEmpty()) {
                    emit(text)
                }
            }
        }
    }

    /**
     * Release all native resources — Engine and Conversation.
     */
    fun close() {
        try { conversation?.close() } catch (e: Exception) { Log.w(TAG, "Conv close error", e) }
        try { engine?.close() } catch (e: Exception) { Log.w(TAG, "Engine close error", e) }
        conversation = null
        engine = null
        Log.d(TAG, "LiteRT Engine closed, RAM freed")
    }

    val isLoaded: Boolean
        get() = engine != null && conversation != null
}
