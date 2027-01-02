package cloud.synergytech.chat.ui

import android.content.ClipData
import android.content.ClipDescription
import android.os.PersistableBundle
import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.ColumnScope
import androidx.compose.foundation.layout.PaddingValues
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.imePadding
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.consumeWindowInsets
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.foundation.lazy.items
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.text.KeyboardOptions
import androidx.compose.foundation.verticalScroll
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.automirrored.outlined.ArrowBack
import androidx.compose.material.icons.automirrored.outlined.Logout
import androidx.compose.material.icons.filled.Star
import androidx.compose.material.icons.outlined.Apps
import androidx.compose.material.icons.outlined.Archive
import androidx.compose.material.icons.outlined.Call
import androidx.compose.material.icons.outlined.Delete
import androidx.compose.material.icons.outlined.Description
import androidx.compose.material.icons.outlined.Draw
import androidx.compose.material.icons.outlined.Group
import androidx.compose.material.icons.outlined.Headphones
import androidx.compose.material.icons.outlined.Notifications
import androidx.compose.material.icons.outlined.NotificationsOff
import androidx.compose.material.icons.outlined.PersonAdd
import androidx.compose.material.icons.outlined.PushPin
import androidx.compose.material.icons.outlined.SmartToy
import androidx.compose.material.icons.outlined.StarBorder
import androidx.compose.material.icons.outlined.Unarchive
import androidx.compose.material.icons.outlined.ViewKanban
import androidx.compose.material3.AlertDialog
import androidx.compose.material3.DropdownMenu
import androidx.compose.material3.DropdownMenuItem
import androidx.compose.material3.ExperimentalMaterial3Api
import androidx.compose.material3.Icon
import androidx.compose.material3.IconButton
import androidx.compose.material3.LinearProgressIndicator
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.OutlinedButton
import androidx.compose.material3.OutlinedTextField
import androidx.compose.material3.RadioButton
import androidx.compose.material3.Scaffold
import androidx.compose.material3.Switch
import androidx.compose.material3.Text
import androidx.compose.material3.TextButton
import androidx.compose.material3.TopAppBar
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberCoroutineScope
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.graphics.vector.ImageVector
import androidx.compose.ui.platform.ClipEntry
import androidx.compose.ui.platform.LocalClipboard
import androidx.compose.ui.platform.LocalUriHandler
import androidx.compose.ui.text.font.FontFamily
import androidx.compose.ui.text.input.KeyboardType
import androidx.compose.ui.text.input.PasswordVisualTransformation
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.dp
import cloud.synergytech.chat.AppModel
import cloud.synergytech.chat.CardDraft
import cloud.synergytech.chat.Panel
import cloud.synergytech.chat.data.AppKind
import cloud.synergytech.chat.data.AppLink
import cloud.synergytech.chat.data.Board
import cloud.synergytech.chat.data.BoardLink
import cloud.synergytech.chat.data.Channel
import cloud.synergytech.chat.data.ChannelApps
import cloud.synergytech.chat.data.ChatError
import cloud.synergytech.chat.data.FileRow
import cloud.synergytech.chat.data.Hook
import cloud.synergytech.chat.data.Message
import cloud.synergytech.chat.data.Person
import cloud.synergytech.chat.data.SignedOut
import cloud.synergytech.chat.data.Target
import cloud.synergytech.ui.LoadingState
import cloud.synergytech.ui.PrimaryButton
import cloud.synergytech.ui.SectionHeader
import cloud.synergytech.ui.SynergyCard
import cloud.synergytech.ui.SynergyListRow
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.launch
import java.net.URI

class Work(private val model: AppModel, private val scope: CoroutineScope) {
    var busy by mutableStateOf(false)
        private set
    var problem by mutableStateOf<String?>(null)
        private set

    fun run(what: suspend () -> Unit) {
        if (busy) return
        busy = true
        problem = null
        scope.launch {
            try {
                what()
            } catch (e: SignedOut) {
                model.expired()
            } catch (e: ChatError) {
                problem = e.message
            } finally {
                busy = false
            }
        }
    }
}

@Composable
fun rememberWork(model: AppModel): Work {
    val scope = rememberCoroutineScope()
    return remember { Work(model, scope) }
}

@Composable
fun Problem(text: String?) {
    if (text != null) Text(text, Modifier.padding(16.dp, 8.dp), color = MaterialTheme.colorScheme.error, style = MaterialTheme.typography.bodyMedium)
}

