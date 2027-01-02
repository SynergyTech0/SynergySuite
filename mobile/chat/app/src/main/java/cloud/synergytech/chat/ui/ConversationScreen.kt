package cloud.synergytech.chat.ui

import android.Manifest
import android.content.ClipData
import android.content.pm.PackageManager
import android.net.Uri
import androidx.activity.compose.rememberLauncherForActivityResult
import androidx.activity.result.PickVisualMediaRequest
import androidx.activity.result.contract.ActivityResultContracts.CaptureVideo
import androidx.activity.result.contract.ActivityResultContracts.GetMultipleContents
import androidx.activity.result.contract.ActivityResultContracts.PickMultipleVisualMedia
import androidx.activity.result.contract.ActivityResultContracts.PickVisualMedia.ImageAndVideo
import androidx.activity.result.contract.ActivityResultContracts.RequestPermission
import androidx.activity.result.contract.ActivityResultContracts.TakePicture
import androidx.compose.foundation.ExperimentalFoundationApi
import androidx.compose.foundation.background
import androidx.compose.foundation.clickable
import androidx.compose.foundation.combinedClickable
import androidx.compose.foundation.horizontalScroll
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
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.layout.imePadding
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.layout.widthIn
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.foundation.lazy.itemsIndexed
import androidx.compose.foundation.lazy.rememberLazyListState
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.text.KeyboardOptions
import androidx.compose.foundation.verticalScroll
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.automirrored.outlined.ArrowBack
import androidx.compose.material.icons.automirrored.outlined.FormatListBulleted
import androidx.compose.material.icons.automirrored.outlined.Reply
import androidx.compose.material.icons.automirrored.outlined.Send
import androidx.compose.material.icons.outlined.Add
import androidx.compose.material.icons.outlined.AddReaction
import androidx.compose.material.icons.outlined.Alarm
import androidx.compose.material.icons.outlined.AlternateEmail
import androidx.compose.material.icons.outlined.AttachFile
import androidx.compose.material.icons.outlined.BookmarkBorder
import androidx.compose.material.icons.outlined.BookmarkRemove
import androidx.compose.material.icons.outlined.Checklist
import androidx.compose.material.icons.outlined.Close
import androidx.compose.material.icons.outlined.Code
import androidx.compose.material.icons.outlined.ContentCopy
import androidx.compose.material.icons.outlined.DataObject
import androidx.compose.material.icons.outlined.Delete
import androidx.compose.material.icons.outlined.Draw
import androidx.compose.material.icons.outlined.Edit
import androidx.compose.material.icons.outlined.EmojiEmotions
import androidx.compose.material.icons.outlined.FormatBold
import androidx.compose.material.icons.outlined.FormatItalic
import androidx.compose.material.icons.outlined.FormatListNumbered
import androidx.compose.material.icons.outlined.FormatQuote
import androidx.compose.material.icons.outlined.FormatStrikethrough
import androidx.compose.material.icons.outlined.Headphones
import androidx.compose.material.icons.outlined.Image
import androidx.compose.material.icons.outlined.Link
import androidx.compose.material.icons.outlined.MarkChatUnread
import androidx.compose.material.icons.outlined.Mic
import androidx.compose.material.icons.outlined.MoreVert
import androidx.compose.material.icons.outlined.PhotoCamera
import androidx.compose.material.icons.outlined.PushPin
import androidx.compose.material.icons.outlined.Schedule
import androidx.compose.material.icons.outlined.TextFormat
import androidx.compose.material.icons.outlined.Videocam
import androidx.compose.material.icons.outlined.ViewKanban
import androidx.compose.material3.AlertDialog
import androidx.compose.material3.ExperimentalMaterial3Api
import androidx.compose.material3.HorizontalDivider
import androidx.compose.material3.Icon
import androidx.compose.material3.IconButton
import androidx.compose.material3.InputChip
import androidx.compose.material3.LinearProgressIndicator
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.ModalBottomSheet
import androidx.compose.material3.OutlinedTextField
import androidx.compose.material3.Scaffold
import androidx.compose.material3.Surface
import androidx.compose.material3.Text
import androidx.compose.material3.TextButton
import androidx.compose.material3.TextField
import androidx.compose.material3.TextFieldDefaults
import androidx.compose.material3.TopAppBar
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.derivedStateOf
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberCoroutineScope
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.focus.FocusRequester
import androidx.compose.ui.focus.focusRequester
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.vector.ImageVector
import androidx.compose.ui.platform.ClipEntry
import androidx.compose.ui.platform.LocalClipboard
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.platform.LocalUriHandler
import androidx.compose.ui.semantics.Role
import androidx.compose.ui.text.TextRange
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.input.KeyboardCapitalization
import androidx.compose.ui.text.input.TextFieldValue
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.dp
import cloud.synergytech.chat.AppModel
import cloud.synergytech.chat.CardDraft
import cloud.synergytech.chat.Panel
import cloud.synergytech.chat.data.Channel
import cloud.synergytech.chat.data.Message
import cloud.synergytech.chat.data.Person
import cloud.synergytech.ui.LoadingState
import cloud.synergytech.ui.SynergyListRow
import kotlinx.coroutines.delay
import kotlinx.coroutines.launch
import java.io.File
import java.time.Duration
import java.time.Instant
import java.time.LocalDate
import java.time.ZoneId
import java.time.ZonedDateTime
import java.time.format.DateTimeFormatter
import java.time.format.FormatStyle

