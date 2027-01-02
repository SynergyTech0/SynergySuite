package cloud.synergytech.chat

import android.app.Application
import android.content.Intent
import android.net.Uri
import android.provider.OpenableColumns
import android.webkit.MimeTypeMap
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateListOf
import androidx.compose.runtime.mutableStateMapOf
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.setValue
import androidx.core.content.FileProvider
import androidx.lifecycle.AndroidViewModel
import androidx.lifecycle.viewModelScope
import cloud.synergytech.chat.data.AppItem
import cloud.synergytech.chat.data.Card
import cloud.synergytech.chat.data.Channel
import cloud.synergytech.chat.data.ChatError
import cloud.synergytech.chat.data.Dlp
import cloud.synergytech.chat.data.Event
import cloud.synergytech.chat.data.Found
import cloud.synergytech.chat.data.Home
import cloud.synergytech.chat.data.Later
import cloud.synergytech.chat.data.Message
import cloud.synergytech.chat.data.Person
import cloud.synergytech.chat.data.Reminder
import cloud.synergytech.chat.data.SignedOut
import cloud.synergytech.chat.data.SuiteApp
import cloud.synergytech.chat.data.isOfficeFile
import cloud.synergytech.chat.data.siblingOf
import cloud.synergytech.chat.data.suiteAppOf
import cloud.synergytech.chat.ui.SharedFile
import cloud.synergytech.chat.ui.moment
import kotlinx.coroutines.CompletableDeferred
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.Job
import kotlinx.coroutines.delay
import kotlinx.coroutines.launch
import kotlinx.coroutines.sync.Mutex
import kotlinx.coroutines.sync.withLock
import kotlinx.coroutines.withContext
import kotlinx.serialization.json.JsonArray
import kotlinx.serialization.json.JsonPrimitive
import kotlinx.serialization.json.booleanOrNull
import kotlinx.serialization.json.longOrNull
import java.io.File
import java.net.HttpURLConnection
import java.net.URL
import java.time.Instant
import java.util.UUID

enum class Stage { WELCOME, SIGNING_IN, READY }

enum class Tab { HOME, DIRECT, ACTIVITY, MORE }

enum class Panel { DETAILS, PEOPLE, INVITE, FILES, PINS, APPS, BOARDS, HOOKS }

data class CardDraft(val title: String, val about: String = "", val message: Message? = null)

data class Spot(val channel: Long, val message: Long? = null, val parent: Long? = null)

data class Shared(val text: String, val files: List<Uri>)

data class Refusal(val message: String, val dlp: Dlp, val answer: CompletableDeferred<String?>)

class AppModel(application: Application) : AndroidViewModel(application) {
    private val app = application as ChatApp
    private var opening: Job? = null
    private var refreshing: Job? = null
    private var visible = false
    private var wanted: Spot? = null
    private var held: Long? = null
    private val drawing = Mutex()
    private var said = 0L
    val calls get() = app.api