@Composable
private fun Note(text: String, modifier: Modifier = Modifier.padding(16.dp, 8.dp)) =
    Text(text, modifier, style = MaterialTheme.typography.bodyMedium, color = MaterialTheme.colorScheme.onSurfaceVariant)

@Composable
fun Pick(label: String, options: List<Pair<String, String>>, value: String?, enabled: Boolean = true, modifier: Modifier = Modifier, onPick: (String) -> Unit) {
    var open by remember { mutableStateOf(false) }
    Box(modifier) {
        OutlinedButton({ open = true }, enabled = enabled && options.isNotEmpty()) {
            Text(options.firstOrNull { it.first == value }?.second ?: label, maxLines = 1, overflow = TextOverflow.Ellipsis)
        }
        DropdownMenu(open, { open = false }) {
            for ((id, name) in options) DropdownMenuItem({ Text(name) }, { open = false; onPick(id) })
        }
    }
}

@Composable
private fun Toggle(label: String, on: Boolean, enabled: Boolean, change: (Boolean) -> Unit) =
    Row(Modifier.fillMaxWidth(), Arrangement.SpaceBetween, Alignment.CenterVertically) {
        Text(label, Modifier.weight(1f), style = MaterialTheme.typography.bodyMedium)
        Switch(on, change, enabled = enabled)
    }

@Composable
private fun Sure(title: String, text: String, yes: String, close: () -> Unit, go: () -> Unit) = AlertDialog(
    onDismissRequest = close,
    confirmButton = { TextButton({ close(); go() }) { Text(yes, color = MaterialTheme.colorScheme.error) } },
    dismissButton = { TextButton(close) { Text("Cancel") } },
    title = { Text(title) },
    text = { Text(text) },
)

@OptIn(ExperimentalMaterial3Api::class)
@Composable
private fun Page(title: String, under: String?, busy: Boolean, back: () -> Unit, content: @Composable () -> Unit) = Scaffold(topBar = {
    TopAppBar(
        title = {
            Column {
                Text(title, maxLines = 1, overflow = TextOverflow.Ellipsis)
                if (under != null) Text(under, style = MaterialTheme.typography.labelSmall, color = MaterialTheme.colorScheme.onSurfaceVariant)
            }
        },
        navigationIcon = { IconButton(back) { Icon(Icons.AutoMirrored.Outlined.ArrowBack, "Back") } },
    )
}) { space ->
    Column(Modifier.padding(space).consumeWindowInsets(space).imePadding().fillMaxSize()) {
        if (busy) LinearProgressIndicator(Modifier.fillMaxWidth())
        content()
    }
}

@Composable
private fun Scroll(content: @Composable ColumnScope.() -> Unit) = Column(Modifier.verticalScroll(rememberScrollState()).padding(bottom = 32.dp), content = content)

@Composable
fun PanelScreen(model: AppModel, panel: Panel) {
    val channel = model.channel ?: return
    val home = model.home ?: return
    val name = if (channel.direct) home.title(channel) else "#${home.title(channel)}"
    val back = { model.panel = if (panel == Panel.DETAILS) null else if (panel == Panel.BOARDS || panel == Panel.HOOKS) Panel.APPS else Panel.DETAILS }
    when (panel) {
        Panel.DETAILS -> Details(model, channel, name, back)
        Panel.PEOPLE -> Page("Members", name, false, back) {
            LazyColumn(Modifier.fillMaxSize()) {
                items(channel.member_ids.mapNotNull(home::person).sortedBy { it.name.lowercase() }, { it.id }) { p ->
                    SynergyListRow(
                        if (p.id == home.me.id) "${p.name} (you)" else p.name, leading = { Face(p, 36.dp, p.id in model.online) }, trailing = { StatusMark(model, p) },
                        subtitle = if (p.is_app) "App" else if (p.hasStatus() && p.status_text.isNotBlank()) p.status_text else if (p.id in model.online) "Online" else null,
                        onClick = if (p.is_app || p.id == home.me.id) null else ({ model.direct(p); Unit }),
                    )
                }
            }
        }
        Panel.INVITE -> Invite(model, channel, name, back)
        Panel.FILES -> Files(model, channel, name, back)
        Panel.PINS -> Pins(model, channel, name, back)
        Panel.APPS -> Apps(model, channel, name, back)
        Panel.BOARDS -> Boards(model, channel, name, back)
        Panel.HOOKS -> Hooks(model, channel, name, back)
    }
}

