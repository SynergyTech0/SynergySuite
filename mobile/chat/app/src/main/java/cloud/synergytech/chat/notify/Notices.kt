package cloud.synergytech.chat.notify

import android.annotation.SuppressLint
import android.app.NotificationManager
import android.app.PendingIntent
import android.content.Context
import android.content.Intent
import android.net.Uri
import androidx.core.app.NotificationChannelCompat
import androidx.core.app.NotificationCompat
import androidx.core.app.NotificationManagerCompat
import androidx.core.app.Person
import androidx.core.app.RemoteInput
import cloud.synergytech.chat.ChatApp
import cloud.synergytech.chat.MainActivity
import cloud.synergytech.chat.Notify
import cloud.synergytech.chat.R
import cloud.synergytech.chat.data.Home
import cloud.synergytech.chat.data.Message
import cloud.synergytech.chat.ui.plainText
import cloud.synergytech.chat.worthTelling
import kotlinx.coroutines.sync.Mutex
import kotlinx.coroutines.sync.withLock
import java.time.Instant

class Notices(private val app: ChatApp) {
    private val manager = NotificationManagerCompat.from(app)
    private val told = app.getSharedPreferences("told", Context.MODE_PRIVATE)
    private val open = mutableMapOf<Long, List<Message>>()
    private val one = Mutex()

    suspend fun consider(message: Message) = one.withLock { weigh(message) }

    private suspend fun weigh(message: Message) {
        if (app.notify == Notify.OFF || message.id <= told.getLong("${message.channel_id}", 0)) return
        var home = app.home ?: app.api.home(null).also { app.home = it }
        if (home.channels.none { it.id == message.channel_id } || home.person(message.user_id) == null) home = find(message, home)
        told.edit().putLong("${message.channel_id}", message.id).apply()
        if (app.showing == message.channel_id) return
        val channel = home.channels.firstOrNull { it.id == message.channel_id }
        if (!worthTelling(message, channel, home.me.id, home.me.name, app.notify)) return
        val list = (open[message.channel_id].orEmpty() + message).takeLast(8)
        open[message.channel_id] = list
        show(home, message.channel_id, list, quiet = false)
    }

    private suspend fun find(message: Message, known: Home): Home {
        for (workspace in known.workspaces) {
            val home = app.api.home(workspace.id)
            if (home.channels.any { it.id == message.channel_id }) return home
        }
        return known
    }

    suspend fun catchUp() {
        val first = app.api.home(null)
        val started = told.getBoolean("started", false)
        for (workspace in first.workspaces) {
            val home = if (workspace.id == first.activeWorkspace) first else app.api.home(workspace.id)
            for (channel in home.channels) {
                if (channel.unread == 0 || !(channel.direct || channel.has_mention || app.notify == Notify.ALL)) continue
                val seen = maxOf(channel.last_read_msg, told.getLong("${channel.id}", 0))
                val missed = app.api.messages(channel.id).filter { it.id > seen }
                if (started) missed.forEach { consider(it) }
                else missed.lastOrNull()?.let { told.edit().putLong("${channel.id}", it.id).apply() }
            }
        }
        told.edit().putBoolean("started", true).apply()
    }

    suspend fun withdraw(message: Long) = one.withLock {
        val (channel, list) = open.entries.firstOrNull { e -> e.value.any { it.id == message } } ?: return@withLock
        val left = list.filter { it.id != message }
        if (left.isEmpty()) drop(channel) else {
            open[channel] = left
            app.home?.let { show(it, channel, left, quiet = true) }
        }
    }

    suspend fun seen(channel: Long) = one.withLock { drop(channel) }

    private fun drop(channel: Long) {
        open.remove(channel)
        manager.cancel(TAG, channel.toInt())
    }

    fun clear() {
        open.keys.toList().forEach(::drop)
        told.edit().clear().apply()
    }

    suspend fun failed(channel: Long, text: String) = one.withLock {
        manager.cancel(TAG, channel.toInt())
        post(channel, builder(channel).setContentTitle("Your reply wasn't sent").setContentText(text).build())
    }