    var stage by mutableStateOf(if (app.signedIn) Stage.READY else Stage.WELCOME)
        private set
    var home by mutableStateOf<Home?>(null)
        private set
    val me get() = home?.me
    var channel by mutableStateOf<Channel?>(null)
        private set
    val messages = mutableStateListOf<Message>()
    var loading by mutableStateOf(false)
        private set
    var older by mutableStateOf(false)
        private set
    var thread by mutableStateOf<Message?>(null)
        private set
    val replies = mutableStateListOf<Message>()
    var connected by mutableStateOf(false)
        private set
    var online by mutableStateOf<Set<Long>>(emptySet())
        private set
    val typing = mutableStateMapOf<Pair<Long, Long>, Long>()
    val drafts = mutableStateMapOf<String, String>()
    val items = mutableStateMapOf<String, AppItem>()
    val cards = mutableStateMapOf<String, Card>()
    val staged = mutableStateMapOf<String, List<Uri>>()
    var tab by mutableStateOf(Tab.HOME)
    var panel by mutableStateOf<Panel?>(null)
    var card by mutableStateOf<CardDraft?>(null)
    var shared by mutableStateOf<Shared?>(null)
    var jump by mutableStateOf<Long?>(null)
    var mentions by mutableStateOf<List<Found>?>(null)
        private set
    var editing by mutableStateOf<Message?>(null)
    var sending by mutableStateOf<String?>(null)
        private set
    var problem by mutableStateOf<String?>(null)
        private set
    var notice by mutableStateOf<String?>(null)
    var refusal by mutableStateOf<Refusal?>(null)
        private set
    var found by mutableStateOf<List<Found>?>(null)
        private set
    var searching by mutableStateOf(false)
    var later by mutableStateOf<Later?>(null)
        private set
    var browsingLater by mutableStateOf(false)
    var page by mutableStateOf<SuiteApp?>(null)
        private set
    var call by mutableStateOf<SuiteApp?>(null)
        private set
    var inCall by mutableStateOf(false)
        private set
    var nextCall by mutableStateOf<SuiteApp?>(null)
    var notify by mutableStateOf(app.notify)
        private set

    init {
        viewModelScope.launch { app.live.events.collect(::heard) }
        viewModelScope.launch { app.live.connected.collect { connected = it } }
        viewModelScope.launch { app.live.signedOut.collect { if (it && visible && stage == Stage.READY) stage = Stage.SIGNING_IN } }
        if (stage == Stage.READY) {
            refresh()
            app.listen()
        }
    }

    fun signIn() {
        stage = Stage.SIGNING_IN
    }

    fun cancelSignIn() = signOut()

    fun signedIn(cookies: Map<String, String>) {
        app.vault.save(cookies)
        stage = Stage.READY
        app.live.restart()
        refresh()
        app.listen()
    }

    fun signOut() {
        app.live.release(this)
        app.signOut()
        home = null
        leave()
        drafts.clear()
        items.clear()
        cards.clear()
        staged.clear()
        shared = null
        mentions = null
        later = null
        browsingLater = false
        closeApp()
        leaveCall()
        tab = Tab.HOME
        found = null
        searching = false
        stage = Stage.WELCOME
    }

    fun shown(on: Boolean) {
        visible = on
        app.showing = if (on) channel?.id else null
        if (on && stage == Stage.READY) {
            app.live.hold(this)
            app.live.hurry()
            if (app.live.signedOut.value) stage = Stage.SIGNING_IN
            channel?.let { markRead(it) }
        } else app.live.release(this)
    }

    fun setNotifications(value: Notify) {
        app.notify = value
        notify = value
        app.listen()
    }

    fun refresh() {
        refreshing?.cancel()
        refreshing = act { load(home?.activeWorkspace) }
    }

    fun workspace(id: Long) {
        leave()
        act { load(id) }
    }

    private suspend fun load(workspace: Long?) {
        try {
            val next = calls.home(workspace)
            home = next
            app.home = next
            online = next.online.toSet()
            problem = null
            channel?.let { open -> next.room(open.id)?.let { channel = it } }
            if (next.basics) loadLater()
            wanted?.let { (id, at, under) ->
                wanted = null
                openById(id, at, under)
            }
        } catch (e: SignedOut) {
            throw e
        } catch (e: ChatError) {
            problem = e.message
            if (home != null) throw e
        }
    }

    fun openById(id: Long, at: Long? = null, under: Long? = null) {
        val now = home
        if (now == null) {
            wanted = Spot(id, at, under)
            return
        }
        now.room(id)?.let { return open(it, at, under) }
        act {
            for (w in now.workspaces) {
                if (w.id == now.activeWorkspace) continue
                val there = calls.home(w.id)
                val hit = there.room(id) ?: continue
                home = there
                app.home = there
                open(hit, at, under)
                return@act
            }
            notice = "That conversation isn't there any more."
        }
    }