@Composable
private fun Details(model: AppModel, channel: Channel, name: String, back: () -> Unit) {
    val home = model.home ?: return
    val links = LocalUriHandler.current
    var leaving by remember { mutableStateOf(false) }
    var deleting by remember { mutableStateOf(false) }
    var archiving by remember { mutableStateOf(false) }
    var telling by remember { mutableStateOf(false) }
    val open = !channel.archived
    val other = if (channel.direct && !channel.group) home.person(channel.other(home.me.id)) else null
    @Composable
    fun row(text: String, icon: ImageVector, under: String? = null, act: () -> Unit) = SynergyListRow(text, subtitle = under, leading = { Icon(icon, null, tint = MaterialTheme.colorScheme.onSurfaceVariant) }, onClick = act)
    Page(name, null, false, back) {
        Scroll {
            if (other != null) SynergyListRow(
                other.name, subtitle = listOfNotNull(other.status_text.takeIf { other.hasStatus() }, other.email.takeIf { !other.is_app }).filter { it.isNotBlank() }.joinToString("\n").ifEmpty { null },
                leading = { Face(other, 48.dp, other.id in model.online) }, trailing = { StatusMark(model, other, 24.dp) },
            )
            if (!open) Note("This channel is archived. You can read it, but nobody can post.")
            if (channel.topic.isNotBlank()) Note(channel.topic)
            if (home.basics) {
                if (open) {
                    row(if (channel.starred) "Remove the star" else "Star", if (channel.starred) Icons.Filled.Star else Icons.Outlined.StarBorder, if (channel.starred) null else "Keeps it at the top of your list") { model.setMine(channel, starred = !channel.starred) }
                    row("Notify me", if (channel.muted) Icons.Outlined.NotificationsOff else Icons.Outlined.Notifications, telling(channel).firstOrNull { it.first == channel.notify }?.second ?: telling(channel).first().second) { telling = true }
                }
                row("Pins", Icons.Outlined.PushPin) { model.panel = Panel.PINS }
            }
            if (open) row("Huddle", Icons.Outlined.Headphones, "Talk with the people here. Joins the one already going, if there is one.") { model.huddle(channel, links::openUri) }
            if (other != null && !other.is_app && other.id != home.me.id && other.email.isNotBlank()) {
                row("Call ${other.name}", Icons.Outlined.Call) { links.openUri("${model.sibling("phone")}/?call=${android.net.Uri.encode(other.email)}") }
            }
            if (open) row("Whiteboard", Icons.Outlined.Draw) { model.whiteboard(channel, links::openUri) }
            row("Files", Icons.Outlined.Description) { model.panel = Panel.FILES }
            if (channel.group) row("Members", Icons.Outlined.Group, "${channel.member_ids.size}") { model.panel = Panel.PEOPLE }
            if (!channel.direct) {
                row("Members", Icons.Outlined.Group, "${channel.member_count}") { model.panel = Panel.PEOPLE }
                if (open) row("Add people", Icons.Outlined.PersonAdd) { model.panel = Panel.INVITE }
                if (open) row("Apps", Icons.Outlined.Apps, "Desk, CRM, Calendar, Status, Planner and webhooks") { model.panel = Panel.APPS }
                row("Leave channel", Icons.AutoMirrored.Outlined.Logout) { leaving = true }
                if (channel.created_by == home.me.id) {
                    if (home.basics && channel.archivable) row(if (open) "Archive channel" else "Unarchive channel", if (open) Icons.Outlined.Archive else Icons.Outlined.Unarchive) { if (open) archiving = true else model.archive(channel, false) }
                    SynergyListRow("Delete channel", leading = { Icon(Icons.Outlined.Delete, null, tint = MaterialTheme.colorScheme.error) }, onClick = { deleting = true })
                }
            }
        }
    }
    if (archiving) Sure("Archive $name?", "Everyone can still read it, but nobody can post. You can unarchive it later.", "Archive", { archiving = false }) { model.archive(channel, true) }
    if (telling) AlertDialog(
        onDismissRequest = { telling = false },
        confirmButton = { TextButton({ telling = false }) { Text("Cancel") } },
        title = { Text("Notify me") },
        text = {
            Column {
                val now = channel.notify.takeIf { n -> telling(channel).any { it.first == n } } ?: telling(channel).first().first
                for ((value, label) in telling(channel)) {
                    val pick = { telling = false; model.setMine(channel, notify = value); Unit }
                    Row(Modifier.fillMaxWidth().clickable(onClick = pick), verticalAlignment = Alignment.CenterVertically) { RadioButton(now == value, pick); Text(label) }
                }
            }
        },
    )
    if (leaving) Sure("Leave $name?", if (channel.kind == "private") "You will need an invite to come back." else "You can join again later.", "Leave", { leaving = false }) { model.quit(channel, false) }
    if (deleting) Sure("Delete $name?", "This deletes the channel and all of its messages for everyone. It can't be undone.", "Delete", { deleting = false }) { model.quit(channel, true) }
}

