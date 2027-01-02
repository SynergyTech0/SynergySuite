package cloud.synergytech.chat.notify

import android.content.BroadcastReceiver
import android.content.Context
import android.content.Intent
import androidx.core.app.RemoteInput
import cloud.synergytech.chat.ChatApp
import cloud.synergytech.chat.MainActivity
import cloud.synergytech.chat.data.ChatError
import kotlinx.coroutines.launch

class NoticeActions : BroadcastReceiver() {
    override fun onReceive(context: Context, intent: Intent) {
        val app = context.applicationContext as ChatApp
        val channel = intent.getLongExtra(MainActivity.CHANNEL, 0)
        val parent = intent.getLongExtra(PARENT, 0).takeIf { it > 0 }
        val last = intent.getLongExtra(LAST, 0)
        val text = RemoteInput.getResultsFromIntent(intent)?.getCharSequence(TEXT)?.toString()?.trim().orEmpty()
        if (channel == 0L) return
        val done = goAsync()
        app.scope.launch {
            try {
                if (intent.action == REPLY && text.isNotEmpty()) app.api.send(channel, text, parent, null)
                app.api.read(channel, last)
                app.notices.seen(channel)
            } catch (e: ChatError) {
                if (intent.action == REPLY) app.notices.failed(channel, e.message.orEmpty())
            } finally {
                done.finish()
            }
        }
    }

    companion object {
        const val REPLY = "cloud.synergytech.chat.REPLY"
        const val READ = "cloud.synergytech.chat.READ"
        const val TEXT = "text"
        const val PARENT = "parent"
        const val LAST = "last"
    }
}

class StartAgain : BroadcastReceiver() {
    override fun onReceive(context: Context, intent: Intent) {
        if (intent.action == Intent.ACTION_BOOT_COMPLETED || intent.action == Intent.ACTION_MY_PACKAGE_REPLACED) (context.applicationContext as ChatApp).listen()
    }
}
