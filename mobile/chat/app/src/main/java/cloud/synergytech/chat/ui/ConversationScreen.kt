package cloud.synergytech.chat.ui

import android.content.ClipData
import androidx.activity.compose.rememberLauncherForActivityResult
import androidx.activity.result.contract.ActivityResultContracts.GetContent
import androidx.compose.foundation.ExperimentalFoundationApi
import androidx.compose.foundation.background
import androidx.compose.foundation.combinedClickable
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.ExperimentalLayoutApi
import androidx.compose.foundation.layout.FlowRow
import androidx.compose.foundation.layout.PaddingValues
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.consumeWindowInsets
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.imePadding
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.foundation.lazy.itemsIndexed
import androidx.compose.foundation.lazy.rememberLazyListState
import androidx.compose.foundation.text.KeyboardOptions
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.automirrored.outlined.ArrowBack
import androidx.compose.material.icons.automirrored.outlined.Reply
import androidx.compose.material.icons.automirrored.outlined.Send
import androidx.compose.material.icons.outlined.AttachFile
import androidx.compose.material.icons.outlined.ContentCopy
import androidx.compose.material.icons.outlined.Delete
import androidx.compose.material.icons.outlined.Edit
import androidx.compose.material3.AlertDialog
import androidx.compose.material3.ExperimentalMaterial3Api
import androidx.compose.material3.HorizontalDivider
import androidx.compose.material3.Icon
import androidx.compose.material3.IconButton
import androidx.compose.material3.LinearProgressIndicator
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.ModalBottomSheet
import androidx.compose.material3.OutlinedTextField
import androidx.compose.material3.Scaffold
import androidx.compose.material3.Surface
import androidx.compose.material3.Text
import androidx.compose.material3.TextButton
import androidx.compose.material3.TopAppBar
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.derivedStateOf
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberCoroutineScope
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.platform.ClipEntry
import androidx.compose.ui.platform.LocalClipboard
import androidx.compose.ui.text.TextRange
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.input.KeyboardCapitalization
import androidx.compose.ui.text.input.TextFieldValue
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import cloud.synergytech.chat.AppModel
import cloud.synergytech.chat.data.Message
import cloud.synergytech.ui.LoadingState
import cloud.synergytech.ui.SynergyListRow
import kotlinx.coroutines.launch
import java.time.Duration
import java.time.Instant
import java.time.LocalDate
import java.time.ZoneId
import java.time.format.DateTimeFormatter
import java.time.format.FormatStyle

val EMOJI = listOf("👍", "❤", "😂", "🎉", "👀", "✅")

private fun local(at: String) = runCatching { Instant.parse(at).atZone(ZoneId.systemDefault()) }.getOrNull()

fun day(at: String): String {
    val date = local(at)?.toLocalDate() ?: return ""
    val today = LocalDate.now()
    return when (date) {
        today -> "Today"
        today.minusDays(1) -> "Yesterday"
        else -> date.format(if (date.year == today.year) DateTimeFormatter.ofPattern("EEEE, MMMM d") else DateTimeFormatter.ofLocalizedDate(FormatStyle.LONG))
    }
}

private fun time(at: String) = local(at)?.format(DateTimeFormatter.ofLocalizedTime(FormatStyle.SHORT)).orEmpty()

private fun follows(before: Message?, now: Message): Boolean {
    if (before == null || before.user_id != now.user_id || before.deleted_at != null || day(before.created_at) != day(now.created_at)) return false
    return runCatching { Duration.between(Instant.parse(before.created_at), Instant.parse(now.created_at)).toMinutes() < 5 }.getOrDefault(false)
}

