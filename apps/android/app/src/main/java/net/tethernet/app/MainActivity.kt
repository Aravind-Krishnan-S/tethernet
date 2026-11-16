package net.tethernet.app

import android.Manifest
import android.app.Activity
import android.content.Intent
import android.content.pm.PackageManager
import android.graphics.Color
import android.content.res.ColorStateList
import android.content.res.Configuration
import android.graphics.Canvas
import android.graphics.Paint
import android.graphics.RectF
import android.graphics.Typeface
import android.graphics.drawable.GradientDrawable
import android.view.View
import android.view.inputmethod.EditorInfo
import android.widget.FrameLayout
import android.widget.ProgressBar
import android.widget.ScrollView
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
    private var desk: DeskBridge? = null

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
        showMessage("Starting Tethernet", "Connecting to your private network…", busy = true)
        BuiltInTailscale.start(this, { ui.post(it) }) { ok ->
            if (!ok) {
                showMessage("Couldn’t connect", "Built-in Tailscale couldn’t start (${BuiltInTailscale.lastError}). Try again, or use the Tailscale app instead.", "Try again") { startNetwork() }
            } else watchNetwork()
        }
    }

    private fun watchNetwork() {
        val s = BuiltInTailscale.state()
        when {
            s.state == "Running" -> openHubOrSetup()
            s.authUrl != null && s.authUrl.startsWith("https://login.tailscale.com/") -> {
                showMessage("Sign in to get started", "Sign in to Tailscale once to add this phone to your private network. Use the same account as your computer.", "Sign in to Tailscale") {
                    runCatching { startActivity(Intent(Intent.ACTION_VIEW, Uri.parse(s.authUrl))) }
                }
                ui.postDelayed({ if (web == null) watchNetwork() }, 2000)
            }
            else -> ui.postDelayed({ watchNetwork() }, 1000)
        }
    }

    // ---- the screens before the hub opens: same look as the hub's sign-in page, light or dark with the phone ----
    private fun px(v: Int) = (v * resources.displayMetrics.density).toInt()
    private val night get() = (resources.configuration.uiMode and Configuration.UI_MODE_NIGHT_MASK) == Configuration.UI_MODE_NIGHT_YES
    private fun col(light: String, dark: String) = Color.parseColor(if (night) dark else light)
    private val page get() = col("#f3f3f0", "#0d0d0d")
    private val ink get() = col("#0b0b0b", "#f0efec")
    private val ink2 get() = col("#52514e", "#c3c2b7")
    private val line get() = col("#c3c2b7", "#383835")
    private val raised get() = col("#ffffff", "#222220")
    private val bad get() = col("#b42323", "#ec6a5e")

    private fun rounded(fill: Int, stroke: Int? = null, radius: Int = 12) = GradientDrawable().apply {
        setColor(fill); cornerRadius = px(radius).toFloat(); if (stroke != null) setStroke(px(1), stroke)
    }

    private fun primary(label: String, onClick: () -> Unit) = Button(this).apply {
        text = label; isAllCaps = false; textSize = 16f; setTextColor(page); background = rounded(ink)
        stateListAnimator = null; minHeight = px(52); setOnClickListener { onClick() }
    }

    private fun secondary(label: String, onClick: () -> Unit) = Button(this).apply {
        text = label; isAllCaps = false; textSize = 15f; setTextColor(ink2); background = rounded(Color.TRANSPARENT)
        stateListAnimator = null; minHeight = px(48); setOnClickListener { onClick() }
    }

    /** The Tethernet mark: two nodes on a line, drawn so it matches the web app in either theme. */
    private inner class Mark : View(this@MainActivity) {
        private val p = Paint(Paint.ANTI_ALIAS_FLAG)
        override fun onDraw(c: Canvas) {
            val u = width / 32f
            p.style = Paint.Style.FILL; p.color = ink
            c.drawRoundRect(RectF(0f, 0f, width.toFloat(), height.toFloat()), 9 * u, 9 * u, p)
            p.color = page; p.strokeWidth = 2.4f * u; p.strokeCap = Paint.Cap.ROUND
            c.drawLine(10.5f * u, 21.5f * u, 21.5f * u, 10.5f * u, p)
            c.drawCircle(10 * u, 22 * u, 3.6f * u, p)
            p.style = Paint.Style.STROKE
            c.drawCircle(22 * u, 10 * u, 3.6f * u, p)
        }
    }

    private fun screen(title: String, body: String, busy: Boolean = false, error: String? = null, content: LinearLayout.() -> Unit = {}) {
        desk?.onPage(null) // leaving the panel: screen-on, full screen and pinning end with it
        web?.destroy(); web = null
        window.statusBarColor = page; window.navigationBarColor = page
        val column = LinearLayout(this).apply {
            orientation = LinearLayout.VERTICAL
            gravity = Gravity.CENTER_HORIZONTAL
            setPadding(px(24), px(32), px(24), px(32))
            addView(Mark(), LinearLayout.LayoutParams(px(56), px(56)).apply { bottomMargin = px(20) })
            addView(TextView(context).apply {
                text = title; textSize = 24f; setTextColor(ink); typeface = Typeface.DEFAULT_BOLD; gravity = Gravity.CENTER
            }, LinearLayout.LayoutParams(MATCH_PARENT, WRAP_CONTENT))
            addView(TextView(context).apply {
                text = body; textSize = 15f; setTextColor(ink2); gravity = Gravity.CENTER; setLineSpacing(0f, 1.25f)
            }, LinearLayout.LayoutParams(MATCH_PARENT, WRAP_CONTENT).apply { topMargin = px(8); bottomMargin = px(24) })
            if (busy) addView(ProgressBar(context).apply { isIndeterminate = true; indeterminateTintList = ColorStateList.valueOf(ink2) },
                LinearLayout.LayoutParams(px(32), px(32)).apply { bottomMargin = px(16) })
            if (error != null) addView(TextView(context).apply {
                text = error; textSize = 14f; setTextColor(bad); gravity = Gravity.CENTER
                background = rounded(Color.argb(28, Color.red(bad), Color.green(bad), Color.blue(bad)), radius = 10)
                setPadding(px(14), px(10), px(14), px(10))
            }, LinearLayout.LayoutParams(MATCH_PARENT, WRAP_CONTENT).apply { bottomMargin = px(16) })
            content()
        }
        val maxWidth = minOf(resources.displayMetrics.widthPixels, px(440))
        setContentView(ScrollView(this).apply {
            isFillViewport = true
            fitsSystemWindows = true
            setBackgroundColor(page)
            addView(FrameLayout(context).apply {
                addView(column, FrameLayout.LayoutParams(maxWidth, WRAP_CONTENT, Gravity.CENTER))
            }, FrameLayout.LayoutParams(MATCH_PARENT, MATCH_PARENT))
        })
    }

    private fun gap(v: Int) = LinearLayout.LayoutParams(MATCH_PARENT, WRAP_CONTENT).apply { topMargin = px(v) }

    private fun showMessage(title: String, text: String, button: String? = null, busy: Boolean = false, onClick: (() -> Unit)? = null) {
        screen(title, text, busy) {
            if (button != null) addView(primary(button) { onClick?.invoke() }, gap(8))
        }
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
        val input = EditText(this).apply {
            hint = "your-pc.tailxxxx.ts.net"
            inputType = InputType.TYPE_TEXT_VARIATION_URI
            imeOptions = EditorInfo.IME_ACTION_GO
            setSingleLine()
            textSize = 16f; setTextColor(ink); setHintTextColor(col("#6b6a65", "#9a998f"))
            background = rounded(raised, line, 10)
            setPadding(px(14), 0, px(14), 0)
            minHeight = px(52)
            prefs.getString("hub", null)?.let { setText(it.removePrefix("https://")) }
        }
        val connect = {
            val raw = input.text.toString().trim().let { if (it.startsWith("https://")) it else "https://$it" }
            val hub = hubFrom(Uri.parse(raw))
            if (hub == null) showSetup("That isn’t a Tailscale address. It should end in .ts.net.")
            else { prefs.edit().putString("hub", hub).apply(); showHub(hub) }
        }
        input.setOnEditorActionListener { _, action, _ -> if (action == EditorInfo.IME_ACTION_GO) { connect(); true } else false }
        screen(
            "Connect to your computer",
            "On your computer, open Tethernet and choose Open on phone, then scan the QR code with your camera. Or type the address it shows.\n\n" +
                if (useBuiltIn()) "Tailscale is built in, so nothing else is needed." else "This phone needs the Tailscale app on and signed in to the same account.",
            error = error,
        ) {
            addView(TextView(context).apply { text = "Hub address"; textSize = 13f; setTextColor(ink2); typeface = Typeface.DEFAULT_BOLD },
                LinearLayout.LayoutParams(MATCH_PARENT, WRAP_CONTENT).apply { bottomMargin = px(6) })
            addView(input, LinearLayout.LayoutParams(MATCH_PARENT, WRAP_CONTENT))
            addView(primary("Connect") { connect() }, gap(14))
            addView(secondary(if (useBuiltIn()) "Use the Tailscale app instead" else "Use built-in Tailscale") {
                prefs.edit().putBoolean("useBuiltInTailscale", !useBuiltIn()).apply()
                if (useBuiltIn()) startNetwork() else showSetup()
            }, gap(4))
        }
    }

    private fun showHub(hub: String) {
        val origin = Uri.parse(hub)
        val fresh = web == null
        val view = web ?: WebView(this).also { web = it }
        view.settings.apply {
            javaScriptEnabled = true
            domStorageEnabled = true
            setGeolocationEnabled(true)
            allowFileAccess = false
            allowContentAccess = false
        }
        view.setBackgroundColor(Color.parseColor("#0d0d0d"))
        // The desk panel (/desk/) gets the phone features PhoneBox's app gave it; each new page view gets its own bridge.
        if (fresh) desk = DeskBridge(this, origin).also { it.attach(view) }
        view.webViewClient = object : WebViewClient() {
            override fun onPageFinished(v: WebView, url: String?) { desk?.onPage(url) }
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
                    showMessage("Can’t reach your computer", "${hub.removePrefix("https://")} isn’t answering (${err.description}). Retrying… Is the computer on and Tethernet running?", "Change address", busy = true) { showSetup() }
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
        if (desk?.onBack() == true) return
        val w = web
        if (w != null && w.canGoBack()) w.goBack() else super.onBackPressed()
    }

    override fun dispatchKeyEvent(event: android.view.KeyEvent): Boolean = desk?.onKey(event) == true || super.dispatchKeyEvent(event)
    override fun onResume() { super.onResume(); desk?.onResume() }
    override fun onPause() { desk?.onPause(); super.onPause() }

    companion object {
        private const val REQ_FILES = 1
        private const val REQ_GEO = 2
    }
}
