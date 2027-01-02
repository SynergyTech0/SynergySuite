package cloud.synergytech.chat.data

import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.suspendCancellableCoroutine
import kotlinx.coroutines.withContext
import kotlinx.serialization.encodeToString
import kotlinx.serialization.json.Json
import kotlinx.serialization.json.JsonElement
import kotlinx.serialization.json.JsonNull
import kotlinx.serialization.json.JsonObject
import kotlinx.serialization.json.JsonPrimitive
import kotlinx.serialization.json.add
import kotlinx.serialization.json.buildJsonObject
import kotlinx.serialization.json.decodeFromJsonElement
import kotlinx.serialization.json.encodeToJsonElement
import kotlinx.serialization.json.jsonPrimitive
import kotlinx.serialization.json.put
import kotlinx.serialization.json.putJsonArray
import kotlinx.serialization.json.putJsonObject
import okhttp3.Call
import okhttp3.Callback
import okhttp3.HttpUrl
import okhttp3.HttpUrl.Companion.toHttpUrl
import okhttp3.MediaType.Companion.toMediaType
import okhttp3.OkHttpClient
import okhttp3.Request
import okhttp3.RequestBody
import okhttp3.RequestBody.Companion.toRequestBody
import okhttp3.Response
import okhttp3.WebSocket
import okhttp3.WebSocketListener
import okio.BufferedSink
import okio.source
import kotlin.coroutines.resume
import kotlin.coroutines.resumeWithException
import java.io.File
import java.io.IOException
import java.io.InputStream
import java.time.Instant
import java.util.concurrent.TimeUnit

val json = Json { ignoreUnknownKeys = true; explicitNulls = false; coerceInputValues = true }

private val NOTHING = JsonObject(emptyMap())

class ChatApi(private val server: String, private val vault: SessionVault) {
    private val root = server.toHttpUrl()
    private val client = OkHttpClient.Builder()
        .followRedirects(false)
        .connectTimeout(15, TimeUnit.SECONDS)
        .readTimeout(60, TimeUnit.SECONDS)
        .writeTimeout(60, TimeUnit.SECONDS)
        .addInterceptor { chain ->
            val cookie = vault.cookieFor(root.host)
            val request = if (cookie == null) chain.request() else chain.request().newBuilder().header("Cookie", cookie).build()
            chain.proceed(request).also { keep(cookie, it) }
        }
        .build()
    private val live = client.newBuilder().pingInterval(100, TimeUnit.SECONDS).build()

    @Synchronized
    private fun keep(sent: String?, response: Response) {
        val fresh = response.headers("Set-Cookie")
        if (fresh.isEmpty() || sent == null || response.code !in 100..299) return
        val all = vault.all()
        val now = all[root.host] ?: return
        mergeCookies(now, fresh)?.takeIf { it != now }?.let { vault.save(all + (root.host to it)) }
    }

    suspend fun home(workspace: Long?): Home = get("api/me") { workspace?.let { addQueryParameter("ws", "$it") } }

    suspend fun messages(channel: Long, parent: Long? = null, before: Long? = null): List<Message> = get("api/channels/$channel/messages") {
        parent?.let { addQueryParameter("parent", "$it"); addQueryParameter("limit", "200") }
        before?.let { addQueryParameter("before", "$it") }
    }

    suspend fun send(channel: Long, body: String, parent: Long?, reason: String?): Message =
        write("POST", "api/channels/$channel/messages", buildJsonObject {
            put("body", body)
            parent?.let { put("parentId", it) }
            reason?.let { putJsonObject("dlpOverride") { put("justification", it) } }
        })

    suspend fun edit(message: Long, body: String, reason: String?): Message = write("PATCH", "api/messages/$message", buildJsonObject {
        put("body", body)
        reason?.let { putJsonObject("dlpOverride") { put("justification", it) } }
    })

    suspend fun delete(message: Long) {
        text(request("DELETE", "api/messages/$message"))
    }

    suspend fun react(message: Long, emoji: String): Message = write("POST", "api/messages/$message/reactions", buildJsonObject { put("emoji", emoji) })