private fun telling(channel: Channel) =
    listOfNotNull("all" to "About every message", ("mentions" to "Only when I'm mentioned").takeIf { !channel.direct }, "off" to "Never (mute)")

@Composable
private fun Pins(model: AppModel, channel: Channel, name: String, back: () -> Unit) {
    val home = model.home ?: return
    val work = rememberWork(model)
    var rows by remember { mutableStateOf<List<Message>?>(null) }
    LaunchedEffect(channel.id) { work.run { rows = model.calls.pins(channel.id) } }
    Page("Pins", name, work.busy, back) {
        Problem(work.problem)
        if (rows?.isEmpty() == true) Note("Nothing is pinned here. Hold a message and choose Pin, so everyone can find it.")
        LazyColumn(Modifier.fillMaxSize()) {
            items(rows.orEmpty(), { it.id }) { m ->
                SynergyListRow(
                    plainText(m.body).replace('\n', ' ').take(240), subtitle = listOfNotNull(home.person(m.user_id)?.name, day(m.created_at)).joinToString(" · "),
                    leading = { Face(home.person(m.user_id), 32.dp) },
                    trailing = if (channel.archived) null else ({ TextButton({ model.pin(m, false); rows = rows?.filter { it.id != m.id } }) { Text("Unpin") } }),
                    onClick = { model.open(channel, m.id, m.parent_id) },
                )
            }
        }
    }
}

@Composable
private fun Invite(model: AppModel, channel: Channel, name: String, back: () -> Unit) {
    val home = model.home ?: return
    val work = rememberWork(model)
    var text by remember { mutableStateOf("") }
    var added by remember { mutableStateOf(emptySet<Long>()) }
    val people = home.directory.filter { it.id !in channel.member_ids && it.id !in added && (it.name.contains(text.trim(), true) || it.email.contains(text.trim(), true)) }
    Page("Add people", name, work.busy, back) {
        OutlinedTextField(text, { text = it }, Modifier.fillMaxWidth().padding(16.dp, 8.dp), placeholder = { Text("Search by name or email") }, singleLine = true)
        Problem(work.problem)
        LazyColumn(Modifier.fillMaxSize()) {
            if (people.isEmpty()) item { Note(if (text.isBlank()) "Everyone is already here." else "Nobody matches that.") }
            items(people, { it.id }) { p ->
                SynergyListRow(p.name, subtitle = p.email, leading = { Face(p, 36.dp, p.id in model.online) }, trailing = {
                    TextButton({
                        work.run {
                            model.calls.invite(channel.id, p.id)
                            added = added + p.id
                            model.notice = "${p.name} is in $name now."
                        }
                    }, enabled = !work.busy) { Text("Add") }
                })
            }
        }
    }
}

@Composable
private fun Files(model: AppModel, channel: Channel, name: String, back: () -> Unit) {
    val home = model.home ?: return
    val work = rememberWork(model)
    val links = LocalUriHandler.current
    var rows by remember { mutableStateOf<List<FileRow>?>(null) }
    var viewing by remember { mutableStateOf<SharedFile?>(null) }
    val view = rememberFileOpener(model, channel.id) { viewing = it }
    LaunchedEffect(channel.id) { work.run { rows = model.calls.files(channel.id) } }
    Page("Files", name, work.busy, back) {
        Problem(work.problem)
        if (rows?.isEmpty() == true) Note("No files shared here yet.")
        LazyColumn(Modifier.fillMaxSize()) {
            items(rows.orEmpty(), { it.messageId }) { f ->
                val file = remember(f.url) { fileIn("📎 [${f.name}](${f.url})", home.driveUrl) }
                SynergyListRow(
                    f.name, subtitle = listOfNotNull(home.person(f.userId)?.name, day(f.createdAt)).joinToString(" · "),
                    leading = { Icon(iconOf(file?.kind), null, tint = MaterialTheme.colorScheme.primary) },
                    onClick = { if (file == null) links.openUri(f.url) else view(file) },
                )
            }
        }
    }
    viewing?.let { Viewer(model, channel.id, it) { viewing = null } }
}

