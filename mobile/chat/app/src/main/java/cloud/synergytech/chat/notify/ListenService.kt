package cloud.synergytech.chat.notify

import android.app.Notification
import android.app.PendingIntent
import android.app.Service
import android.content.Context
import android.content.Intent
import android.content.pm.ServiceInfo
import android.os.Build
import android.os.IBinder
import androidx.core.app.NotificationCompat
import androidx.core.app.ServiceCompat
import androidx.core.content.ContextCompat
import cloud.synergytech.chat.ChatApp
import cloud.synergytech.chat.MainActivity
import cloud.synergytech.chat.R
import cloud.synergytech.chat.data.ChatError
import cloud.synergytech.chat.data.SignedOut
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.SupervisorJob
import kotlinx.coroutines.cancel
import kotlinx.coroutines.flow.combine
import kotlinx.coroutines.flow.distinctUntilChanged
import kotlinx.coroutines.launch

class ListenService : Service() {
    private val scope = CoroutineScope(SupervisorJob() + Dispatchers.Default)
    private val app get() = application as ChatApp

    override fun onBind(intent: Intent?): IBinder? = null

    override fun onCreate() {
        super.onCreate()
        show(line(connected = false, signedOut = false))
        if (!app.signedIn) {
            stopSelf()
            return
        }
        scope.launch {
            app.live.events.collect { event ->
                try {
                    app.home?.let { now -> now.after(event).takeIf { it !== now }?.let { app.home = it } }
                    when (event.type) {
                        "channel.changed", "groups.changed" -> app.home = null
                        "channel.read" -> if ((event.unread ?: 0) == 0) event.channelId?.let { app.notices.seen(it) }
                        "reminder.due" -> event.id?.let { app.notices.remind(it, event.note, event.recalled) }
                        "hello" -> app.notices.catchUp()
                        "message.new" -> event.message?.let { app.notices.consider(it) }
                        "message.deleted" -> event.messageId?.let { app.notices.withdraw(it) }
                    }
                } catch (e: SignedOut) {
                    app.live.signedOut.value = true
                } catch (e: ChatError) {
                    if (e.status >= 500) app.live.hurry()
                }
            }
        }
        scope.launch {
            combine(app.live.connected, app.live.signedOut, ::line).distinctUntilChanged().collect(::show)
        }
        app.live.hold(this)
    }

    override fun onStartCommand(intent: Intent?, flags: Int, startId: Int) = START_STICKY

    override fun onDestroy() {
        app.live.release(this)
        scope.cancel()
        super.onDestroy()
    }

    private fun line(connected: Boolean, signedOut: Boolean) = when {
        signedOut -> "Signed out. Tap to sign in again."
        connected -> "Listening for new messages"
        else -> "Waiting for a connection"
    }

    private fun show(text: String) {
        val open = PendingIntent.getActivity(this, 0, Intent(this, MainActivity::class.java), PendingIntent.FLAG_IMMUTABLE)
        val notice: Notification = NotificationCompat.Builder(this, Notices.LISTENING)
            .setSmallIcon(R.drawable.ic_notification)
            .setContentTitle(text)
            .setContentIntent(open)
            .setOngoing(true)
            .setSilent(true)
            .setShowWhen(false)
            .build()
        val type = if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.UPSIDE_DOWN_CAKE) ServiceInfo.FOREGROUND_SERVICE_TYPE_SPECIAL_USE else 0
        ServiceCompat.startForeground(this, 1, notice, type)
    }

    companion object {
        fun start(context: Context) {
            runCatching { ContextCompat.startForegroundService(context, Intent(context, ListenService::class.java)) }
        }

        fun stop(context: Context) {
            context.stopService(Intent(context, ListenService::class.java))
        }
    }
}
