package net.tethernet.app

import android.Manifest
import android.app.Activity
import android.content.Intent
import android.content.pm.PackageManager
import android.graphics.Color
import android.net.Uri
import android.os.Bundle
import android.text.InputType
import android.view.Gravity
import android.view.ViewGroup.LayoutParams.MATCH_PARENT
import android.view.ViewGroup.LayoutParams.WRAP_CONTENT
import android.webkit.GeolocationPermissions
import android.webkit.ValueCallback
import android.webkit.WebChromeClient
import android.webkit.WebResourceRequest
import android.webkit.WebView
import android.webkit.WebViewClient
import android.widget.Button
import android.widget.EditText
import android.widget.LinearLayout
import android.widget.TextView

/**
 * Tethernet for Android: opens your hub (its Tailscale https://….ts.net address) in a full-screen view.
 * The hub page does the rest; this app adds location for "Share location", file picking for uploads, and
 * opens the hub straight from its QR code.
 */
class MainActivity : Activity() {
    private var web: WebView? = null
    private var pendingFiles: ValueCallback<Array<Uri>>? = null
    private var pendingGeo: Pair<String, GeolocationPermissions.Callback>? = null

    private val prefs by lazy { getSharedPreferences("tethernet", MODE_PRIVATE) }

    override fun onCreate(savedInstanceState: Bundle?) {
        super.onCreate(savedInstanceState)
        val fromLink = hubFrom(intent?.data)
        if (fromLink != null) prefs.edit().putString("hub", fromLink).apply()
        if (useBuiltIn()) startNetwork() else openHubOrSetup()
    }

    /** The user's choice (default on). A new key, so an older build's automatic fallback doesn't stick. */
    private fun useBuiltIn() = prefs.getBoolean("useBuiltInTailscale", true)

    private fun openHubOrSetup() {
        val hub = prefs.getString("hub", null)
        if (hub == null) showSetup() else showHub(hub)
    }

    // ---- built-in Tailscale: start it, sign in once, then open the hub ----
    private val ui = android.os.Handler(android.os.Looper.getMainLooper())
    private var retryToken = 0

    private fun startNetwork() {
        showMessage("Connecting to your private network…", null)
        BuiltInTailscale.start(this, { ui.post(it) }) { ok ->
            if (!ok) {
                showMessage("Built-in Tailscale couldn't start (${BuiltInTailscale.lastError}). You can retry, or use the Tailscale app instead.", "Retry") { startNetwork() }
            } else watchNetwork()
        }
    }

    private fun watchNetwork() {
        val s = BuiltInTailscale.state()
        when {
            s.state == "Running" -> openHubOrSetup()
            s.authUrl != null && s.authUrl.startsWith("https://login.tailscale.com/") -> {
                showMessage("Sign in to Tailscale once to add this phone to your private network. Use the same account as your computer.", "Sign in to Tailscale") {
                    runCatching { startActivity(Intent(Intent.ACTION_VIEW, Uri.parse(s.authUrl))) }
                }
                ui.postDelayed({ if (web == null) watchNetwork() }, 2000)
            }
            else -> ui.postDelayed({ watchNetwork() }, 1000)
        }
    }

    private fun showMessage(text: String, button: String?, onClick: (() -> Unit)? = null) {
        web?.destroy(); web = null
        val pad = (20 * resources.displayMetrics.density).toInt()
        setContentView(LinearLayout(this).apply {
            orientation = LinearLayout.VERTICAL
            gravity = Gravity.CENTER_VERTICAL
            setPadding(pad, pad, pad, pad)
            setBackgroundColor(Color.parseColor("#0d0d0d"))
            addView(TextView(context).apply { this.text = "Tethernet"; textSize = 26f; setTextColor(Color.WHITE) })
            addView(TextView(context).apply { this.text = text; setTextColor(Color.parseColor("#a3a3a0")); setPadding(0, pad / 2, 0, pad) })
            if (button != null) addView(Button(context).apply { this.text = button; setOnClickListener { onClick?.invoke() } })
        })
    }

    override fun onNewIntent(intent: Intent) {
        super.onNewIntent(intent)
        hubFrom(intent.data)?.let { prefs.edit().putString("hub", it).apply(); showHub(it) }
    }

    /** Only Tailscale HTTPS addresses count as hubs; anything else is ignored. */
    private fun hubFrom(uri: Uri?): String? {
        if (uri == null || uri.scheme != "https") return null
        val host = uri.host ?: return null
        if (!Regex("^[a-z0-9-]+(\\.[a-z0-9-]+)*\\.ts\\.net$", RegexOption.IGNORE_CASE).matches(host)) return null
        return "https://$host" + (if (uri.port > 0) ":${uri.port}" else "")
    }

