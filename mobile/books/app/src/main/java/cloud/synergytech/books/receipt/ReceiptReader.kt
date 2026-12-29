package cloud.synergytech.books.receipt

import android.graphics.Bitmap
import android.util.Log
import com.google.mlkit.vision.common.InputImage
import com.google.mlkit.vision.text.TextRecognition
import com.google.mlkit.vision.text.latin.TextRecognizerOptions
import kotlinx.coroutines.CancellationException
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.suspendCancellableCoroutine
import kotlinx.coroutines.withContext
import java.time.LocalDate
import kotlin.coroutines.resume

object ReceiptReader {
    suspend fun read(photo: Bitmap): ReceiptRead = try {
        recognize(photo)
    } catch (e: CancellationException) {
        throw e
    } catch (e: RuntimeException) {
        Log.w("SynergyBooks", "The text reader failed", e)
        ReceiptRead()
    }

    private suspend fun recognize(photo: Bitmap): ReceiptRead = withContext(Dispatchers.Default) {
        val recognizer = TextRecognition.getClient(TextRecognizerOptions.DEFAULT_OPTIONS)
        try {
            val text = suspendCancellableCoroutine { waiting ->
                recognizer.process(InputImage.fromBitmap(photo, 0))
                    .addOnSuccessListener { waiting.resume(it) }
                    .addOnFailureListener { waiting.resume(null) }
            }
            val pieces = text?.textBlocks.orEmpty().flatMap { it.lines }.mapNotNull { line ->
                line.boundingBox?.let { Piece(line.text, it.left, it.top, it.right, it.bottom) }
            }
            ReceiptParser.read(ReceiptParser.rows(pieces), LocalDate.now())
        } finally {
            recognizer.close()
        }
    }
}
