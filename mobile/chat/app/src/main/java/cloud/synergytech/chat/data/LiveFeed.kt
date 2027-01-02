package cloud.synergytech.chat.data

import android.net.ConnectivityManager
import android.net.Network
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.Job
import kotlinx.coroutines.channels.BufferOverflow
import kotlinx.coroutines.delay
import kotlinx.coroutines.flow.MutableSharedFlow
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.launch
import okhttp3.Response
import okhttp3.WebSocket
import okhttp3.WebSocketListener

class LiveFeed(private val scope: CoroutineScope, connectivity: ConnectivityManager, private val open: (WebSocketListener) -> WebSocket) {
    val events = MutableSharedFlow<Event>(extraBufferCapacity = 256, onBufferOverflow = BufferOverflow.DROP_OLDEST)
    val connected = MutableStateFlow(false)
    val signedOut = MutableStateFlow(false)

    private val holders = mutableSetOf<Any>()
    private var socket: WebSocket? = null
    private var waiting: Job? = null
    private var tries = 0

    init {
        connectivity.registerDefaultNetworkCallback(object : ConnectivityManager.NetworkCallback() {
            private var last: Network? = null
            override fun onAvailable(network: Network) {
                val moved = last != null && last != network
                last = network
                hurry(moved)
            }
        })
    }

    @Synchronized
    fun hold(who: Any) {
        if (holders.add(who) && socket == null) connect()
    }

    @Synchronized
    fun release(who: Any) {
        holders.remove(who)
        if (holders.isEmpty()) stop()
    }

    @Synchronized
    fun restart() {
        stop()
        tries = 0
        signedOut.value = false
        if (holders.isNotEmpty()) connect()
    }

    @Synchronized
    fun hurry(reconnect: Boolean = false) {
        if (holders.isEmpty() || signedOut.value) return
        if (reconnect) stop()
        if (socket == null) {
            tries = 0
            connect()
        }
    }

    @Synchronized
    fun typing(channel: Long) {
        socket?.takeIf { connected.value }?.send("""{"type":"typing","channelId":$channel}""")
    }

    private fun stop() {
        waiting?.cancel()
        waiting = null
        socket?.cancel()
        socket = null
        connected.value = false
    }

    private fun connect() {
        waiting?.cancel()
        waiting = null
        socket = open(object : WebSocketListener() {
            override fun onOpen(webSocket: WebSocket, response: Response) = mine(webSocket) {
                tries = 0
                connected.value = true
            }

            override fun onMessage(webSocket: WebSocket, text: String) {
                runCatching { json.decodeFromString<Event>(text) }.getOrNull()?.let { mine(webSocket) { events.tryEmit(it) } }
            }

            override fun onClosing(webSocket: WebSocket, code: Int, reason: String) {
                webSocket.close(1000, null)
            }

            override fun onClosed(webSocket: WebSocket, code: Int, reason: String) = lost(webSocket, null)

            override fun onFailure(webSocket: WebSocket, t: Throwable, response: Response?) = lost(webSocket, response)
        })
    }

    @Synchronized
    private fun mine(which: WebSocket, then: () -> Unit) {
        if (socket === which) then()
    }

    @Synchronized
    private fun lost(which: WebSocket, response: Response?) {
        if (socket !== which) return
        socket = null
        connected.value = false
        if (response != null && (response.code == 401 || response.isRedirect)) {
            signedOut.value = true
            return
        }
        if (holders.isEmpty()) return
        val pause = (1000L shl tries.coerceAtMost(6)).coerceAtMost(60_000)
        tries++
        waiting = scope.launch {
            delay(pause)
            synchronized(this@LiveFeed) { if (socket == null && holders.isNotEmpty()) connect() }
        }
    }
}