@OptIn(ExperimentalMaterial3Api::class)
@Composable
fun ConversationScreen(model: AppModel, wide: Boolean) {
    val channel = model.channel ?: return
    val home = model.home ?: return
    val thread = model.thread
    val list = if (thread == null) model.messages else model.replies
    val shown = if (thread == null) list.toList() else listOf(thread) + list
    val names = remember(home) { (home.users + home.apps).map { it.name } }
    var picked by remember { mutableStateOf<Message?>(null) }
    Scaffold(topBar = {
        TopAppBar(
            title = {
                Column {
                    Text(if (thread != null) "Thread" else if (channel.direct) home.title(channel) else "#${home.title(channel)}", maxLines = 1, overflow = TextOverflow.Ellipsis)
                    val under = when {
                        thread != null -> if (channel.direct) home.title(channel) else "#${home.title(channel)}"
                        !model.connected -> "Connecting"
                        channel.direct -> if (channel.other(home.me.id) in model.online) "Online" else ""
                        else -> "${channel.member_count} ${if (channel.member_count == 1) "member" else "members"}"
                    }
                    if (under.isNotEmpty()) Text(under, style = MaterialTheme.typography.labelSmall, color = MaterialTheme.colorScheme.onSurfaceVariant)
                }
            },
            navigationIcon = {
                if (thread != null || !wide) IconButton({ if (thread != null) model.closeThread() else model.leave() }) { Icon(Icons.AutoMirrored.Outlined.ArrowBack, "Back") }
            },
        )
    }) { space ->
        Column(Modifier.padding(space).consumeWindowInsets(space).imePadding().fillMaxSize()) {
            Box(Modifier.weight(1f).fillMaxWidth()) {
                if (model.loading) LoadingState("Opening messages")
                else if (shown.isEmpty()) Text("No messages yet. Say hello.", Modifier.align(Alignment.Center), color = MaterialTheme.colorScheme.onSurfaceVariant)
                else Messages(model, shown, names, thread != null) { picked = it }
            }
            val busy = model.typing.keys.filter { it.first == channel.id && it.second != home.me.id }.mapNotNull { home.person(it.second)?.name }
            if (busy.isNotEmpty()) Text(
                "${busy.joinToString(", ")} ${if (busy.size == 1) "is" else "are"} typing", Modifier.padding(horizontal = 16.dp, vertical = 2.dp),
                style = MaterialTheme.typography.labelSmall, color = MaterialTheme.colorScheme.onSurfaceVariant,
            )
            model.sending?.let { LinearProgressIndicator(Modifier.fillMaxWidth()) }
            Composer(model, channel.id, thread, names, if (thread != null) "Reply" else if (channel.direct) "Message ${home.title(channel)}" else "Message #${home.title(channel)}")
        }
    }
    picked?.let { MessageSheet(model, it) { picked = null } }
}

@Composable
private fun Messages(model: AppModel, shown: List<Message>, names: List<String>, thread: Boolean, pick: (Message) -> Unit) {
    val state = rememberLazyListState()
    val back = remember(shown) { shown.asReversed() }
    val near by remember(thread) { derivedStateOf { !thread && state.layoutInfo.visibleItemsInfo.lastOrNull()?.let { it.index >= state.layoutInfo.totalItemsCount - 8 } == true } }
    LaunchedEffect(near, shown.size) { if (near) model.loadOlder() }
    LaunchedEffect(shown.lastOrNull()?.id) {
        if (shown.lastOrNull()?.user_id == model.me?.id || state.firstVisibleItemIndex <= 2) state.animateScrollToItem(0)
    }
    LazyColumn(Modifier.fillMaxSize(), state, PaddingValues(vertical = 8.dp), reverseLayout = true) {
        itemsIndexed(back, { _, m -> m.id }) { i, m ->
            val before = back.getOrNull(i + 1)
            Column {
                if (before == null || day(before.created_at) != day(m.created_at)) DayLine(day(m.created_at))
                MessageRow(model, m, follows(before, m), names, thread) { pick(m) }
                if (thread && before == null && back.size > 1) HorizontalDivider(Modifier.padding(16.dp, 8.dp))
            }
        }
    }
}

@Composable
private fun DayLine(text: String) {
    Row(Modifier.fillMaxWidth().padding(16.dp, 12.dp), Arrangement.spacedBy(12.dp), Alignment.CenterVertically) {
        HorizontalDivider(Modifier.weight(1f))
        Text(text, style = MaterialTheme.typography.labelSmall, color = MaterialTheme.colorScheme.onSurfaceVariant)
        HorizontalDivider(Modifier.weight(1f))
    }
}

