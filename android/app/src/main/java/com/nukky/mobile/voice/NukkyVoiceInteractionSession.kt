package com.nukky.mobile.voice

import android.content.Context
import android.content.Intent
import android.os.Bundle
import android.service.voice.VoiceInteractionSession

class NukkyVoiceInteractionSession(context: Context) : VoiceInteractionSession(context) {
    override fun onCreate() {
        super.onCreate()
    }

    override fun onShow(args: Bundle?, showFlags: Int) {
        super.onShow(args, showFlags)
        android.util.Log.i("NukkyVoice", "Assistant session shown. Triggering Nukky voice UI.")
        
        // Trigger Nukky voice via broadcast
        val intent = Intent("com.nukky.action.VOICE_TRIGGER")
        intent.setPackage(context.packageName)
        context.sendBroadcast(intent)
        
        // We can close the assistant layer immediately since we handle the UI in the main app
        finish()
    }
}