    fun open(next: Channel, at: Long? = null, under: Long? = null) {
        browsingLater = false
        searching = false
        shared?.let {
            shared = null
            val key = draftKey(next.id, null)
            if (it.text.isNotBlank()) drafts[key] = listOf(drafts[key].orEmpty(), it.text).filter(String::isNotBlank).joinToString("\n").take(8000)
            if (it.files.isNotEmpty()) staged[key] = (staged[key].orEmpty() + it.files).distinct()
        }
        if (channel?.id == next.id && messages.isNotEmpty()) {
            closeThread()
            panel = null
            if (at != null) act { find(next, at, under) }
            return
        }
        leave()
        channel = next
        if (visible) app.showing = next.id
        fetch(next, at, under)
    }

    private suspend fun find(here: Channel, at: Long, under: Long?) {
        val top = under ?: at
        for (i in 0 until 20) {
            val first = messages.firstOrNull()?.id ?: return
            if (top >= first || !older) break
            val list = calls.messages(here.id, before = first)
            if (channel?.id != here.id) return
            messages.addAll(0, list)
            older = list.size >= PAGE
        }
        if (messages.any { it.id == at }) {
            jump = at
            return
        }
        messages.firstOrNull { it.id == under }?.let {
            openThread(it)
            jump = at
            return
        }
        for (root in messages.filter { it.reply_count > 0 && it.id < at }.takeLast(10).reversed()) {
            if (calls.messages(here.id, parent = root.id).none { it.id == at }) continue
            if (channel?.id != here.id) return
            openThread(root)
            jump = at
            return
        }
        notice = "That message is too far back to jump to."
    }

    private fun fetch(next: Channel, at: Long? = null, under: Long? = null) {
        opening?.cancel()
        opening = act {
            loading = messages.isEmpty()
            try {
                val list = calls.messages(next.id)
                if (channel?.id != next.id) return@act
                messages.clear()
                messages.addAll(list)
                older = list.size >= PAGE
                markRead(next)
                loading = false
                if (at != null) find(next, at, under)
            } finally {
                loading = false
            }
        }
    }

    fun loadOlder() {
        val here = channel ?: return
        val first = messages.firstOrNull()?.id ?: return
        if (!older || opening?.isActive == true) return
        opening = act {
            val list = calls.messages(here.id, before = first)
            if (channel?.id != here.id) return@act
            messages.addAll(0, list)
            older = list.size >= PAGE
        }
    }

    fun leave() {
        opening?.cancel()
        channel = null
        held = null
        app.showing = null
        messages.clear()
        older = false
        editing = null
        panel = null
        card = null
        jump = null
        closeThread()
    }

    fun openThread(message: Message) {
        thread = message
        replies.clear()
        act {
            val list = calls.messages(message.channel_id, parent = message.id)
            if (thread?.id == message.id) {
                replies.clear()
                replies.addAll(list)
            }
        }
    }

    fun closeThread() {
        thread = null
        replies.clear()
    }

    private fun markRead(at: Channel) {
        if (!visible || held == at.id) return
        val last = maxOf(messages.lastOrNull()?.id ?: 0, replies.lastOrNull()?.id ?: 0)
        change(at.id) { it.copy(unread = 0, has_mention = false) }
        app.scope.launch { app.notices.seen(at.id) }
        if (last > 0) act(quiet = true) { calls.read(at.id, last) }
    }

    private fun change(id: Long, how: (Channel) -> Channel) {
        val now = home ?: return
        home = now.changed(id, how).also { app.home = it }
        channel?.takeIf { it.id == id }?.let { channel = how(it) }
    }

    fun group(people: List<Person>) = act {
        val workspace = home?.activeWorkspace ?: return@act
        val made = calls.group(people.map { it.id }, workspace)
        load(workspace)
        openById(made.id)
    }

