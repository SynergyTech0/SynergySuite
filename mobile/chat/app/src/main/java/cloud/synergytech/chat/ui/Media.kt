package cloud.synergytech.chat.ui

import android.content.Intent
import android.graphics.Bitmap
import android.media.MediaPlayer
import android.media.MediaRecorder
import android.net.Uri
import android.webkit.MimeTypeMap
import android.widget.MediaController
import android.widget.VideoView
import androidx.activity.compose.rememberLauncherForActivityResult
import androidx.activity.result.contract.ActivityResultContracts.RequestPermission
import androidx.compose.foundation.Image
import androidx.compose.foundation.background
import androidx.compose.foundation.gestures.detectTapGestures
import androidx.compose.foundation.gestures.rememberTransformableState
import androidx.compose.foundation.gestures.transformable
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.systemBarsPadding
import androidx.compose.foundation.layout.widthIn
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.automirrored.outlined.OpenInNew
import androidx.compose.material.icons.outlined.AudioFile
import androidx.compose.material.icons.outlined.Close
import androidx.compose.material.icons.outlined.Description
import androidx.compose.material.icons.outlined.Image
import androidx.compose.material.icons.outlined.Pause
import androidx.compose.material.icons.outlined.PlayArrow
import androidx.compose.material.icons.outlined.PlayCircle
import androidx.compose.material.icons.outlined.Share
import androidx.compose.material.icons.outlined.Stop
import androidx.compose.material3.CircularProgressIndicator
import androidx.compose.material3.Icon
import androidx.compose.material3.IconButton
import androidx.compose.material3.LinearProgressIndicator
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.Surface
import androidx.compose.material3.Text
import androidx.compose.material3.TextButton
import androidx.compose.runtime.Composable
import androidx.compose.runtime.DisposableEffect
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableFloatStateOf
import androidx.compose.runtime.mutableIntStateOf
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.geometry.Offset
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.asImageBitmap
import androidx.compose.ui.graphics.graphicsLayer
import androidx.compose.ui.input.pointer.pointerInput
import androidx.compose.ui.layout.ContentScale
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.dp
import androidx.compose.ui.viewinterop.AndroidView
import androidx.compose.ui.window.Dialog
import androidx.compose.ui.window.DialogProperties
import cloud.synergytech.chat.AppModel
import cloud.synergytech.chat.data.ChatError
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.delay
import kotlinx.coroutines.withContext
import java.io.File

fun iconOf(kind: String?) = when (kind) {
    "image" -> Icons.Outlined.Image
    "video" -> Icons.Outlined.PlayCircle
    "audio" -> Icons.Outlined.AudioFile
    else -> Icons.Outlined.Description
}

@Composable
fun rememberFileOpener(model: AppModel, channel: Long, view: (SharedFile) -> Unit): (SharedFile) -> Unit {
    val context = LocalContext.current
    return { file -> if (file.kind == "file") model.openShared(channel, file, context::startActivity) else view(file) }
}

private fun clock(ms: Int) = "%d:%02d".format(ms / 60000, ms / 1000 % 60)

