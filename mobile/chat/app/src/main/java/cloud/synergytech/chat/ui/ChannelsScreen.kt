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
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.foundation.lazy.items
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.automirrored.outlined.ArrowBack
import androidx.compose.material.icons.automirrored.outlined.Logout
import androidx.compose.material.icons.outlined.Add
import androidx.compose.material.icons.outlined.ExpandMore
import androidx.compose.material.icons.outlined.Lock
import androidx.compose.material.icons.outlined.MoreVert
import androidx.compose.material.icons.outlined.Notifications
import androidx.compose.material.icons.outlined.Search
import androidx.compose.material.icons.outlined.Tag
import androidx.compose.material3.Badge
import androidx.compose.material3.DropdownMenu
import androidx.compose.material3.DropdownMenuItem
import androidx.compose.material3.ExperimentalMaterial3Api
import androidx.compose.material3.FloatingActionButton
import androidx.compose.material3.Icon
import androidx.compose.material3.IconButton
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.ModalBottomSheet
import androidx.compose.material3.OutlinedTextField
import androidx.compose.material3.RadioButton
import androidx.compose.material3.Scaffold
import androidx.compose.material3.Text
import androidx.compose.material3.TextButton
import androidx.compose.material3.TopAppBar
import androidx.compose.material3.pulltorefresh.PullToRefreshBox
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.focus.FocusRequester
import androidx.compose.ui.focus.focusRequester
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.dp
import cloud.synergytech.chat.AppModel
import cloud.synergytech.chat.MainActivity
import cloud.synergytech.chat.Notify
import cloud.synergytech.chat.data.Channel
import cloud.synergytech.ui.ErrorState
import cloud.synergytech.ui.LoadingState
import cloud.synergytech.ui.SectionHeader
import cloud.synergytech.ui.SynergyListRow
import kotlinx.coroutines.delay

@OptIn(ExperimentalMaterial3Api::class)
@Composable
fun ChannelsScreen(model: AppModel, selected: Long?) {
    var menu by remember { mutableStateOf(false) }
    var spaces by remember { mutableStateOf(false) }
    var adding by remember { mutableStateOf(false) }
    var settings by remember { mutableStateOf(false) }
    val home = model.home
    Scaffold(
        topBar = {
            TopAppBar(
                title = {
                    Box {
                        val many = (home?.workspaces?.size ?: 0) > 1
                        Row(Modifier.clickable(enabled = many) { spaces = true }, verticalAlignment = Alignment.CenterVertically) {
                            Column {
                                Text(home?.workspaces?.firstOrNull { it.id == home.activeWorkspace }?.name ?: "SynergyChat", maxLines = 1, overflow = TextOverflow.Ellipsis)
                                if (!model.connected && home != null) Text("Connecting", style = MaterialTheme.typography.labelSmall, color = MaterialTheme.colorScheme.onSurfaceVariant)
                            }
                            if (many) Icon(Icons.Outlined.ExpandMore, "Switch workspace")
                        }
                        DropdownMenu(spaces, { spaces = false }) {
                            home?.workspaces?.forEach { w -> DropdownMenuItem({ Text(w.name) }, { spaces = false; model.workspace(w.id) }) }
                        }
                    }
                },
                actions = {
                    IconButton({ model.searching = true }) { Icon(Icons.Outlined.Search, "Search") }
                    Box {
                        IconButton({ menu = true }) { Icon(Icons.Outlined.MoreVert, "More") }
                        DropdownMenu(menu, { menu = false }) {
                            DropdownMenuItem({ Text("Notifications") }, { menu = false; settings = true }, leadingIcon = { Icon(Icons.Outlined.Notifications, null) })
                            DropdownMenuItem({ Text("Sign out") }, { menu = false; model.signOut() }, leadingIcon = { Icon(Icons.AutoMirrored.Outlined.Logout, null) })
                        }
                    }
                },
            )
        },
        floatingActionButton = { if (home != null) FloatingActionButton({ adding = true }) { Icon(Icons.Outlined.Add, "Start a conversation") } },
    ) { space ->
        Box(Modifier.padding(space).fillMaxSize()) {
            when {
                home != null -> PullToRefreshBox(false, model::refresh) {
                    val (direct, rooms) = home.channels.partition { it.direct }
                    LazyColumn(Modifier.fillMaxSize(), contentPadding = PaddingValues(bottom = 96.dp)) {
                        item { SectionHeader("Channels", Modifier.padding(16.dp, 12.dp, 16.dp, 0.dp)) }
                        items(rooms, { it.id }) { ChannelRow(model, it, it.id == selected) }
                        item { SectionHeader("Direct messages", Modifier.padding(16.dp, 20.dp, 16.dp, 0.dp)) }
                        items(direct, { it.id }) { ChannelRow(model, it, it.id == selected) }
                    }
                }
                model.problem != null -> ErrorState(model.problem.orEmpty(), Modifier.align(Alignment.Center), model::refresh)
                else -> LoadingState("Opening Chat")
            }
        }
    }
    if (adding) AddSheet(model) { adding = false }
    if (settings) NotificationsSheet(model) { settings = false }
}

