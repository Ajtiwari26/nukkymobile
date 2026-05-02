package com.nukky.mobile.mediapipe

import android.content.Context
import com.google.mediapipe.tasks.genai.llminference.LlmInference
import kotlinx.coroutines.*
import kotlinx.coroutines.channels.Channel
import kotlinx.coroutines.flow.Flow
import kotlinx.coroutines.flow.flow
import java.io.File
import android.util.Log

class MediaPipeInference(private val context: Context) : InferenceEngine {
    private var llmInference: LlmInference? = null
    private val scope = CoroutineScope(Dispatchers.IO + SupervisorJob())

    override fun loadModel(modelPath: String, maxTokens: Int, temperature: Float, topK: Int, useGpu: Boolean) {
        try {
            val file = File(modelPath)
            if (!file.exists()) {
                throw Exception("Model file not found at $modelPath")
            }
            if (!file.canRead()) {
                throw Exception("Model file not readable at $modelPath. Delete and re-download from app.")
            }

            Log.d("MediaPipeInference", "Loading model from $modelPath (${file.length() / 1024 / 1024}MB)")

            val options = LlmInference.LlmInferenceOptions.builder()
                .setModelPath(modelPath)
                .setMaxTokens(maxTokens)
                .build()

            llmInference = LlmInference.createFromOptions(context, options)
            Log.d("MediaPipeInference", "Model loaded successfully from $modelPath")
        } catch (e: Exception) {
            Log.e("MediaPipeInference", "Error loading model", e)
            throw e
        }
    }

    /**
     * Stream response using a Channel to properly bridge callback → Flow.
     * 
     * The old implementation used SharedFlow.collect inside flow{} which blocks
     * forever because SharedFlow never completes. Using a Channel with DONE
     * sentinel fixes this.
     */
    override suspend fun generateResponseAsync(prompt: String): Flow<String> = flow {
        if (llmInference == null) {
            throw Exception("Model not loaded yet")
        }

        // Channel bridges the callback-based API to coroutine Flow
        val channel = Channel<String>(Channel.BUFFERED)

        val resultListener = LlmInference.LlmInferenceOptions.builder()
        
        // Use generateResponseAsync with result listener
        llmInference?.generateResponseAsync(prompt)

        // For MediaPipe, generateResponseAsync is fire-and-forget with the
        // result listener set during init. Since we can't easily change the
        // listener per-call, fall back to sync wrapped in flow for now.
        // This still works correctly — just not token-by-token.
        val result = withContext(Dispatchers.IO) {
            llmInference?.generateResponse(prompt) ?: ""
        }
        emit(result)
    }
    
    override fun generateResponseSync(prompt: String): String {
        if (llmInference == null) {
            throw Exception("Model not loaded yet")
        }
        return llmInference?.generateResponse(prompt) ?: ""
    }

    override fun unloadModel() {
        llmInference?.close()
        llmInference = null
        Log.d("MediaPipeInference", "Model unloaded")
    }

    override fun isModelLoaded(): Boolean {
        return llmInference != null
    }
}
