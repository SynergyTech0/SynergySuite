package cloud.synergytech.chat.ui

import android.content.Intent
import android.graphics.Bitmap
import android.graphics.BitmapFactory
import android.net.Uri
import android.util.LruCache
import androidx.compose.foundation.Image
import androidx.compose.foundation.background
import androidx.compose.foundation.clickable
import androidx.compose.foundation.horizontalScroll
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.IntrinsicSize
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxHeight
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.layout.offset
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.layout.widthIn
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.outlined.AudioFile
import androidx.compose.material.icons.outlined.Description
import androidx.compose.material.icons.outlined.Image
import androidx.compose.material.icons.outlined.PlayCircle
import androidx.compose.material3.DropdownMenu
import androidx.compose.material3.DropdownMenuItem
import androidx.compose.material3.Icon
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.Surface
import androidx.compose.material3.Text
import androidx.compose.material3.TextButton
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.asImageBitmap
import androidx.compose.ui.layout.ContentScale
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.text.LinkAnnotation
import androidx.compose.ui.text.SpanStyle
import androidx.compose.ui.text.TextLinkStyles
import androidx.compose.ui.text.buildAnnotatedString
import androidx.compose.ui.text.font.FontFamily
import androidx.compose.ui.text.font.FontStyle
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.style.TextDecoration
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.text.withLink
import androidx.compose.ui.text.withStyle
import androidx.compose.ui.unit.Dp
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import cloud.synergytech.chat.AppModel
import cloud.synergytech.chat.data.ChatError
import cloud.synergytech.chat.data.Message
import cloud.synergytech.chat.data.Person
import cloud.synergytech.ui.Emerald500
import cloud.synergytech.ui.StatusPill
import cloud.synergytech.ui.Tone
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.withContext
import java.io.File

fun shade(text: String) = runCatching { Color(android.graphics.Color.parseColor(text)) }.getOrDefault(Color(0xFF5B6AF0))

@Composable
fun Face(person: Person?, size: Dp = 36.dp, online: Boolean? = null) {
    val name = person?.name.orEmpty().ifBlank { "?" }
    Box {
        Box(Modifier.size(size).clip(RoundedCornerShape(size / 4)).background(shade(person?.color.orEmpty())), contentAlignment = Alignment.Center) {
            val letters = name.split(' ', '-').filter { it.isNotEmpty() }.take(2).joinToString("") { it.take(1).uppercase() }
            Text(letters, color = Color.White, fontWeight = FontWeight.SemiBold, fontSize = (size.value * 0.38f).sp)
        }
        if (online == true) {
            Box(Modifier.align(Alignment.BottomEnd).offset(3.dp, 3.dp).size(12.dp).background(MaterialTheme.colorScheme.background, CircleShape).padding(2.dp).background(Emerald500, CircleShape))
        }
    }
}

@Composable
fun Body(text: String, names: List<String>, modifier: Modifier = Modifier) {
    val blocks = remember(text, names) { blocks(text, names) }
    val accent = MaterialTheme.colorScheme.primary
    val shade = MaterialTheme.colorScheme.surfaceVariant
    Column(modifier, Arrangement.spacedBy(2.dp)) {
        for (block in blocks) when (block) {
            is Block.Code -> Surface(Modifier.fillMaxWidth().padding(vertical = 4.dp), MaterialTheme.shapes.small, shade) {
                Text(block.text, Modifier.horizontalScroll(rememberScrollState()).padding(10.dp), fontFamily = FontFamily.Monospace, style = MaterialTheme.typography.bodySmall)
            }
            is Block.Words -> {
                val styled = remember(block, accent, shade) {
                    buildAnnotatedString {
                        for (p in block.parts) {
                            val style = SpanStyle(
                                fontWeight = if (p.bold || p.mention) FontWeight.SemiBold else null,
                                fontStyle = if (p.italic) FontStyle.Italic else null,
                                textDecoration = if (p.strike) TextDecoration.LineThrough else null,
                                fontFamily = if (p.code) FontFamily.Monospace else null,
                                background = if (p.code) shade else if (p.mention) accent.copy(alpha = 0.14f) else Color.Unspecified,
                                color = if (p.mention) accent else Color.Unspecified,
                            )
                            if (p.link == null) withStyle(style) { append(p.text) }
                            else withLink(LinkAnnotation.Url(p.link, TextLinkStyles(style.copy(color = accent)))) { append(p.text) }
                        }
                    }
                }
                Row(Modifier.height(IntrinsicSize.Min)) {
                    if (block.quote) Box(Modifier.padding(end = 10.dp).width(3.dp).fillMaxHeight().background(MaterialTheme.colorScheme.outlineVariant))
                    if (block.mark.isNotEmpty()) Text(block.mark, Modifier.width(24.dp), style = MaterialTheme.typography.bodyLarge)
                    Text(styled, style = MaterialTheme.typography.bodyLarge, color = if (block.quote) MaterialTheme.colorScheme.onSurfaceVariant else Color.Unspecified)
                }
            }
        }
    }
}