@Composable
private fun Apps(model: AppModel, channel: Channel, name: String, back: () -> Unit) {
    val work = rememberWork(model)
    var data by remember { mutableStateOf<ChannelApps?>(null) }
    var calendars by remember { mutableStateOf<List<Target>?>(null) }
    var adding by remember { mutableStateOf<Target?>(null) }
    var removing by remember { mutableStateOf<AppLink?>(null) }
    suspend fun load() {
        data = try {
            model.calls.channelApps(channel.id)
        } catch (e: ChatError) {
            if (e.status != 404) throw e
            ChannelApps()
        }
    }
    fun change(what: suspend () -> Unit) = work.run { what(); load() }
    LaunchedEffect(channel.id) { work.run { load() } }
    val links = data?.links.orEmpty()
    val kinds = data?.apps.orEmpty()
    Page("Apps", name, work.busy, back) {
        Problem(work.problem)
        Scroll {
            Note("An app posts its updates here for everyone in the channel, using what the person who added it can see.")
            for (link in links) {
                val kind = kinds.firstOrNull { it.id == link.app } ?: continue
                Linked(kind, link, work.busy, { removing = link }) { events, options -> change { model.calls.addApp(channel.id, link.app, link.target, events, options) } }
            }
            SectionHeader("Add an app", Modifier.padding(16.dp, 16.dp, 16.dp, 0.dp))
            for (kind in kinds.filter { k -> k.targets || links.none { it.app == k.id } }) {
                SynergyListRow(kind.name, subtitle = kind.about, leading = { Face(Person(0, kind.name, color = kind.color), 36.dp) }, trailing = {
                    TextButton({
                        if (kind.targets) work.run { calendars = model.calls.targets(kind.id) } else change { model.calls.addApp(channel.id, kind.id, null, null, null) }
                    }, enabled = !work.busy) { Text("Add") }
                })
            }
            if (data != null && kinds.isEmpty()) Note("Desk, CRM, Calendar and Status aren't on this Chat server yet.")
            SynergyListRow("Planner", subtitle = "Updates from a board's cards.", leading = { Face(Person(0, "Planner", color = "#0f766e"), 36.dp) }, trailing = { TextButton({ model.panel = Panel.BOARDS }) { Text("Boards") } })
            SynergyListRow("Agent or webhook", subtitle = "Anything else that can post to a web address.", leading = { Icon(Icons.Outlined.SmartToy, null) }, trailing = { TextButton({ model.panel = Panel.HOOKS }) { Text("Set up") } })
        }
    }
    calendars?.let { all ->
        val free = all.filter { c -> links.none { it.app == "calendar" && it.target == c.id } }
        AlertDialog(
            onDismissRequest = { calendars = null; adding = null },
            confirmButton = {
                TextButton({
                    val pick = adding ?: return@TextButton
                    calendars = null
                    adding = null
                    change { model.calls.addApp(channel.id, "calendar", pick.id, null, null) }
                }, enabled = adding != null) { Text("Add") }
            },
            dismissButton = { TextButton({ calendars = null; adding = null }) { Text("Cancel") } },
            title = { Text("Which calendar?") },
            text = {
                Column(Modifier.verticalScroll(rememberScrollState())) {
                    if (free.isEmpty()) Text("Every calendar you can open is already here.")
                    for (c in free) Row(verticalAlignment = Alignment.CenterVertically) { RadioButton(adding == c, { adding = c }); Text(c.name) }
                    if (adding?.id?.startsWith("mine:") == true) Text("Everyone in this channel will see the names, times and places of your meetings.", Modifier.padding(top = 8.dp), color = MaterialTheme.colorScheme.error)
                }
            },
        )
    }
    removing?.let { link -> Sure("Remove this app?", "Its updates stop in $name.", "Remove", { removing = null }) { change { model.calls.removeApp(channel.id, link.id) } } }
}

