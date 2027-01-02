package cloud.synergytech.chat

import android.Manifest
import android.content.Intent
import android.net.Uri
import android.os.Build
import android.os.Bundle
import androidx.activity.ComponentActivity
import androidx.activity.compose.setContent
import androidx.activity.enableEdgeToEdge
import androidx.activity.viewModels
import androidx.core.content.IntentCompat
import cloud.synergytech.chat.ui.ChatRoot
import cloud.synergytech.ui.SynergyTheme

class MainActivity : ComponentActivity() {
    private val model: AppModel by viewModels()

    override fun onCreate(savedInstanceState: Bundle?) {
        super.onCreate(savedInstanceState)
        enableEdgeToEdge()
        if (savedInstanceState == null) handle(intent)
        setContent { SynergyTheme { ChatRoot(model) } }
    }

    override fun onNewIntent(intent: Intent) {
        super.onNewIntent(intent)
        handle(intent)
    }

    override fun onStart() {
        super.onStart()
        model.shown(true)
    }

    override fun onStop() {
        model.shown(false)
        super.onStop()
    }

    private fun handle(intent: Intent) {
        if (intent.action == Intent.ACTION_SEND || intent.action == Intent.ACTION_SEND_MULTIPLE) {
            val files = if (intent.action == Intent.ACTION_SEND) listOfNotNull(IntentCompat.getParcelableExtra(intent, Intent.EXTRA_STREAM, Uri::class.java))
            else IntentCompat.getParcelableArrayListExtra(intent, Intent.EXTRA_STREAM, Uri::class.java).orEmpty()
            val safe = files.filter { it.scheme == "content" && it.authority != "$packageName.files" }.take(20)
            val text = intent.getCharSequenceExtra(Intent.EXTRA_TEXT)?.toString().orEmpty()
            if (safe.isNotEmpty() || text.isNotBlank()) {
                model.leave()
                model.tab = Tab.HOME
                model.shared = Shared(text, safe)
            }
        }
        if (intent.action == OPEN) intent.getLongExtra(CHANNEL, 0).takeIf { it > 0 }?.let {
            model.openById(it, intent.getLongExtra(MESSAGE, 0).takeIf { id -> id > 0 }, intent.getLongExtra(PARENT, 0).takeIf { id -> id > 0 })
        }
        if (intent.action == LATER) model.browsingLater = true
    }

    companion object {
        const val OPEN = "cloud.synergytech.chat.OPEN"
        const val LATER = "cloud.synergytech.chat.LATER"
        const val CHANNEL = "channel"
        const val MESSAGE = "message"
        const val PARENT = "parent"
        val NOTICES = if (Build.VERSION.SDK_INT >= 33) Manifest.permission.POST_NOTIFICATIONS else null
    }
}
