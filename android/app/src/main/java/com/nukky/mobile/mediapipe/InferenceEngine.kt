package com.nukky.mobile.mediapipe

import kotlinx.coroutines.flow.Flow

interface InferenceEngine {
    fun loadModel(modelPath: String, maxTokens: Int, temperature: Float, topK: Int, useGpu: Boolean)
    fun generateResponseSync(prompt: String): String
    suspend fun generateResponseAsync(prompt: String): Flow<String>
    fun unloadModel()
    fun isModelLoaded(): Boolean
}