@OptIn(ExperimentalFoundationApi::class, ExperimentalLayoutApi::class)
@Composable
private fun MessageRow(model: AppModel, m: Message, joined: Boolean, names: List<String>, thread: Boolean, pick: () -> Unit) {
    val home = model.home ?: return
    val from = home.person(m.user_id)
    val gone = m.deleted_at != null
    Row(
        Modifier.fillMaxWidth().combinedClickable(enabled = !gone, onLongClickLabel = "Message actions", onLongClick = pick) { if (!thread) model.openThread(m) }
            .padding(16.dp, if (joined) 2.dp else 8.dp, 16.dp, 2.dp),
    ) {
        Box(Modifier.width(48.dp)) { if (!joined) Face(from) }
        Column(Modifier.weight(1f)) {
            if (!joined) Row(verticalAlignment = Alignment.CenterVertically) {
                Text(from?.name ?: "Someone", Modifier.weight(1f, fill = false), maxLines = 1, overflow = TextOverflow.Ellipsis, style = MaterialTheme.typography.bodyLarge, fontWeight = FontWeight.SemiBold)
                if (from?.is_app == true) Text("App", Modifier.padding(start = 6.dp).background(MaterialTheme.colorScheme.surfaceVariant, MaterialTheme.shapes.extraSmall).padding(horizontal = 5.dp), style = MaterialTheme.typography.labelSmall)
                Text(time(m.created_at), Modifier.padding(start = 8.dp), style = MaterialTheme.typography.labelSmall, color = MaterialTheme.colorScheme.onSurfaceVariant)
            }
            if (gone) Text("This message was deleted", style = MaterialTheme.typography.bodyMedium, color = MaterialTheme.colorScheme.onSurfaceVariant)
            else {
                val file = remember(m.body, home.driveUrl) { fileIn(m.body, home.driveUrl) }
                if (file != null) {
                    FileCard(model, m.channel_id, file)
                    if (file.note.isNotEmpty()) Body(file.note, names, Modifier.padding(top = 4.dp))
                } else Body(m.body, names)
                if (m.edited_at != null) Text("edited", style = MaterialTheme.typography.labelSmall, color = MaterialTheme.colorScheme.onSurfaceVariant)
                if (m.app_item != null) ItemCard(model, m)
            }
            if (m.reactions.isNotEmpty()) FlowRow(Modifier.padding(top = 4.dp), Arrangement.spacedBy(6.dp), Arrangement.spacedBy(6.dp)) {
                for ((emoji, by) in m.reactions.groupBy { it.emoji }) {
                    val mine = by.any { it.user_id == home.me.id }
                    Surface({ model.react(m, emoji) }, shape = MaterialTheme.shapes.large, color = if (mine) MaterialTheme.colorScheme.primary.copy(alpha = 0.18f) else MaterialTheme.colorScheme.surfaceVariant) {
                        Text("$emoji ${by.size}", Modifier.padding(10.dp, 4.dp), style = MaterialTheme.typography.labelMedium)
                    }
                }
            }
            if (!thread && m.reply_count > 0) TextButton({ model.openThread(m) }, contentPadding = PaddingValues(0.dp)) { Text("${m.reply_count} ${if (m.reply_count == 1) "reply" else "replies"}") }
        }
    }
}

@OptIn(ExperimentalMaterial3Api::class)
@Composable
private fun MessageSheet(model: AppModel, m: Message, close: () -> Unit) {
    val clipboard = LocalClipboard.current
    val scope = rememberCoroutineScope()
    var sure by remember { mutableStateOf(false) }
    ModalBottomSheet(close) {
        Row(Modifier.fillMaxWidth().padding(horizontal = 12.dp), Arrangement.SpaceBetween) {
            for (e in EMOJI) TextButton({ model.react(m, e); close() }) { Text(e, fontSize = 24.sp) }
        }
        Column(Modifier.padding(bottom = 24.dp)) {
            if (m.parent_id == null && model.thread == null) SynergyListRow("Reply in thread", leading = { Icon(Icons.AutoMirrored.Outlined.Reply, null) }, onClick = { close(); model.openThread(m) })
            SynergyListRow("Copy text", leading = { Icon(Icons.Outlined.ContentCopy, null) }, onClick = {
                scope.launch { clipboard.setClipEntry(ClipEntry(ClipData.newPlainText("Message", m.body))) }.invokeOnCompletion { close() }
            })
            if (m.user_id == model.me?.id) {
                SynergyListRow("Edit", leading = { Icon(Icons.Outlined.Edit, null) }, onClick = { close(); model.editing = m })
                SynergyListRow(if (sure) "Tap again to delete it for everyone" else "Delete", leading = { Icon(Icons.Outlined.Delete, null, tint = MaterialTheme.colorScheme.error) }, onClick = {
                    if (sure) { close(); model.delete(m) } else sure = true
                })
            }
        }
    }
}