@Composable
fun Player(model: AppModel, channel: Long, file: SharedFile) {
    var player by remember(file.id) { mutableStateOf<MediaPlayer?>(null) }
    var wanted by remember(file.id) { mutableStateOf(false) }
    var playing by remember(file.id) { mutableStateOf(false) }
    var at by remember(file.id) { mutableIntStateOf(0) }
    DisposableEffect(file.id) { onDispose { player?.release(); player = null } }
    LaunchedEffect(wanted) {
        if (!wanted || player != null) return@LaunchedEffect
        try {
            val local = model.file(channel, file)
            val made = MediaPlayer()
            player = made
            withContext(Dispatchers.IO) { made.setDataSource(local.path); made.prepare() }
            made.setOnCompletionListener { playing = false; at = 0 }
            made.start()
            playing = true
        } catch (e: ChatError) {
            model.notice = e.message
        } catch (e: java.io.IOException) {
            model.notice = "This phone can't play ${file.name}."
        }
        wanted = false
    }
    LaunchedEffect(playing) {
        while (playing) {
            at = player?.currentPosition ?: 0
            delay(250)
        }
    }
    Surface(Modifier.padding(top = 4.dp).widthIn(max = 360.dp).fillMaxWidth(), MaterialTheme.shapes.medium, MaterialTheme.colorScheme.surfaceVariant) {
        Row(Modifier.padding(6.dp, 4.dp, 14.dp, 4.dp), Arrangement.spacedBy(8.dp), Alignment.CenterVertically) {
            IconButton({
                val p = player
                if (p == null) wanted = true
                else if (playing) { p.pause(); playing = false }
                else { p.start(); playing = true }
            }, enabled = !wanted) {
                if (wanted) CircularProgressIndicator(Modifier.padding(8.dp), strokeWidth = 2.dp)
                else Icon(if (playing) Icons.Outlined.Pause else Icons.Outlined.PlayArrow, if (playing) "Pause" else "Play", tint = MaterialTheme.colorScheme.primary)
            }
            Column(Modifier.weight(1f)) {
                Text(file.name, maxLines = 1, overflow = TextOverflow.Ellipsis, style = MaterialTheme.typography.bodyMedium)
                val total = if (wanted) 0 else player?.duration?.coerceAtLeast(0) ?: 0
                if (total > 0) {
                    LinearProgressIndicator({ at.toFloat() / total }, Modifier.fillMaxWidth().padding(vertical = 4.dp))
                    Text("${clock(at)} / ${clock(total)}", style = MaterialTheme.typography.labelSmall, color = MaterialTheme.colorScheme.onSurfaceVariant)
                } else if (file.size.isNotEmpty()) Text(file.size, style = MaterialTheme.typography.bodySmall, color = MaterialTheme.colorScheme.onSurfaceVariant)
            }
        }
    }
}

@Composable
fun Viewer(model: AppModel, channel: Long, file: SharedFile, close: () -> Unit) {
    val context = LocalContext.current
    var local by remember(file.id) { mutableStateOf<File?>(null) }
    var image by remember(file.id) { mutableStateOf<Bitmap?>(null) }
    var problem by remember(file.id) { mutableStateOf<String?>(null) }
    LaunchedEffect(file.id) {
        try {
            val got = model.file(channel, file)
            if (file.kind == "image") {
                image = withContext(Dispatchers.IO) { picture(got, 2400) }
                if (image == null) problem = "This phone can't show ${file.name}."
            }
            local = got
        } catch (e: ChatError) {
            problem = e.message
        }
    }
    Dialog(close, DialogProperties(usePlatformDefaultWidth = false, decorFitsSystemWindows = false)) {
        Box(Modifier.fillMaxSize().background(Color.Black)) {
            val got = local
            when {
                problem != null -> Text(problem.orEmpty(), Modifier.align(Alignment.Center).padding(32.dp), color = Color.White)
                got == null -> CircularProgressIndicator(Modifier.align(Alignment.Center))
                file.kind == "image" -> image?.let { Zoom(it, file.name) }
                file.kind == "audio" -> Box(Modifier.align(Alignment.Center).padding(24.dp)) { Player(model, channel, file) }
                else -> AndroidView({
                    VideoView(it).apply {
                        setMediaController(MediaController(it).also { c -> c.setAnchorView(this) })
                        setOnErrorListener { _, _, _ -> problem = "This phone can't play ${file.name}."; true }
                        setOnPreparedListener { start() }
                        setVideoPath(got.path)
                    }
                }, Modifier.align(Alignment.Center).systemBarsPadding(), onRelease = VideoView::stopPlayback)
            }
            Row(Modifier.fillMaxWidth().background(Color.Black.copy(alpha = 0.5f)).systemBarsPadding().padding(4.dp), verticalAlignment = Alignment.CenterVertically) {
                IconButton(close) { Icon(Icons.Outlined.Close, "Close", tint = Color.White) }
                Text(file.name, Modifier.weight(1f), color = Color.White, maxLines = 1, overflow = TextOverflow.Ellipsis)
                if (got != null) {
                    IconButton({
                        val type = MimeTypeMap.getSingleton().getMimeTypeFromExtension(got.extension.lowercase()) ?: "application/octet-stream"
                        val send = Intent(Intent.ACTION_SEND).setType(type).putExtra(Intent.EXTRA_STREAM, model.shareable(got)).addFlags(Intent.FLAG_GRANT_READ_URI_PERMISSION)
                        send.clipData = android.content.ClipData.newRawUri(file.name, model.shareable(got))
                        context.startActivity(Intent.createChooser(send, null))
                    }) { Icon(Icons.Outlined.Share, "Share or save", tint = Color.White) }
                    IconButton({ model.openFile(channel, file, context::startActivity) }) { Icon(Icons.AutoMirrored.Outlined.OpenInNew, "Open in another app", tint = Color.White) }
                }
            }
        }
    }
}