@Composable
private fun Linked(kind: AppKind, link: AppLink, busy: Boolean, remove: () -> Unit, save: (List<String>, cloud.synergytech.chat.data.AppOptions) -> Unit) = SynergyCard(Modifier.padding(16.dp, 8.dp)) {
    Row(Modifier.fillMaxWidth(), Arrangement.SpaceBetween, Alignment.CenterVertically) {
        Text(if (link.targetName.isEmpty()) kind.name else "${kind.name}: ${link.targetName}", Modifier.weight(1f), style = MaterialTheme.typography.titleMedium)
        TextButton(remove, enabled = !busy) { Text("Remove") }
    }
    if (link.paused) {
        Text("Updates have stopped.", color = MaterialTheme.colorScheme.error)
        TextButton({ save(link.events, link.options) }, enabled = !busy) { Text("Add again") }
        return@SynergyCard
    }
    for (e in kind.events) Toggle(e.label, e.id in link.events, !busy) { on -> save(if (on) link.events + e.id else link.events - e.id, link.options) }
    if (kind.id == "calendar" && "today" in link.events) Row(verticalAlignment = Alignment.CenterVertically) {
        Text("Morning list at", Modifier.weight(1f), style = MaterialTheme.typography.bodyMedium)
        Pick("Choose", (5..11).map { "$it" to "$it:00 am" }, link.options.hour?.toString(), !busy) { save(link.events, link.options.copy(hour = it.toInt())) }
    }
    if (kind.id == "calendar" && "reminders" in link.events) Row(verticalAlignment = Alignment.CenterVertically) {
        Text("Remind", Modifier.weight(1f), style = MaterialTheme.typography.bodyMedium)
        Pick("Choose", listOf(5, 10, 15, 30, 60).map { "$it" to "$it minutes before" }, link.options.minutes?.toString(), !busy) { save(link.events, link.options.copy(minutes = it.toInt())) }
    }
}

private val BOARD_EVENTS = listOf(
    "created" to "Cards created", "moved" to "Cards moved", "done" to "Cards completed", "comments" to "Comments",
    "assigned" to "People assigned", "due" to "Due dates", "sprints" to "Sprints started and completed",
)

@Composable
private fun Boards(model: AppModel, channel: Channel, name: String, back: () -> Unit) {
    val work = rememberWork(model)
    val go = LocalUriHandler.current
    var boards by remember { mutableStateOf<List<Board>?>(null) }
    var links by remember { mutableStateOf<List<BoardLink>>(emptyList()) }
    fun change(what: suspend () -> Unit) = work.run { what(); links = model.calls.boardLinks(channel.id).boards }
    LaunchedEffect(channel.id) { change { boards = model.calls.boards() } }
    Page("Planner boards", name, work.busy, back) {
        Problem(work.problem)
        Scroll {
            Note("Updates from a connected board are posted here for everyone in the channel, including people who aren't on the board. Replies under a card become comments on it.")
            for (l in links) SynergyCard(Modifier.padding(16.dp, 8.dp)) {
                Row(Modifier.fillMaxWidth(), Arrangement.SpaceBetween, Alignment.CenterVertically) {
                    TextButton({ go.openUri(l.url) }, Modifier.weight(1f, false), contentPadding = PaddingValues(0.dp)) { Text(l.title) }
                    TextButton({ change { model.calls.disconnectBoard(channel.id, l.boardId) } }, enabled = !work.busy) { Text("Disconnect") }
                }
                if (l.paused) {
                    Text("Updates have stopped.", color = MaterialTheme.colorScheme.error)
                    TextButton({ change { model.calls.connectBoard(channel.id, l.boardId, l.events) } }, enabled = !work.busy) { Text("Connect again") }
                } else for ((id, label) in BOARD_EVENTS) Toggle(label, id in l.events, !work.busy) { on ->
                    change { model.calls.connectBoard(channel.id, l.boardId, if (on) l.events + id else l.events - id) }
                }
            }
            val free = boards?.filter { b -> links.none { it.boardId == b.id } }
            if (free?.isNotEmpty() == true) {
                SectionHeader("Connect a board", Modifier.padding(16.dp, 16.dp, 16.dp, 0.dp))
                for (b in free) SynergyListRow(b.title, trailing = { TextButton({ change { model.calls.connectBoard(channel.id, b.id, null) } }, enabled = !work.busy) { Text("Connect") } })
            } else if (free != null && links.isEmpty()) Note("You aren't on any Planner boards yet.")
        }
    }
}

