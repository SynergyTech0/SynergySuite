package cloud.synergytech.chat.ui

import android.annotation.SuppressLint
import android.content.Context
import android.content.Intent
import android.net.Uri
import android.os.PowerManager
import android.provider.Settings
import androidx.activity.compose.rememberLauncherForActivityResult
import androidx.activity.result.contract.ActivityResultContracts.RequestPermission
import androidx.compose.foundation.background
import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.PaddingValues
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.RowScope
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.foundation.lazy.items
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.verticalScroll
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.automirrored.outlined.ArrowBack
import androidx.compose.material.icons.automirrored.outlined.Logout
import androidx.compose.material.icons.outlined.Add
import androidx.compose.material.icons.outlined.Archive
import androidx.compose.material.icons.outlined.BookmarkBorder
import androidx.compose.material.icons.outlined.ChatBubbleOutline
import androidx.compose.material.icons.outlined.Check
import androidx.compose.material.icons.outlined.DoNotDisturbOn
import androidx.compose.material.icons.outlined.Edit
import androidx.compose.material.icons.outlined.EmojiEmotions
import androidx.compose.material.icons.outlined.ExpandMore
import androidx.compose.material.icons.outlined.Folder
import androidx.compose.material.icons.outlined.Headphones
import androidx.compose.material.icons.outlined.Home
import androidx.compose.material.icons.outlined.Lock
import androidx.compose.material.icons.outlined.MoreHoriz
import androidx.compose.material.icons.outlined.Notifications
import androidx.compose.material.icons.outlined.NotificationsOff
import androidx.compose.material.icons.outlined.Search
import androidx.compose.material.icons.outlined.Tag
import androidx.compose.material.icons.outlined.ViewKanban
import androidx.compose.material3.AlertDialog
import androidx.compose.material3.Badge
import androidx.compose.material3.BadgedBox
import androidx.compose.material3.Checkbox
import androidx.compose.material3.DropdownMenu
import androidx.compose.material3.DropdownMenuItem
import androidx.compose.material3.ExperimentalMaterial3Api
import androidx.compose.material3.FloatingActionButton
import androidx.compose.material3.Icon
import androidx.compose.material3.IconButton
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.ModalBottomSheet
import androidx.compose.material3.NavigationBar
import androidx.compose.material3.NavigationBarItem
import androidx.compose.material3.OutlinedTextField
import androidx.compose.material3.RadioButton
import androidx.compose.material3.Scaffold
import androidx.compose.material3.Surface
import androidx.compose.material3.Switch
import androidx.compose.material3.Text
import androidx.compose.material3.TextButton
import androidx.compose.material3.TopAppBar
import androidx.compose.material3.pulltorefresh.PullToRefreshBox
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.alpha
import androidx.compose.ui.focus.FocusRequester
import androidx.compose.ui.focus.focusRequester
import androidx.compose.ui.graphics.vector.ImageVector
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.platform.LocalUriHandler
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.text.TextRange
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.input.TextFieldValue
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.dp
import cloud.synergytech.chat.AppModel
import cloud.synergytech.chat.MainActivity
import cloud.synergytech.chat.Notify
import cloud.synergytech.chat.Tab
import cloud.synergytech.chat.data.Channel
import cloud.synergytech.chat.data.Found
import cloud.synergytech.chat.data.Home
import cloud.synergytech.chat.data.Person
import cloud.synergytech.ui.ErrorState
import cloud.synergytech.ui.LoadingState
import cloud.synergytech.ui.SectionHeader
import cloud.synergytech.ui.SynergyListRow
import kotlinx.coroutines.delay