    suspend fun read(channel: Long, last: Long) {
        text(request("POST", "api/channels/$channel/read", body(buildJsonObject { put("lastMessageId", last) })))
    }

    suspend fun search(text: String, workspace: Long?): List<Found> = get("api/search") {
        addQueryParameter("q", text)
        workspace?.let { addQueryParameter("ws", "$it") }
    }

    suspend fun direct(person: Long, workspace: Long): Channel = write("POST", "api/dms", buildJsonObject { put("userId", person); put("workspaceId", workspace) })

    suspend fun group(people: List<Long>, workspace: Long): Channel = write("POST", "api/dms", buildJsonObject {
        putJsonArray("userIds") { people.forEach { add(it) } }
        put("workspaceId", workspace)
    })

    suspend fun setStatus(emoji: String, text: String, until: Instant?): Person = write("PATCH", "api/me", buildJsonObject {
        putJsonObject("status") { put("emoji", emoji); put("text", text); put("until", until?.toString()) }
    })

    suspend fun holdAlerts(until: Instant?): Person = write("PATCH", "api/me", buildJsonObject { put("dndUntil", until?.toString()) })

    suspend fun quietHours(hours: Pair<Int, Int>?): Person = write("PATCH", "api/me", buildJsonObject {
        if (hours == null) put("dndHours", JsonNull) else putJsonObject("dndHours") { put("from", hours.first); put("to", hours.second) }
    })

    suspend fun mine(channel: Long, notify: String? = null, starred: Boolean? = null): Mine = write("PATCH", "api/channels/$channel/mine", buildJsonObject {
        notify?.let { put("notify", it) }
        starred?.let { put("starred", it) }
    })

    suspend fun archive(channel: Long, on: Boolean) = tell("POST", "api/channels/$channel/${if (on) "archive" else "unarchive"}")

    suspend fun pins(channel: Long): List<Message> = get("api/channels/$channel/pins")

    suspend fun pin(message: Long, on: Boolean): Message =
        decode(text(if (on) request("PUT", "api/messages/$message/pin", body(NOTHING)) else request("DELETE", "api/messages/$message/pin")))

    suspend fun save(message: Long, on: Boolean) = tell(if (on) "PUT" else "DELETE", "api/messages/$message/saved")

    suspend fun unread(channel: Long, message: Long): Unread = write("POST", "api/channels/$channel/unread", buildJsonObject { put("messageId", message) })

    suspend fun later(): Later = get("api/later")

    suspend fun remind(message: Long, at: Instant) = tell("POST", "api/reminders", buildJsonObject { put("messageId", message); put("at", at.toString()) })

    suspend fun forget(reminder: Long) = tell("DELETE", "api/reminders/$reminder")

    suspend fun schedule(channel: Long, body: String, parent: Long?, at: Instant, reason: String?) = tell("POST", "api/channels/$channel/scheduled", buildJsonObject {
        put("body", body)
        put("at", at.toString())
        parent?.let { put("parentId", it) }
        reason?.let { putJsonObject("dlpOverride") { put("justification", it) } }
    })

    suspend fun unschedule(id: Long) = tell("DELETE", "api/scheduled/$id")

    suspend fun sendScheduled(id: Long) = tell("POST", "api/scheduled/$id/send")

    suspend fun join(channel: Long) {
        text(request("POST", "api/channels/$channel/join", body(JsonObject(emptyMap()))))
    }

    suspend fun createWorkspace(name: String): Workspace = write("POST", "api/workspaces", buildJsonObject { put("name", name) })

    suspend fun createChannel(name: String, topic: String, hidden: Boolean, workspace: Long?): Channel = write("POST", "api/channels", buildJsonObject {
        put("name", name)
        put("topic", topic)
        put("kind", if (hidden) "private" else "public")
        workspace?.let { put("workspaceId", it) }
    })

    suspend fun invite(channel: Long, person: Long) = tell("POST", "api/channels/$channel/invite", buildJsonObject { put("userId", person) })

    suspend fun leave(channel: Long) = tell("POST", "api/channels/$channel/leave")

    suspend fun deleteChannel(channel: Long) = tell("DELETE", "api/channels/$channel")

