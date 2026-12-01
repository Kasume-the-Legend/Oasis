package com.kasume.oasistv

import android.annotation.SuppressLint
import android.app.Activity
import android.content.Intent
import android.net.ConnectivityManager
import android.net.Uri
import android.os.Bundle
import android.view.KeyEvent
import android.view.View
import android.view.ViewGroup
import android.view.WindowManager
import android.webkit.*
import android.widget.FrameLayout

class MainActivity : Activity() {
    private lateinit var web: WebView
    private lateinit var root: FrameLayout
    private var customView: View? = null
    private var customCb: WebChromeClient.CustomViewCallback? = null
    private var chooser: ValueCallback<Array<Uri>>? = null

    companion object {
        const val HOME = "https://kasume-the-legend.github.io/Oasis/tv/"
        const val REQ_FILE = 41
    }

    @SuppressLint("SetJavaScriptEnabled")
    override fun onCreate(b: Bundle?) {
        super.onCreate(b)
        window.addFlags(WindowManager.LayoutParams.FLAG_KEEP_SCREEN_ON)
        root = FrameLayout(this)
        web = WebView(this)
        root.addView(web, ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.MATCH_PARENT)
        setContentView(root)
        hideBars()

        with(web.settings) {
            javaScriptEnabled = true
            domStorageEnabled = true          // IndexedDB / localStorage: Retro-Gift library and settings stay in the app
            databaseEnabled = true
            mediaPlaybackRequiresUserGesture = false
            allowFileAccess = false
            allowContentAccess = true
            javaScriptCanOpenWindowsAutomatically = false
            setSupportMultipleWindows(true)
            mixedContentMode = WebSettings.MIXED_CONTENT_NEVER_ALLOW
            cacheMode = WebSettings.LOAD_DEFAULT
            userAgentString = userAgentString.replace("; wv", "") + " OasisTV/1.0"
        }
        web.setBackgroundColor(0xFF000000.toInt())
        CookieManager.getInstance().setAcceptThirdPartyCookies(web, true)

        web.webViewClient = object : WebViewClient() {
            override fun shouldOverrideUrlLoading(v: WebView, r: WebResourceRequest): Boolean {
                val u = r.url
                val host = u.host ?: ""
                // stay inside the app for the TV itself; everything else opens in the phone's browser
                if (r.isForMainFrame && !(host == "kasume-the-legend.github.io" && (u.path ?: "").startsWith("/Oasis/tv"))) {
                    if (u.scheme == "http" || u.scheme == "https") { try { startActivity(Intent(Intent.ACTION_VIEW, u)) } catch (_: Exception) {} }
                    return true
                }
                return false
            }
            override fun onReceivedError(v: WebView, r: WebResourceRequest, e: WebResourceError) {
                if (r.isForMainFrame) v.loadData(offlinePage(), "text/html", "utf-8")
            }
        }

        web.webChromeClient = object : WebChromeClient() {
            override fun onShowFileChooser(w: WebView, cb: ValueCallback<Array<Uri>>, p: FileChooserParams): Boolean {
                chooser?.onReceiveValue(null); chooser = cb
                val i = Intent(Intent.ACTION_GET_CONTENT).apply {
                    addCategory(Intent.CATEGORY_OPENABLE); type = "*/*"
                    putExtra(Intent.EXTRA_ALLOW_MULTIPLE, p.mode == FileChooserParams.MODE_OPEN_MULTIPLE)
                }
                return try { startActivityForResult(Intent.createChooser(i, "Choose a file"), REQ_FILE); true }
                catch (_: Exception) { chooser = null; false }
            }
            override fun onShowCustomView(v: View, cb: CustomViewCallback) {
                if (customView != null) { cb.onCustomViewHidden(); return }
                customView = v; customCb = cb
                root.addView(v, ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.MATCH_PARENT)
                web.visibility = View.GONE; hideBars()
            }
            override fun onHideCustomView() {
                customView?.let { root.removeView(it) }
                customView = null; customCb?.onCustomViewHidden(); customCb = null
                web.visibility = View.VISIBLE; hideBars()
            }
            override fun onCreateWindow(w: WebView, dialog: Boolean, user: Boolean, msg: android.os.Message): Boolean {
                // window.open(): hand the link to the phone's browser
                val t = WebView(this@MainActivity)
                t.webViewClient = object : WebViewClient() {
                    override fun shouldOverrideUrlLoading(v: WebView, r: WebResourceRequest): Boolean {
                        try { startActivity(Intent(Intent.ACTION_VIEW, r.url)) } catch (_: Exception) {}
                        v.destroy(); return true
                    }
                }
                (msg.obj as WebView.WebViewTransport).webView = t; msg.sendToTarget(); return true
            }
            override fun onPermissionRequest(r: PermissionRequest) {
                // only the TV page itself may ask (microphone is not used; deny everything else)
                runOnUiThread { r.deny() }
            }
        }

        // downloads started from the page (blob: links are handled by the page itself; plain https files go to the browser)
        web.setDownloadListener { url, _, _, _, _ ->
            if (url.startsWith("http")) try { startActivity(Intent(Intent.ACTION_VIEW, Uri.parse(url))) } catch (_: Exception) {}
        }

        if (b != null) web.restoreState(b) else web.loadUrl(intent?.data?.toString()?.takeIf { it.startsWith(HOME) } ?: HOME)
    }

    private fun offlinePage() = """<body style='background:#05080f;color:#e9eefb;font-family:sans-serif;text-align:center;padding:12vh 24px'>
        <h2>Oasis TV can't reach the internet</h2><p>Check your connection, then pull this page down or reopen the app.</p>
        <button onclick="location.href='$HOME'" style='padding:12px 22px;border-radius:10px;border:0;background:#38bdf8;font-weight:700'>Try again</button></body>"""

    private fun hideBars() {
        @Suppress("DEPRECATION")
        window.decorView.systemUiVisibility = (View.SYSTEM_UI_FLAG_LAYOUT_STABLE or View.SYSTEM_UI_FLAG_LAYOUT_HIDE_NAVIGATION or
            View.SYSTEM_UI_FLAG_LAYOUT_FULLSCREEN or View.SYSTEM_UI_FLAG_HIDE_NAVIGATION or View.SYSTEM_UI_FLAG_FULLSCREEN or View.SYSTEM_UI_FLAG_IMMERSIVE_STICKY)
    }

    override fun onWindowFocusChanged(has: Boolean) { super.onWindowFocusChanged(has); if (has) hideBars() }

    override fun onActivityResult(req: Int, res: Int, data: Intent?) {
        if (req == REQ_FILE) {
            val out: Array<Uri>? = if (res == RESULT_OK && data != null) {
                val c = data.clipData
                if (c != null) Array(c.itemCount) { c.getItemAt(it).uri } else data.data?.let { arrayOf(it) }
            } else null
            chooser?.onReceiveValue(out); chooser = null
        } else super.onActivityResult(req, res, data)
    }

    @Deprecated("back button")
    override fun onBackPressed() {
        when {
            customView != null -> web.webChromeClient?.onHideCustomView()
            web.canGoBack() -> web.goBack()
            else -> super.onBackPressed()
        }
    }

    // controllers: let the page see every button (the TV page reads gamepads itself)
    override fun dispatchKeyEvent(e: KeyEvent): Boolean = super.dispatchKeyEvent(e)

    override fun onSaveInstanceState(o: Bundle) { super.onSaveInstanceState(o); web.saveState(o) }
    override fun onPause() { super.onPause(); web.onPause() }
    override fun onResume() { super.onResume(); web.onResume() }
    override fun onDestroy() { web.destroy(); super.onDestroy() }
}