@OptIn(ExperimentalMaterial3Api::class)
@Composable
fun ChannelsScreen(model: AppModel, selected: Long?) {
    var spaces by remember { mutableStateOf(false) }
    var adding by remember { mutableStateOf(false) }
    val home = model.home
    val unread = home?.channels.orEmpty().filter { it.unread > 0 && !it.muted }
    Scaffold(
        topBar = {
            TopAppBar(
                title = {
                    Box {
                        val many = (home?.workspaces?.size ?: 0) > 1
                        Row(Modifier.clickable(enabled = many) { spaces = true }, verticalAlignment = Alignment.CenterVertically) {
                            Column {
                                val space = home?.workspaces?.firstOrNull { it.id == home.activeWorkspace }?.name ?: "SynergyChat"
                                Text(
                                    when (model.tab) { Tab.HOME -> space; Tab.DIRECT -> "Direct messages"; Tab.ACTIVITY -> "Activity"; Tab.MORE -> "More" },
                                    maxLines = 1, overflow = TextOverflow.Ellipsis,
                                )
                                if (!model.connected && home != null) Text("Connecting", style = MaterialTheme.typography.labelSmall, color = MaterialTheme.colorScheme.onSurfaceVariant)
                            }
                            if (many && model.tab == Tab.HOME) Icon(Icons.Outlined.ExpandMore, "Switch workspace")
                        }
                        DropdownMenu(spaces, { spaces = false }) {
                            home?.workspaces?.forEach { w -> DropdownMenuItem({ Text(w.name) }, { spaces = false; model.workspace(w.id) }) }
                        }
                    }
                },
                actions = { IconButton({ model.searching = true }) { Icon(Icons.Outlined.Search, "Search messages") } },
            )
        },
        bottomBar = {
            if (home != null) NavigationBar {
                @Composable
                fun RowScope.tab(tab: Tab, label: String, icon: ImageVector, count: Int = 0) = NavigationBarItem(
                    model.tab == tab, { model.tab = tab },
                    { BadgedBox({ if (count > 0) Badge { Text(if (count > 99) "99+" else "$count") } }) { Icon(icon, null) } }, label = { Text(label) },
                )
                tab(Tab.HOME, "Home", Icons.Outlined.Home)
                tab(Tab.DIRECT, "DMs", Icons.Outlined.ChatBubbleOutline, unread.filter { it.direct }.sumOf { it.unread })
                tab(Tab.ACTIVITY, "Activity", Icons.Outlined.Notifications, unread.count { it.has_mention && !it.direct })
                tab(Tab.MORE, "More", Icons.Outlined.MoreHoriz, model.later?.waiting ?: 0)
            }
        },
        floatingActionButton = { if (home != null && model.tab != Tab.MORE && model.tab != Tab.ACTIVITY) FloatingActionButton({ adding = true }) { Icon(Icons.Outlined.Edit, "New message") } },
    ) { space ->
        Column(Modifier.padding(space).fillMaxSize()) {
            model.shared?.let {
                Surface(color = MaterialTheme.colorScheme.secondaryContainer) {
                    Row(Modifier.fillMaxWidth().padding(16.dp, 4.dp, 4.dp, 4.dp), verticalAlignment = Alignment.CenterVertically) {
                        Text(if (it.files.isEmpty()) "Pick a conversation to share this with" else "Pick a conversation for ${if (it.files.size == 1) "this file" else "these ${it.files.size} files"}", Modifier.weight(1f))
                        TextButton({ model.shared = null }) { Text("Cancel") }
                    }
                }
            }
            when {
                home == null && model.problem != null -> ErrorState(model.problem.orEmpty(), onRetry = model::refresh)
                home == null -> LoadingState("Opening Chat")
                model.tab == Tab.MORE -> More(model, home)
                else -> PullToRefreshBox(false, { model.refresh(); if (model.tab == Tab.ACTIVITY) model.loadMentions() }) {
                    if (model.tab == Tab.ACTIVITY) Activity(model, home, unread) else Conversations(model, home, selected)
                }
            }
        }
    }
    if (adding) AddSheet(model) { adding = false }
}

