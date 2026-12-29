package cloud.synergytech.books.receipt

import android.content.Context
import android.graphics.Bitmap
import android.graphics.BitmapFactory
import android.graphics.Color
import android.graphics.ImageDecoder
import android.graphics.Matrix
import android.graphics.pdf.PdfRenderer
import android.media.ExifInterface
import android.net.Uri
import android.os.Build
import android.os.ParcelFileDescriptor
import android.util.Base64
import cloud.synergytech.books.data.ReceiptUpload
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.withContext
import java.io.ByteArrayOutputStream
import java.io.File
import java.io.IOException
import java.util.UUID

class ReceiptPhoto(val preview: Bitmap, val upload: ReceiptUpload)

object ReceiptPhotos {
    private const val LONG_EDGE = 2000
    private const val LIMIT = 3 * 1024 * 1024

    fun newShot(context: Context): File =
        File(context.cacheDir, "photos").apply { mkdirs() }.let { File(it, "${UUID.randomUUID()}.jpg") }

    fun clear(context: Context) {
        File(context.cacheDir, "photos").listFiles()?.forEach { it.delete() }
    }

    suspend fun load(context: Context, uri: Uri): ReceiptPhoto = withContext(Dispatchers.IO) {
        try {
            if (context.contentResolver.getType(uri) == "application/pdf") pdf(context, uri) else image(context, uri)
        } catch (e: SecurityException) {
            throw IOException("That file can't be opened", e)
        }
    }

    private fun image(context: Context, uri: Uri): ReceiptPhoto {
        val bitmap = upright(context, uri)
        val bytes = listOf(85, 70, 50).firstNotNullOfOrNull { quality ->
            ByteArrayOutputStream().also { bitmap.compress(Bitmap.CompressFormat.JPEG, quality, it) }.toByteArray().takeIf { it.size <= LIMIT }
        } ?: throw IOException("That photo is too big")
        return ReceiptPhoto(bitmap, upload("receipt.jpg", "image/jpeg", bytes))
    }

    private fun pdf(context: Context, uri: Uri): ReceiptPhoto {
        val copy = File.createTempFile("receipt", ".pdf", context.cacheDir)
        try {
            context.contentResolver.openInputStream(uri)?.use { input ->
                copy.outputStream().use { output ->
                    val buffer = ByteArray(64 * 1024)
                    var size = 0
                    while (true) {
                        val read = input.read(buffer)
                        if (read < 0) break
                        size += read
                        if (size > LIMIT) throw IOException("Receipts can be up to 3 MB")
                        output.write(buffer, 0, read)
                    }
                }
            } ?: throw IOException("That file can't be opened")
            val page = ParcelFileDescriptor.open(copy, ParcelFileDescriptor.MODE_READ_ONLY).use { file ->
                PdfRenderer(file).use { pdf ->
                    pdf.openPage(0).use { page ->
                        val scale = LONG_EDGE / maxOf(page.width, page.height).toFloat()
                        Bitmap.createBitmap((page.width * scale).toInt(), (page.height * scale).toInt(), Bitmap.Config.ARGB_8888).apply {
                            eraseColor(Color.WHITE)
                            page.render(this, null, null, PdfRenderer.Page.RENDER_MODE_FOR_DISPLAY)
                        }
                    }
                }
            }
            return ReceiptPhoto(page, upload("receipt.pdf", "application/pdf", copy.readBytes()))
        } finally {
            copy.delete()
        }
    }

    private fun upload(name: String, type: String, bytes: ByteArray) =
        ReceiptUpload(name, type, Base64.encodeToString(bytes, Base64.NO_WRAP))

    private fun upright(context: Context, uri: Uri): Bitmap {
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.P) {
            return ImageDecoder.decodeBitmap(ImageDecoder.createSource(context.contentResolver, uri)) { decoder, info, _ ->
                val scale = LONG_EDGE / maxOf(info.size.width, info.size.height).toFloat()
                if (scale < 1f) decoder.setTargetSize((info.size.width * scale).toInt(), (info.size.height * scale).toInt())
                decoder.allocator = ImageDecoder.ALLOCATOR_SOFTWARE
            }
        }
        val files = context.contentResolver
        val size = BitmapFactory.Options().apply { inJustDecodeBounds = true }
        files.openInputStream(uri)?.use { BitmapFactory.decodeStream(it, null, size) }
        var sample = 1
        while (maxOf(size.outWidth, size.outHeight) / (sample * 2) >= LONG_EDGE) sample *= 2
        val raw = files.openInputStream(uri)?.use {
            BitmapFactory.decodeStream(it, null, BitmapFactory.Options().apply { inSampleSize = sample })
        } ?: throw IOException("That photo can't be opened")
        val turn = files.openInputStream(uri)?.use {
            when (ExifInterface(it).getAttributeInt(ExifInterface.TAG_ORIENTATION, ExifInterface.ORIENTATION_NORMAL)) {
                ExifInterface.ORIENTATION_ROTATE_90 -> 90f
                ExifInterface.ORIENTATION_ROTATE_180 -> 180f
                ExifInterface.ORIENTATION_ROTATE_270 -> 270f
                else -> 0f
            }
        } ?: 0f
        return Bitmap.createBitmap(raw, 0, 0, raw.width, raw.height, Matrix().apply { postRotate(turn) }, true)
    }
}
