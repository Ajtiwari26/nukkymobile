package com.nukky.mobile.mediapipe

import android.content.Context
import android.util.Log
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.flow.Flow
import kotlinx.coroutines.flow.flow
import kotlinx.coroutines.flow.flowOn

/**
 * LiteRT-LM inference engine for .litertlm models (Gemma 4 etc.).
 *
 * Uses the official LiteRT-LM Kotlin API via [LiteRTEngineWrapper].
 * Model loading runs on Dispatchers.IO to avoid blocking the UI thread.
 */
class LiteRTInference(private val context: Context) : InferenceEngine {
    private val wrapper = LiteRTEngineWrapper(context)

    override fun loadModel(modelPath: String, maxTokens: Int, temperature: Float, topK: Int, useGpu: Boolean) {
        try {
            // loadModel internally calls engine.initialize() which takes 5-10 seconds.
            // The caller (ServerLifecycleService) should ensure this runs off-main-thread.
            wrapper.loadModel(
                modelPath = modelPath,
                temperature = temperature,
                topK = topK,
                maxTokens = maxTokens,
                useGpu = useGpu
            )
            Log.d("LiteRTInference", "Model loaded via LiteRT-LM SDK: $modelPath")
        } catch (e: Exception) {
            Log.e("LiteRTInference", "Error loading LiteRT model", e)
            throw e
        }
    }

    override fun generateResponseSync(prompt: String): String {
        if (!wrapper.isLoaded) {
            throw Exception("LiteRT Engine not loaded yet")
        }
        return wrapper.sendMessageSync(prompt)
    }

    override suspend fun generateResponseAsync(prompt: String): Flow<String> {
        if (!wrapper.isLoaded) {
            throw Exception("LiteRT Engine not loaded yet")
        }
        // Wrap streaming in a safe flow that handles mid-stream failures.
        // If streaming dies partway through, we do NOT re-run sendMessageSync
        // from scratch — that would cause a 20+ second freeze as the engine
        // re-processes the entire prompt. Instead, we emit an error marker
        // so the UI/server layer knows something went wrong.
        return flow {
            try {
                wrapper.sendMessageStream(prompt)
                    .flowOn(Dispatchers.IO)
                    .collect { chunk -> emit(chunk) }
            } catch (e: Exception) {
                Log.e("LiteRTInference", "Streaming failed mid-generation", e)
                emit("\n\n[⚠️ Generation interrupted: ${e.message}]")
            }
        }
    }

    override fun unloadModel() {
        wrapper.close()
        Log.d("LiteRTInference", "LiteRT Engine unloaded")
    }

    override fun isModelLoaded(): Boolean {
        return wrapper.isLoaded
    }
}