@Composable
private fun Conversations(model: AppModel, home: Home, selected: Long?) {
    var text by rememberSaveable(model.tab) { mutableStateOf("") }
    var making by remember { mutableStateOf(false) }
    val find = text.trim()
    val (direct, rooms) = home.channels.partition { it.direct }
    val starred = if (model.tab == Tab.HOME) home.channels.filter { it.starred && home.title(it).contains(find, true) } else emptyList()
    val talked = direct.filter { !it.group }.map { it.other(home.me.id) }.toSet()
    val people = (home.users.filter { it.id !in talked } + home.apps.filter { it.name == "Planner" && it.channel_id == null && it.id !in talked }).filter { it.name.contains(find, true) }
    val open = home.browsable.filter { it.name.orEmpty().contains(find, true) }
    LazyColumn(Modifier.fillMaxSize(), contentPadding = PaddingValues(bottom = 96.dp)) {
        item { OutlinedTextField(text, { text = it }, Modifier.fillMaxWidth().padding(16.dp, 4.dp), placeholder = { Text("Find a conversation") }, singleLine = true, shape = MaterialTheme.shapes.large) }
        if (model.tab == Tab.HOME) {
            if (starred.isNotEmpty()) item { SectionHeader("Starred", Modifier.padding(16.dp, 12.dp, 16.dp, 0.dp)) }
            items(starred, { it.id }) { ChannelRow(model, it, it.id == selected) }
            item { SectionHeader("Channels", Modifier.padding(16.dp, 12.dp, 16.dp, 0.dp)) }
            items(rooms.filter { it !in starred && it.name.orEmpty().contains(find, true) }, { it.id }) { ChannelRow(model, it, it.id == selected) }
            items(open, { "b${it.id}" }) { c ->
                SynergyListRow("#${c.name}", trailing = { Text("Join", color = MaterialTheme.colorScheme.primary) }, onClick = { model.join(c) })
            }
            item { SynergyListRow("Create a channel", leading = { Icon(Icons.Outlined.Add, null) }, onClick = { making = true }) }
            item { SectionHeader("Direct messages", Modifier.padding(16.dp, 20.dp, 16.dp, 0.dp)) }
        }
        items(direct.filter { it !in starred && home.title(it).contains(find, true) }.sortedBy { if (model.tab == Tab.DIRECT && it.unread > 0 && !it.muted) 0 else 1 }, { it.id }) { ChannelRow(model, it, it.id == selected) }
        items(people, { "p${it.id}" }) { p ->
            SynergyListRow(
                if (p.id == home.me.id) "${p.name} (you)" else p.name, subtitle = if (p.is_app) "App" else null,
                leading = { Face(p, 30.dp, p.id in model.online) }, trailing = { StatusMark(model, p) }, onClick = { if (p.is_app) model.planner() else model.direct(p) },
            )
        }
    }
    if (making) ChannelDialog(model) { making = false }
}

@Composable
private fun Activity(model: AppModel, home: Home, unread: List<Channel>) {
    LaunchedEffect(home.activeWorkspace, unread.size) { model.loadMentions() }
    LazyColumn(Modifier.fillMaxSize(), contentPadding = PaddingValues(bottom = 24.dp)) {
        if (unread.isNotEmpty()) item { SectionHeader("Unread", Modifier.padding(16.dp, 12.dp, 16.dp, 0.dp)) }
        items(unread.sortedByDescending { it.direct || it.has_mention }, { it.id }) { ChannelRow(model, it, false) }
        item { SectionHeader("Mentions", Modifier.padding(16.dp, 20.dp, 16.dp, 0.dp)) }
        val all = model.mentions
        if (all != null && all.isEmpty()) item { Text("Nobody has mentioned you here yet.", Modifier.padding(16.dp), color = MaterialTheme.colorScheme.onSurfaceVariant) }
        items(all.orEmpty(), { "m${it.id}" }) { Hit(model, it) }
    }
}

