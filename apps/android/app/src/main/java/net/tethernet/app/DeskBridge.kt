package net.tethernet.app

import android.app.Activity
import android.app.ActivityManager
import android.content.Intent
import android.content.IntentFilter
import android.content.pm.ActivityInfo
import android.hardware.Sensor
import android.hardware.SensorEvent
import android.hardware.SensorEventListener
import android.hardware.SensorManager
import android.net.Uri
import android.os.BatteryManager
import android.os.Build
import android.os.VibrationEffect
import android.os.Vibrator
import android.text.format.DateFormat
import android.view.KeyEvent
import android.view.View
import android.view.WindowManager
import android.webkit.JavascriptInterface
import android.webkit.WebView
import org.json.JSONObject

/**
 * The desk panel's phone features (adapted from PhoneBox's MainActivity, MIT, © Ersin Koç): vibration, battery,
 * brightness, orientation, screen pinning, volume keys that flip pages, light and proximity sensors, and a screen
 * that stays on. Only active while the hub's /desk/ page is open.
 *
 * addJavascriptInterface puts window.Android into every frame, sandboxed Custom HTML widgets included, so each call
 * carries a key that only the panel's main frame gets (handed over with evaluateJavascript, which reaches the main
 * frame only).
 */
class DeskBridge(private val activity: Activity, private val hubOrigin: Uri) {
    private val key = java.util.UUID.randomUUID().toString()
    private var web: WebView? = null
    var active = false
        private set
    private var volumeKeysFlipPages = true
    private val sensors by lazy { activity.getSystemService(SensorManager::class.java) }

    fun attach(view: WebView) {
        web = view
        view.addJavascriptInterface(this, "Android")
    }

    /** Called when a page finishes loading: switch desk mode on for the hub's /desk/ panel, off anywhere else. */
    fun onPage(url: String?) {
        val u = url?.let(Uri::parse)
        val desk = u != null && u.scheme == hubOrigin.scheme && u.host == hubOrigin.host && u.port == hubOrigin.port &&
            (u.path ?: "").let { it == "/desk" || (it.startsWith("/desk/") && !it.startsWith("/desk/editor")) }
        if (desk) {
            web?.evaluateJavascript("window.__phoneboxKey='$key';", null)
            if (!active) enter()
        } else if (active) leave()
    }

    private fun enter() {
        active = true
        activity.window.addFlags(WindowManager.LayoutParams.FLAG_KEEP_SCREEN_ON)
        immersive(true)
        listenSensors(true)
    }

    private fun leave() {
        active = false
        activity.window.clearFlags(WindowManager.LayoutParams.FLAG_KEEP_SCREEN_ON)
        immersive(false)
        listenSensors(false)
        activity.requestedOrientation = ActivityInfo.SCREEN_ORIENTATION_UNSPECIFIED
        val lp = activity.window.attributes
        lp.screenBrightness = WindowManager.LayoutParams.BRIGHTNESS_OVERRIDE_NONE
        activity.window.attributes = lp
        runCatching { if (pinned()) activity.stopLockTask() }
    }

    fun onResume() { if (active) { immersive(true); listenSensors(true) } }
    fun onPause() { listenSensors(false) }

    @Suppress("DEPRECATION")
    private fun immersive(on: Boolean) {
        activity.window.decorView.systemUiVisibility = if (on)
            View.SYSTEM_UI_FLAG_IMMERSIVE_STICKY or View.SYSTEM_UI_FLAG_LAYOUT_STABLE or View.SYSTEM_UI_FLAG_LAYOUT_HIDE_NAVIGATION or
                View.SYSTEM_UI_FLAG_LAYOUT_FULLSCREEN or View.SYSTEM_UI_FLAG_HIDE_NAVIGATION or View.SYSTEM_UI_FLAG_FULLSCREEN
        else 0
    }

    /** Volume up / down flip to the previous / next page while the panel is open (unless turned off in its settings). */
    fun onKey(event: KeyEvent): Boolean {
        if (!active || !volumeKeysFlipPages) return false
        val k = when (event.keyCode) {
            KeyEvent.KEYCODE_VOLUME_UP -> "prev"
            KeyEvent.KEYCODE_VOLUME_DOWN -> "next"
            else -> return false
        }
        if (event.action == KeyEvent.ACTION_DOWN && event.repeatCount == 0) web?.evaluateJavascript("window.onAndroidKey && window.onAndroidKey('$k')", null)
        return true
    }

    /** Back stays on the panel, as on PhoneBox: it closes sheets, goes to the first page, then opens the overview (which has Exit). */
    fun onBack(): Boolean {
        if (!active) return false
        web?.evaluateJavascript("window.onAndroidBack && window.onAndroidBack()", null)
        return true
    }

    private val sensorListener = object : SensorEventListener {
        override fun onSensorChanged(e: SensorEvent) {
            val js = when (e.sensor.type) {
                Sensor.TYPE_LIGHT -> "window.onAndroidSensor && window.onAndroidSensor('light', ${e.values[0]})"
                Sensor.TYPE_PROXIMITY -> "window.onAndroidSensor && window.onAndroidSensor('proximity', ${e.values[0] < e.sensor.maximumRange})"
                else -> return
            }
            web?.evaluateJavascript(js, null)
        }
        override fun onAccuracyChanged(s: Sensor?, a: Int) {}
    }

