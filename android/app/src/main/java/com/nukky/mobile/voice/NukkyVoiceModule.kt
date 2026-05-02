package com.nukky.mobile.voice

import android.content.BroadcastReceiver
import android.content.Context
import android.content.Intent
import android.content.IntentFilter
import android.os.Build
import android.os.Bundle
import android.speech.RecognitionListener
import android.speech.RecognizerIntent
import android.speech.SpeechRecognizer
import com.facebook.react.bridge.Arguments
import com.facebook.react.bridge.ReactApplicationContext
import com.facebook.react.bridge.ReactContextBaseJavaModule
import com.facebook.react.bridge.ReactMethod
import com.facebook.react.modules.core.DeviceEventManagerModule
import java.util.*

class NukkyVoiceModule(reactContext: ReactApplicationContext) : ReactContextBaseJavaModule(reactContext) {

    private var speechRecognizer: SpeechRecognizer? = null
    private val mainHandler = android.os.Handler(android.os.Looper.getMainLooper())

    private val receiver = object : BroadcastReceiver() {
        override fun onReceive(context: Context?, intent: Intent?) {
            if (intent?.action == "com.nukky.action.VOICE_TRIGGER") {
                sendEvent("onVoiceTrigger", null)
            }
        }
    }

    override fun getName(): String = "NukkyVoiceModule"

    override fun initialize() {
        super.initialize()
        val filter = IntentFilter("com.nukky.action.VOICE_TRIGGER")
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.TIRAMISU) {
            reactApplicationContext.registerReceiver(receiver, filter, Context.RECEIVER_EXPORTED)
        } else {
            reactApplicationContext.registerReceiver(receiver, filter)
        }

        mainHandler.post {
            speechRecognizer = SpeechRecognizer.createSpeechRecognizer(reactApplicationContext)
            speechRecognizer?.setRecognitionListener(object : RecognitionListener {
                override fun onReadyForSpeech(params: Bundle?) { sendEvent("onSpeechStart", null) }
                override fun onBeginningOfSpeech() {}
                override fun onRmsChanged(rmsdB: Float) {
                    val map = Arguments.createMap()
                    map.putDouble("value", rmsdB.toDouble())
                    sendEvent("onRmsChanged", map)
                }
                override fun onBufferReceived(buffer: ByteArray?) {}
                override fun onEndOfSpeech() { sendEvent("onSpeechEnd", null) }
                override fun onError(error: Int) {
                    val map = Arguments.createMap()
                    map.putInt("code", error)
                    sendEvent("onSpeechError", map)
                }
                override fun onResults(results: Bundle?) {
                    val matches = results?.getStringArrayList(SpeechRecognizer.RESULTS_RECOGNITION)
                    if (!matches.isNullOrEmpty()) {
                        val map = Arguments.createMap()
                        map.putString("text", matches[0])
                        sendEvent("onFinalResults", map)
                    }
                }
                override fun onPartialResults(partialResults: Bundle?) {
                    val matches = partialResults?.getStringArrayList(SpeechRecognizer.RESULTS_RECOGNITION)
                    if (!matches.isNullOrEmpty()) {
                        val map = Arguments.createMap()
                        map.putString("text", matches[0])
                        sendEvent("onPartialResults", map)
                    }
                }
                override fun onEvent(eventType: Int, params: Bundle?) {}
            })
        }
    }

    private var mediaPlayer: android.media.MediaPlayer? = null

    @ReactMethod
    fun playAudio(path: String) {
        try {
            mediaPlayer?.release()
            mediaPlayer = android.media.MediaPlayer().apply {
                setDataSource(path)
                prepare()
                start()
                setOnCompletionListener {
                    it.release()
                    mediaPlayer = null
                }
            }
        } catch (e: Exception) {
            e.printStackTrace()
        }
    }

    @ReactMethod
    fun stopAudio() {
        mediaPlayer?.stop()
        mediaPlayer?.release()
        mediaPlayer = null
    }

    @ReactMethod
    fun startListening() {
        mainHandler.post {
            val intent = Intent(RecognizerIntent.ACTION_RECOGNIZE_SPEECH)
            intent.putExtra(RecognizerIntent.EXTRA_LANGUAGE_MODEL, RecognizerIntent.LANGUAGE_MODEL_FREE_FORM)
            intent.putExtra(RecognizerIntent.EXTRA_LANGUAGE, Locale.getDefault())
            intent.putExtra(RecognizerIntent.EXTRA_PARTIAL_RESULTS, true)
            intent.putExtra(RecognizerIntent.EXTRA_MAX_RESULTS, 1)
            // Fix "n******" censorship
            intent.putExtra("android.speech.extra.PROFANITY_FILTER", false)
            speechRecognizer?.startListening(intent)
        }
    }

    @ReactMethod
    fun getSystemTime(promise: com.facebook.react.bridge.Promise) {
        try {
            val sdf = java.text.SimpleDateFormat("HH:mm:ss", java.util.Locale.getDefault())
            val currentTime = sdf.format(java.util.Date())
            promise.resolve(currentTime)
        } catch (e: Exception) {
            promise.reject("TIME_ERROR", e.message)
        }
    }

    @ReactMethod
    fun stopListening() {
        mainHandler.post {
            speechRecognizer?.stopListening()
        }
    }

    @ReactMethod
    fun cancelListening() {
        mainHandler.post {
            speechRecognizer?.cancel()
        }
    }

    override fun onCatalystInstanceDestroy() {
        super.onCatalystInstanceDestroy()
        mainHandler.post {
            speechRecognizer?.destroy()
        }
        try {
            reactApplicationContext.unregisterReceiver(receiver)
        } catch (e: Exception) {
            // Already unregistered or fail
        }
    }

    private fun sendEvent(eventName: String, params: Any?) {
        reactApplicationContext
            .getJSModule(DeviceEventManagerModule.RCTDeviceEventEmitter::class.java)
            .emit(eventName, params)
    }

    @ReactMethod
    fun addListener(eventName: String) {
        // Keep RN 0.65+ compatibility
    }

    @ReactMethod
    fun removeListeners(count: Int) {
        // Keep RN 0.65+ compatibility
    }
}