@Composable
private fun More(model: AppModel, home: Home) {
    var settings by remember { mutableStateOf(false) }
    var channel by remember { mutableStateOf(false) }
    var workspace by remember { mutableStateOf(false) }
    var status by remember { mutableStateOf(false) }
    var quiet by remember { mutableStateOf(false) }
    var archived by remember { mutableStateOf(false) }
    val links = LocalUriHandler.current
    @Composable
    fun row(text: String, icon: ImageVector, under: String? = null, act: () -> Unit) = SynergyListRow(text, subtitle = under, leading = { Icon(icon, null, tint = MaterialTheme.colorScheme.onSurfaceVariant) }, onClick = act)
    Column(Modifier.verticalScroll(rememberScrollState()).padding(bottom = 32.dp)) {
        SynergyListRow(home.me.name, subtitle = home.me.email, leading = { Face(home.me, 48.dp, home.me.id in model.online) })
        if (home.basics) {
            val me = home.me
            SynergyListRow(
                "Your status", subtitle = if (me.hasStatus()) listOfNotNull(me.status_text.ifBlank { null }, me.status_until?.let { "until ${moment(it)}" }).joinToString(", ") else "Not set",
                leading = { if (me.hasStatus()) StatusMark(model, me, 24.dp) else Icon(Icons.Outlined.EmojiEmotions, null, tint = MaterialTheme.colorScheme.onSurfaceVariant) }, onClick = { status = true },
            )
            row("Do not disturb", Icons.Outlined.DoNotDisturbOn, quietLine(me.dnd_until, me.dnd_from, me.dnd_to)) { quiet = true }
            val failed = model.later?.failed ?: 0
            val due = model.later?.reminders.orEmpty().count { it.due }
            val news = listOfNotNull("$failed couldn't be sent".takeIf { failed > 0 }, "$due ${if (due == 1) "reminder" else "reminders"} due".takeIf { due > 0 }).joinToString(", ")
            row("Later", Icons.Outlined.BookmarkBorder, news.ifEmpty { "Saved, reminders and scheduled messages" }) { model.browsingLater = true }
        }
        row("Notifications", Icons.Outlined.Notifications, when (model.notify) { Notify.MENTIONS -> "Direct messages and mentions"; Notify.ALL -> "Every message"; Notify.OFF -> "Off" }) { settings = true }
        SectionHeader("Workspaces", Modifier.padding(16.dp, 16.dp, 16.dp, 0.dp))
        for (w in home.workspaces) SynergyListRow(w.name, leading = { Face(Person(w.id, w.name), 32.dp) }, trailing = { if (w.id == home.activeWorkspace) Icon(Icons.Outlined.Check, "Open now") }, onClick = { model.tab = Tab.HOME; if (w.id != home.activeWorkspace) model.workspace(w.id) })
        row("Create a workspace", Icons.Outlined.Add) { workspace = true }
        row("Create a channel", Icons.Outlined.Tag) { channel = true }
        if (home.archived.isNotEmpty()) row("Archived channels", Icons.Outlined.Archive, "${home.archived.size}") { archived = true }
        SectionHeader("Suite", Modifier.padding(16.dp, 16.dp, 16.dp, 0.dp))
        row("Drive", Icons.Outlined.Folder, "Your files") { links.openUri(model.sibling("drive")) }
        row("Meet", Icons.Outlined.Headphones, "Huddles and video calls") { links.openUri(model.sibling("meet")) }
        if (home.plannerUrl.isNotEmpty()) row("Planner", Icons.Outlined.ViewKanban, "Boards and cards") { links.openUri(home.plannerUrl) }
        SectionHeader("Account", Modifier.padding(16.dp, 16.dp, 16.dp, 0.dp))
        row("Sign out", Icons.AutoMirrored.Outlined.Logout) { model.signOut() }
    }
    if (status) StatusSheet(model) { status = false }
    if (quiet) QuietSheet(model) { quiet = false }
    if (archived) ArchivedSheet(model, home) { archived = false }
    if (settings) NotificationsSheet(model) { settings = false }
    if (channel) ChannelDialog(model) { channel = false }
    if (workspace) WorkspaceDialog(model) { workspace = false }
}