    private fun listenSensors(on: Boolean) {
        val sm = sensors ?: return
        sm.unregisterListener(sensorListener)
        if (!on) return
        listOf(Sensor.TYPE_LIGHT, Sensor.TYPE_PROXIMITY).forEach { t ->
            sm.getDefaultSensor(t)?.let { sm.registerListener(sensorListener, it, SensorManager.SENSOR_DELAY_NORMAL) }
        }
    }

    private fun pinned() = activity.getSystemService(ActivityManager::class.java).lockTaskModeState != ActivityManager.LOCK_TASK_MODE_NONE
    private fun ok(k: String) = active && k == key

    // ---- the calls the panel makes (same names and arguments as PhoneBox's bridge) ----

    @JavascriptInterface
    fun setBrightness(k: String, value: Float) {
        if (!ok(k)) return
        activity.runOnUiThread {
            val lp = activity.window.attributes
            lp.screenBrightness = if (value < 0f) WindowManager.LayoutParams.BRIGHTNESS_OVERRIDE_NONE else value.coerceIn(0.01f, 1f)
            activity.window.attributes = lp
        }
    }

    @JavascriptInterface
    fun haptic(k: String) {
        if (!ok(k)) return
        val v = activity.getSystemService(Vibrator::class.java) ?: return
        if (v.hasVibrator()) v.vibrate(VibrationEffect.createOneShot(14, VibrationEffect.DEFAULT_AMPLITUDE))
    }

    /** pattern: "wait,vibrate,wait,vibrate…" in milliseconds. */
    @JavascriptInterface
    fun buzz(k: String, pattern: String) {
        if (!ok(k)) return
        val v = activity.getSystemService(Vibrator::class.java) ?: return
        val t = pattern.split(',').mapNotNull { it.trim().toLongOrNull() }.toLongArray()
        if (v.hasVibrator() && t.isNotEmpty()) v.vibrate(VibrationEffect.createWaveform(t, -1))
    }

    @JavascriptInterface
    fun battery(k: String): String {
        if (!ok(k)) return "{}"
        val i = activity.registerReceiver(null, IntentFilter(Intent.ACTION_BATTERY_CHANGED))
        val level = i?.getIntExtra(BatteryManager.EXTRA_LEVEL, -1) ?: -1
        val scale = i?.getIntExtra(BatteryManager.EXTRA_SCALE, 100) ?: 100
        val plugged = i?.getIntExtra(BatteryManager.EXTRA_PLUGGED, 0) ?: 0
        return JSONObject()
            .put("level", if (level >= 0) level * 100 / scale else -1)
            .put("plugged", plugged != 0)
            .put("temp", (i?.getIntExtra(BatteryManager.EXTRA_TEMPERATURE, 0) ?: 0) / 10.0)
            .put("source", when (plugged) { BatteryManager.BATTERY_PLUGGED_USB -> "usb"; BatteryManager.BATTERY_PLUGGED_AC -> "ac"; BatteryManager.BATTERY_PLUGGED_WIRELESS -> "wireless"; else -> "" })
            .put("usb", JSONObject.NULL)
            .toString()
    }

    /** How the panel reaches the computer: always over the private network (Tailscale) in Tethernet. */
    @JavascriptInterface
    fun transport(k: String): String = if (ok(k)) "wifi" else ""

    @JavascriptInterface
    fun setVolumeKeys(k: String, enabled: Boolean) { if (ok(k)) volumeKeysFlipPages = enabled }

    @JavascriptInterface
    fun is24Hour(k: String): Boolean = if (ok(k)) DateFormat.is24HourFormat(activity) else true

    @JavascriptInterface
    fun sensors(k: String): String = if (!ok(k)) "{}" else JSONObject()
        .put("light", sensors?.getDefaultSensor(Sensor.TYPE_LIGHT) != null)
        .put("proximity", sensors?.getDefaultSensor(Sensor.TYPE_PROXIMITY) != null)
        .toString()

    /** Screen pinning: Home and Recents stay on the panel until unpinned (Android asks once to confirm). */
    @JavascriptInterface
    fun setPinned(k: String, on: Boolean) {
        if (!ok(k)) return
        activity.runOnUiThread { runCatching { if (on && !pinned()) activity.startLockTask() else if (!on && pinned()) activity.stopLockTask() } }
    }

    /** "landscape" (default), "portrait" or "auto". */
    @JavascriptInterface
    fun setOrientation(k: String, mode: String) {
        if (!ok(k)) return
        activity.runOnUiThread {
            val want = when (mode) {
                "portrait" -> ActivityInfo.SCREEN_ORIENTATION_SENSOR_PORTRAIT
                "auto" -> ActivityInfo.SCREEN_ORIENTATION_FULL_SENSOR
                else -> ActivityInfo.SCREEN_ORIENTATION_SENSOR_LANDSCAPE
            }
            if (activity.requestedOrientation != want) activity.requestedOrientation = want
        }
    }

    /** Tethernet's own devices list replaces PhoneBox's paired computers. */
    @JavascriptInterface
    fun pcs(k: String): String = "[]"

    @JavascriptInterface
    fun version(k: String): String = if (ok(k)) runCatching { activity.packageManager.getPackageInfo(activity.packageName, 0).versionName ?: "" }.getOrDefault("") else ""
}