    fun setMine(here: Channel, notify: String? = null, starred: Boolean? = null) = act {
        val now = calls.mine(here.id, notify, starred)
        change(here.id) { it.copy(notify = now.notify, starred = now.starred) }
    }

    fun archive(here: Channel, on: Boolean) = act {
        calls.archive(here.id, on)
        load(home?.activeWorkspace)
        notice = if (on) "#${here.name} is archived." else "#${here.name} is open again."
    }

    fun pin(message: Message, on: Boolean) = act {
        swap(calls.pin(message.id, on))
        notice = if (on) "Pinned for everyone here." else "Unpinned."
    }

    fun save(message: Long, on: Boolean) = act {
        calls.save(message, on)
        home = home?.let { it.copy(saved = if (on) (it.saved + message).distinct() else it.saved - message) }?.also { app.home = it }
        if (on) notice = "Saved. Find it under More, in Later."
        loadLater()
    }

    fun remind(message: Message, at: Instant) = act {
        calls.remind(message.id, at)
        notice = "You'll be reminded at ${moment(at)}."
        loadLater()
    }

    fun markUnread(message: Message) = act {
        val before = held
        held = message.channel_id
        val now = try {
            calls.unread(message.channel_id, message.id).unread
        } catch (e: ChatError) {
            held = before
            throw e
        }
        val names = home?.called.orEmpty()
        val called = (messages + replies).any { it.id >= message.id && it.user_id != me?.id && mentions(it.body, names) }
        change(message.channel_id) { it.copy(unread = now, has_mention = called) }
        notice = "Marked as unread."
    }

    fun loadLater(quiet: Boolean = true) = act(quiet) {
        if (home?.basics != true) return@act
        later = calls.later()
    }

    fun forget(reminder: Reminder) = act {
        calls.forget(reminder.id)
        app.scope.launch { app.notices.dismiss(reminder.id) }
        loadLater()
    }

    fun unschedule(id: Long) = act {
        try { calls.unschedule(id) } finally { loadLater() }
    }

    fun sendScheduled(id: Long) = act {
        try {
            calls.sendScheduled(id)
            notice = "Sent."
        } finally {
            loadLater()
        }
    }

    fun setStatus(emoji: String, text: String, until: Instant?) = act { heardMe(calls.setStatus(emoji, text.trim(), until)) }

    fun holdAlerts(until: Instant?) = act {
        heardMe(calls.holdAlerts(until))
        notice = if (until == null) "Alerts are on." else "Alerts are off until ${moment(until)}."
    }

    fun setQuietHours(hours: Pair<Int, Int>?) = act { heardMe(calls.quietHours(hours)) }

    private fun heardMe(now: Person) {
        home = home?.after(Event("me.changed", me = now))?.also { app.home = it }
    }

    suspend fun emojiFile(id: Long): File = drawing.withLock {
        val target = File(File(app.cacheDir, "files/emoji").apply { mkdirs() }, "$id")
        if (!target.exists()) calls.emoji(id, target)
        target
    }

    fun direct(person: Person) = act {
        val workspace = home?.activeWorkspace ?: return@act
        val made = calls.direct(person.id, workspace)
        load(workspace)
        home?.channels?.firstOrNull { it.id == made.id }?.let(::open)
    }

    fun planner() = act {
        val made = calls.planner()
        load(made.workspaceId)
        openById(made.id)
    }

    fun createChannel(name: String, topic: String, hidden: Boolean) = act {
        val made = calls.createChannel(name.trim(), topic.trim(), hidden, home?.activeWorkspace)
        load(home?.activeWorkspace)
        openById(made.id)
    }

    fun createWorkspace(name: String) = act {
        val made = calls.createWorkspace(name.trim())
        leave()
        load(made.id)
        tab = Tab.HOME
    }

    fun quit(here: Channel, forEveryone: Boolean) = act {
        if (forEveryone) calls.deleteChannel(here.id) else calls.leave(here.id)
        if (channel?.id == here.id) leave()
        load(home?.activeWorkspace)
    }