@OptIn(ExperimentalMaterial3Api::class)
@Composable
private fun ArchivedSheet(model: AppModel, home: Home, close: () -> Unit) = ModalBottomSheet(close) {
    Text("Archived channels", Modifier.padding(16.dp, 0.dp, 16.dp, 8.dp), style = MaterialTheme.typography.titleLarge)
    LazyColumn(Modifier.fillMaxWidth(), contentPadding = PaddingValues(bottom = 24.dp)) {
        items(home.archived, { it.id }) { c -> SynergyListRow("#${c.name}", subtitle = c.topic.ifBlank { null }, leading = { Icon(Icons.Outlined.Archive, null) }, onClick = { close(); model.open(c) }) }
    }
}

@Composable
private fun ChannelDialog(model: AppModel, close: () -> Unit) {
    var name by remember { mutableStateOf("") }
    var topic by remember { mutableStateOf("") }
    var hidden by remember { mutableStateOf(false) }
    AlertDialog(
        onDismissRequest = close,
        confirmButton = { TextButton({ close(); model.createChannel(name, topic, hidden) }, enabled = name.isNotBlank()) { Text("Create") } },
        dismissButton = { TextButton(close) { Text("Cancel") } },
        title = { Text("Create a channel") },
        text = {
            Column(verticalArrangement = Arrangement.spacedBy(8.dp)) {
                OutlinedTextField(name, { name = it.take(60) }, Modifier.fillMaxWidth(), label = { Text("Name") }, placeholder = { Text("marketing") }, singleLine = true)
                OutlinedTextField(topic, { topic = it.take(250) }, Modifier.fillMaxWidth(), label = { Text("What it is about (optional)") }, maxLines = 3)
                Row(verticalAlignment = Alignment.CenterVertically) {
                    Column(Modifier.weight(1f)) {
                        Text("Private")
                        Text("Only people you add can see it", style = MaterialTheme.typography.bodySmall, color = MaterialTheme.colorScheme.onSurfaceVariant)
                    }
                    Switch(hidden, { hidden = it })
                }
            }
        },
    )
}

@Composable
private fun WorkspaceDialog(model: AppModel, close: () -> Unit) {
    var name by remember { mutableStateOf("") }
    AlertDialog(
        onDismissRequest = close,
        confirmButton = { TextButton({ close(); model.createWorkspace(name) }, enabled = name.trim().length >= 2) { Text("Create") } },
        dismissButton = { TextButton(close) { Text("Cancel") } },
        title = { Text("Create a workspace") },
        text = { OutlinedTextField(name, { name = it.take(60) }, Modifier.fillMaxWidth(), label = { Text("Name") }, placeholder = { Text("Acme Corp") }, singleLine = true) },
    )
}

@Composable
private fun Hit(model: AppModel, hit: Found) {
    val from = model.home?.person(hit.user_id)
    SynergyListRow(
        plainText(hit.body).replace('\n', ' ').take(160),
        subtitle = listOfNotNull(from?.name, hit.channel_name?.let { "#$it" } ?: "Direct message", day(hit.created_at)).joinToString(" · "),
        leading = { Face(from, 32.dp) }, onClick = { model.openFound(hit) },
    )
}