@Composable
private fun ChannelRow(model: AppModel, channel: Channel, selected: Boolean) {
    val home = model.home ?: return
    val fresh = channel.unread > 0
    Row(
        Modifier.fillMaxWidth().background(if (selected) MaterialTheme.colorScheme.secondaryContainer else MaterialTheme.colorScheme.background)
            .clickable { model.open(channel) }.padding(horizontal = 16.dp, vertical = 11.dp),
        Arrangement.spacedBy(12.dp), Alignment.CenterVertically,
    ) {
        Box(Modifier.size(30.dp), contentAlignment = Alignment.Center) {
            if (channel.direct) channel.other(home.me.id).let { Face(home.person(it), 30.dp, it in model.online) }
            else Icon(if (channel.kind == "private") Icons.Outlined.Lock else Icons.Outlined.Tag, null, Modifier.size(20.dp), MaterialTheme.colorScheme.onSurfaceVariant)
        }
        Text(
            home.title(channel), Modifier.weight(1f), maxLines = 1, overflow = TextOverflow.Ellipsis,
            style = MaterialTheme.typography.bodyLarge, fontWeight = if (fresh) FontWeight.Bold else null,
        )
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
    ModalBottomSheet(close) {
        OutlinedTextField(text, { text = it }, Modifier.fillMaxWidth().padding(horizontal = 16.dp), placeholder = { Text("Find a person or channel") }, singleLine = true)
        val people = home.users.filter { it.id != home.me.id && it.name.contains(text.trim(), true) }
        val rooms = home.browsable.filter { it.name.orEmpty().contains(text.trim(), true) }
        LazyColumn(Modifier.fillMaxWidth(), contentPadding = PaddingValues(vertical = 12.dp)) {
            if (rooms.isNotEmpty()) item { SectionHeader("Channels to join", Modifier.padding(16.dp, 8.dp, 16.dp, 0.dp)) }
            items(rooms, { "c${it.id}" }) { c ->
                SynergyListRow("#${c.name}", subtitle = c.topic.ifBlank { null }, trailing = { Text("Join", color = MaterialTheme.colorScheme.primary) }, onClick = { close(); model.join(c) })
            }
            if (people.isNotEmpty()) item { SectionHeader("People", Modifier.padding(16.dp, 8.dp, 16.dp, 0.dp)) }
            items(people, { "p${it.id}" }) { p -> SynergyListRow(p.name, leading = { Face(p, 32.dp, p.id in model.online) }, onClick = { close(); model.direct(p) }) }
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
                SynergyListRow(label, leading = { RadioButton(model.notify == value, pick) }, onClick = pick)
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

@OptIn(ExperimentalMaterial3Api::class)
@Composable
fun SearchScreen(model: AppModel) {
    var text by remember { mutableStateOf("") }
    val focus = remember { FocusRequester() }
    LaunchedEffect(Unit) { focus.requestFocus() }
    LaunchedEffect(text) {
        delay(350)
        model.search(text)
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
            if (found != null && found.isEmpty()) item { Text("No messages match that.", Modifier.padding(16.dp), color = MaterialTheme.colorScheme.onSurfaceVariant) }
            items(found.orEmpty(), { it.id }) { hit ->
                val from = home?.person(hit.user_id)
                SynergyListRow(
                    plainText(hit.body).replace('\n', ' ').take(160),
                    subtitle = listOfNotNull(from?.name, hit.channel_name?.let { "#$it" } ?: "Direct message", day(hit.created_at)).joinToString(" · "),
                    leading = { Face(from, 32.dp) }, onClick = { model.openFound(hit) },
                )
            }
        }
    }
}
