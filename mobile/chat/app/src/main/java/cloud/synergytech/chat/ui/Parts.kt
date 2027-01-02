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
import androidx.compose.foundation.text.InlineTextContent
import androidx.compose.foundation.text.appendInlineContent
import androidx.compose.foundation.verticalScroll
import androidx.compose.material3.AlertDialog
import androidx.compose.material3.DropdownMenu
import androidx.compose.material3.DropdownMenuItem
import androidx.compose.material3.Icon
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.OutlinedTextField
import androidx.compose.material3.RadioButton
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
import androidx.compose.ui.text.Placeholder
import androidx.compose.ui.text.PlaceholderVerticalAlign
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
import cloud.synergytech.chat.data.CardOptions
import cloud.synergytech.chat.data.ChatError
import cloud.synergytech.chat.data.Message
import cloud.synergytech.chat.data.Person
import cloud.synergytech.ui.Emerald500
import cloud.synergytech.ui.StatusPill
import cloud.synergytech.ui.Tone
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.withContext
import kotlinx.serialization.json.JsonElement
import kotlinx.serialization.json.JsonNull
import kotlinx.serialization.json.JsonPrimitive
import java.io.File
import java.time.Instant
import java.time.LocalDate
import java.time.ZoneOffset
import java.time.format.DateTimeFormatter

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
fun EmojiMark(model: AppModel, text: String, size: Dp) {
    if (text.isEmpty()) return
    val custom = model.home?.emoji?.firstOrNull { ":${it.name}:" == text }
    if (custom == null) return Text(text, maxLines = 1, fontSize = (size.value * 0.86f).sp, lineHeight = size.value.sp)
    val key = "emoji/${custom.id}"
    var shown by remember(key) { mutableStateOf(pictures[key]) }
    LaunchedEffect(key) {
        if (shown != null) return@LaunchedEffect
        shown = try {
            val local = model.emojiFile(custom.id)
            withContext(Dispatchers.IO) { picture(local, 96) }?.also { pictures.put(key, it) }
        } catch (e: ChatError) {
            null
        }
    }
    Box(Modifier.size(size)) { shown?.let { Image(it.asImageBitmap(), text, Modifier.fillMaxWidth().fillMaxHeight(), contentScale = ContentScale.Fit) } }
}

@Composable
fun StatusMark(model: AppModel, person: Person?, size: Dp = 18.dp) {
    if (person?.hasStatus() == true) EmojiMark(model, person.status_emoji.ifEmpty { "💬" }, size)
}

@Composable
fun Body(model: AppModel, text: String, names: List<String>, modifier: Modifier = Modifier) {
    val custom = model.home?.emoji.orEmpty()
    val blocks = remember(text, names, custom) { blocks(text, names, custom.map { it.name }) }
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
                            if (p.emoji != null) appendInlineContent(p.emoji, p.text)
                            else if (p.link == null) withStyle(style) { append(p.text) }
                            else withLink(LinkAnnotation.Url(p.link, TextLinkStyles(style.copy(color = accent)))) { append(p.text) }
                        }
                    }
                }
                Row(Modifier.height(IntrinsicSize.Min)) {
                    if (block.quote) Box(Modifier.padding(end = 10.dp).width(3.dp).fillMaxHeight().background(MaterialTheme.colorScheme.outlineVariant))
                    if (block.mark.isNotEmpty()) Text(block.mark, Modifier.width(24.dp), style = MaterialTheme.typography.bodyLarge)
                    val drawn = remember(block) {
                        block.parts.mapNotNull { it.emoji }.associateWith { name ->
                            InlineTextContent(Placeholder(22.sp, 22.sp, PlaceholderVerticalAlign.TextCenter)) { EmojiMark(model, ":$name:", 22.dp) }
                        }
                    }
                    Text(styled, style = MaterialTheme.typography.bodyLarge, color = if (block.quote) MaterialTheme.colorScheme.onSurfaceVariant else Color.Unspecified, inlineContent = drawn)
                }
            }
        }
    }
}

private val pictures = object : LruCache<String, Bitmap>(48 * 1024 * 1024) {
    override fun sizeOf(key: String, value: Bitmap) = value.allocationByteCount
}

