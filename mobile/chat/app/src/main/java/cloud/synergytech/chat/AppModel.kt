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
import cloud.synergytech.chat.data.Channel
import cloud.synergytech.chat.data.ChatError
import cloud.synergytech.chat.data.Dlp
import cloud.synergytech.chat.data.Event
import cloud.synergytech.chat.data.Found
import cloud.synergytech.chat.data.Home
import cloud.synergytech.chat.data.Message
import cloud.synergytech.chat.data.Person
import cloud.synergytech.chat.data.SignedOut
import cloud.synergytech.chat.ui.SharedFile
import kotlinx.coroutines.CompletableDeferred
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.Job
import kotlinx.coroutines.delay
import kotlinx.coroutines.launch
import kotlinx.coroutines.withContext
import kotlinx.serialization.json.JsonArray
import kotlinx.serialization.json.JsonPrimitive
import kotlinx.serialization.json.booleanOrNull
import kotlinx.serialization.json.longOrNull
import java.io.File

enum class Stage { WELCOME, SIGNING_IN, READY }

data class Refusal(val message: String, val dlp: Dlp, val answer: CompletableDeferred<String?>)

class AppModel(application: Application) : AndroidViewModel(application) {
    private val app = application as ChatApp
    private val api get() = app.api
    private var opening: Job? = null
    private var refreshing: Job? = null
    private var visible = false
    private var wanted: Long? = null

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
            val next = api.home(workspace)
            home = next
            app.home = next
            online = next.online.toSet()
            problem = null
            channel?.let { open -> next.channels.firstOrNull { it.id == open.id }?.let { channel = it } }
            wanted?.let { id ->
                wanted = null
                openById(id)
            }
        } catch (e: SignedOut) {
            throw e
        } catch (e: ChatError) {
            problem = e.message
            if (home != null) throw e
        }
    }

    fun openById(id: Long) {
        val now = home
        if (now == null) {
            wanted = id
            return
        }
        now.channels.firstOrNull { it.id == id }?.let { return open(it) }
        act {
            for (w in now.workspaces) {
                if (w.id == now.activeWorkspace) continue
                val there = api.home(w.id)
                val hit = there.channels.firstOrNull { it.id == id } ?: continue
                home = there
                app.home = there
                open(hit)
                return@act
            }
            notice = "That conversation isn't there any more."
        }
    }

    fun open(next: Channel) {
        if (channel?.id == next.id && messages.isNotEmpty()) {
            closeThread()
            return
        }
        leave()
        channel = next
        if (visible) app.showing = next.id
        fetch(next)
    }

    private fun fetch(next: Channel) {
        opening?.cancel()
        opening = act {
            loading = messages.isEmpty()
            try {
                val list = api.messages(next.id)
                if (channel?.id != next.id) return@act
                messages.clear()
                messages.addAll(list)
                older = list.size >= PAGE
                markRead(next)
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
            val list = api.messages(here.id, before = first)
            if (channel?.id != here.id) return@act
            messages.addAll(0, list)
            older = list.size >= PAGE
        }
    }

    fun leave() {
        opening?.cancel()
        channel = null
        app.showing = null
        messages.clear()
        older = false
        editing = null
        closeThread()
    }

    fun openThread(message: Message) {
        thread = message
        replies.clear()
        act {
            val list = api.messages(message.channel_id, parent = message.id)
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
        if (!visible) return
        val last = maxOf(messages.lastOrNull()?.id ?: 0, replies.lastOrNull()?.id ?: 0)
        change(at.id) { it.copy(unread = 0, has_mention = false) }
        app.scope.launch { app.notices.seen(at.id) }
        if (last > 0) act(quiet = true) { api.read(at.id, last) }
    }

    private fun change(id: Long, how: (Channel) -> Channel) {
        val now = home ?: return
        home = now.copy(channels = now.channels.map { if (it.id == id) how(it) else it }).also { app.home = it }
    }

    fun direct(person: Person) = act {
        val workspace = home?.activeWorkspace ?: return@act
        val made = api.direct(person.id, workspace)
        load(workspace)
        home?.channels?.firstOrNull { it.id == made.id }?.let(::open)
    }

    fun join(what: Channel) = act {
        api.join(what.id)
        load(home?.activeWorkspace)
        home?.channels?.firstOrNull { it.id == what.id }?.let(::open)
    }

    fun search(text: String) = act {
        found = if (text.trim().length < 2) null else api.search(text.trim(), home?.activeWorkspace)
    }

    fun openFound(hit: Found) {
        searching = false
        found = null
        openById(hit.channel_id)
    }

    fun send(parent: Message?) {
        val here = channel ?: return
        val key = draftKey(here.id, parent?.id)
        val text = drafts[key].orEmpty().trim()
        if (text.isEmpty() || sending != null) return
        sending = "Sending"
        act {
            try {
                val saved = asking { api.send(here.id, text, parent?.id, it) } ?: return@act
                if (drafts[key]?.trim() == text) drafts.remove(key)
                add(saved)
                notice = saved.notice
            } finally {
                sending = null
            }
        }
    }

    fun saveEdit(text: String) {
        val message = editing ?: return
        if (text.isBlank()) return
        act {
            val saved = asking { api.edit(message.id, text.trim(), it) } ?: return@act
            editing = null
            swap(saved)
            notice = saved.notice
        }
    }

    fun delete(message: Message) = act {
        api.delete(message.id)
        drop(message.id, message.parent_id)
    }

    fun react(message: Message, emoji: String) = act { swap(api.react(message.id, emoji)) }

    fun attach(uri: Uri, parent: Message?) {
        val here = channel ?: return
        if (sending != null) return
        sending = "Sending the file"
        act {
            try {
                val resolver = app.contentResolver
                val (name, size) = withContext(Dispatchers.IO) {
                    runCatching {
                        resolver.query(uri, arrayOf(OpenableColumns.DISPLAY_NAME, OpenableColumns.SIZE), null, null, null)?.use {
                            if (it.moveToFirst()) it.getString(0) to (if (it.isNull(1)) -1L else it.getLong(1)) else null
                        }
                    }.getOrNull()
                } ?: ("file" to -1L)
                val key = draftKey(here.id, parent?.id)
                val text = drafts[key].orEmpty().trim()
                val file = api.upload(here.id, name ?: "file", size) { resolver.openInputStream(uri) ?: throw java.io.IOException("gone") }
                val saved = asking { api.send(here.id, if (text.isEmpty()) file.body else "${file.body}\n$text", parent?.id, it) } ?: return@act
                if (drafts[key]?.trim() == text) drafts.remove(key)
                add(saved)
            } finally {
                sending = null
            }
        }
    }

    suspend fun file(channel: Long, file: SharedFile): File {
        val folder = File(app.cacheDir, "files/${file.id}").apply { mkdirs() }
        val name = file.name.replace(Regex("[\\\\/:*?\"<>|\\p{Cntrl}]"), "_").trim('.', ' ').takeLast(120).ifEmpty { "file" }
        val target = File(folder, name)
        if (!target.exists()) api.download(channel, file.id, target)
        return target
    }

    fun openFile(channel: Long, file: SharedFile, start: (Intent) -> Unit) = act {
        notice = "Opening ${file.name}"
        val local = file(channel, file)
        val type = MimeTypeMap.getSingleton().getMimeTypeFromExtension(local.extension.lowercase()) ?: "application/octet-stream"
        val uri = FileProvider.getUriForFile(app, "${app.packageName}.files", local)
        runCatching { start(Intent(Intent.ACTION_VIEW).setDataAndType(uri, type).addFlags(Intent.FLAG_GRANT_READ_URI_PERMISSION)) }
            .onFailure { notice = "No app on this phone opens ${file.name}." }
    }

    fun loadItem(message: Message) {
        val ref = message.app_item ?: return
        if (ref.key in items) return
        act(quiet = true) { items[ref.key] = api.appItem(message.id) }
    }

    fun changeItem(message: Message, action: String, value: String) = act {
        val ref = message.app_item ?: return@act
        val next = api.changeItem(message.id, action, value)
        items[ref.key] = next
        notice = next.warning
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
            "message.edited" -> event.message?.let(::swap)
            "message.deleted" -> event.messageId?.let { drop(it, event.parentId) }
            "app.item" -> event.item?.let { key ->
                if (items.remove(key) != null) (messages + replies).firstOrNull { it.app_item?.key == key }?.let(::loadItem)
            }
            "channel.created", "channel.invited", "channel.removed", "member.joined", "app.updated" -> {
                if (event.type == "channel.removed" && event.channelId == channel?.id) leave()
                refresh()
            }
        }
    }

    private fun add(fresh: Message) {
        val parent = fresh.parent_id
        val here = fresh.channel_id == channel?.id
        if (here && parent == null && messages.none { it.id == fresh.id }) messages.add(fresh)
        if (here && parent != null && thread?.id == parent && replies.none { it.id == fresh.id }) {
            replies.add(fresh)
            bump(parent, 1)
        } else if (here && parent != null && thread?.id != parent) bump(parent, 1)
        if (here && visible) channel?.let(::markRead)
        else if (fresh.user_id != me?.id) {
            change(fresh.channel_id) { it.copy(unread = it.unread + 1, has_mention = it.has_mention || mentions(fresh.body, me?.name.orEmpty())) }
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
            if (visible && stage == Stage.READY) stage = Stage.SIGNING_IN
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
        fun draftKey(channel: Long, parent: Long?) = "$channel/${parent ?: 0}"
    }
}
