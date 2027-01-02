package cloud.synergytech.chat.data

import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.suspendCancellableCoroutine
import kotlinx.coroutines.withContext
import kotlinx.serialization.encodeToString
import kotlinx.serialization.json.Json
import kotlinx.serialization.json.JsonObject
import kotlinx.serialization.json.buildJsonObject
import kotlinx.serialization.json.decodeFromJsonElement
import kotlinx.serialization.json.jsonPrimitive
import kotlinx.serialization.json.put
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
import java.io.File
import java.io.IOException
import java.io.InputStream
import java.util.concurrent.TimeUnit
import kotlin.coroutines.resume
import kotlin.coroutines.resumeWithException

val json = Json { ignoreUnknownKeys = true; explicitNulls = false; coerceInputValues = true }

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

    suspend fun join(channel: Long) {
        text(request("POST", "api/channels/$channel/join", body(JsonObject(emptyMap()))))
    }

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

    suspend fun download(channel: Long, file: String, to: File) = withContext(Dispatchers.IO) {
        answer(request("GET", "api/channels/$channel/files/$file")).use { response ->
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
