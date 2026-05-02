package com.nukky.mobile.voice

import android.service.voice.VoiceInteractionService

class NukkyVoiceInteractionService : VoiceInteractionService() {
    override fun onReady() {
        super.onReady()
        android.util.Log.i("NukkyVoice", "VoiceInteractionService ready. Nukky is the system assistant.")
    }
}
