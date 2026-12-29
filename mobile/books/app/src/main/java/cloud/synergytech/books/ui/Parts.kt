package cloud.synergytech.books.ui

import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.PaddingValues
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.layout.imePadding
import androidx.compose.foundation.layout.navigationBarsPadding
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.foundation.lazy.items
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.outlined.Check
import androidx.compose.material.icons.outlined.ErrorOutline
import androidx.compose.material.icons.outlined.ExpandMore
import androidx.compose.material3.AlertDialog
import androidx.compose.material3.Button
import androidx.compose.material3.ButtonDefaults
import androidx.compose.material3.CircularProgressIndicator
import androidx.compose.material3.ExperimentalMaterial3Api
import androidx.compose.material3.FilledTonalButton
import androidx.compose.material3.Icon
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.ModalBottomSheet
import androidx.compose.material3.OutlinedTextField
import androidx.compose.material3.Surface
import androidx.compose.material3.Text
import androidx.compose.material3.TextButton
import androidx.compose.material3.rememberModalBottomSheetState
import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.dp
import cloud.synergytech.books.data.Account
import cloud.synergytech.ui.PagePadding

@Composable
fun SmallButton(text: String, onClick: () -> Unit, modifier: Modifier = Modifier, primary: Boolean = false, enabled: Boolean = true, busy: Boolean = false) {
    val inside: @Composable () -> Unit = {
        if (busy) CircularProgressIndicator(Modifier.size(18.dp), strokeWidth = 2.dp)
        else Text(text, style = MaterialTheme.typography.labelLarge, maxLines = 1)
    }
    val padding = PaddingValues(horizontal = 18.dp)
    val shape = MaterialTheme.shapes.extraLarge
    if (primary) Button(onClick, modifier.heightIn(min = 48.dp), enabled = enabled && !busy, shape = shape, contentPadding = padding) { inside() }
    else FilledTonalButton(onClick, modifier.heightIn(min = 48.dp), enabled = enabled && !busy, shape = shape, contentPadding = padding) { inside() }
}

@Composable
fun Pick(label: String, value: String?, onClick: () -> Unit, modifier: Modifier = Modifier, hint: String? = null) {
    Surface(
        modifier.fillMaxWidth().clickable(onClick = onClick),
        shape = MaterialTheme.shapes.medium,
        color = MaterialTheme.colorScheme.surfaceVariant,
    ) {
        Row(Modifier.heightIn(min = 56.dp).padding(horizontal = 14.dp, vertical = 8.dp), verticalAlignment = Alignment.CenterVertically) {
            Column(Modifier.weight(1f)) {
                Text(label, style = MaterialTheme.typography.labelSmall, color = MaterialTheme.colorScheme.onSurfaceVariant)
                Text(
                    value ?: "Pick one",
                    style = MaterialTheme.typography.bodyLarge,
                    color = if (value == null) MaterialTheme.colorScheme.primary else MaterialTheme.colorScheme.onSurface,
                    maxLines = 1, overflow = TextOverflow.Ellipsis,
                )
                hint?.let { Text(it, style = MaterialTheme.typography.labelSmall, color = MaterialTheme.colorScheme.onSurfaceVariant) }
            }
            Icon(Icons.Outlined.ExpandMore, null, tint = MaterialTheme.colorScheme.onSurfaceVariant)
        }
    }
}

@Composable
fun Problem(text: String, onRetry: (() -> Unit)? = null) {
    Surface(Modifier.fillMaxWidth(), shape = MaterialTheme.shapes.medium, color = MaterialTheme.colorScheme.errorContainer) {
        Row(Modifier.padding(start = 14.dp, end = 6.dp, top = 6.dp, bottom = 6.dp).heightIn(min = 44.dp), verticalAlignment = Alignment.CenterVertically) {
            Icon(Icons.Outlined.ErrorOutline, null, tint = MaterialTheme.colorScheme.onErrorContainer, modifier = Modifier.size(20.dp))
            Text(text, Modifier.weight(1f).padding(horizontal = 10.dp), style = MaterialTheme.typography.bodyMedium, color = MaterialTheme.colorScheme.onErrorContainer)
            onRetry?.let {
                TextButton(it, colors = ButtonDefaults.textButtonColors(contentColor = MaterialTheme.colorScheme.onErrorContainer)) { Text("Try again") }
            }
        }
    }
}

@OptIn(ExperimentalMaterial3Api::class)
@Composable
fun AccountSheet(title: String, accounts: List<Account>, chosen: String?, onPick: (Account) -> Unit, onClose: () -> Unit) {
    var search by remember { mutableStateOf("") }
    val shown = accounts.filter { search.isBlank() || it.name.contains(search.trim(), true) || it.accountNumber.startsWith(search.trim()) }
    ModalBottomSheet(onClose, sheetState = rememberModalBottomSheetState(skipPartiallyExpanded = true)) {
        Column(Modifier.imePadding()) {
            Text(title, Modifier.padding(horizontal = PagePadding), style = MaterialTheme.typography.titleLarge)
            if (accounts.size > 8) {
                OutlinedTextField(
                    search, { search = it }, Modifier.fillMaxWidth().padding(PagePadding, 12.dp), singleLine = true,
                    label = { Text("Search") }, shape = MaterialTheme.shapes.medium,
                )
            }
            LazyColumn(Modifier.navigationBarsPadding(), contentPadding = PaddingValues(vertical = 8.dp)) {
                items(shown, key = { it.id }) { account ->
                    Row(
                        Modifier.fillMaxWidth().clickable { onPick(account) }.heightIn(min = 52.dp).padding(horizontal = PagePadding),
                        verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(12.dp),
                    ) {
                        Text(account.name, Modifier.weight(1f), style = MaterialTheme.typography.bodyLarge)
                        if (account.id == chosen) Icon(Icons.Outlined.Check, "Chosen", tint = MaterialTheme.colorScheme.primary)
                    }
                }
                if (shown.isEmpty()) item { Text("Nothing matches", Modifier.padding(PagePadding), color = MaterialTheme.colorScheme.onSurfaceVariant) }
            }
        }
    }
}

@Composable
fun Ask(title: String, text: String, yes: String, onYes: () -> Unit, onNo: () -> Unit) {
    AlertDialog(
        onDismissRequest = onNo,
        title = { Text(title, style = MaterialTheme.typography.titleLarge) },
        text = { Text(text) },
        confirmButton = { TextButton({ onNo(); onYes() }) { Text(yes) } },
        dismissButton = { TextButton(onNo) { Text("Not now") } },
    )
}
