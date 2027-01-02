package cloud.synergytech.chat.ui

import androidx.activity.compose.BackHandler
import androidx.activity.compose.rememberLauncherForActivityResult
import androidx.activity.result.contract.ActivityResultContracts.RequestPermission
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.BoxWithConstraints
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.imePadding
import androidx.compose.foundation.layout.navigationBarsPadding
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.width
import androidx.compose.material3.AlertDialog
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.OutlinedTextField
import androidx.compose.material3.SnackbarHost
import androidx.compose.material3.SnackbarHostState
import androidx.compose.material3.Surface
import androidx.compose.material3.Text
import androidx.compose.material3.TextButton
import androidx.compose.material3.VerticalDivider
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberCoroutineScope
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.unit.dp
import cloud.synergytech.chat.AppModel
import cloud.synergytech.chat.MainActivity
import cloud.synergytech.chat.Notify
import cloud.synergytech.chat.Refusal
import cloud.synergytech.chat.Stage
import kotlinx.coroutines.launch

@Composable
fun ChatRoot(model: AppModel) {
    val snackbar = remember { SnackbarHostState() }
    val scope = rememberCoroutineScope()
    LaunchedEffect(model.notice) {
        model.notice?.let {
            model.notice = null
            snackbar.currentSnackbarData?.dismiss()
            scope.launch { snackbar.showSnackbar(it) }
        }
    }
    val ask = rememberLauncherForActivityResult(RequestPermission()) {}
    var asked by rememberSaveable { mutableStateOf(false) }
    LaunchedEffect(model.stage, model.home != null) {
        if (model.stage == Stage.READY && model.home != null && !asked && model.notify != Notify.OFF) {
            asked = true
            MainActivity.NOTICES?.let(ask::launch)
        }
    }
    Surface(color = MaterialTheme.colorScheme.background) {
        when (model.stage) {
            Stage.WELCOME -> WelcomeScreen(model)
            Stage.SIGNING_IN -> SignInScreen(model)
            Stage.READY -> BoxWithConstraints(Modifier.fillMaxSize()) {
                val wide = maxWidth >= 680.dp
                BackHandler(model.searching || model.thread != null || (!wide && model.channel != null)) {
                    when {
                        model.searching -> model.searching = false
                        model.thread != null -> model.closeThread()
                        else -> model.leave()
                    }
                }
                when {
                    model.searching -> SearchScreen(model)
                    wide -> Row {
                        Box(Modifier.width(320.dp)) { ChannelsScreen(model, model.channel?.id) }
                        VerticalDivider()
                        Box(Modifier.weight(1f)) {
                            if (model.channel != null) ConversationScreen(model, true)
                            else Text("Pick a conversation", Modifier.align(Alignment.Center), color = MaterialTheme.colorScheme.onSurfaceVariant)
                        }
                    }
                    model.channel != null -> ConversationScreen(model, false)
                    else -> ChannelsScreen(model, null)
                }
            }
        }
        Box(Modifier.fillMaxSize().navigationBarsPadding().imePadding().padding(bottom = 72.dp)) { SnackbarHost(snackbar, Modifier.align(Alignment.BottomCenter)) }
        model.editing?.let { EditDialog(model, it) }
        model.refusal?.let { RefusalDialog(it) }
    }
}

@Composable
private fun RefusalDialog(refusal: Refusal) {
    var reason by remember(refusal) { mutableStateOf("") }
    val warn = refusal.dlp.action == "warn"
    AlertDialog(
        onDismissRequest = { refusal.answer.complete(null) },
        confirmButton = {
            if (warn) TextButton({ refusal.answer.complete(reason.trim()) }, enabled = reason.isNotBlank()) { Text("Send anyway") }
            else TextButton({ refusal.answer.complete(null) }) { Text("OK") }
        },
        dismissButton = { if (warn) TextButton({ refusal.answer.complete(null) }) { Text("Cancel") } },
        title = { Text(if (warn) "Check before sending" else "This message can't be sent") },
        text = {
            Column(verticalArrangement = Arrangement.spacedBy(8.dp)) {
                Text(refusal.message)
                for (m in refusal.dlp.matches) Text("• ${m.name}${if (m.count > 1) " (${m.count})" else ""}")
                if (refusal.dlp.outside.isNotEmpty()) Text("Outside your organization: ${refusal.dlp.outside.joinToString(", ")}")
                if (warn) OutlinedTextField(reason, { reason = it.take(500) }, label = { Text("Reason for sending anyway") })
            }
        },
    )
}