    fun whiteboard(here: Channel, go: (String) -> Unit) = act { go(calls.whiteboard(here.id).url) }

    fun huddle(here: Channel, go: (String) -> Unit) = act {
        val url = "${sibling("meet")}/room/chat-${here.id}-${UUID.randomUUID().toString().take(8)}"
        add(calls.send(here.id, "📞 started a huddle — [Join the call]($url)", null, null))
        go(url)
    }

    fun sibling(name: String) = siblingOf(BuildConfig.SERVER, name)

    fun linkTo(m: Message) = "${BuildConfig.SERVER}/?ws=${home?.activeWorkspace}&channel=${m.channel_id}&msg=${m.id}" + (m.parent_id?.let { "&thread=$it" } ?: "")

    fun openLink(url: String): Boolean {
        val uri = Uri.parse(url)
        val mine = Uri.parse(BuildConfig.SERVER)
        if (uri.scheme != mine.scheme || uri.authority != mine.authority) return false
        val id = uri.getQueryParameter("channel")?.toLongOrNull() ?: return false
        openById(id, uri.getQueryParameter("msg")?.toLongOrNull(), uri.getQueryParameter("thread")?.toLongOrNull())
        return true
    }

    fun openApp(url: String, name: String = ""): Boolean {
        val next = suiteAppOf(BuildConfig.SERVER, url, name) ?: return false
        if (!next.call) {
            inCall = false
            page = next
        } else if (call == null || call?.url == next.url) {
            call = next
            inCall = true
        } else nextCall = next
        return true
    }

    fun closeApp() {
        page = null
    }

    fun showCall() {
        inCall = true
    }

    fun hideCall() {
        inCall = false
    }

    fun leaveCall() {
        call = null
        inCall = false
        nextCall = null
    }

    fun switchCall(next: SuiteApp) {
        nextCall = null
        call = next
        inCall = true
    }

    fun saveDownload(from: String, cookie: String?, to: Uri) = act {
        withContext(Dispatchers.IO) {
            val download = URL(from).openConnection() as HttpURLConnection
            try {
                download.instanceFollowRedirects = false
                cookie?.let { download.setRequestProperty("Cookie", it) }
                if (download.responseCode != 200) throw ChatError("That file couldn't be downloaded.")
                download.inputStream.use { input -> getApplication<Application>().contentResolver.openOutputStream(to)!!.use(input::copyTo) }
            } finally {
                download.disconnect()
            }
        }
        notice = "Saved to your phone"
    }

    fun loadMentions() = act(quiet = true) {
        val now = home ?: return@act
        val names = (listOf(now.me.name) + now.groups.filter { now.me.id in it.memberIds }.map { it.handle }).take(6)
        mentions = names.flatMap { calls.search("@$it", now.activeWorkspace) }.filter { it.user_id != now.me.id }.distinctBy { it.id }.sortedByDescending { it.id }
    }

    fun typed(here: Long) {
        val now = System.currentTimeMillis()
        if (now - said < 2000) return
        said = now
        app.live.typing(here)
    }

    fun expired() {
        if (visible && stage == Stage.READY) stage = Stage.SIGNING_IN
    }

    fun loadCard(id: String) = act(quiet = true) { cards[id] = calls.card(id) }

    fun join(what: Channel) = act {
        calls.join(what.id)
        load(home?.activeWorkspace)
        home?.channels?.firstOrNull { it.id == what.id }?.let(::open)
    }

    fun search(text: String) = act {
        found = if (text.trim().length < 2) null else calls.search(text.trim(), home?.activeWorkspace)
    }

    fun openFound(hit: Found) {
        searching = false
        found = null
        openById(hit.channel_id, hit.id, hit.parent_id)
    }

