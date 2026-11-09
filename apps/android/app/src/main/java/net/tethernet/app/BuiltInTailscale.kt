package net.tethernet.app

import android.content.Context
import android.os.Build
import androidx.webkit.ProxyConfig
import androidx.webkit.ProxyController
import androidx.webkit.WebViewFeature
import org.json.JSONObject
import java.io.File
import java.util.concurrent.Executor

/**
 * Tailscale built into the app (the Go library in apps/net/mobile), so the phone doesn't need the Tailscale app.
 * It joins the tailnet as its own device; the app's web view reaches https://….ts.net through its local proxy.
 */
object BuiltInTailscale {
    @Volatile private var port = 0
    /** Why the last start failed, shown to the user and in logcat (tag "Tethernet"). */
    @Volatile var lastError: String? = null

    data class State(val state: String, val authUrl: String?, val dnsName: String?)

    /**
     * Android 11+ blocks apps from reading interfaces the way Go does on Linux, so the app lists them with Android's
     * API and passes them to Tailscale (see SetNetwork in apps/net/mobile).
     */
    private fun pushNetwork(ctx: Context) {
        val lines = java.net.NetworkInterface.getNetworkInterfaces()?.toList().orEmpty().mapNotNull { ni ->
            runCatching {
                val flags = buildString {
                    if (ni.isUp) append('u'); if (ni.isLoopback) append('l'); if (ni.isPointToPoint) append('p')
                    if (ni.supportsMulticast()) append('m')
                    if (ni.interfaceAddresses.any { it.broadcast != null }) append('b')
                }
                val addrs = ni.interfaceAddresses.joinToString(" ") { "${it.address.hostAddress?.substringBefore('%')}/${it.networkPrefixLength}" }
                "${ni.name} ${ni.index} ${ni.mtu} ${flags.ifEmpty { "-" }} $addrs".trim()
            }.getOrNull()
        }
        val cm = ctx.getSystemService(android.net.ConnectivityManager::class.java)
        val def = cm?.activeNetwork?.let { cm.getLinkProperties(it)?.interfaceName } ?: ""
        mobile.Mobile.setNetwork(lines.joinToString("\n"), def)
    }

    @Volatile private var watching = false

    private fun watchNetwork(ctx: Context) {
        if (watching) return
        watching = true
        val cm = ctx.getSystemService(android.net.ConnectivityManager::class.java) ?: return
        cm.registerDefaultNetworkCallback(object : android.net.ConnectivityManager.NetworkCallback() {
            override fun onAvailable(n: android.net.Network) { runCatching { pushNetwork(ctx) } }
            override fun onLinkPropertiesChanged(n: android.net.Network, lp: android.net.LinkProperties) { runCatching { pushNetwork(ctx) } }
            override fun onLost(n: android.net.Network) { runCatching { pushNetwork(ctx) } }
        })
    }

    /** Starts Tailscale once and points this app's web views at it. Returns false if this phone can't do that. */
    fun start(ctx: Context, done: Executor, then: (Boolean) -> Unit) {
        if (!WebViewFeature.isFeatureSupported(WebViewFeature.PROXY_OVERRIDE)) {
            lastError = "this phone's Android System WebView is too old (update it in the Play Store)"
            android.util.Log.e("Tethernet", lastError!!); then(false); return
        }
        val fail: (Throwable) -> Unit = { e ->
            lastError = e.message ?: e.javaClass.simpleName
            android.util.Log.e("Tethernet", "built-in Tailscale failed", e)
        }
        // Tailscale starts off the main thread (it does network and disk work); the web view proxy is set on it.
        Thread {
            val started = runCatching {
                if (port == 0) {
                    pushNetwork(ctx.applicationContext)
                    watchNetwork(ctx.applicationContext)
                    val dir = File(ctx.filesDir, "tailscale").apply { mkdirs() }
                    val name = "tethernet-" + Build.MODEL.lowercase().replace(Regex("[^a-z0-9]+"), "-").trim('-')
                    port = mobile.Mobile.start(dir.absolutePath, name).toInt()
                }
            }.onFailure(fail).isSuccess
            done.execute {
                if (!started) { then(false); return@execute }
                val ok = runCatching {
                    val cfg = ProxyConfig.Builder().addProxyRule("127.0.0.1:$port")
                    if (WebViewFeature.isFeatureSupported(WebViewFeature.PROXY_OVERRIDE_REVERSE_BYPASS)) {
                        // Only tailnet addresses go through Tailscale; map tiles and the rest go direct.
                        cfg.addBypassRule("*.ts.net").setReverseBypassEnabled(true)
                    }
                    // Report success only once the web view actually routes through Tailscale, or the first page
                    // load could go out before the proxy applies and fail.
                    ProxyController.getInstance().setProxyOverride(cfg.build(), done) { then(true) }
                }.onFailure(fail).isSuccess
                if (!ok) then(false)
            }
        }.start()
    }

    fun state(): State = runCatching {
        val j = JSONObject(mobile.Mobile.state())
        State(j.optString("state"), j.optString("authURL").ifEmpty { null }, j.optString("dnsName").ifEmpty { null })
    }.getOrDefault(State("Stopped", null, null))
}