private val pictures = object : LruCache<String, Bitmap>(48 * 1024 * 1024) {
    override fun sizeOf(key: String, value: Bitmap) = value.allocationByteCount
}

private fun picture(file: File, wide: Int): Bitmap? {
    val size = BitmapFactory.Options().apply { inJustDecodeBounds = true }
    BitmapFactory.decodeFile(file.path, size)
    if (size.outWidth <= 0) return null
    var step = 1
    while (size.outWidth / (step * 2) >= wide || size.outHeight / (step * 2) >= wide * 2) step *= 2
    return BitmapFactory.decodeFile(file.path, BitmapFactory.Options().apply { inSampleSize = step })
}

@Composable
fun FileCard(model: AppModel, channel: Long, file: SharedFile) {
    val context = LocalContext.current
    val open = { model.openFile(channel, file, context::startActivity); Unit }
    if (file.kind == "image") {
        var shown by remember(file.id) { mutableStateOf(pictures[file.id]) }
        var gone by remember(file.id) { mutableStateOf(false) }
        LaunchedEffect(file.id) {
            if (shown == null) {
                shown = try {
                    val local = model.file(channel, file)
                    withContext(Dispatchers.IO) { picture(local, 1080) }?.also { pictures.put(file.id, it) }
                } catch (e: ChatError) {
                    null
                }
                gone = shown == null
            }
        }
        shown?.let {
            Image(
                it.asImageBitmap(), file.name,
                Modifier.padding(top = 4.dp).widthIn(max = 360.dp).heightIn(max = 320.dp).clip(MaterialTheme.shapes.medium).clickable(onClick = open),
                contentScale = ContentScale.Fit,
            )
            return
        }
        if (!gone) {
            Box(Modifier.padding(top = 4.dp).size(220.dp, 140.dp).clip(MaterialTheme.shapes.medium).background(MaterialTheme.colorScheme.surfaceVariant))
            return
        }
    }
    val icon = when (file.kind) {
        "image" -> Icons.Outlined.Image
        "video" -> Icons.Outlined.PlayCircle
        "audio" -> Icons.Outlined.AudioFile
        else -> Icons.Outlined.Description
    }
    Surface(open, Modifier.padding(top = 4.dp), shape = MaterialTheme.shapes.medium, color = MaterialTheme.colorScheme.surfaceVariant) {
        Row(Modifier.padding(12.dp), Arrangement.spacedBy(12.dp), Alignment.CenterVertically) {
            Icon(icon, null, tint = MaterialTheme.colorScheme.primary)
            Column(Modifier.weight(1f, fill = false)) {
                Text(file.name, maxLines = 2, overflow = TextOverflow.Ellipsis, style = MaterialTheme.typography.bodyMedium)
                if (file.size.isNotEmpty()) Text(file.size, style = MaterialTheme.typography.bodySmall, color = MaterialTheme.colorScheme.onSurfaceVariant)
            }
        }
    }
}

@Composable
fun ItemCard(model: AppModel, message: Message) {
    val ref = message.app_item ?: return
    val item = model.items[ref.key]
    val context = LocalContext.current
    LaunchedEffect(ref.key, message.id) { if (ref.app != "crm") model.loadItem(message) }
    if (item == null) {
        if (ref.app == "crm") TextButton({ model.loadItem(message) }) { Text("Show details") }
        return
    }
    Surface(
        { runCatching { context.startActivity(Intent(Intent.ACTION_VIEW, Uri.parse(item.url))) } },
        Modifier.padding(top = 6.dp).widthIn(max = 420.dp).fillMaxWidth(), shape = MaterialTheme.shapes.medium, color = MaterialTheme.colorScheme.surfaceVariant,
    ) {
        Column(Modifier.padding(12.dp), Arrangement.spacedBy(6.dp)) {
            if (item.top.isNotEmpty()) Text(item.top.joinToString(" · "), style = MaterialTheme.typography.labelSmall, color = MaterialTheme.colorScheme.onSurfaceVariant)
            Text(item.title, style = MaterialTheme.typography.titleMedium)
            if (item.state.isNotEmpty()) StatusPill(item.state, if (item.tone == "good") Tone.Good else if (item.tone == "bad") Tone.Bad else Tone.Info)
            if (item.facts.isNotEmpty()) Text(item.facts.joinToString(" · "), style = MaterialTheme.typography.bodySmall, color = MaterialTheme.colorScheme.onSurfaceVariant)
            Row {
                for (action in item.actions) Box {
                    var open by remember { mutableStateOf(false) }
                    TextButton({ open = true }) { Text(action.label) }
                    DropdownMenu(open, { open = false }) {
                        for (o in action.options) DropdownMenuItem({ Text(o.label, fontWeight = if (o.value == action.value) FontWeight.Bold else null) }, {
                            open = false
                            if (o.value != action.value) model.changeItem(message, action.id, o.value)
                        })
                    }
                }
            }
        }
    }
}
