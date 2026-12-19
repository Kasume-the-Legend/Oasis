package com.kasume.retrogift

import android.content.ContentProvider
import android.content.ContentValues
import android.database.Cursor
import android.database.MatrixCursor
import android.net.Uri
import android.os.ParcelFileDescriptor
import android.provider.OpenableColumns
import java.io.File

/** Serves the one file the page just handed over (cache/share) to the app the user picks in the share sheet. */
class ShareProvider : ContentProvider() {
    private fun fileOf(uri: Uri): File? {
        val name = uri.lastPathSegment ?: return null
        val dir = File(context!!.cacheDir, "share")
        val f = File(dir, name)
        return if (f.canonicalPath.startsWith(dir.canonicalPath + File.separator) && f.exists()) f else null
    }
    override fun onCreate() = true
    override fun getType(uri: Uri): String = "application/octet-stream"
    override fun openFile(uri: Uri, mode: String): ParcelFileDescriptor? =
        fileOf(uri)?.let { ParcelFileDescriptor.open(it, ParcelFileDescriptor.MODE_READ_ONLY) }
    override fun query(uri: Uri, p: Array<out String>?, s: String?, a: Array<out String>?, o: String?): Cursor? {
        val f = fileOf(uri) ?: return null
        return MatrixCursor(arrayOf(OpenableColumns.DISPLAY_NAME, OpenableColumns.SIZE)).apply { addRow(arrayOf<Any>(f.name, f.length())) }
    }
    override fun insert(uri: Uri, v: ContentValues?): Uri? = null
    override fun delete(uri: Uri, s: String?, a: Array<out String>?) = 0
    override fun update(uri: Uri, v: ContentValues?, s: String?, a: Array<out String>?) = 0
}