private val SUITE_APPS = setOf("Planner", "Desk", "CRM", "Calendar", "Status")
private val MORE_EMOJI = "😀 😂 😊 😍 🤔 👍 👎 👏 🙌 🔥 🎉 ❤ ✅ ❌ 👀 💯 🚀 😅 🙏 😎 🥳 💪 😉 😢 😡 😮 😴 🤝 👋 🤷 🤦 💡 ⚠️ ⏰ 📌 📞 💰 ☕ 🍕 🎂".split(' ')
val EMOJI = listOf("👍", "❤", "😂", "🎉", "👀", "✅")

private fun local(at: String) = runCatching { Instant.parse(at).atZone(ZoneId.systemDefault()) }.getOrNull()

fun day(at: String): String {
    val date = local(at)?.toLocalDate() ?: return ""
    val today = LocalDate.now()
    return when (date) {
        today -> "Today"
        today.minusDays(1) -> "Yesterday"
        today.plusDays(1) -> "Tomorrow"
        else -> date.format(if (date.year == today.year) DateTimeFormatter.ofPattern("EEEE, MMMM d") else DateTimeFormatter.ofLocalizedDate(FormatStyle.LONG))
    }
}

private fun time(at: String) = local(at)?.format(DateTimeFormatter.ofLocalizedTime(FormatStyle.SHORT)).orEmpty()

fun moment(at: String): String {
    val day = day(at)
    return time(at) + if (day == "Today" || day == "Tomorrow" || day == "Yesterday") " ${day.lowercase()}" else ", $day"
}

