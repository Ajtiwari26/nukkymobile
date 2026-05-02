package com.nukky.mobile.blueprint

import android.content.Intent
import android.content.pm.PackageManager
import com.facebook.react.bridge.*
import com.facebook.react.module.annotations.ReactModule
import kotlinx.coroutines.*
import net.dongliu.apk.parser.ApkFile
import org.xmlpull.v1.XmlPullParser
import org.xmlpull.v1.XmlPullParserFactory
import java.io.File
import java.io.StringReader
import java.util.zip.ZipFile

@ReactModule(name = BlueprintModule.NAME)
class BlueprintModule(private val reactContext: ReactApplicationContext) :
    ReactContextBaseJavaModule(reactContext) {

    companion object {
        const val NAME = "NukkyBlueprint"
        private const val ANDROID_NS = "http://schemas.android.com/apk/res/android"

        // Framework signature files
        private val FLUTTER_SIGNATURES = listOf("libflutter.so", "flutter_assets/")
        private val RN_SIGNATURES = listOf("assets/index.android.bundle", "libreactnativejni.so", "libreactnative")
        private val UNITY_SIGNATURES = listOf("libunity.so", "Managed/Assembly-CSharp")
        private val WEBVIEW_SIGNATURES = listOf("assets/www/index.html", "assets/public/index.html")

        // Interactive widget types to extract from layouts
        private val INTERACTIVE_TYPES = listOf(
            "Button", "TextView", "EditText", "ImageView", "ImageButton",
            "Switch", "CheckBox", "RadioButton", "FloatingActionButton",
            "MaterialButton", "AppCompatButton", "AppCompatEditText"
        )
    }

    override fun getName(): String = NAME

    /**
     * Lists all file paths inside an APK using standard Java ZipFile.
     */
    private fun listApkEntries(apkPath: String): List<String> {
        val paths = mutableListOf<String>()
        try {
            ZipFile(apkPath).use { zip ->
                val entries = zip.entries()
                while (entries.hasMoreElements()) {
                    paths.add(entries.nextElement().name)
                }
            }
        } catch (_: Exception) {}
        return paths
    }

    // ═══════════════════════════════════════════════════
    //  detectFramework — Checks APK for platform signatures
    // ═══════════════════════════════════════════════════

    @ReactMethod
    fun detectFramework(packageName: String, promise: Promise) {
        CoroutineScope(Dispatchers.IO).launch {
            try {
                val pm = reactContext.packageManager
                val appInfo = pm.getApplicationInfo(packageName, 0)
                val entries = listApkEntries(appInfo.sourceDir)

                val framework = detectFrameworkFromEntries(entries)
                promise.resolve(framework)
            } catch (e: Exception) {
                promise.resolve("NATIVE")
            }
        }
    }

    private fun detectFrameworkFromEntries(entries: List<String>): String {
        return when {
            entries.any { p -> RN_SIGNATURES.any { s -> p.contains(s) } } -> "REACT_NATIVE"
            entries.any { p -> FLUTTER_SIGNATURES.any { s -> p.contains(s) } } -> "FLUTTER"
            entries.any { p -> WEBVIEW_SIGNATURES.any { s -> p.contains(s) } } -> "WEB_VIEW"
            entries.any { p -> UNITY_SIGNATURES.any { s -> p.contains(s) } } -> "UNITY"
            else -> "NATIVE"
        }
    }

    // ═══════════════════════════════════════════════════
    //  batchDetectFrameworks — Detect all installed apps at once
    // ═══════════════════════════════════════════════════

    @ReactMethod
    fun batchDetectFrameworks(promise: Promise) {
        CoroutineScope(Dispatchers.IO).launch {
            try {
                val pm = reactContext.packageManager
                val intent = Intent(Intent.ACTION_MAIN, null)
                intent.addCategory(Intent.CATEGORY_LAUNCHER)

                val apps = pm.queryIntentActivities(intent, 0)
                val result = Arguments.createMap()

                for (resolveInfo in apps) {
                    val pkgName = resolveInfo.activityInfo.packageName
                    try {
                        val appInfo = pm.getApplicationInfo(pkgName, 0)
                        val entries = listApkEntries(appInfo.sourceDir)
                        result.putString(pkgName, detectFrameworkFromEntries(entries))
                    } catch (_: Exception) {
                        result.putString(pkgName, "NATIVE")
                    }
                }
                promise.resolve(result)
            } catch (e: Exception) {
                promise.reject("BLUEPRINT_BATCH_ERROR", e.message, e)
            }
        }
    }

    // ═══════════════════════════════════════════════════
    //  extractBlueprint — Full APK static analysis
    // ═══════════════════════════════════════════════════

    @ReactMethod
    fun extractBlueprint(packageName: String, promise: Promise) {
        CoroutineScope(Dispatchers.IO).launch {
            try {
                val pm = reactContext.packageManager
                val appInfo = pm.getApplicationInfo(packageName, 0)
                val apkPath = appInfo.sourceDir

                // List all entries via ZipFile
                val allEntries = listApkEntries(apkPath)

                // Use ApkFile for binary XML decoding
                ApkFile(File(apkPath)).use { apk ->
                    val blueprint = Arguments.createMap()
                    blueprint.putString("packageName", packageName)

                    // Version info
                    val meta = apk.apkMeta
                    blueprint.putString("versionName", meta.versionName ?: "unknown")
                    blueprint.putString("versionCode", meta.versionCode?.toString() ?: "0")

                    // ── Step 1: Parse Manifest for Routes ──
                    val routes = parseManifestRoutes(apk)
                    blueprint.putMap("routes", routes)

                    // ── Step 2: Parse strings.xml for vocabulary ──
                    val stringsMap = parseStrings(apk)

                    // ── Step 3: Parse all layout XMLs for UI Dictionary ──
                    val layoutPaths = allEntries.filter {
                        it.startsWith("res/") && it.endsWith(".xml")
                    }

                    val uiDictionary = Arguments.createMap()
                    var layoutsProcessed = 0

                    for (layoutPath in layoutPaths) {
                        try {
                            val xmlContent = apk.transBinaryXml(layoutPath) ?: continue
                            val (elements, count) = parseLayoutXml(xmlContent, stringsMap)
                            if (count > 0) {
                                val layoutName = layoutPath
                                    .removePrefix("res/")
                                    .removeSuffix(".xml")
                                    .replace("/", "_")
                                uiDictionary.putArray(layoutName, elements)
                                layoutsProcessed++
                            }
                        } catch (_: Exception) {
                            // Some binary XMLs may fail to decode, skip silently
                        }
                    }

                    blueprint.putMap("ui_dictionary", uiDictionary)

                    // Meta info
                    val metaMap = Arguments.createMap()
                    metaMap.putString("status", "SUCCESS")
                    metaMap.putInt("layoutsProcessed", layoutsProcessed)
                    metaMap.putInt("totalEntries", allEntries.size)
                    blueprint.putMap("meta", metaMap)

                    promise.resolve(blueprint)
                }
            } catch (e: Exception) {
                promise.reject("BLUEPRINT_EXTRACT_ERROR", e.message, e)
            }
        }
    }

    // ═══════════════════════════════════════════════════
    //  Internal Parsers
    // ═══════════════════════════════════════════════════

    private fun parseManifestRoutes(apk: ApkFile): WritableMap {
        val routes = Arguments.createMap()
        val activities = Arguments.createArray()

        try {
            val manifestXml = apk.manifestXml ?: return routes
            val factory = XmlPullParserFactory.newInstance()
            val parser = factory.newPullParser()
            parser.setInput(StringReader(manifestXml))

            var packageName = ""
            var insideActivity = false
            var insideIntentFilter = false
            var currentActivity: WritableMap? = null
            var currentDeepLinks: WritableArray? = null

            var eventType = parser.eventType
            while (eventType != XmlPullParser.END_DOCUMENT) {
                when (eventType) {
                    XmlPullParser.START_TAG -> {
                        when (parser.name) {
                            "manifest" -> {
                                packageName = parser.getAttributeValue(null, "package") ?: ""
                            }
                            "activity" -> {
                                insideActivity = true
                                currentActivity = Arguments.createMap()
                                currentDeepLinks = Arguments.createArray()

                                var actName = parser.getAttributeValue(ANDROID_NS, "name") ?: ""
                                if (actName.startsWith(".")) {
                                    actName = packageName + actName
                                } else if (!actName.contains(".")) {
                                    actName = "$packageName.$actName"
                                }
                                currentActivity.putString("name", actName)
                            }
                            "intent-filter" -> {
                                if (insideActivity) insideIntentFilter = true
                            }
                            "data" -> {
                                if (insideIntentFilter) {
                                    val scheme = parser.getAttributeValue(ANDROID_NS, "scheme")
                                    val host = parser.getAttributeValue(ANDROID_NS, "host")
                                    if (scheme != null && host != null) {
                                        currentDeepLinks?.pushString("$scheme://$host")
                                    }
                                }
                            }
                        }
                    }
                    XmlPullParser.END_TAG -> {
                        when (parser.name) {
                            "activity" -> {
                                currentActivity?.putArray("deepLinks", currentDeepLinks ?: Arguments.createArray())
                                activities.pushMap(currentActivity ?: Arguments.createMap())
                                insideActivity = false
                                currentActivity = null
                                currentDeepLinks = null
                            }
                            "intent-filter" -> insideIntentFilter = false
                        }
                    }
                }
                eventType = parser.next()
            }
        } catch (_: Exception) { /* manifest parsing failed */ }

        routes.putArray("activities", activities)
        return routes
    }

    private fun parseStrings(apk: ApkFile): Map<String, String> {
        val stringsMap = mutableMapOf<String, String>()
        try {
            val xml = apk.transBinaryXml("res/values/strings.xml") ?: return stringsMap
            val factory = XmlPullParserFactory.newInstance()
            val parser = factory.newPullParser()
            parser.setInput(StringReader(xml))

            var currentName: String? = null
            var eventType = parser.eventType
            while (eventType != XmlPullParser.END_DOCUMENT) {
                when (eventType) {
                    XmlPullParser.START_TAG -> {
                        if (parser.name == "string") {
                            currentName = parser.getAttributeValue(null, "name")
                        }
                    }
                    XmlPullParser.TEXT -> {
                        if (currentName != null) {
                            stringsMap[currentName] = parser.text ?: ""
                            currentName = null
                        }
                    }
                    XmlPullParser.END_TAG -> {
                        if (parser.name == "string") currentName = null
                    }
                }
                eventType = parser.next()
            }
        } catch (_: Exception) { /* strings parsing failed */ }
        return stringsMap
    }

    private fun parseLayoutXml(xml: String, stringsMap: Map<String, String>): Pair<WritableArray, Int> {
        val elements = Arguments.createArray()
        var count = 0
        try {
            val factory = XmlPullParserFactory.newInstance()
            val parser = factory.newPullParser()
            parser.setInput(StringReader(xml))

            var eventType = parser.eventType
            while (eventType != XmlPullParser.END_DOCUMENT) {
                if (eventType == XmlPullParser.START_TAG) {
                    val tag = parser.name ?: ""
                    val isStandard = INTERACTIVE_TYPES.any { tag.contains(it) }
                    val isClickable = parser.getAttributeValue(ANDROID_NS, "clickable") == "true"
                    val isFocusable = parser.getAttributeValue(ANDROID_NS, "focusable") == "true"

                    if (isStandard || isClickable || isFocusable) {
                        val rawId = parser.getAttributeValue(ANDROID_NS, "id")
                        if (rawId != null) {
                            val cleanId = if (rawId.contains("/")) rawId.substringAfter("/") else rawId

                            var text = parser.getAttributeValue(ANDROID_NS, "text") ?: ""
                            if (text.startsWith("@string/")) {
                                text = stringsMap[text.removePrefix("@string/")] ?: text
                            }

                            if (text.isEmpty()) {
                                var desc = parser.getAttributeValue(ANDROID_NS, "contentDescription") ?: ""
                                if (desc.startsWith("@string/")) {
                                    desc = stringsMap[desc.removePrefix("@string/")] ?: desc
                                }
                                text = desc
                            }

                            val element = Arguments.createMap()
                            element.putString("type", tag)
                            element.putString("id", cleanId)
                            element.putString("text", text)
                            element.putBoolean("isClickable", isClickable)
                            elements.pushMap(element)
                            count++
                        }
                    }
                }
                eventType = parser.next()
            }
        } catch (_: Exception) { /* layout parsing failed */ }
        return Pair(elements, count)
    }
}