@Composable
private fun Zoom(image: Bitmap, name: String) {
    var scale by remember { mutableFloatStateOf(1f) }
    var move by remember { mutableStateOf(Offset.Zero) }
    val hands = rememberTransformableState { zoom, pan, _ ->
        scale = (scale * zoom).coerceIn(1f, 6f)
        move = if (scale == 1f) Offset.Zero else move + pan
    }
    Image(
        image.asImageBitmap(), name,
        Modifier.fillMaxSize().pointerInput(Unit) { detectTapGestures(onDoubleTap = { scale = if (scale > 1f) 1f else 2.5f; move = Offset.Zero }) }
            .transformable(hands).graphicsLayer(scaleX = scale, scaleY = scale, translationX = move.x, translationY = move.y),
        contentScale = ContentScale.Fit,
    )
}

class Tape(private val model: AppModel, private val context: android.content.Context) {
    private var recorder: MediaRecorder? = null
    private var target: File? = null
    var on by mutableStateOf(false)
        private set

    fun start() {
        val to = model.scratch("Voice clip ${java.time.LocalDateTime.now().format(java.time.format.DateTimeFormatter.ofPattern("yyyy-MM-dd HH.mm.ss"))}.m4a")
        val made = if (android.os.Build.VERSION.SDK_INT >= 31) MediaRecorder(context) else @Suppress("DEPRECATION") MediaRecorder()
        try {
            made.setAudioSource(MediaRecorder.AudioSource.MIC)
            made.setOutputFormat(MediaRecorder.OutputFormat.MPEG_4)
            made.setAudioEncoder(MediaRecorder.AudioEncoder.AAC)
            made.setAudioSamplingRate(44100)
            made.setAudioEncodingBitRate(96000)
            made.setOutputFile(to.path)
            made.prepare()
            made.start()
        } catch (e: Exception) {
            made.release()
            model.notice = "The microphone isn't available right now."
            return
        }
        recorder = made
        target = to
        on = true
    }

    fun stop(keep: Boolean): Uri? {
        val made = recorder ?: return null
        recorder = null
        on = false
        val whole = runCatching { made.stop() }.isSuccess
        made.release()
        val file = target ?: return null
        if (keep && whole) return Uri.fromFile(file)
        file.delete()
        return null
    }
}

@Composable
fun rememberTape(model: AppModel, key: String): Pair<Tape, () -> Unit> {
    val context = LocalContext.current
    val tape = remember(key) { Tape(model, context) }
    DisposableEffect(tape) { onDispose { tape.stop(false) } }
    val ask = rememberLauncherForActivityResult(RequestPermission()) { ok -> if (ok) tape.start() else model.notice = "Chat needs the microphone to record a voice clip." }
    return tape to { ask.launch(android.Manifest.permission.RECORD_AUDIO) }
}

@Composable
fun Recording(tape: Tape, done: (Uri) -> Unit) {
    var seconds by remember { mutableIntStateOf(0) }
    LaunchedEffect(Unit) {
        while (true) {
            delay(1000)
            seconds++
        }
    }
    Row(Modifier.fillMaxWidth().padding(16.dp, 8.dp), Arrangement.spacedBy(8.dp), Alignment.CenterVertically) {
        Text("Recording ${clock(seconds * 1000)}", Modifier.weight(1f), color = MaterialTheme.colorScheme.error)
        TextButton({ tape.stop(false) }) { Text("Cancel") }
        IconButton({ tape.stop(true)?.let(done) }) { Icon(Icons.Outlined.Stop, "Finish recording", tint = MaterialTheme.colorScheme.primary) }
    }
}