@Composable
private fun ChannelRow(model: AppModel, channel: Channel, selected: Boolean) {
    val home = model.home ?: return
    val fresh = channel.unread > 0 && !channel.muted
    val faded = if (channel.muted) 0.55f else 1f
    Row(
        Modifier.fillMaxWidth().background(if (selected) MaterialTheme.colorScheme.secondaryContainer else MaterialTheme.colorScheme.background)
            .clickable { model.open(channel) }.padding(horizontal = 16.dp, vertical = 11.dp).alpha(faded),
        Arrangement.spacedBy(12.dp), Alignment.CenterVertically,
    ) {
        Box(Modifier.size(30.dp), contentAlignment = Alignment.Center) {
            if (channel.group) Face(Person(0, "${channel.others(home.me.id).size}"), 30.dp)
            else if (channel.direct) channel.other(home.me.id).let { Face(home.person(it), 30.dp, it in model.online) }
            else Icon(if (channel.kind == "private") Icons.Outlined.Lock else Icons.Outlined.Tag, null, Modifier.size(20.dp), MaterialTheme.colorScheme.onSurfaceVariant)
        }
        Row(Modifier.weight(1f), Arrangement.spacedBy(6.dp), Alignment.CenterVertically) {
            Text(
                home.title(channel), Modifier.weight(1f, fill = false), maxLines = 1, overflow = TextOverflow.Ellipsis,
                style = MaterialTheme.typography.bodyLarge, fontWeight = if (fresh) FontWeight.Bold else null,
            )
            if (channel.direct && !channel.group) StatusMark(model, home.person(channel.other(home.me.id)))
        }
        if (channel.muted) Icon(Icons.Outlined.NotificationsOff, "Muted", Modifier.size(16.dp), MaterialTheme.colorScheme.onSurfaceVariant)
        if (fresh) {
            val loud = channel.direct || channel.has_mention
            Badge(
                containerColor = if (loud) MaterialTheme.colorScheme.error else MaterialTheme.colorScheme.surfaceVariant,
                contentColor = if (loud) MaterialTheme.colorScheme.onError else MaterialTheme.colorScheme.onSurfaceVariant,
            ) { Text(if (channel.unread > 99) "99+" else "${channel.unread}") }
        }
    }
}

@OptIn(ExperimentalMaterial3Api::class)
@Composable
private fun AddSheet(model: AppModel, close: () -> Unit) {
    val home = model.home ?: return
    var text by remember { mutableStateOf("") }
    var picked by remember { mutableStateOf(emptyList<Person>()) }
    fun pick(p: Person) { picked = if (p in picked) picked - p else if (picked.size < 8) picked + p else picked.also { model.notice = "A group message can have up to 9 people. Make a channel for more." } }
    ModalBottomSheet(close) {
        if (picked.isNotEmpty()) Row(Modifier.fillMaxWidth().padding(16.dp, 0.dp, 16.dp, 8.dp), Arrangement.spacedBy(12.dp), Alignment.CenterVertically) {
            Text(picked.joinToString(", ") { it.name }, Modifier.weight(1f), maxLines = 2, overflow = TextOverflow.Ellipsis)
            TextButton({ close(); if (picked.size == 1) model.direct(picked.single()) else model.group(picked) }) { Text(if (picked.size == 1) "Message" else "Start group message") }
        }
        OutlinedTextField(text, { text = it }, Modifier.fillMaxWidth().padding(horizontal = 16.dp), placeholder = { Text("Find a person or channel") }, singleLine = true)
        val people = home.directory.filter { it.id != home.me.id && it.name.contains(text.trim(), true) }
        val rooms = home.browsable.filter { it.name.orEmpty().contains(text.trim(), true) }
        LazyColumn(Modifier.fillMaxWidth(), contentPadding = PaddingValues(vertical = 12.dp)) {
            if (rooms.isNotEmpty()) item { SectionHeader("Channels to join", Modifier.padding(16.dp, 8.dp, 16.dp, 0.dp)) }
            items(rooms, { "c${it.id}" }) { c ->
                SynergyListRow("#${c.name}", subtitle = c.topic.ifBlank { null }, trailing = { Text("Join", color = MaterialTheme.colorScheme.primary) }, onClick = { close(); model.join(c) })
            }
            if (people.isNotEmpty()) item { SectionHeader("People", Modifier.padding(16.dp, 8.dp, 16.dp, 0.dp)) }
            items(people, { "p${it.id}" }) { p ->
                SynergyListRow(
                    p.name, leading = { Face(p, 32.dp, p.id in model.online) },
                    trailing = {
                        Row(verticalAlignment = Alignment.CenterVertically) {
                            StatusMark(model, home.person(p.id))
                            if (home.basics) Checkbox(p in picked, { pick(p) }, Modifier.semantics { contentDescription = "Add ${p.name} to a group message" })
                        }
                    },
                    onClick = { if (picked.isEmpty()) { close(); model.direct(p) } else pick(p) },
                )
            }
            if (people.isEmpty() && rooms.isEmpty()) item { Text("Nobody by that name here.", Modifier.padding(16.dp), color = MaterialTheme.colorScheme.onSurfaceVariant) }
        }
    }
}