    private fun show(home: Home, channel: Long, list: List<Message>, quiet: Boolean) {
        val room = home.channels.firstOrNull { it.id == channel }
        val style = NotificationCompat.MessagingStyle(Person.Builder().setName(home.me.name.ifEmpty { "Me" }).build())
        if (room != null && !room.direct) {
            style.conversationTitle = "#${room.name}"
            style.isGroupConversation = true
        }
        for (m in list) {
            val from = Person.Builder().setName(home.person(m.user_id)?.name ?: "Someone").setKey("${m.user_id}").build()
            style.addMessage(plainText(m.body).take(600), at(m.created_at), from)
        }
        val last = list.last()
        val parent = last.parent_id ?: 0
        val reply = NotificationCompat.Action.Builder(
            R.drawable.ic_notification, "Reply", act(NoticeActions.REPLY, channel, parent, last.id, mutable = true),
        ).addRemoteInput(RemoteInput.Builder(NoticeActions.TEXT).setLabel("Reply").build()).setAllowGeneratedReplies(false).build()
        val read = NotificationCompat.Action.Builder(R.drawable.ic_notification, "Mark as read", act(NoticeActions.READ, channel, parent, last.id, mutable = false)).build()
        val notice = builder(channel).setStyle(style).setOnlyAlertOnce(quiet).addAction(reply).addAction(read).setWhen(at(last.created_at)).build()
        post(channel, notice)
    }

    private fun builder(channel: Long): NotificationCompat.Builder {
        val go = Intent(app, MainActivity::class.java).setAction(MainActivity.OPEN).setData(Uri.parse("chat://channel/$channel")).putExtra(MainActivity.CHANNEL, channel)
        return NotificationCompat.Builder(app, MESSAGES)
            .setSmallIcon(R.drawable.ic_notification)
            .setColor(0xFF0284C7.toInt())
            .setCategory(NotificationCompat.CATEGORY_MESSAGE)
            .setVisibility(NotificationCompat.VISIBILITY_PRIVATE)
            .setAutoCancel(true)
            .setContentIntent(PendingIntent.getActivity(app, 0, go, PendingIntent.FLAG_IMMUTABLE or PendingIntent.FLAG_UPDATE_CURRENT))
    }

    private fun act(action: String, channel: Long, parent: Long, last: Long, mutable: Boolean): PendingIntent {
        val intent = Intent(app, NoticeActions::class.java).setAction(action).setData(Uri.parse("chat://channel/$channel"))
            .putExtra(MainActivity.CHANNEL, channel).putExtra(NoticeActions.PARENT, parent).putExtra(NoticeActions.LAST, last)
        val flags = PendingIntent.FLAG_UPDATE_CURRENT or
            if (mutable && android.os.Build.VERSION.SDK_INT >= 31) PendingIntent.FLAG_MUTABLE else if (mutable) 0 else PendingIntent.FLAG_IMMUTABLE
        return PendingIntent.getBroadcast(app, 0, intent, flags)
    }

    @SuppressLint("MissingPermission")
    private fun post(channel: Long, notice: android.app.Notification) {
        if (manager.areNotificationsEnabled()) manager.notify(TAG, channel.toInt(), notice)
    }

    private fun at(text: String) = runCatching { Instant.parse(text).toEpochMilli() }.getOrElse { System.currentTimeMillis() }

    companion object {
        const val MESSAGES = "messages"
        const val LISTENING = "listening"
        private const val TAG = "channel"

        fun prepare(context: Context) = NotificationManagerCompat.from(context).createNotificationChannelsCompat(
            listOf(
                NotificationChannelCompat.Builder(MESSAGES, NotificationManager.IMPORTANCE_HIGH).setName("Messages").build(),
                NotificationChannelCompat.Builder(LISTENING, NotificationManager.IMPORTANCE_MIN).setName("Connection").setShowBadge(false).build(),
            ),
        )
    }
}
