package com.nukky.mobile.adb

import android.content.Context
import android.os.Build
import android.util.Base64
import io.github.muntashirakon.adb.AbsAdbConnectionManager
import android.sun.security.x509.*
import java.io.ByteArrayInputStream
import java.security.*
import java.security.cert.Certificate
import java.security.cert.CertificateFactory
import java.security.spec.PKCS8EncodedKeySpec
import java.util.*

class NukkyAdbConnectionManager private constructor(context: Context) : AbsAdbConnectionManager() {

    private lateinit var mPrivateKey: PrivateKey
    private lateinit var mCertificate: Certificate

    init {
        api = Build.VERSION.SDK_INT
        loadOrGenerateKeys(context)
    }

    companion object {
        @Volatile
        private var INSTANCE: NukkyAdbConnectionManager? = null

        fun getInstance(context: Context): NukkyAdbConnectionManager {
            return INSTANCE ?: synchronized(this) {
                INSTANCE ?: NukkyAdbConnectionManager(context.applicationContext).also { INSTANCE = it }
            }
        }
    }

    private fun loadOrGenerateKeys(context: Context) {
        val prefs = context.getSharedPreferences("nukky_adb_keys", Context.MODE_PRIVATE)
        val privKeyB64 = prefs.getString("private_key", null)
        val certB64 = prefs.getString("certificate", null)
        
        if (privKeyB64 != null && certB64 != null) {
            try {
                val privKeyBytes = Base64.decode(privKeyB64, Base64.DEFAULT)
                val keySpec = PKCS8EncodedKeySpec(privKeyBytes)
                val kf = KeyFactory.getInstance("RSA")
                mPrivateKey = kf.generatePrivate(keySpec)
                
                val certBytes = Base64.decode(certB64, Base64.DEFAULT)
                val certFactory = CertificateFactory.getInstance("X.509")
                mCertificate = certFactory.generateCertificate(ByteArrayInputStream(certBytes))
                return
            } catch (e: Exception) {
                e.printStackTrace()
                // Fallback to regenerate keys if loading fails
            }
        }

        // Generate new key
        val keySize = 2048
        val keyPairGenerator = KeyPairGenerator.getInstance("RSA")
        keyPairGenerator.initialize(keySize, SecureRandom.getInstance("SHA1PRNG"))
        val keyPair = keyPairGenerator.generateKeyPair()
        val publicKey = keyPair.public
        mPrivateKey = keyPair.private
        
        val subject = "CN=NukkyMobile"
        val algorithmName = "SHA512withRSA"
        val expiryDate = System.currentTimeMillis() + 86400000L * 3650L // 10 years
        
        val certificateExtensions = CertificateExtensions()
        certificateExtensions.set("SubjectKeyIdentifier", SubjectKeyIdentifierExtension(KeyIdentifier(publicKey).identifier))
        val x500Name = X500Name(subject)
        val notBefore = Date()
        val notAfter = Date(expiryDate)
        certificateExtensions.set("PrivateKeyUsage", PrivateKeyUsageExtension(notBefore, notAfter))
        val certificateValidity = CertificateValidity(notBefore, notAfter)
        
        val x509CertInfo = X509CertInfo()
        x509CertInfo.set("version", CertificateVersion(2))
        x509CertInfo.set("serialNumber", CertificateSerialNumber(Random().nextInt() and Int.MAX_VALUE))
        x509CertInfo.set("algorithmID", CertificateAlgorithmId(AlgorithmId.get(algorithmName)))
        x509CertInfo.set("subject", CertificateSubjectName(x500Name))
        x509CertInfo.set("key", CertificateX509Key(publicKey))
        x509CertInfo.set("validity", certificateValidity)
        x509CertInfo.set("issuer", CertificateIssuerName(x500Name))
        x509CertInfo.set("extensions", certificateExtensions)
        
        val x509CertImpl = X509CertImpl(x509CertInfo)
        x509CertImpl.sign(mPrivateKey, algorithmName)
        mCertificate = x509CertImpl
        
        prefs.edit()
            .putString("private_key", Base64.encodeToString(mPrivateKey.encoded, Base64.DEFAULT))
            .putString("certificate", Base64.encodeToString(mCertificate.encoded, Base64.DEFAULT))
            .apply()
    }

    override fun getPrivateKey(): PrivateKey = mPrivateKey
    override fun getCertificate(): Certificate = mCertificate
    override fun getDeviceName(): String = "NukkyMobile"
    
    fun isPaired(): Boolean {
        val prefs = AbsAdbConnectionManager::class.java.getDeclaredField("context").let { field ->
            // Hack to get context or just use getSharedPreferences from context
            false 
        }
        return false // We will fix this properly below
    }
}