@SuppressLint("BatteryLife")
@OptIn(ExperimentalMaterial3Api::class)
@Composable
private fun NotificationsSheet(model: AppModel, close: () -> Unit) {
    val context = LocalContext.current
    val ask = rememberLauncherForActivityResult(RequestPermission()) { model.setNotifications(model.notify) }
    ModalBottomSheet(close) {
        Column(Modifier.padding(bottom = 24.dp)) {
            Text("Notify me about", Modifier.padding(16.dp, 0.dp, 16.dp, 8.dp), style = MaterialTheme.typography.titleLarge)
            for ((value, label) in listOf(Notify.MENTIONS to "Direct messages and mentions", Notify.ALL to "Every message", Notify.OFF to "Nothing")) {
                val pick = {
                    model.setNotifications(value)
                    if (value != Notify.OFF) MainActivity.NOTICES?.let(ask::launch)
                }
                SynergyListRow(label, subtitle = "Except conversations you muted".takeIf { value == Notify.ALL && model.home?.basics == true }, leading = { RadioButton(model.notify == value, pick) }, onClick = pick)
            }
            val power = context.getSystemService(Context.POWER_SERVICE) as PowerManager
            if (model.notify != Notify.OFF && !power.isIgnoringBatteryOptimizations(context.packageName)) {
                Text(
                    "Battery saving can hold messages back while the phone is asleep.",
                    Modifier.padding(16.dp, 12.dp, 16.dp, 0.dp), style = MaterialTheme.typography.bodyMedium, color = MaterialTheme.colorScheme.onSurfaceVariant,
                )
                TextButton({
                    close()
                    runCatching { context.startActivity(Intent(Settings.ACTION_REQUEST_IGNORE_BATTERY_OPTIMIZATIONS, Uri.parse("package:${context.packageName}"))) }
                }, Modifier.padding(horizontal = 8.dp)) { Text("Let Chat run in the background") }
            }
        }
    }
}

private val HINTS = listOf(
    "from:" to "a person, or from:me", "in:" to "a channel, such as in:#general", "has:file" to "messages with a file", "has:link" to "messages with a link", "has:pin" to "pinned messages",
    "after:" to "a date, such as after:2027-01-31", "before:" to "a date, such as before:2027-01-31", "on:" to "a date, such as on:2027-01-31",
)

@OptIn(ExperimentalMaterial3Api::class)
@Composable
fun SearchScreen(model: AppModel) {
    var text by remember { mutableStateOf(TextFieldValue("")) }
    val focus = remember { FocusRequester() }
    LaunchedEffect(Unit) { focus.requestFocus() }
    LaunchedEffect(text.text) {
        delay(350)
        model.search(text.text)
    }
    Scaffold(topBar = {
        TopAppBar(
            title = { OutlinedTextField(text, { text = it }, Modifier.fillMaxWidth().padding(end = 12.dp).focusRequester(focus), placeholder = { Text("Search messages") }, singleLine = true) },
            navigationIcon = { IconButton({ model.searching = false }) { Icon(Icons.AutoMirrored.Outlined.ArrowBack, "Back") } },
        )
    }) { space ->
        val home = model.home
        LazyColumn(Modifier.padding(space).fillMaxSize()) {
            val found = model.found
            if (text.text.isBlank() && home?.basics == true) {
                item { SectionHeader("Narrow it down", Modifier.padding(16.dp, 12.dp, 16.dp, 0.dp)) }
                items(HINTS) { (key, what) -> SynergyListRow(key, subtitle = what, onClick = { text = TextFieldValue(key, TextRange(key.length)) }) }
            }
            if (found != null && found.isEmpty()) item { Text("No messages match that.", Modifier.padding(16.dp), color = MaterialTheme.colorScheme.onSurfaceVariant) }
            items(found.orEmpty(), { it.id }) { Hit(model, it) }
        }
    }
}