    fun send(parent: Message?) {
        val here = channel ?: return
        val key = draftKey(here.id, parent?.id)
        val typed = drafts[key].orEmpty().trim()
        val files = staged[key].orEmpty()
        if ((typed.isEmpty() && files.isEmpty()) || sending != null) return
        val task = TASK.find(typed)
        if (task != null && files.isEmpty()) {
            drafts.remove(key)
            card = CardDraft(task.groupValues[1].replace(Regex("\\s+"), " ").trim())
            return
        }
        if (files.isNotEmpty()) return attach(here, parent, key, typed, files)
        val text = typed.replace(PLANNER, "@Planner")
        sending = "Sending"
        act {
            try {
                val saved = asking { calls.send(here.id, text, parent?.id, it) } ?: return@act
                if (drafts[key]?.trim() == typed) drafts.remove(key)
                add(saved)
                notice = saved.notice
            } finally {
                sending = null
            }
        }
    }

    fun schedule(parent: Message?, at: Instant) {
        val here = channel ?: return
        val key = draftKey(here.id, parent?.id)
        val typed = drafts[key].orEmpty().trim()
        if (sending != null) return
        sending = "Scheduling"
        act {
            try {
                asking { calls.schedule(here.id, typed.replace(PLANNER, "@Planner"), parent?.id, at, it) } ?: return@act
                if (drafts[key]?.trim() == typed) drafts.remove(key)
                notice = "It will be sent at ${moment(at)}. Until then it is under More, in Later."
                loadLater()
            } finally {
                sending = null
            }
        }
    }

    fun canSchedule(parent: Message?): Boolean {
        val key = draftKey(channel?.id ?: return false, parent?.id)
        val typed = drafts[key].orEmpty().trim()
        notice = when {
            staged[key].orEmpty().isNotEmpty() -> "Files can't be sent later. Send them now, or remove them first."
            typed.isEmpty() -> "Write the message first, then choose when to send it."
            TASK.containsMatchIn(typed) -> "A Planner card can't be made later."
            else -> return true
        }
        return false
    }

    fun saveEdit(text: String) {
        val message = editing ?: return
        if (text.isBlank()) return
        act {
            val saved = asking { calls.edit(message.id, text.trim(), it) } ?: return@act
            editing = null
            swap(saved)
            notice = saved.notice
        }
    }

    fun delete(message: Message) = act {
        calls.delete(message.id)
        drop(message.id, message.parent_id)
    }

    fun react(message: Message, emoji: String) = act { swap(calls.react(message.id, emoji)) }

    fun stage(files: List<Uri>, parent: Message?) {
        val key = draftKey(channel?.id ?: return, parent?.id)
        staged[key] = (staged[key].orEmpty() + files).distinct()
    }

    fun unstage(file: Uri, parent: Message?) {
        val key = draftKey(channel?.id ?: return, parent?.id)
        staged[key] = staged[key].orEmpty() - file
    }

    fun named(uri: Uri): Pair<String, Long> {
        if (uri.scheme == "file") return File(uri.path.orEmpty()).let { it.name to it.length() }
        return runCatching {
            app.contentResolver.query(uri, arrayOf(OpenableColumns.DISPLAY_NAME, OpenableColumns.SIZE), null, null, null)?.use {
                if (it.moveToFirst()) (it.getString(0) ?: "file") to (if (it.isNull(1)) -1L else it.getLong(1)) else null
            }
        }.getOrNull() ?: ("file" to -1L)
    }

    private fun attach(here: Channel, parent: Message?, key: String, text: String, files: List<Uri>) {
        sending = "Sending"
        act {
            try {
                var words = text
                for ((i, uri) in files.withIndex()) {
                    sending = if (files.size == 1) "Sending the file" else "Sending file ${i + 1} of ${files.size}"
                    val (name, size) = withContext(Dispatchers.IO) { named(uri) }
                    val file = calls.upload(here.id, name, size) {
                        runCatching { app.contentResolver.openInputStream(uri) }.getOrNull() ?: throw java.io.IOException("gone")
                    }
                    val saved = asking { calls.send(here.id, if (words.isEmpty()) file.body else "${file.body}\n$words", parent?.id, it) } ?: return@act
                    staged[key] = staged[key].orEmpty() - uri
                    if (words.isNotEmpty() && drafts[key]?.trim() == text) drafts.remove(key)
                    words = ""
                    add(saved)
                }
            } finally {
                sending = null
            }
        }
    }

