package com.kasume.retrogift

import android.app.Activity
import android.content.Intent
import android.net.Uri
import android.provider.DocumentsContract
import android.provider.DocumentsContract.Document
import android.webkit.WebResourceRequest
import android.webkit.WebResourceResponse
import org.json.JSONArray
import org.json.JSONObject
import java.io.ByteArrayInputStream
import java.io.OutputStream

// Folders for Retro-Gift on Android: the page's "Choose folder" uses Android's own folder picker (Storage Access Framework).
// The person picks the folder; the app keeps permission for it and the page reads/writes only inside folders picked this way.
class Saf(private val act: Activity) {
    private val cr get() = act.contentResolver
    private val outs = HashMap<Int, OutputStream>()
    private var nextOut = 1

    private fun granted(tree: Uri) = cr.persistedUriPermissions.any { it.uri == tree && it.isReadPermission && it.isWritePermission }
    private fun tree(t: String): Uri { val u = Uri.parse(t); require(u.scheme == "content" && granted(u)) { "folder not granted" }; return u }
    private fun doc(t: Uri, id: String) = DocumentsContract.buildDocumentUriUsingTree(t, id)

    fun onPicked(data: Uri?): JSONObject? {
        val u = data ?: return null
        cr.takePersistableUriPermission(u, Intent.FLAG_GRANT_READ_URI_PERMISSION or Intent.FLAG_GRANT_WRITE_URI_PERMISSION)
        val root = DocumentsContract.getTreeDocumentId(u)
        var name = root.substringAfterLast(':').substringAfterLast('/').ifBlank { "Folder" }
        try { cr.query(doc(u, root), arrayOf(Document.COLUMN_DISPLAY_NAME), null, null, null)?.use { if (it.moveToFirst()) name = it.getString(0) ?: name } } catch (_: Exception) {}
        return JSONObject().put("t", u.toString()).put("id", root).put("name", name)
    }

    fun has(t: String): Boolean = try { granted(Uri.parse(t)) } catch (_: Exception) { false }

    fun list(t: String, parent: String): String {
        val tr = tree(t); val out = JSONArray()
        val q = DocumentsContract.buildChildDocumentsUriUsingTree(tr, parent)
        cr.query(q, arrayOf(Document.COLUMN_DOCUMENT_ID, Document.COLUMN_DISPLAY_NAME, Document.COLUMN_MIME_TYPE, Document.COLUMN_SIZE, Document.COLUMN_LAST_MODIFIED), null, null, null)?.use { c ->
            while (c.moveToNext()) out.put(JSONObject().put("id", c.getString(0)).put("name", c.getString(1) ?: "").put("dir", c.getString(2) == Document.MIME_TYPE_DIR)
                .put("size", if (c.isNull(3)) 0 else c.getLong(3)).put("mod", if (c.isNull(4)) 0 else c.getLong(4)))
        }
        return out.toString()
    }

    private fun find(tr: Uri, parent: String, name: String): JSONObject? {
        val a = JSONArray(list(tr.toString(), parent))
        for (i in 0 until a.length()) { val o = a.getJSONObject(i); if (o.getString("name") == name) return o }
        return null
    }

    fun child(t: String, parent: String, name: String, dir: Boolean, create: Boolean): String {
        val tr = tree(t)
        require(name.isNotBlank() && !name.contains('/') && name != "." && name != "..") { "bad name" }
        find(tr, parent, name)?.let { if (it.getBoolean("dir") != dir) return "type"; return it.toString() }
        if (!create) return ""
        val made = DocumentsContract.createDocument(cr, doc(tr, parent), if (dir) Document.MIME_TYPE_DIR else "application/octet-stream", name) ?: return ""
        val id = DocumentsContract.getDocumentId(made)
        return JSONObject().put("id", id).put("name", name).put("dir", dir).put("size", 0).put("mod", System.currentTimeMillis()).toString()
    }

    fun openWrite(t: String, id: String): Int {
        val o = cr.openOutputStream(doc(tree(t), id), "wt") ?: return 0
        synchronized(outs) { val h = nextOut++; outs[h] = o; return h }
    }
    fun write(h: Int, b64: String) { val o = synchronized(outs) { outs[h] } ?: throw IllegalStateException("closed"); o.write(android.util.Base64.decode(b64, android.util.Base64.DEFAULT)) }
    fun close(h: Int) { val o = synchronized(outs) { outs.remove(h) } ?: return; o.flush(); o.close() }

    fun remove(t: String, parent: String, name: String): Boolean { val tr = tree(t); val o = find(tr, parent, name) ?: return false; return DocumentsContract.deleteDocument(cr, doc(tr, o.getString("id"))) }

    // https://oasis.saf/f?t=<tree>&d=<doc id> streams a file from a picked folder back to the page
    fun serve(r: WebResourceRequest): WebResourceResponse {
        val cors = mapOf("Access-Control-Allow-Origin" to "*", "Cache-Control" to "no-store")
        return try {
            val tr = tree(r.url.getQueryParameter("t") ?: "")
            val ins = cr.openInputStream(doc(tr, r.url.getQueryParameter("d") ?: "")) ?: throw IllegalStateException("missing")
            WebResourceResponse("application/octet-stream", null, 200, "OK", cors, ins)
        } catch (e: Exception) { WebResourceResponse("text/plain", "utf-8", 404, "Not Found", cors, ByteArrayInputStream((e.message ?: "error").toByteArray())) }
    }
}