@Composable
private fun Copy(label: String, value: String) {
    val clipboard = LocalClipboard.current
    val scope = rememberCoroutineScope()
    var copied by remember(value) { mutableStateOf(false) }
    Text(label, Modifier.padding(top = 10.dp), style = MaterialTheme.typography.labelMedium)
    Row(verticalAlignment = Alignment.CenterVertically) {
        Text(value, Modifier.weight(1f), maxLines = 1, overflow = TextOverflow.Ellipsis, fontFamily = FontFamily.Monospace, style = MaterialTheme.typography.bodySmall)
        TextButton({
            val clip = ClipData.newPlainText(label, value)
            clip.description.extras = PersistableBundle().apply { putBoolean(ClipDescription.EXTRA_IS_SENSITIVE, true) }
            scope.launch { clipboard.setClipEntry(ClipEntry(clip)); copied = true }
        }) { Text(if (copied) "Copied" else "Copy") }
    }
}

@Composable
private fun Hooks(model: AppModel, channel: Channel, name: String, back: () -> Unit) {
    val work = rememberWork(model)
    var hooks by remember { mutableStateOf<List<Hook>?>(null) }
    var fresh by remember { mutableStateOf<Hook?>(null) }
    var editing by remember { mutableStateOf<Long?>(null) }
    var renewing by remember { mutableStateOf<Hook?>(null) }
    var removing by remember { mutableStateOf<Hook?>(null) }
    fun change(what: suspend () -> Hook?) = work.run {
        what()?.takeIf { it.address != null }?.let { fresh = it }
        editing = null
        hooks = model.calls.hooks(channel.id)
    }
    LaunchedEffect(channel.id) { change { null } }
    Page("Agents and webhooks", name, work.busy, back) {
        Problem(work.problem)
        Scroll {
            Note("Each one gets its own name and a secret address it can post to. Give it an address of its own and Chat sends it messages, then posts its answers in the thread.")
            fresh?.let { f ->
                SynergyCard(Modifier.padding(16.dp, 8.dp)) {
                    Text("${f.name} is ready. Copy these now; they aren't shown again.", style = MaterialTheme.typography.titleSmall)
                    Copy("Address to post to", f.address.orEmpty())
                    Copy("Signing secret, to check messages came from Chat", f.secret.orEmpty())
                    Text("Anyone with the address can post here.", style = MaterialTheme.typography.bodySmall)
                    TextButton({ fresh = null }) { Text("I've copied them") }
                }
            }
            for (h in hooks.orEmpty()) SynergyCard(Modifier.padding(16.dp, 8.dp)) {
                Text(h.name, style = MaterialTheme.typography.titleMedium)
                if (editing == h.id) HookForm(h, work.busy, { editing = null }) { _, url, on, auth -> change { model.calls.changeHook(channel.id, h.id, url, on, auth) } }
                else {
                    val to = h.url?.let { runCatching { URI(it).host }.getOrNull() ?: it }
                    Text(if (to == null) "Only posts here" else "Sends ${if (h.on == "all") "every message" else "mentions and thread replies"} to $to", style = MaterialTheme.typography.bodyMedium, color = MaterialTheme.colorScheme.onSurfaceVariant)
                    if (!h.active) Text("Stopped: the person who added it left this channel. Remove it and add it again.", color = MaterialTheme.colorScheme.error)
                    if (h.paused) {
                        Text("Sending has stopped. ${h.lastError.orEmpty()}", color = MaterialTheme.colorScheme.error)
                        TextButton({ change { model.calls.resumeHook(channel.id, h.id) } }, enabled = !work.busy) { Text("Turn on again") }
                    } else h.lastError?.let { Text("Last message wasn't delivered. $it", color = MaterialTheme.colorScheme.error) }
                    Row {
                        TextButton({ editing = h.id }) { Text("Edit") }
                        TextButton({ renewing = h }) { Text("New address") }
                        TextButton({ removing = h }) { Text("Remove") }
                    }
                }
            }
            if (editing == -1L) SynergyCard(Modifier.padding(16.dp, 8.dp)) {
                HookForm(null, work.busy, { editing = null }) { title, url, on, auth -> change { model.calls.addHook(channel.id, title, url, on, auth) } }
            } else if (hooks != null) TextButton({ editing = -1 }, Modifier.padding(horizontal = 8.dp)) { Text("Add an agent or webhook") }
        }
    }
    renewing?.let { h -> Sure("Give ${h.name} a new address?", "It gets a new address and secret. The old ones stop working.", "New address", { renewing = null }) { change { model.calls.renewHook(channel.id, h.id) } } }
    removing?.let { h -> Sure("Remove ${h.name}?", "It can't post in $name any more.", "Remove", { removing = null }) { change { model.calls.removeHook(channel.id, h.id); if (fresh?.id == h.id) fresh = null; null } } }
}