fun moment(at: Instant) = moment("$at")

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
    val names = remember(home, channel.id) { (home.users + home.apps.filter { if (it.channel_id == null) it.name in SUITE_APPS else it.channel_id == channel.id }).map { it.name } + home.groups.map { it.handle } }
    val links = LocalUriHandler.current
    var picked by remember { mutableStateOf<Message?>(null) }
    var reminding by remember { mutableStateOf<Message?>(null) }
    Scaffold(topBar = {
        TopAppBar(
            title = {
                Column(Modifier.fillMaxWidth().clickable(enabled = thread == null, onClickLabel = "Conversation details") { model.panel = Panel.DETAILS }) {
                    Text(if (thread != null) "Thread" else if (channel.direct) home.title(channel) else "#${home.title(channel)}", maxLines = 1, overflow = TextOverflow.Ellipsis)
                    val under = when {
                        thread != null -> if (channel.direct) home.title(channel) else "#${home.title(channel)}"
                        !model.connected -> "Connecting"
                        channel.archived -> "Archived"
                        channel.group -> "${channel.member_ids.size} people"
                        channel.direct -> home.person(channel.other(home.me.id)).let { listOfNotNull(if (it?.id in model.online) "Online" else null, it?.takeIf(Person::hasStatus)?.status_text?.ifBlank { null }).joinToString(" · ") }
                        else -> "${channel.member_count} ${if (channel.member_count == 1) "member" else "members"}"
                    }
                    if (under.isNotEmpty()) Text(under, style = MaterialTheme.typography.labelSmall, color = MaterialTheme.colorScheme.onSurfaceVariant)
                }
            },
            navigationIcon = {
                if (thread != null || !wide) IconButton({ if (thread != null) model.closeThread() else model.leave() }) { Icon(Icons.AutoMirrored.Outlined.ArrowBack, "Back") }
            },
            actions = {
                if (thread == null) {
                    if (!channel.archived) IconButton({ model.huddle(channel, links::openUri) }) { Icon(Icons.Outlined.Headphones, "Start a huddle") }
                    IconButton({ model.panel = Panel.DETAILS }) { Icon(Icons.Outlined.MoreVert, "Conversation details") }
                }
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
            model.sending?.let {
                Text(it, Modifier.padding(16.dp, 2.dp), style = MaterialTheme.typography.labelSmall, color = MaterialTheme.colorScheme.onSurfaceVariant)
                LinearProgressIndicator(Modifier.fillMaxWidth())
            }
            if (channel.archived) Surface(tonalElevation = 2.dp) {
                Row(Modifier.fillMaxWidth().padding(16.dp, 8.dp), verticalAlignment = Alignment.CenterVertically) {
                    Text("This channel is archived. You can read it, but nobody can post.", Modifier.weight(1f), style = MaterialTheme.typography.bodyMedium, color = MaterialTheme.colorScheme.onSurfaceVariant)
                    if (channel.archivable && channel.created_by == home.me.id) TextButton({ model.archive(channel, false) }) { Text("Unarchive") }
                }
            } else Composer(model, channel, thread, names, if (thread != null) "Reply" else if (channel.direct) "Message ${home.title(channel)}" else "Message #${home.title(channel)}")
        }
    }
    picked?.let { MessageSheet(model, channel, it, { reminding = it }) { picked = null } }
    reminding?.let { m -> WhenSheet("Remind me about this", remindTimes(ZonedDateTime.now()), { reminding = null }) { model.remind(m, it) } }
}

@Composable
private fun Messages(model: AppModel, shown: List<Message>, names: List<String>, thread: Boolean, pick: (Message) -> Unit) {
    val state = rememberLazyListState()
    val back = remember(shown) { shown.asReversed() }
    val near by remember(thread) { derivedStateOf { !thread && state.layoutInfo.visibleItemsInfo.lastOrNull()?.let { it.index >= state.layoutInfo.totalItemsCount - 8 } == true } }
    LaunchedEffect(near, shown.size) { if (near) model.loadOlder() }
    LaunchedEffect(model.jump, shown.size) {
        val at = model.jump?.let { id -> back.indexOfFirst { it.id == id } } ?: -1
        if (at >= 0) {
            state.scrollToItem(at, -200)
            delay(2500)
            model.jump = null
        }
    }
    LaunchedEffect(shown.lastOrNull()?.id) {
        if (model.jump != null) return@LaunchedEffect
        if (shown.lastOrNull()?.user_id == model.me?.id || state.firstVisibleItemIndex <= 2) state.animateScrollToItem(0)
    }
    LazyColumn(Modifier.fillMaxSize(), state, PaddingValues(vertical = 8.dp), reverseLayout = true) {
        itemsIndexed(back, { _, m -> m.id }) { i, m ->
            val before = back.getOrNull(i + 1)
            Column(if (m.id == model.jump) Modifier.background(MaterialTheme.colorScheme.secondaryContainer) else Modifier) {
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
                if (from?.hasStatus() == true) Box(Modifier.padding(start = 6.dp)) { StatusMark(model, from) }
                if (from?.is_app == true) Text("App", Modifier.padding(start = 6.dp).background(MaterialTheme.colorScheme.surfaceVariant, MaterialTheme.shapes.extraSmall).padding(horizontal = 5.dp), style = MaterialTheme.typography.labelSmall)
                Text(time(m.created_at), Modifier.padding(start = 8.dp), style = MaterialTheme.typography.labelSmall, color = MaterialTheme.colorScheme.onSurfaceVariant)
            }
            if (gone) Text("This message was deleted", style = MaterialTheme.typography.bodyMedium, color = MaterialTheme.colorScheme.onSurfaceVariant)
            else {
                val file = remember(m.body, home.driveUrl) { fileIn(m.body, home.driveUrl) }
                if (file != null) {
                    FileCard(model, m.channel_id, file)
                    if (file.note.isNotEmpty()) Body(model, file.note, names, Modifier.padding(top = 4.dp))
                } else Body(model, m.body, names)
                val marks = listOfNotNull("Pinned".takeIf { m.pinned }, "Saved".takeIf { m.id in home.saved }, "edited".takeIf { m.edited_at != null })
                if (marks.isNotEmpty()) Text(marks.joinToString(" · "), style = MaterialTheme.typography.labelSmall, color = MaterialTheme.colorScheme.onSurfaceVariant)
                if (m.app_item != null) ItemCard(model, m)
                for (id in remember(m.body, home.plannerUrl) { cardsIn(m.body, home.plannerUrl) }) PlannerCard(model, m, id)
                for (url in remember(m.body) { loopsIn(m.body, model.sibling("loop")) }) {
                    val links = LocalUriHandler.current
                    Surface({ links.openUri(url) }, Modifier.padding(top = 6.dp), shape = MaterialTheme.shapes.medium, color = MaterialTheme.colorScheme.surfaceVariant) {
                        Row(Modifier.padding(12.dp), Arrangement.spacedBy(12.dp), Alignment.CenterVertically) {
                            Icon(Icons.Outlined.Checklist, null, tint = MaterialTheme.colorScheme.primary)
                            Text("Open the live list, poll or table")
                        }
                    }
                }
            }
            if (m.reactions.isNotEmpty()) FlowRow(Modifier.padding(top = 4.dp), Arrangement.spacedBy(6.dp), Arrangement.spacedBy(6.dp)) {
                for ((emoji, by) in m.reactions.groupBy { it.emoji }) {
                    val mine = by.any { it.user_id == home.me.id }
                    Surface({ model.react(m, emoji) }, enabled = model.channel?.archived != true, shape = MaterialTheme.shapes.large, color = if (mine) MaterialTheme.colorScheme.primary.copy(alpha = 0.18f) else MaterialTheme.colorScheme.surfaceVariant) {
                        Row(Modifier.padding(10.dp, 4.dp), Arrangement.spacedBy(4.dp), Alignment.CenterVertically) {
                            EmojiMark(model, emoji, 16.dp)
                            Text("${by.size}", style = MaterialTheme.typography.labelMedium)
                        }
                    }
                }
            }
            if (!thread && m.reply_count > 0) TextButton({ model.openThread(m) }, contentPadding = PaddingValues(0.dp)) { Text("${m.reply_count} ${if (m.reply_count == 1) "reply" else "replies"}") }
        }
    }
}

@OptIn(ExperimentalMaterial3Api::class)
@Composable
private fun MessageSheet(model: AppModel, channel: Channel, m: Message, remind: () -> Unit, close: () -> Unit) {
    val basics = model.home?.basics == true
    val saved = m.id in model.home?.saved.orEmpty()
    val clipboard = LocalClipboard.current
    val scope = rememberCoroutineScope()
    var sure by remember { mutableStateOf(false) }
    var more by remember { mutableStateOf(false) }
    ModalBottomSheet(close) {
        if (!channel.archived) Row(Modifier.fillMaxWidth().padding(horizontal = 8.dp), Arrangement.SpaceBetween) {
            for (e in EMOJI) Emoji(model, e) { model.react(m, e); close() }
            IconButton({ more = !more }) { Icon(Icons.Outlined.AddReaction, "More reactions") }
        }
        if (more) EmojiGrid(model) { model.react(m, it); close() }
        Column(Modifier.verticalScroll(rememberScrollState()).padding(bottom = 24.dp)) {
            if (m.parent_id == null && model.thread == null) SynergyListRow("Reply in thread", leading = { Icon(Icons.AutoMirrored.Outlined.Reply, null) }, onClick = { close(); model.openThread(m) })
            if (basics) {
                SynergyListRow(if (saved) "Remove from Later" else "Save for later", leading = { Icon(if (saved) Icons.Outlined.BookmarkRemove else Icons.Outlined.BookmarkBorder, null) }, onClick = { close(); model.save(m.id, !saved) })
                SynergyListRow("Remind me about this", leading = { Icon(Icons.Outlined.Alarm, null) }, onClick = { close(); remind() })
                if (m.parent_id == null) SynergyListRow("Mark as unread from here", leading = { Icon(Icons.Outlined.MarkChatUnread, null) }, onClick = { close(); model.markUnread(m) })
                if (!channel.archived) SynergyListRow(if (m.pinned) "Unpin" else "Pin to this conversation", leading = { Icon(Icons.Outlined.PushPin, null) }, onClick = { close(); model.pin(m, !m.pinned) })
            }
            if (!channel.archived) SynergyListRow("Create a Planner card", leading = { Icon(Icons.Outlined.ViewKanban, null) }, onClick = {
                val text = plainText(m.body).trim()
                close()
                model.card = CardDraft(text.lineSequence().firstOrNull().orEmpty().take(300), if (text.contains('\n') || text.length > 300) text else "", m)
            })
            SynergyListRow("Copy link", leading = { Icon(Icons.Outlined.Link, null) }, onClick = {
                scope.launch { clipboard.setClipEntry(ClipEntry(ClipData.newPlainText("Link to message", model.linkTo(m)))) }.invokeOnCompletion { close() }
            })
            SynergyListRow("Copy text", leading = { Icon(Icons.Outlined.ContentCopy, null) }, onClick = {
                scope.launch { clipboard.setClipEntry(ClipEntry(ClipData.newPlainText("Message", m.body))) }.invokeOnCompletion { close() }
            })
            if (m.user_id == model.me?.id) {
                if (!channel.archived) SynergyListRow("Edit", leading = { Icon(Icons.Outlined.Edit, null) }, onClick = { close(); model.editing = m })
                SynergyListRow(if (sure) "Tap again to delete it for everyone" else "Delete", leading = { Icon(Icons.Outlined.Delete, null, tint = MaterialTheme.colorScheme.error) }, onClick = {
                    if (sure) { close(); model.delete(m) } else sure = true
                })
            }
        }
    }
}

@Composable
private fun Emoji(model: AppModel, text: String, pick: () -> Unit) = Box(Modifier.size(44.dp).clickable(onClick = pick), Alignment.Center) { EmojiMark(model, text, 28.dp) }

@OptIn(ExperimentalLayoutApi::class)
@Composable
fun EmojiGrid(model: AppModel, pick: (String) -> Unit) = FlowRow(Modifier.fillMaxWidth().heightIn(max = 230.dp).verticalScroll(rememberScrollState()).padding(8.dp), Arrangement.SpaceEvenly) {
    for (e in model.home?.emoji.orEmpty().map { ":${it.name}:" } + MORE_EMOJI) Emoji(model, e) { pick(e) }
}

private fun TextFieldValue.typed() = Typed(text, selection.min, selection.max)

@OptIn(ExperimentalMaterial3Api::class, ExperimentalFoundationApi::class)
@Composable
private fun Composer(model: AppModel, channel: Channel, thread: Message?, names: List<String>, hint: String) {
    val key = AppModel.draftKey(channel.id, thread?.id)
    val kept = model.drafts[key].orEmpty()
    val staged = model.staged[key].orEmpty()
    val links = LocalUriHandler.current
    val focus = remember { FocusRequester() }
    var field by remember(key) { mutableStateOf(TextFieldValue(kept, TextRange(kept.length))) }
    if (field.text != kept) field = TextFieldValue(kept, TextRange(kept.length))
    var format by rememberSaveable { mutableStateOf(false) }
    var emoji by remember(key) { mutableStateOf(false) }
    var adding by remember { mutableStateOf(false) }
    var timing by remember(key) { mutableStateOf(false) }
    val basics = model.home?.basics == true
    var shot by rememberSaveable { mutableStateOf<String?>(null) }
    val photos = rememberLauncherForActivityResult(PickMultipleVisualMedia(10)) { model.stage(it, thread) }
    val files = rememberLauncherForActivityResult(GetMultipleContents()) { model.stage(it, thread) }
    val taken = { ok: Boolean -> shot?.let { File(it) }?.takeIf { ok && it.length() > 0 }?.let { model.stage(listOf(Uri.fromFile(it)), thread) }; shot = null }
    val camera = rememberLauncherForActivityResult(TakePicture(), taken)
    val film = rememberLauncherForActivityResult(CaptureVideo(), taken)
    val (tape, record) = rememberTape(model, key)
    fun shoot(name: String, go: (Uri) -> Unit) {
        val to = model.scratch(name)
        shot = to.path
        runCatching { go(model.shareable(to)) }.onFailure { model.notice = "No camera app is available." }
    }
    val context = LocalContext.current
    var lens by remember { mutableStateOf<(() -> Unit)?>(null) }
    val allow = rememberLauncherForActivityResult(RequestPermission()) { ok ->
        if (ok) lens?.invoke() else model.notice = "Turn on the camera for Chat in the phone's settings to take photos."
        lens = null
    }
    fun withCamera(go: () -> Unit) {
        if (context.checkSelfPermission(Manifest.permission.CAMERA) == PackageManager.PERMISSION_GRANTED) go()
        else {
            lens = go
            allow.launch(Manifest.permission.CAMERA)
        }
    }
    fun put(next: Typed) {
        val text = next.text.take(8000)
        field = TextFieldValue(text, TextRange(next.start.coerceAtMost(text.length), next.end.coerceAtMost(text.length)))
        model.drafts[key] = text
    }
    val asked = remember(field) { Regex("(?:^|\\s)@([^\\s@][^@\\n]{0,30})?$").find(field.text.take(field.selection.start)) }
    Surface(tonalElevation = 2.dp) {
        Column(Modifier.fillMaxWidth()) {
            if (asked != null) {
                val start = asked.groupValues[1]
                val hits = (names + listOf("everybody", "channel")).distinct().filter { it.startsWith(start, true) && !it.equals(start.trim(), true) }.take(5)
                for (name in hits) SynergyListRow(name, subtitle = model.home?.groups?.firstOrNull { it.handle == name }?.let { "${it.name} · ${it.memberIds.size} ${if (it.memberIds.size == 1) "person" else "people"}" }, leading = { Face(model.home?.let { h -> (h.users + h.apps).firstOrNull { it.name == name } } ?: Person(0, name), 28.dp) }, onClick = {
                    val head = field.text.take(field.selection.start - start.length) + name + " "
                    put(Typed(head + field.text.drop(field.selection.start), head.length, head.length))
                })
            }
            if (emoji) EmojiGrid(model) { put(insert(field.typed(), it)) }
            if (staged.isNotEmpty()) Row(Modifier.horizontalScroll(rememberScrollState()).padding(12.dp, 8.dp, 12.dp, 0.dp), Arrangement.spacedBy(8.dp)) {
                for (uri in staged) {
                    val name = remember(uri) { model.named(uri).first }
                    InputChip(
                        false, { model.unstage(uri, thread) }, { Text(name, Modifier.widthIn(max = 160.dp), maxLines = 1, overflow = TextOverflow.Ellipsis) },
                        enabled = model.sending == null, trailingIcon = { Icon(Icons.Outlined.Close, "Remove $name", Modifier.size(18.dp)) },
                    )
                }
            }
            if (tape.on) Recording(tape) { model.stage(listOf(it), thread) }
            TextField(
                field,
                {
                    if (it.text.length > field.text.length) model.typed(channel.id)
                    field = it
                    model.drafts[key] = it.text.take(8000)
                },
                Modifier.fillMaxWidth().focusRequester(focus), placeholder = { Text(hint, maxLines = 1, overflow = TextOverflow.Ellipsis) }, maxLines = 6,
                keyboardOptions = KeyboardOptions(capitalization = KeyboardCapitalization.Sentences),
                colors = TextFieldDefaults.colors(
                    focusedContainerColor = Color.Transparent, unfocusedContainerColor = Color.Transparent,
                    focusedIndicatorColor = Color.Transparent, unfocusedIndicatorColor = Color.Transparent,
                ),
            )
            if (format) Row(Modifier.horizontalScroll(rememberScrollState()).padding(horizontal = 4.dp)) {
                fun tool(change: (Typed) -> Typed) = { put(change(field.typed())) }
                IconButton(tool { wrap(it, "**") }) { Icon(Icons.Outlined.FormatBold, "Bold") }
                IconButton(tool { wrap(it, "_") }) { Icon(Icons.Outlined.FormatItalic, "Italic") }
                IconButton(tool { wrap(it, "~~") }) { Icon(Icons.Outlined.FormatStrikethrough, "Strikethrough") }
                IconButton(tool { wrap(it, "[", "](https://)") }) { Icon(Icons.Outlined.Link, "Link") }
                IconButton(tool { lead(it, "- ") }) { Icon(Icons.AutoMirrored.Outlined.FormatListBulleted, "Bulleted list") }
                IconButton(tool { lead(it, "1. ") }) { Icon(Icons.Outlined.FormatListNumbered, "Numbered list") }
                IconButton(tool { lead(it, "> ") }) { Icon(Icons.Outlined.FormatQuote, "Quote") }
                IconButton(tool { wrap(it, "`") }) { Icon(Icons.Outlined.Code, "Code") }
                IconButton(tool { wrap(it, "```\n", "\n```") }) { Icon(Icons.Outlined.DataObject, "Code block") }
            }
            Row(Modifier.fillMaxWidth().padding(4.dp, 0.dp, 4.dp, 4.dp), verticalAlignment = Alignment.CenterVertically) {
                val tint = MaterialTheme.colorScheme.onSurfaceVariant
                IconButton({ adding = true }, enabled = model.sending == null) { Icon(Icons.Outlined.Add, "Add a photo, file or card", tint = tint) }
                IconButton({ format = !format }) { Icon(Icons.Outlined.TextFormat, "Formatting", tint = if (format) MaterialTheme.colorScheme.primary else tint) }
                IconButton({ emoji = !emoji }) { Icon(Icons.Outlined.EmojiEmotions, "Emoji", tint = if (emoji) MaterialTheme.colorScheme.primary else tint) }
                IconButton({ put(insert(field.typed(), if (field.selection.min == 0 || field.text[field.selection.min - 1].isWhitespace()) "@" else " @")); focus.requestFocus() }) { Icon(Icons.Outlined.AlternateEmail, "Mention someone", tint = tint) }
                IconButton(record, enabled = !tape.on && model.sending == null) { Icon(Icons.Outlined.Mic, "Record a voice clip", tint = tint) }
                Spacer(Modifier.weight(1f))
                val ready = (field.text.isNotBlank() || staged.isNotEmpty()) && model.sending == null && !tape.on
                Box(
                    Modifier.size(48.dp).combinedClickable(
                        enabled = ready, role = Role.Button, onLongClickLabel = if (basics) "Send later" else null,
                        onLongClick = if (basics) ({ if (model.canSchedule(thread)) timing = true }) else null,
                    ) { emoji = false; model.send(thread) },
                    Alignment.Center,
                ) {
                    Icon(Icons.AutoMirrored.Outlined.Send, "Send", tint = if (ready) MaterialTheme.colorScheme.primary else tint)
                }
            }
        }
    }
    if (timing) WhenSheet("Send later", sendTimes(ZonedDateTime.now()), { timing = false }) { model.schedule(thread, it) }
    if (adding) ModalBottomSheet({ adding = false }) {
        @Composable
        fun row(text: String, icon: ImageVector, act: () -> Unit) = SynergyListRow(text, leading = { Icon(icon, null, tint = MaterialTheme.colorScheme.onSurfaceVariant) }, onClick = { adding = false; act() })
        Column(Modifier.padding(bottom = 24.dp)) {
            row("Photos and videos", Icons.Outlined.Image) { photos.launch(PickVisualMediaRequest(ImageAndVideo)) }
            val now = System.currentTimeMillis() / 1000
            row("Take a photo", Icons.Outlined.PhotoCamera) { withCamera { shoot("Photo $now.jpg", camera::launch) } }
            row("Record a video", Icons.Outlined.Videocam) { withCamera { shoot("Video $now.mp4", film::launch) } }
            row("File", Icons.Outlined.AttachFile) { files.launch("*/*") }
            row("Create a Planner card", Icons.Outlined.ViewKanban) { model.card = CardDraft("") }
            if (basics) row("Send later", Icons.Outlined.Schedule) { if (model.canSchedule(thread)) timing = true }
            if (thread == null) {
                row("Start a huddle", Icons.Outlined.Headphones) { model.huddle(channel, links::openUri) }
                row("Whiteboard", Icons.Outlined.Draw) { model.whiteboard(channel, links::openUri) }
            }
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