    fun scratch(name: String) = File(app.cacheDir, "files/made").apply { mkdirs() }.let { File(it, name) }

    fun shareable(file: File): Uri = FileProvider.getUriForFile(app, "${app.packageName}.files", file)

    suspend fun file(channel: Long, file: SharedFile): File {
        val folder = File(app.cacheDir, "files/${file.id}").apply { mkdirs() }
        val name = file.name.replace(Regex("[\\\\/:*?\"<>|\\p{Cntrl}]"), "_").trim('.', ' ').takeLast(120).ifEmpty { "file" }
        val target = File(folder, name)
        if (!target.exists()) calls.download(channel, file.id, target)
        return target
    }

    fun openShared(channel: Long, file: SharedFile, start: (Intent) -> Unit) {
        if (!isOfficeFile(file.name) || !openApp(file.url, file.name)) openFile(channel, file, start)
    }

    fun openFile(channel: Long, file: SharedFile, start: (Intent) -> Unit) = act {
        notice = "Opening ${file.name}"
        val local = file(channel, file)
        val type = MimeTypeMap.getSingleton().getMimeTypeFromExtension(local.extension.lowercase()) ?: "application/octet-stream"
        val uri = shareable(local)
        runCatching { start(Intent(Intent.ACTION_VIEW).setDataAndType(uri, type).addFlags(Intent.FLAG_GRANT_READ_URI_PERMISSION)) }
            .onFailure { notice = "No app on this phone opens ${file.name}." }
    }

    fun loadItem(message: Message) {
        val ref = message.app_item ?: return
        if (ref.key in items) return
        act(quiet = true) { items[ref.key] = calls.appItem(message.id) }
    }

    fun changeItem(message: Message, action: String, value: String) = act {
        val ref = message.app_item ?: return@act
        val next = calls.changeItem(message.id, action, value)
        items[ref.key] = next
        notice = next.warning
    }

    fun replyItem(message: Message, body: String, email: Boolean, done: () -> Unit) = act {
        val ref = message.app_item ?: return@act
        val next = calls.replyItem(message.id, body, email)
        items[ref.key] = next
        notice = next.warning
        done()
    }

    private suspend fun <T> asking(attempt: suspend (String?) -> T): T? {
        var reason: String? = null
        while (true) {
            try {
                return attempt(reason)
            } catch (e: ChatError) {
                val dlp = e.dlp ?: throw e
                val answer = CompletableDeferred<String?>()
                refusal = Refusal(e.message.orEmpty(), dlp, answer)
                reason = try { answer.await() } finally { refusal = null }
                if (reason == null) return null
            }
        }
    }

