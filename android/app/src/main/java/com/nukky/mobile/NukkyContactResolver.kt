package com.nukky.mobile

import android.annotation.SuppressLint
import android.provider.ContactsContract
import com.facebook.react.bridge.Promise
import com.facebook.react.bridge.ReactApplicationContext
import com.facebook.react.bridge.ReactContextBaseJavaModule
import com.facebook.react.bridge.ReactMethod

class NukkyContactResolver(reactContext: ReactApplicationContext) : ReactContextBaseJavaModule(reactContext) {

    override fun getName(): String {
        return "NukkyContactResolver"
    }

    @SuppressLint("Range")
    @ReactMethod
    fun resolveContact(name: String, promise: Promise) {
        val contentResolver = reactApplicationContext.contentResolver
        val uri = ContactsContract.CommonDataKinds.Phone.CONTENT_URI
        val projection = arrayOf(ContactsContract.CommonDataKinds.Phone.NUMBER)
        val selection = "${ContactsContract.CommonDataKinds.Phone.DISPLAY_NAME} LIKE ?"
        
        // Android SQLite LIKE is case-insensitive by default
        val selectionArgs = arrayOf("%$name%")
        
        // Query ordered by LAST_TIME_CONTACTED to get the most relevant contact if there are multiple matches
        try {
            val cursor = contentResolver.query(
                uri, 
                projection, 
                selection, 
                selectionArgs, 
                "${ContactsContract.CommonDataKinds.Phone.LAST_TIME_CONTACTED} DESC"
            )
            
            if (cursor != null && cursor.moveToFirst()) {
                val number = cursor.getString(cursor.getColumnIndex(ContactsContract.CommonDataKinds.Phone.NUMBER))
                cursor.close()
                promise.resolve(number)
            } else {
                cursor?.close()
                promise.resolve(null)
            }
        } catch (e: Exception) {
            promise.reject("CONTACT_RESOLUTION_ERROR", e.message, e)
        }
    }
}