    suspend fun files(channel: Long): List<FileRow> = get("api/channels/$channel/files")

    suspend fun huddle(channel: Long): Huddle = write("POST", "api/channels/$channel/huddle", NOTHING)

    suspend fun whiteboard(channel: Long): Whiteboard = write("POST", "api/channels/$channel/whiteboard", NOTHING)

    suspend fun boards(): List<Board> = get("api/planner/boards")

    suspend fun lists(board: String): List<Board> = get("api/planner/boards/$board/lists")

    suspend fun boardLinks(channel: Long): BoardLinks = get("api/planner/channels/$channel")

    suspend fun connectBoard(channel: Long, board: String, events: List<String>?) = tell("PUT", "api/planner/channels/$channel/boards/$board", buildJsonObject {
        events?.let { all -> putJsonArray("events") { all.forEach { add(it) } } }
    })

    suspend fun disconnectBoard(channel: Long, board: String) = tell("DELETE", "api/planner/channels/$channel/boards/$board")

    suspend fun createCard(channel: Long, board: String, list: String, title: String, about: String, message: Long?): NewCard =
        write("POST", "api/planner/channels/$channel/cards", buildJsonObject {
            put("boardId", board)
            put("listId", list)
            put("title", title)
            put("description", about)
            message?.let { put("messageId", it) }
        })

    suspend fun card(id: String): Card = get("api/planner/cards/$id")

    suspend fun cardOptions(id: String, channel: Long): CardOptions = get("api/planner/cards/$id/options") { addQueryParameter("channel", "$channel") }

    suspend fun changeCard(id: String, channel: Long, change: Map<String, JsonElement>): Card =
        write("PATCH", "api/planner/cards/$id", JsonObject(change + ("channelId" to JsonPrimitive(channel))))

    suspend fun handCard(id: String, channel: Long, message: Long, agent: Long) = tell("POST", "api/planner/cards/$id/handoff", buildJsonObject {
        put("channelId", channel)
        put("messageId", message)
        put("agentId", agent)
    })

    suspend fun planner(): Opened = write("POST", "api/planner/dm", NOTHING)

    suspend fun channelApps(channel: Long): ChannelApps = get("api/apps/channels/$channel")

    suspend fun targets(app: String): List<Target> = get("api/apps/$app/targets")

    suspend fun addApp(channel: Long, app: String, target: String?, events: List<String>?, options: AppOptions?) =
        tell("PUT", "api/apps/channels/$channel/$app", buildJsonObject {
            target?.let { put("target", it) }
            events?.let { all -> putJsonArray("events") { all.forEach { add(it) } } }
            options?.let { put("options", json.encodeToJsonElement(it)) }
        })

    suspend fun removeApp(channel: Long, link: Long) = tell("DELETE", "api/apps/channels/$channel/links/$link")

    suspend fun hooks(channel: Long): List<Hook> = get("api/hooks/channels/$channel")

    suspend fun addHook(channel: Long, name: String, url: String, on: String, auth: String): Hook =
        write("POST", "api/hooks/channels/$channel", hook(url, on, auth) + ("name" to JsonPrimitive(name)))

    suspend fun changeHook(channel: Long, id: Long, url: String, on: String, auth: String): Hook = write("PATCH", "api/hooks/channels/$channel/$id", hook(url, on, auth))

    suspend fun resumeHook(channel: Long, id: Long): Hook = write("PATCH", "api/hooks/channels/$channel/$id", NOTHING)

    suspend fun renewHook(channel: Long, id: Long): Hook = write("POST", "api/hooks/channels/$channel/$id/address", NOTHING)

    suspend fun removeHook(channel: Long, id: Long) = tell("DELETE", "api/hooks/channels/$channel/$id")

    private fun hook(url: String, on: String, auth: String) = buildJsonObject {
        put("url", url)
        put("on", on)
        if (auth.isNotBlank()) put("auth", auth)
    }

    private operator fun JsonObject.plus(more: Pair<String, JsonElement>) = JsonObject(toMap() + more)