fun picture(file: File, wide: Int): Bitmap? {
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
    var viewing by remember(file.id) { mutableStateOf(false) }
    val open = { if (file.kind == "file") model.openFile(channel, file, context::startActivity) else viewing = true; Unit }
    if (viewing) Viewer(model, channel, file) { viewing = false }
    if (file.kind == "audio") return Player(model, channel, file)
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
    Surface(open, Modifier.padding(top = 4.dp), shape = MaterialTheme.shapes.medium, color = MaterialTheme.colorScheme.surfaceVariant) {
        Row(Modifier.padding(12.dp), Arrangement.spacedBy(12.dp), Alignment.CenterVertically) {
            Icon(iconOf(file.kind), null, tint = MaterialTheme.colorScheme.primary)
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
    var answering by remember { mutableStateOf(false) }
    item?.reply?.let { if (answering) ReplyDialog(model, message, it.to) { answering = false } }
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
            Row(Modifier.horizontalScroll(rememberScrollState())) {
                if (item.reply != null) TextButton({ answering = true }) { Text("Reply") }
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

@Composable
private fun ReplyDialog(model: AppModel, message: Message, to: String, close: () -> Unit) {
    var text by remember { mutableStateOf("") }
    var email by remember { mutableStateOf(false) }
    AlertDialog(
        onDismissRequest = close,
        confirmButton = { TextButton({ model.replyItem(message, text.trim(), email, close) }, enabled = text.isNotBlank()) { Text(if (email) "Send email" else "Add note") } },
        dismissButton = { TextButton(close) { Text("Cancel") } },
        title = { Text("Reply") },
        text = {
            Column {
                for ((value, label) in listOf(false to "Staff note", true to "Email $to")) {
                    Row(verticalAlignment = Alignment.CenterVertically) { RadioButton(email == value, { email = value }); Text(label) }
                }
                OutlinedTextField(text, { text = it.take(8000) }, Modifier.fillMaxWidth(), minLines = 3, maxLines = 8, placeholder = { Text(if (email) "Write to $to" else "Only staff see this on the ticket") })
            }
        },
    )
}

@Composable
fun PlannerCard(model: AppModel, message: Message, id: String) {
    val card = model.cards[id]
    val context = LocalContext.current
    val work = rememberWork(model)
    var options by remember(id) { mutableStateOf<CardOptions?>(null) }
    var picking by remember(id) { mutableStateOf("") }
    LaunchedEffect(id) { if (card == null) model.loadCard(id) }
    if (card == null) return
    fun change(vararg what: Pair<String, JsonElement>) = work.run { model.cards[id] = model.calls.changeCard(id, message.channel_id, what.toMap()) }
    fun open(what: String) {
        if (options != null) picking = what
        else work.run {
            options = model.calls.cardOptions(id, message.channel_id)
            picking = what
        }
    }
    Surface(
        { runCatching { context.startActivity(Intent(Intent.ACTION_VIEW, Uri.parse(card.url))) } },
        Modifier.padding(top = 6.dp).widthIn(max = 420.dp).fillMaxWidth(), shape = MaterialTheme.shapes.medium, color = MaterialTheme.colorScheme.surfaceVariant,
    ) {
        Column(Modifier.padding(12.dp), Arrangement.spacedBy(6.dp)) {
            Text(listOfNotNull(card.key, card.board).joinToString(" · "), style = MaterialTheme.typography.labelSmall, color = MaterialTheme.colorScheme.onSurfaceVariant)
            Text(card.title, style = MaterialTheme.typography.titleMedium, textDecoration = if (card.done) TextDecoration.LineThrough else null)
            StatusPill(card.list.ifEmpty { if (card.done) "Done" else "Open" }, if (card.done) Tone.Good else Tone.Info)
            val due = card.dueDate?.let { runCatching { Instant.parse(it).atZone(ZoneOffset.UTC).toLocalDate() }.getOrNull() }
            val people = (listOfNotNull(card.assignee?.name) + card.members).distinct()
            val facts = listOfNotNull(due?.let { "Due ${it.format(DateTimeFormatter.ofPattern("MMM d"))}" }, people.joinToString(", ").ifEmpty { null })
            if (facts.isNotEmpty()) Text(
                facts.joinToString(" · "), style = MaterialTheme.typography.bodySmall,
                color = if (due != null && !card.done && due < LocalDate.now()) MaterialTheme.colorScheme.error else MaterialTheme.colorScheme.onSurfaceVariant,
            )
            Row(Modifier.horizontalScroll(rememberScrollState())) {
                if (card.canChange) {
                    TextButton({ open("move") }, enabled = !work.busy) { Text("Move") }
                    TextButton({ open("assign") }, enabled = !work.busy) { Text("Assign") }
                    TextButton({ change("done" to JsonPrimitive(!card.done)) }, enabled = !work.busy) { Text(if (card.done) "Reopen" else "Done") }
                }
                TextButton({ open("agent") }, enabled = !work.busy) { Text("Ask an agent") }
            }
            work.problem?.let { Text(it, style = MaterialTheme.typography.bodySmall, color = MaterialTheme.colorScheme.error) }
        }
    }
    val all = options ?: return
    val (title, rows) = when (picking) {
        "move" -> "Move to" to all.lists.filter { it.id != card.listId }.map { it.id to it.title }
        "assign" -> "Assign to" to (if (card.assignee != null) listOf("" to "Nobody") else emptyList()) + all.people.filter { it.id != card.assignee?.id }.map { it.id to if (it.me) "${it.name} (you)" else it.name }
        "agent" -> "Ask" to all.agents.map { "${it.id}" to it.name }
        else -> return
    }
    AlertDialog(
        onDismissRequest = { picking = "" },
        confirmButton = { TextButton({ picking = "" }) { Text("Cancel") } },
        title = { Text(title) },
        text = {
            Column(Modifier.verticalScroll(rememberScrollState())) {
                if (rows.isEmpty()) Text(if (picking == "agent") "No agents are in this conversation." else "There is nowhere else to pick.")
                for ((value, label) in rows) TextButton({
                    val what = picking
                    picking = ""
                    when (what) {
                        "move" -> change("listId" to JsonPrimitive(value))
                        "assign" -> change("assigneeId" to if (value.isEmpty()) JsonNull else JsonPrimitive(value))
                        else -> work.run { model.calls.handCard(id, message.channel_id, message.id, value.toLong()) }
                    }
                }, Modifier.fillMaxWidth()) { Text(label, Modifier.fillMaxWidth()) }
            }
        },
    )
}