@Composable
private fun Composer(model: AppModel, channel: Long, thread: Message?, names: List<String>, hint: String) {
    val key = AppModel.draftKey(channel, thread?.id)
    val kept = model.drafts[key].orEmpty()
    var field by remember(key) { mutableStateOf(TextFieldValue(kept, TextRange(kept.length))) }
    if (field.text != kept) field = TextFieldValue(kept, TextRange(kept.length))
    val file = rememberLauncherForActivityResult(GetContent()) { uri -> uri?.let { model.attach(it, thread) } }
    val typed = remember(field) { Regex("(?:^|\\s)@([^\\s@][^@\\n]{0,30})?$").find(field.text.take(field.selection.start)) }
    if (typed != null) {
        val start = typed.groupValues[1]
        val hits = (names + listOf("everybody", "channel")).distinct().filter { it.startsWith(start, true) && !it.equals(start.trim(), true) }.take(5)
        if (hits.isNotEmpty()) Surface(color = MaterialTheme.colorScheme.surfaceVariant) {
            Column(Modifier.fillMaxWidth()) {
                for (name in hits) SynergyListRow(name, leading = { Face(model.home?.let { h -> (h.users + h.apps).firstOrNull { it.name == name } }, 28.dp) }, onClick = {
                    val head = field.text.take(field.selection.start - start.length) + name + " "
                    val text = head + field.text.drop(field.selection.start)
                    field = TextFieldValue(text, TextRange(head.length))
                    model.drafts[key] = text
                })
            }
        }
    }
    Row(Modifier.fillMaxWidth().padding(4.dp, 6.dp, 8.dp, 8.dp), verticalAlignment = Alignment.Bottom) {
        IconButton({ file.launch("*/*") }, Modifier.padding(bottom = 4.dp), enabled = model.sending == null) { Icon(Icons.Outlined.AttachFile, "Attach a file") }
        OutlinedTextField(
            field, { field = it; model.drafts[key] = it.text.take(8000) }, Modifier.weight(1f), placeholder = { Text(hint, maxLines = 1, overflow = TextOverflow.Ellipsis) },
            maxLines = 6, shape = MaterialTheme.shapes.extraLarge, keyboardOptions = KeyboardOptions(capitalization = KeyboardCapitalization.Sentences),
        )
        Spacer(Modifier.width(4.dp))
        IconButton({ model.send(thread) }, Modifier.padding(bottom = 4.dp).size(48.dp), enabled = field.text.isNotBlank() && model.sending == null) {
            Icon(Icons.AutoMirrored.Outlined.Send, "Send", tint = if (field.text.isNotBlank()) MaterialTheme.colorScheme.primary else MaterialTheme.colorScheme.onSurfaceVariant)
        }
    }
}

@Composable
fun EditDialog(model: AppModel, message: Message) {
    var text by remember(message.id) { mutableStateOf(message.body) }
    AlertDialog(
        onDismissRequest = { model.editing = null },
        confirmButton = { TextButton({ model.saveEdit(text) }, enabled = text.isNotBlank()) { Text("Save") } },
        dismissButton = { TextButton({ model.editing = null }) { Text("Cancel") } },
        title = { Text("Edit message") },
        text = { OutlinedTextField(text, { text = it.take(8000) }, Modifier.fillMaxWidth(), maxLines = 10) },
    )
}
