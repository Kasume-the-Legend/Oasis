package com.kasume.retrogift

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
import java.io.ByteArrayInputStream
import java.net.HttpURLConnection
import java.net.URL

class MainActivity : Activity() {
    private lateinit var web: WebView
    private lateinit var root: FrameLayout
    private var customView: View? = null
    private var customCb: WebChromeClient.CustomViewCallback? = null
    private var chooser: ValueCallback<Array<Uri>>? = null
    private lateinit var saf: Saf
    private var folderReq = ""

    companion object {
        const val HOME = "https://kasume-the-legend.github.io/Oasis/gift/"
        const val REQ_FILE = 41
        const val REQ_FOLDER = 42
    }

    @SuppressLint("SetJavaScriptEnabled")
    override fun onCreate(b: Bundle?) {
        super.onCreate(b)
        saf = Saf(this)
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
            userAgentString = userAgentString.replace("; wv", "") + " RetroGift/1.1"
        }
        web.setBackgroundColor(0xFF000000.toInt())
        CookieManager.getInstance().setAcceptThirdPartyCookies(web, true)

        web.webViewClient = object : WebViewClient() {
            override fun shouldOverrideUrlLoading(v: WebView, r: WebResourceRequest): Boolean {
                val u = r.url
                val host = u.host ?: ""
                // stay inside the app for the TV itself; everything else opens in the phone's browser
                if (r.isForMainFrame && !(host == "kasume-the-legend.github.io" && (u.path ?: "").startsWith("/Oasis/gift"))) {
                    if (u.scheme == "http" || u.scheme == "https") { try { startActivity(Intent(Intent.ACTION_VIEW, u)) } catch (_: Exception) {} }
                    return true
                }
                return false
            }
            // Live channels (Toonami Aftermath) only stream over plain http without browser permission headers,
            // so the page asks https://oasis.proxy/... and the app fetches the stream itself.
            override fun shouldInterceptRequest(v: WebView, r: WebResourceRequest): WebResourceResponse? {
                if (r.url.host == "oasis.saf") return saf.serve(r)
                if (r.url.host != "oasis.proxy") return null
                return try { TamProxy.serve(r) } catch (e: Exception) { TamProxy.err(502, "app: " + e.javaClass.simpleName + " " + (e.message ?: "")) }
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

        web.addJavascriptInterface(Bridge(), "OasisApp")      // lets the page hand a file to Android's share sheet (SwissTransfer app, Files, Drive)
        if (b != null) web.restoreState(b) else web.loadUrl(intent?.data?.toString()?.takeIf { it.startsWith(HOME) } ?: HOME)
    }

    // a gift link tapped while the app is open
    override fun onNewIntent(i: Intent) { super.onNewIntent(i); setIntent(i); i.data?.toString()?.takeIf { it.startsWith(HOME) }?.let { web.loadUrl(it) } }

    inner class Bridge {
        // folders (Android's folder picker); results of the picker come back through window.__safPicked(req, json)
        @JavascriptInterface fun safPick(req: String) {
            folderReq = req.take(40)
            runOnUiThread {
                val i = Intent(Intent.ACTION_OPEN_DOCUMENT_TREE).addFlags(Intent.FLAG_GRANT_READ_URI_PERMISSION or Intent.FLAG_GRANT_WRITE_URI_PERMISSION or Intent.FLAG_GRANT_PERSISTABLE_URI_PERMISSION or Intent.FLAG_GRANT_PREFIX_URI_PERMISSION)
                try { startActivityForResult(i, REQ_FOLDER) } catch (_: Exception) { folderDone(null) }
            }
        }
        @JavascriptInterface fun safHas(t: String): Boolean = saf.has(t)
        @JavascriptInterface fun safList(t: String, parent: String): String = try { saf.list(t, parent) } catch (e: Exception) { "!" + (e.message ?: "error") }
        @JavascriptInterface fun safChild(t: String, parent: String, name: String, dir: Boolean, create: Boolean): String = try { saf.child(t, parent, name, dir, create) } catch (e: Exception) { "!" + (e.message ?: "error") }
        @JavascriptInterface fun safOpenWrite(t: String, id: String): Int = try { saf.openWrite(t, id) } catch (_: Exception) { 0 }
        @JavascriptInterface fun safWrite(h: Int, b64: String): Boolean = try { saf.write(h, b64); true } catch (_: Exception) { false }
        @JavascriptInterface fun safClose(h: Int): Boolean = try { saf.close(h); true } catch (_: Exception) { false }
        @JavascriptInterface fun safRemove(t: String, parent: String, name: String): Boolean = try { saf.remove(t, parent, name) } catch (_: Exception) { false }

        private var out: java.io.FileOutputStream? = null
        private var file: java.io.File? = null
        @JavascriptInterface fun shareBegin(name: String) {
            val dir = java.io.File(cacheDir, "share").apply { mkdirs(); listFiles()?.forEach { it.delete() } }
            val safe = name.replace(Regex("[^A-Za-z0-9 ._()\\-]"), "_").take(120).ifBlank { "gift.romgift" }
            try { out?.close() } catch (_: Exception) {}
            file = java.io.File(dir, safe); out = java.io.FileOutputStream(file!!)
        }
        @JavascriptInterface fun shareChunk(b64: String) { out?.write(android.util.Base64.decode(b64, android.util.Base64.DEFAULT)) }
        @JavascriptInterface fun shareEnd(mime: String) {
            try { out?.close() } catch (_: Exception) {}
            out = null
            val f = file ?: return
            val uri = Uri.parse("content://com.kasume.retrogift.share/" + Uri.encode(f.name))
            val send = Intent(Intent.ACTION_SEND).apply {
                type = if (f.name.endsWith(".romgift")) "application/octet-stream" else mime.ifBlank { "application/octet-stream" }
                putExtra(Intent.EXTRA_STREAM, uri); addFlags(Intent.FLAG_GRANT_READ_URI_PERMISSION)
            }
            runOnUiThread { try { startActivity(Intent.createChooser(send, "Send or save " + f.name)) } catch (_: Exception) {} }
        }
    }

    private fun folderDone(j: org.json.JSONObject?) {
        val req = org.json.JSONObject.quote(folderReq)
        web.evaluateJavascript("window.__safPicked && window.__safPicked($req, " + (j?.toString() ?: "null") + ")", null)
    }

    private fun offlinePage() = """<body style='background:#05080f;color:#e9eefb;font-family:sans-serif;text-align:center;padding:12vh 24px'>
        <h2>Retro-Gift can't reach the internet</h2><p>Check your connection, then pull this page down or reopen the app.</p>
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
        } else if (req == REQ_FOLDER) {
            folderDone(try { if (res == RESULT_OK) saf.onPicked(data?.data) else null } catch (_: Exception) { null })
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

object TamProxy {
    private const val BASE = "https://oasis.proxy/"
    private val CORS = mapOf("Access-Control-Allow-Origin" to "*", "Cache-Control" to "no-cache")

    fun err(code: Int, msg: String) = WebResourceResponse("text/plain", "utf-8", code, "Error", CORS, ByteArrayInputStream(msg.toByteArray()))

    // /h/<host[:port]>/<path>  = http,   /s/<host[:port]>/<path> = https
    private fun upstream(u: Uri): String? {
        val seg = u.encodedPath ?: return null
        val m = Regex("^/([hs])/([^/]+)(/.*)$").find(seg) ?: return null
        val host = m.groupValues[2].substringBefore(':')
        if (!(host == "toonamiaftermath.com" || host.endsWith(".toonamiaftermath.com"))) return null   // only the channel's own servers
        val scheme = if (m.groupValues[1] == "s") "https" else "http"
        return scheme + "://" + m.groupValues[2] + m.groupValues[3] + (u.encodedQuery?.let { "?" + it } ?: "")
    }

    fun proxify(abs: URL): String = BASE + (if (abs.protocol == "https") "s/" else "h/") + abs.host + (if (abs.port > 0) ":" + abs.port else "") + abs.file

    fun serve(r: WebResourceRequest): WebResourceResponse {
        if (r.method != "GET") return WebResourceResponse("text/plain", "utf-8", 204, "No Content", CORS + mapOf("Access-Control-Allow-Headers" to "*", "Access-Control-Allow-Methods" to "GET"), ByteArrayInputStream(ByteArray(0)))
        var url = upstream(r.url) ?: return err(403, "not allowed")
        var conn: HttpURLConnection? = null
        for (hop in 0 until 6) {                                   // follow redirects ourselves (http -> https redirects are not followed automatically)
            val c = URL(url).openConnection() as HttpURLConnection
            c.instanceFollowRedirects = false; c.connectTimeout = 10000; c.readTimeout = 20000
            c.setRequestProperty("User-Agent", "Mozilla/5.0 (Linux; Android) RetroGift/1.1")
            r.requestHeaders["Range"]?.let { c.setRequestProperty("Range", it) }
            val code = c.responseCode
            if (code in 300..399) { val loc = c.getHeaderField("Location") ?: break; url = URL(URL(url), loc).toString(); c.disconnect(); continue }
            conn = c; break
        }
        val c = conn ?: return err(502, "too many redirects")
        val code = c.responseCode
        val type = (c.contentType ?: "").lowercase()
        val isPlaylist = url.substringBefore('?').endsWith(".m3u8") || type.contains("mpegurl")
        if (code >= 400) { c.disconnect(); return err(code, "upstream $code") }
        if (isPlaylist) {
            val base = URL(url)
            val text = c.inputStream.bufferedReader().use { it.readText() }
            c.disconnect()
            val out = text.lines().joinToString("\n") { line ->
                val t = line.trim()
                when {
                    t.isEmpty() -> line
                    t.startsWith("#") -> Regex("URI=\"([^\"]+)\"").replace(line) { mr -> "URI=\"" + proxify(URL(base, mr.groupValues[1])) + "\"" }
                    else -> proxify(URL(base, t))
                }
            }
            return WebResourceResponse("application/vnd.apple.mpegurl", "utf-8", 200, "OK", CORS, ByteArrayInputStream(out.toByteArray()))
        }
        val mime = when { type.isNotEmpty() -> type.substringBefore(';'); url.contains(".ts") -> "video/mp2t"; url.contains(".aac") -> "audio/aac"; else -> "application/octet-stream" }
        return WebResourceResponse(mime, null, if (code == 206) 206 else 200, if (code == 206) "Partial Content" else "OK", CORS, c.inputStream)
    }
}