    private fun showSetup(error: String? = null) {
        retryToken++ // the user is choosing an address: cancel any pending retry
        web?.destroy(); web = null
        val pad = (20 * resources.displayMetrics.density).toInt()
        val input = EditText(this).apply {
            hint = "https://your-pc.tailxxxx.ts.net"
            inputType = InputType.TYPE_TEXT_VARIATION_URI
            setSingleLine()
        }
        val layout = LinearLayout(this).apply {
            orientation = LinearLayout.VERTICAL
            gravity = Gravity.CENTER_VERTICAL
            setPadding(pad, pad, pad, pad)
            setBackgroundColor(Color.parseColor("#0d0d0d"))
            addView(TextView(context).apply { text = "Tethernet"; textSize = 26f; setTextColor(Color.WHITE) })
            addView(TextView(context).apply {
                text = "Scan the QR code on your computer (Tethernet › Open on phone) with the camera, or type the address it shows. " +
                    if (useBuiltIn()) "Tailscale is built in, so nothing else is needed." else "This phone needs the Tailscale app on and signed in to the same account."
                setTextColor(Color.parseColor("#a3a3a0")); setPadding(0, pad / 2, 0, pad)
            })
            if (error != null) addView(TextView(context).apply { text = error; setTextColor(Color.parseColor("#f07167")) })
            addView(input, LinearLayout.LayoutParams(MATCH_PARENT, WRAP_CONTENT))
            addView(Button(context).apply {
                text = "Connect"
                setOnClickListener {
                    val raw = input.text.toString().trim().let { if (it.startsWith("https://")) it else "https://$it" }
                    val hub = hubFrom(Uri.parse(raw))
                    if (hub == null) showSetup("That isn't a Tailscale address (it should end in .ts.net).")
                    else { prefs.edit().putString("hub", hub).apply(); showHub(hub) }
                }
            })
            addView(Button(context).apply {
                text = if (useBuiltIn()) "Use the Tailscale app instead" else "Use built-in Tailscale"
                setOnClickListener {
                    prefs.edit().putBoolean("useBuiltInTailscale", !useBuiltIn()).apply()
                    if (useBuiltIn()) startNetwork() else showSetup()
                }
            })
        }
        setContentView(layout)
    }

    private fun showHub(hub: String) {
        val origin = Uri.parse(hub)
        val view = web ?: WebView(this).also { web = it }
        view.settings.apply {
            javaScriptEnabled = true
            domStorageEnabled = true
            setGeolocationEnabled(true)
            allowFileAccess = false
            allowContentAccess = false
        }
        view.setBackgroundColor(Color.parseColor("#0d0d0d"))
        view.webViewClient = object : WebViewClient() {
            // Stay on the hub; anything else (docs, maps, Tailscale) opens in the browser.
            override fun shouldOverrideUrlLoading(v: WebView, req: WebResourceRequest): Boolean {
                val u = req.url
                if (u.scheme == origin.scheme && u.host == origin.host && u.port == origin.port) return false
                runCatching { startActivity(Intent(Intent.ACTION_VIEW, u)) }
                return true
            }
            override fun onReceivedError(v: WebView, req: WebResourceRequest, err: android.webkit.WebResourceError) {
                // A dropped connection or a computer waking up is usually brief: keep retrying, and only offer to
                // change the address instead of throwing the saved one away.
                if (req.isForMainFrame) {
                    showMessage("Can't reach $hub right now (${err.description}). Retrying… Is the computer on?", "Change address") { showSetup() }
                    val token = ++retryToken
                    ui.postDelayed({ if (token == retryToken) showHub(hub) }, 4000)
                }
            }
        }
        view.webChromeClient = object : WebChromeClient() {
            override fun onGeolocationPermissionsShowPrompt(o: String, cb: GeolocationPermissions.Callback) {
                if (Uri.parse(o).host != origin.host) { cb.invoke(o, false, false); return }
                if (checkSelfPermission(Manifest.permission.ACCESS_FINE_LOCATION) == PackageManager.PERMISSION_GRANTED) cb.invoke(o, true, false)
                else { pendingGeo = o to cb; requestPermissions(arrayOf(Manifest.permission.ACCESS_FINE_LOCATION, Manifest.permission.ACCESS_COARSE_LOCATION), REQ_GEO) }
            }
            override fun onShowFileChooser(v: WebView, cb: ValueCallback<Array<Uri>>, params: FileChooserParams): Boolean {
                pendingFiles?.onReceiveValue(null)
                pendingFiles = cb
                return runCatching { startActivityForResult(params.createIntent(), REQ_FILES); true }.getOrElse { pendingFiles = null; false }
            }
        }
        setContentView(view)
        view.loadUrl(hub)
    }

    @Deprecated("Activity result API needs AndroidX; this app has no dependencies")
    override fun onActivityResult(requestCode: Int, resultCode: Int, data: Intent?) {
        super.onActivityResult(requestCode, resultCode, data)
        if (requestCode == REQ_FILES) {
            pendingFiles?.onReceiveValue(WebChromeClient.FileChooserParams.parseResult(resultCode, data))
            pendingFiles = null
        }
    }

    override fun onRequestPermissionsResult(requestCode: Int, permissions: Array<out String>, results: IntArray) {
        super.onRequestPermissionsResult(requestCode, permissions, results)
        if (requestCode == REQ_GEO) {
            pendingGeo?.let { (o, cb) -> cb.invoke(o, results.any { it == PackageManager.PERMISSION_GRANTED }, false) }
            pendingGeo = null
        }
    }

    @Deprecated("Back handling without AndroidX")
    override fun onBackPressed() {
        val w = web
        if (w != null && w.canGoBack()) w.goBack() else super.onBackPressed()
    }

    companion object {
        private const val REQ_FILES = 1
        private const val REQ_GEO = 2
    }
}
