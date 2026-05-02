package com.nukky.mobile.overlay

import android.app.Notification
import android.app.NotificationChannel
import android.app.NotificationManager
import android.app.Service
import android.content.Context
import android.content.Intent
import android.graphics.Color
import android.graphics.PixelFormat
import android.graphics.drawable.GradientDrawable
import android.os.Build
import android.os.IBinder
import android.view.Gravity
import android.view.MotionEvent
import android.view.View
import android.view.WindowManager
import android.widget.FrameLayout
import android.widget.ImageView
import android.widget.LinearLayout
import android.widget.TextView
import androidx.core.app.NotificationCompat
import com.facebook.react.bridge.ReactApplicationContext

class GhostOverlayService : Service() {

    companion object {
        const val CHANNEL_ID      = "nukky_overlay_channel"
        const val NOTIFICATION_ID = 1337

        // Bubble actions
        const val ACTION_SHOW      = "com.nukky.mobile.SHOW_OVERLAY"
        const val ACTION_HIDE      = "com.nukky.mobile.HIDE_OVERLAY"
        const val ACTION_SET_STATE = "com.nukky.mobile.SET_STATE"
        const val EXTRA_STATE      = "bubble_state"
        const val STATE_IDLE       = "idle"
        const val STATE_THINKING   = "thinking"
        const val STATE_EXECUTING  = "executing"

        // Scanner highlight + HUD actions
        const val ACTION_HIGHLIGHT        = "com.nukky.mobile.HIGHLIGHT_ELEMENT"
        const val ACTION_CLEAR_HIGHLIGHT  = "com.nukky.mobile.CLEAR_HIGHLIGHT"
        const val ACTION_SHOW_HUD         = "com.nukky.mobile.SHOW_HUD"
        const val ACTION_HIDE_HUD         = "com.nukky.mobile.HIDE_HUD"
        const val EXTRA_HIGHLIGHT_LEFT    = "hl_left"
        const val EXTRA_HIGHLIGHT_TOP     = "hl_top"
        const val EXTRA_HIGHLIGHT_RIGHT   = "hl_right"
        const val EXTRA_HIGHLIGHT_BOTTOM  = "hl_bottom"
        const val EXTRA_HUD_LABEL         = "hud_label"
        const val EXTRA_HUD_TYPE          = "hud_type"
        const val EXTRA_HUD_DANGEROUS     = "hud_dangerous"

        // Broadcasts emitted when user presses HUD buttons
        const val BROADCAST_EXPLORE = "com.nukky.mobile.SCANNER_EXPLORE"
        const val BROADCAST_SKIP    = "com.nukky.mobile.SCANNER_SKIP"
        const val BROADCAST_BACK    = "com.nukky.mobile.SCANNER_BACK"
    }

    private var windowManager: WindowManager? = null

    // ── Bubble (existing) ───────────────────────────────────────────────
    private var floatingView: View?      = null
    private var bubbleImageView: ImageView? = null
    private var wakeLock: android.os.PowerManager.WakeLock? = null

    // ── Highlight ring (new) ────────────────────────────────────────────
    private var highlightView: View?     = null

    // ── HUD bar (new) ───────────────────────────────────────────────────
    private var hudView: View?           = null
    private var hudLabelText: TextView?  = null

    override fun onCreate() {
        super.onCreate()
        windowManager = getSystemService(Context.WINDOW_SERVICE) as WindowManager
        createNotificationChannel()
    }

    override fun onStartCommand(intent: Intent?, flags: Int, startId: Int): Int {
        startForeground(NOTIFICATION_ID, createNotification())
        when (intent?.action) {
            ACTION_SHOW           -> { showBubble(); acquireWakeLock() }
            ACTION_HIDE           -> { hideBubble(); releaseWakeLock() }
            ACTION_SET_STATE      -> setBubbleState(intent.getStringExtra(EXTRA_STATE) ?: STATE_IDLE)
            ACTION_HIGHLIGHT      -> {
                val l = intent.getIntExtra(EXTRA_HIGHLIGHT_LEFT, 0)
                val t = intent.getIntExtra(EXTRA_HIGHLIGHT_TOP, 0)
                val r = intent.getIntExtra(EXTRA_HIGHLIGHT_RIGHT, 0)
                val b = intent.getIntExtra(EXTRA_HIGHLIGHT_BOTTOM, 0)
                showHighlight(l, t, r, b)
            }
            ACTION_CLEAR_HIGHLIGHT -> clearHighlight()
            ACTION_SHOW_HUD       -> {
                val label     = intent.getStringExtra(EXTRA_HUD_LABEL) ?: ""
                val type      = intent.getStringExtra(EXTRA_HUD_TYPE) ?: ""
                val dangerous = intent.getBooleanExtra(EXTRA_HUD_DANGEROUS, false)
                showHud(label, type, dangerous)
            }
            ACTION_HIDE_HUD       -> hideHud()
        }
        return START_STICKY
    }