    private fun heard(event: Event) {
        when (event.type) {
            "hello" -> {
                online = (event.online as? JsonArray)?.mapNotNull { (it as? JsonPrimitive)?.longOrNull }?.toSet().orEmpty()
                if (home != null) refresh()
                channel?.let(::fetch)
                thread?.let(::openThread)
            }
            "presence" -> event.userId?.let { online = if ((event.online as? JsonPrimitive)?.booleanOrNull == true) online + it else online - it }
            "typing" -> {
                val key = (event.channelId ?: return) to (event.userId ?: return)
                val until = System.currentTimeMillis() + 4000
                typing[key] = until
                viewModelScope.launch {
                    delay(4100)
                    if (typing[key] == until) typing.remove(key)
                }
            }
            "message.new" -> event.message?.let { fresh ->
                typing.remove(fresh.channel_id to fresh.user_id)
                add(fresh)
                if (home?.person(fresh.user_id) == null) refresh()
            }
            "me.changed", "user.status", "channel.mine" -> heardHome(event)
            "channel.read" -> {
                heardHome(event)
                if ((event.unread ?: 0) > 0) refresh()
            }
            "channel.changed" -> refresh()
            "groups.changed", "emoji.changed" -> if (event.workspaceId == home?.activeWorkspace) refresh()
            "later.changed" -> refresh()
            "reminder.due" -> if (app.notify == Notify.OFF) app.scope.launch { app.notices.remind(event.id ?: return@launch, event.note, event.recalled) }
            "message.edited" -> event.message?.let(::swap)
            "message.deleted" -> event.messageId?.let { drop(it, event.parentId) }
            "app.item" -> event.item?.let { key ->
                if (items.remove(key) != null) (messages + replies).firstOrNull { it.app_item?.key == key }?.let(::loadItem)
            }
            "planner.card" -> event.cardId?.takeIf { it in cards }?.let(::loadCard)
            "channel.created", "channel.invited", "channel.removed", "member.joined", "app.updated" -> {
                if (event.type == "channel.removed" && event.channelId == channel?.id) leave()
                refresh()
            }
        }
    }

    private fun heardHome(event: Event) {
        home = home?.after(event)?.also { app.home = it }
        val id = channel?.id ?: return
        home?.room(id)?.let { channel = it }
    }

    private fun add(fresh: Message) {
        val parent = fresh.parent_id
        val here = fresh.channel_id == channel?.id
        if (here && fresh.user_id == me?.id) held = null
        if (here && parent == null && messages.none { it.id == fresh.id }) messages.add(fresh)
        if (here && parent != null && thread?.id == parent && replies.none { it.id == fresh.id }) {
            replies.add(fresh)
            bump(parent, 1)
        } else if (here && parent != null && thread?.id != parent) bump(parent, 1)
        if (here && visible && held != fresh.channel_id) channel?.let(::markRead)
        else if (fresh.user_id != me?.id) {
            change(fresh.channel_id) { it.copy(unread = it.unread + 1, has_mention = it.has_mention || mentions(fresh.body, home?.called.orEmpty())) }
        }
    }

    private fun bump(id: Long, by: Int) {
        val at = messages.indexOfFirst { it.id == id }
        if (at >= 0) messages[at] = messages[at].let { it.copy(reply_count = (it.reply_count + by).coerceAtLeast(0)) }
    }

    private fun swap(next: Message) {
        val at = messages.indexOfFirst { it.id == next.id }
        if (at >= 0) messages[at] = next
        val under = replies.indexOfFirst { it.id == next.id }
        if (under >= 0) replies[under] = next
        if (thread?.id == next.id) thread = next
    }

    private fun drop(id: Long, parent: Long?) {
        if (replies.removeAll { it.id == id } || (parent != null && thread?.id != parent)) parent?.let { bump(it, -1) }
        val at = messages.indexOfFirst { it.id == id }
        if (at < 0) return
        if (messages[at].reply_count > 0) messages[at] = messages[at].copy(deleted_at = "now", body = "", reactions = emptyList(), app_item = null)
        else messages.removeAt(at)
        if (thread?.id == id) closeThread()
    }

    private fun act(quiet: Boolean = false, work: suspend () -> Unit): Job = viewModelScope.launch {
        try {
            work()
        } catch (e: SignedOut) {
            expired()
        } catch (e: ChatError) {
            if (!quiet) notice = e.message
        }
    }

    override fun onCleared() {
        app.live.release(this)
        app.showing = null
    }

    companion object {
        private const val PAGE = 50
        private val TASK = Regex("^/task(?:\\s+([\\s\\S]*))?$")
        private val PLANNER = Regex("^/planner(?=\\s|$)", RegexOption.IGNORE_CASE)
        fun draftKey(channel: Long, parent: Long?) = "$channel/${parent ?: 0}"
    }
}