    private suspend fun tell(method: String, path: String, value: JsonObject? = null) {
        text(request(method, path, if (method == "DELETE") null else body(value ?: NOTHING)))
    }

    suspend fun replyItem(message: Long, body: String, email: Boolean): AppItem =
        write("POST", "api/apps/messages/$message/reply", buildJsonObject { put("body", body); put("email", email) })

    suspend fun appItem(message: Long): AppItem = get("api/apps/messages/$message")

    suspend fun changeItem(message: Long, action: String, value: String): AppItem =
        write("PATCH", "api/apps/messages/$message", buildJsonObject { put("action", action); put("value", value) })

    suspend fun upload(channel: Long, name: String, size: Long, open: () -> InputStream): Uploaded {
        val file = object : RequestBody() {
            override fun contentType() = "application/octet-stream".toMediaType()
            override fun contentLength() = size
            override fun isOneShot() = true
            override fun writeTo(sink: BufferedSink) {
                open().source().use { sink.writeAll(it) }
            }
        }
        return decode(text(request("POST", "api/channels/$channel/files", file) { addQueryParameter("name", name) }))
    }

    suspend fun download(channel: Long, file: String, to: File) = store("api/channels/$channel/files/$file", to)

    suspend fun emoji(id: Long, to: File) = store("api/emoji/$id", to)

    private suspend fun store(path: String, to: File) = withContext(Dispatchers.IO) {
        answer(request("GET", path)).use { response ->
            check(response)
            val part = File(to.parentFile, "${to.name}.part")
            try {
                part.outputStream().use { out -> response.body!!.byteStream().copyTo(out) }
                if (!part.renameTo(to)) throw IOException("rename")
            } catch (e: IOException) {
                throw Unreachable(e)
            } finally {
                part.delete()
            }
        }
    }

    fun listen(listener: WebSocketListener): WebSocket = live.newWebSocket(Request.Builder().url(root.resolve("/ws")!!).header("Origin", server).build(), listener)

    private fun body(value: JsonObject) = json.encodeToString(value).toRequestBody("application/json".toMediaType())

    private fun request(method: String, path: String, body: RequestBody? = null, url: HttpUrl.Builder.() -> Unit = {}) =
        Request.Builder().url(root.newBuilder().addPathSegments(path).apply(url).build()).header("Accept", "application/json").method(method, body).build()

    private suspend inline fun <reified T> get(path: String, noinline url: HttpUrl.Builder.() -> Unit = {}): T = decode(text(request("GET", path, null, url)))

    private suspend inline fun <reified T> write(method: String, path: String, value: JsonObject): T = decode(text(request(method, path, body(value))))

    private inline fun <reified T> decode(text: String): T = try {
        json.decodeFromString(text)
    } catch (e: IllegalArgumentException) {
        throw ChatError("Chat sent something this app doesn't understand. An update may be needed.")
    }

    private suspend fun text(request: Request): String = withContext(Dispatchers.IO) {
        answer(request).use {
            check(it)
            try { it.body!!.string() } catch (e: IOException) { throw Unreachable(e) }
        }
    }

    private fun check(response: Response) {
        if (response.code == 401 || response.isRedirect) throw SignedOut()
        if (response.isSuccessful) return
        val said = runCatching { json.parseToJsonElement(response.body!!.string()) as JsonObject }.getOrNull()
        val message = runCatching { said?.get("error")?.jsonPrimitive?.content }.getOrNull()
        val dlp = said?.get("dlp")?.let { runCatching { json.decodeFromJsonElement<Dlp>(it) }.getOrNull() }
        throw ChatError(message ?: if (response.code >= 500) "Chat had a problem. Try again in a minute." else "Chat refused that (${response.code}).", response.code, dlp)
    }

    private suspend fun answer(request: Request): Response = suspendCancellableCoroutine { next ->
        val call = client.newCall(request)
        next.invokeOnCancellation { call.cancel() }
        call.enqueue(object : Callback {
            override fun onFailure(call: Call, e: IOException) = next.resumeWithException(Unreachable(e))
            override fun onResponse(call: Call, response: Response) = next.resume(response) { _, late, _ -> late.close() }
        })
    }
}
