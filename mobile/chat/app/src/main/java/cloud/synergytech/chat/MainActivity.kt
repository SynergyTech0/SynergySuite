package cloud.synergytech.chat

import android.Manifest
import android.content.Intent
import android.os.Build
import android.os.Bundle
import androidx.activity.ComponentActivity
import androidx.activity.compose.setContent
import androidx.activity.enableEdgeToEdge
import androidx.activity.viewModels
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
        if (intent.action == OPEN) intent.getLongExtra(CHANNEL, 0).takeIf { it > 0 }?.let(model::openById)
    }

    companion object {
        const val OPEN = "cloud.synergytech.chat.OPEN"
        const val CHANNEL = "channel"
        val NOTICES = if (Build.VERSION.SDK_INT >= 33) Manifest.permission.POST_NOTIFICATIONS else null
    }
}