    override fun onBind(intent: Intent?): IBinder? = null
    override fun onDestroy() {
        hideBubble(); clearHighlight(); hideHud(); releaseWakeLock(); super.onDestroy()
    }

    // ═══════════════════════════════════════════════════════════════════
    //  HIGHLIGHT RING
    // ═══════════════════════════════════════════════════════════════════

    private fun showHighlight(left: Int, top: Int, right: Int, bottom: Int) {
        clearHighlight()

        val w = right - left
        val h = bottom - top
        if (w <= 0 || h <= 0) return

        // Container: transparent fill + green stroke border + corner arrow
        val container = FrameLayout(this)

        // Glowing border rectangle
        val borderView = View(this).apply {
            background = GradientDrawable().apply {
                shape    = GradientDrawable.RECTANGLE
                setColor(Color.TRANSPARENT)
                setStroke(dpToPx(3), Color.parseColor("#00E676"))
                cornerRadius = dpToPx(6).toFloat()
            }
        }
        container.addView(borderView, FrameLayout.LayoutParams(
            FrameLayout.LayoutParams.MATCH_PARENT,
            FrameLayout.LayoutParams.MATCH_PARENT
        ))

        // Downward arrow indicator above the element
        val arrowView = TextView(this).apply {
            text      = "▼"
            textSize  = 18f
            setTextColor(Color.parseColor("#00E676"))
        }
        val arrowParams = FrameLayout.LayoutParams(
            FrameLayout.LayoutParams.WRAP_CONTENT,
            FrameLayout.LayoutParams.WRAP_CONTENT
        ).apply {
            gravity = Gravity.TOP or Gravity.CENTER_HORIZONTAL
            topMargin = -dpToPx(28)
        }
        container.addView(arrowView, arrowParams)

        highlightView = container

        val params = WindowManager.LayoutParams(
            w + dpToPx(8), h + dpToPx(8),
            if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O)
                WindowManager.LayoutParams.TYPE_APPLICATION_OVERLAY
            else @Suppress("DEPRECATION") WindowManager.LayoutParams.TYPE_PHONE,
            WindowManager.LayoutParams.FLAG_NOT_FOCUSABLE or
                WindowManager.LayoutParams.FLAG_NOT_TOUCHABLE or
                WindowManager.LayoutParams.FLAG_LAYOUT_NO_LIMITS,
            PixelFormat.TRANSLUCENT
        ).apply {
            gravity = Gravity.TOP or Gravity.START
            x = left - dpToPx(4)
            y = top - dpToPx(4)
        }