@Composable
private fun HookForm(hook: Hook?, busy: Boolean, cancel: () -> Unit, save: (String, String, String, String) -> Unit) {
    var name by remember { mutableStateOf("") }
    var url by remember { mutableStateOf(hook?.url.orEmpty()) }
    var on by remember { mutableStateOf(hook?.on ?: "mention") }
    var auth by remember { mutableStateOf("") }
    Column(verticalArrangement = Arrangement.spacedBy(8.dp)) {
        if (hook == null) OutlinedTextField(name, { name = it.take(40) }, Modifier.fillMaxWidth(), label = { Text("Name") }, singleLine = true)
        OutlinedTextField(url, { url = it }, Modifier.fillMaxWidth(), label = { Text("Send messages to (optional)") }, placeholder = { Text("https://") }, singleLine = true, keyboardOptions = KeyboardOptions(keyboardType = KeyboardType.Uri))
        if (url.isNotBlank()) {
            for ((id, label) in listOf("mention" to "When someone mentions it or replies in its thread", "all" to "When anyone posts in this channel")) {
                Row(verticalAlignment = Alignment.CenterVertically) { RadioButton(on == id, { on = id }); Text(label, style = MaterialTheme.typography.bodyMedium) }
            }
            OutlinedTextField(
                auth, { auth = it }, Modifier.fillMaxWidth(), label = { Text("Authorization header (optional)") },
                placeholder = { Text(if (hook?.hasAuth == true && url.trim() == hook.url) "Saved. Type to replace it." else "Bearer …") },
                singleLine = true, visualTransformation = PasswordVisualTransformation(), keyboardOptions = KeyboardOptions(keyboardType = KeyboardType.Password),
            )
        }
        Row {
            TextButton({ save(name.trim(), url.trim(), on, auth) }, enabled = !busy && (hook != null || name.trim().length >= 2)) { Text(if (hook == null) "Add" else "Save") }
            TextButton(cancel) { Text("Cancel") }
        }
    }
}

@Composable
fun CardScreen(model: AppModel, draft: CardDraft) {
    val channel = model.channel ?: return
    val work = rememberWork(model)
    var boards by remember { mutableStateOf<List<Board>?>(null) }
    var board by remember { mutableStateOf<String?>(null) }
    var lists by remember { mutableStateOf<List<Board>>(emptyList()) }
    var list by remember { mutableStateOf<String?>(null) }
    var title by remember { mutableStateOf(draft.title.take(300)) }
    var about by remember { mutableStateOf(draft.about) }
    val close = { model.card = null }
    suspend fun choose(id: String) {
        board = id
        list = null
        lists = model.calls.lists(id)
        list = lists.firstOrNull()?.id
    }
    LaunchedEffect(Unit) {
        work.run {
            val here = model.calls.boardLinks(channel.id).boards.map { it.boardId }
            val all = model.calls.boards().sortedByDescending { it.id in here }
            boards = all
            all.firstOrNull()?.let { choose(it.id) }
        }
    }
    Page("Create a Planner card", if (draft.message != null) "It links back to the message" else "It is posted in this conversation", work.busy, close) {
        Problem(work.problem)
        if (boards == null && work.busy) LoadingState("Opening Planner")
        else Scroll {
            if (boards?.isEmpty() == true) Note("You aren't on any Planner boards yet.")
            Column(Modifier.padding(16.dp), Arrangement.spacedBy(12.dp)) {
                OutlinedTextField(title, { title = it.take(300) }, Modifier.fillMaxWidth(), label = { Text("Title") })
                OutlinedTextField(about, { about = it.take(8000) }, Modifier.fillMaxWidth(), label = { Text("Description (optional)") }, minLines = 3, maxLines = 8)
                Text("Board", style = MaterialTheme.typography.labelMedium)
                Pick("Choose a board", boards.orEmpty().map { it.id to it.title }, board, !work.busy) { work.run { choose(it) } }
                Text("List", style = MaterialTheme.typography.labelMedium)
                Pick("Choose a list", lists.map { it.id to it.title }, list, !work.busy) { list = it }
                PrimaryButton("Create card", {
                    val b = board ?: return@PrimaryButton
                    val l = list ?: return@PrimaryButton
                    work.run {
                        val made = model.calls.createCard(channel.id, b, l, title.trim(), about.trim(), draft.message?.id)
                        model.notice = made.warning ?: "Card created."
                        close()
                    }
                }, enabled = title.isNotBlank() && list != null && !work.busy)
            }
        }
    }
}