        try {
            windowManager?.addView(highlightView, params)
            // Pulsing animation
            highlightView?.startAnimation(
                android.view.animation.AlphaAnimation(0.4f, 1.0f).apply {
                    duration    = 600
                    repeatCount = android.view.animation.Animation.INFINITE
                    repeatMode  = android.view.animation.Animation.REVERSE
                }
            )
        } catch (e: Exception) {
            android.util.Log.e("NukkyOverlay", "showHighlight failed", e)
        }
    }

    private fun clearHighlight() {
        highlightView?.let {
            it.clearAnimation()
            try { windowManager?.removeView(it) } catch (_: Exception) {}
        }
        highlightView = null
    }

    // ═══════════════════════════════════════════════════════════════════
    //  BOTTOM HUD
    // ═══════════════════════════════════════════════════════════════════

    private fun showHud(label: String, type: String, dangerous: Boolean) {
        hideHud()

        val hud = LinearLayout(this).apply {
            orientation = LinearLayout.VERTICAL
            setPadding(dpToPx(12), dpToPx(10), dpToPx(12), dpToPx(10))
            background = GradientDrawable().apply {
                shape       = GradientDrawable.RECTANGLE
                setColor(Color.parseColor("#E8111827"))
                cornerRadius = dpToPx(14).toFloat()
            }
        }

        // Title row: app name + type
        val titleRow = LinearLayout(this).apply { orientation = LinearLayout.HORIZONTAL }
        val icon = TextView(this).apply {
            text      = if (dangerous) "⚠️" else "🧭"
            textSize  = 14f
        }
        val titleText = TextView(this).apply {
            text      = " Navi: [$type] \"$label\""
            textSize  = 13f
            setTextColor(if (dangerous) Color.parseColor("#FF5252") else Color.WHITE)
        }
        titleRow.addView(icon)
        titleRow.addView(titleText)
        hud.addView(titleRow)
        hudLabelText = titleText

        // Button row
        val btnRow = LinearLayout(this).apply {
            orientation = LinearLayout.HORIZONTAL
            setPadding(0, dpToPx(8), 0, 0)
        }

        fun makeBtn(emoji: String, labelStr: String, color: String, broadcast: String): TextView {
            return TextView(this).apply {
                text      = "$emoji $labelStr"
                textSize  = 13f
                setTextColor(Color.WHITE)
                setPadding(dpToPx(16), dpToPx(8), dpToPx(16), dpToPx(8))
                background = GradientDrawable().apply {
                    shape       = GradientDrawable.RECTANGLE
                    setColor(Color.parseColor(color))
                    cornerRadius = dpToPx(8).toFloat()
                }
                val lp = LinearLayout.LayoutParams(0, LinearLayout.LayoutParams.WRAP_CONTENT, 1f)
                lp.setMargins(dpToPx(4), 0, dpToPx(4), 0)
                layoutParams = lp
                setOnClickListener { sendBroadcast(Intent(broadcast)) }
            }
        }

        btnRow.addView(makeBtn("✅", "Explore", "#1B5E20", BROADCAST_EXPLORE))
        btnRow.addView(makeBtn("⏭", "Skip",    "#1A237E", BROADCAST_SKIP))
        btnRow.addView(makeBtn("⬅", "Back",    "#B71C1C", BROADCAST_BACK))
        hud.addView(btnRow)

        hudView = hud

        val screenWidth = resources.displayMetrics.widthPixels
        val screenHeight = resources.displayMetrics.heightPixels
        val params = WindowManager.LayoutParams(
            (screenWidth * 0.92f).toInt(),
            WindowManager.LayoutParams.WRAP_CONTENT,
            if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O)
                WindowManager.LayoutParams.TYPE_APPLICATION_OVERLAY
            else @Suppress("DEPRECATION") WindowManager.LayoutParams.TYPE_PHONE,
            WindowManager.LayoutParams.FLAG_NOT_FOCUSABLE.inv() and  // HUD IS focusable (has buttons)
                WindowManager.LayoutParams.FLAG_LAYOUT_NO_LIMITS,
            PixelFormat.TRANSLUCENT
        ).apply {
            gravity = Gravity.BOTTOM or Gravity.CENTER_HORIZONTAL
            y = dpToPx(24)
        }

        try { windowManager?.addView(hudView, params) }
        catch (e: Exception) { android.util.Log.e("NukkyOverlay", "showHud failed", e) }
    }

    private fun hideHud() {
        hudView?.let { try { windowManager?.removeView(it) } catch (_: Exception) {} }
        hudView = null; hudLabelText = null
    }

    // ═══════════════════════════════════════════════════════════════════
    //  BUBBLE (existing, unchanged logic)
    // ═══════════════════════════════════════════════════════════════════

    private fun acquireWakeLock() {
        if (wakeLock == null) {
            val pm = getSystemService(Context.POWER_SERVICE) as android.os.PowerManager
            wakeLock = pm.newWakeLock(android.os.PowerManager.PARTIAL_WAKE_LOCK, "nukky:astronaut_wakelock")
            wakeLock?.acquire(5 * 60 * 1000L)
        }
    }
    private fun releaseWakeLock() { wakeLock?.let { if (it.isHeld) it.release() }; wakeLock = null }

    private fun createNotificationChannel() {
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) {
            val channel = NotificationChannel(CHANNEL_ID, "Nukky Overlay", NotificationManager.IMPORTANCE_LOW).apply {
                description = "Nukky floating assistant"; setShowBadge(false)
            }
            getSystemService(NotificationManager::class.java).createNotificationChannel(channel)
        }
    }

    private fun createNotification(): Notification = NotificationCompat.Builder(this, CHANNEL_ID)
        .setContentTitle("Nukky Active").setContentText("Blueprint scanning in progress")
        .setSmallIcon(android.R.drawable.ic_dialog_info)
        .setPriority(NotificationCompat.PRIORITY_LOW).setOngoing(true).build()

    private fun showBubble() {
        if (floatingView != null) return
        floatingView = ImageView(this).apply {
            background = GradientDrawable().apply {
                shape = GradientDrawable.OVAL
                setColor(Color.parseColor("#046d4e"))
                setStroke(2, Color.parseColor("#9ef4cd"))
            }
            setImageResource(android.R.drawable.ic_dialog_info)
            contentDescription = "Nukky Assistant"
            scaleType = ImageView.ScaleType.CENTER
        }
        bubbleImageView = floatingView as ImageView
        val params = WindowManager.LayoutParams(
            dpToPx(28), dpToPx(28),
            if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) WindowManager.LayoutParams.TYPE_APPLICATION_OVERLAY
            else @Suppress("DEPRECATION") WindowManager.LayoutParams.TYPE_PHONE,
            WindowManager.LayoutParams.FLAG_NOT_FOCUSABLE or WindowManager.LayoutParams.FLAG_LAYOUT_NO_LIMITS,
            PixelFormat.TRANSLUCENT
        ).apply { gravity = Gravity.TOP or Gravity.END; x = dpToPx(12); y = dpToPx(80) }
        setupTouchListener(params)
        try { windowManager?.addView(floatingView, params) } catch (e: Exception) { android.util.Log.e("NukkyOverlay", "showBubble failed", e) }
    }

    private fun hideBubble() {
        floatingView?.let { try { windowManager?.removeView(it) } catch (_: Exception) {} }
        floatingView = null; bubbleImageView = null
    }

    private fun setupTouchListener(params: WindowManager.LayoutParams) {
        var initialX = 0; var initialY = 0; var initialTouchX = 0f; var initialTouchY = 0f; var isDragging = false
        floatingView?.setOnTouchListener { view, event ->
            when (event.action) {
                MotionEvent.ACTION_DOWN  -> { initialX = params.x; initialY = params.y; initialTouchX = event.rawX; initialTouchY = event.rawY; isDragging = false; true }
                MotionEvent.ACTION_MOVE  -> {
                    val dx = (event.rawX - initialTouchX).toInt(); val dy = (event.rawY - initialTouchY).toInt()
                    if (Math.abs(dx) > 10 || Math.abs(dy) > 10) isDragging = true
                    if (isDragging) { params.x = initialX + dx; params.y = initialY + dy; try { windowManager?.updateViewLayout(view, params) } catch (_: Exception) {} }
                    true
                }
                MotionEvent.ACTION_UP    -> { if (!isDragging) sendBroadcast(Intent("com.nukky.mobile.BUBBLE_TAPPED")); true }
                else -> false
            }
        }
    }

    private fun setBubbleState(state: String) {
        bubbleImageView?.let { iv ->
            when (state) {
                STATE_IDLE      -> { iv.clearAnimation(); iv.alpha = 0.8f }
                STATE_THINKING  -> {
                    iv.alpha = 1.0f
                    iv.startAnimation(android.view.animation.ScaleAnimation(1.0f, 1.15f, 1.0f, 1.15f,
                        android.view.animation.Animation.RELATIVE_TO_SELF, 0.5f, android.view.animation.Animation.RELATIVE_TO_SELF, 0.5f
                    ).apply { duration = 800; repeatCount = android.view.animation.Animation.INFINITE; repeatMode = android.view.animation.Animation.REVERSE })
                }
                STATE_EXECUTING -> {
                    iv.alpha = 1.0f
                    iv.startAnimation(android.view.animation.AlphaAnimation(0.6f, 1.0f).apply { duration = 300; repeatCount = android.view.animation.Animation.INFINITE; repeatMode = android.view.animation.Animation.REVERSE })
                    (iv.background as? GradientDrawable)?.setColor(Color.parseColor("#00E5FF"))
                }
            }
        }
    }

    private fun dpToPx(dp: Int): Int = (dp * resources.displayMetrics.density).toInt()
}
