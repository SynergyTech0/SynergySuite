package cloud.synergytech.books.ui

import androidx.activity.compose.BackHandler
import androidx.compose.foundation.Image
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.widthIn
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.text.KeyboardOptions
import androidx.compose.foundation.verticalScroll
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.outlined.Close
import androidx.compose.material3.CircularProgressIndicator
import androidx.compose.material3.DatePicker
import androidx.compose.material3.DatePickerDialog
import androidx.compose.material3.ExperimentalMaterial3Api
import androidx.compose.material3.FilterChip
import androidx.compose.material3.Icon
import androidx.compose.material3.IconButton
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.OutlinedTextField
import androidx.compose.material3.SelectableDates
import androidx.compose.material3.Text
import androidx.compose.material3.TextButton
import androidx.compose.material3.rememberDatePickerState
import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.graphics.asImageBitmap
import androidx.compose.ui.layout.ContentScale
import androidx.compose.ui.text.input.KeyboardCapitalization
import androidx.compose.ui.text.input.KeyboardType
import androidx.compose.ui.unit.dp
import cloud.synergytech.books.AppModel
import cloud.synergytech.books.ReceiptDraft
import cloud.synergytech.ui.PagePadding
import cloud.synergytech.ui.PrimaryButton
import cloud.synergytech.ui.SecondaryButton
import cloud.synergytech.ui.SynergyScreen
import java.time.Instant
import java.time.LocalDate
import java.time.ZoneOffset

private enum class Picking { CATEGORY, PAID_FROM, DATE }

@OptIn(ExperimentalMaterial3Api::class)
@Composable
fun ReceiptScreen(model: AppModel, draft: ReceiptDraft) {
    var picking by remember { mutableStateOf<Picking?>(null) }
    var dropping by remember { mutableStateOf(false) }
    val close = { if (!draft.sending) dropping = true }
    BackHandler { close() }
    SynergyScreen {
        Column(Modifier.align(Alignment.TopCenter).widthIn(max = 640.dp).fillMaxSize()) {
            Row(Modifier.fillMaxWidth().padding(horizontal = 4.dp), verticalAlignment = Alignment.CenterVertically) {
                IconButton({ close() }) { Icon(Icons.Outlined.Close, "Close") }
                Text("New expense", style = MaterialTheme.typography.titleLarge)
            }
            Column(Modifier.weight(1f).verticalScroll(rememberScrollState()).padding(horizontal = PagePadding), Arrangement.spacedBy(12.dp)) {
                PhotoPart(draft)
                if (draft.photo != null && !model.readerNoticeSeen) ReaderNotice(model::readerNoticeRead)
                draft.problem?.let { Problem(it) }
                OutlinedTextField(
                    draft.amount, { v -> model.edit { it.copy(amount = v.filter { c -> c.isDigit() || c == '.' || c == ',' }.take(14), amountUnsure = false) } },
                    Modifier.fillMaxWidth(), label = { Text("Total") }, prefix = { Text("$") }, singleLine = true,
                    textStyle = MaterialTheme.typography.headlineMedium, shape = MaterialTheme.shapes.medium,
                    keyboardOptions = KeyboardOptions(keyboardType = KeyboardType.Decimal),
                    isError = draft.amount.isNotBlank() && draft.value == null,
                    supportingText = if (draft.amountUnsure) ({ Text("Check this one. The receipt has no clear total.") }) else null,
                )
                OutlinedTextField(
                    draft.merchant, { v -> model.edit { it.copy(merchant = v.take(200)) } },
                    Modifier.fillMaxWidth(), label = { Text("Where") }, singleLine = true, shape = MaterialTheme.shapes.medium,
                    keyboardOptions = KeyboardOptions(capitalization = KeyboardCapitalization.Words),
                )
                Pick("Date", day(draft.date), { picking = Picking.DATE }, hint = if (draft.read && !draft.dateFound) "Not found on the receipt, so it's set to today" else null)
                Pick(
                    "Category", model.accounts.firstOrNull { it.id == draft.accountId }?.name, { picking = Picking.CATEGORY },
                    hint = when {
                        draft.accountId == null || draft.accountPicked -> null
                        draft.accountFromHistory -> "Your last choice for this place"
                        else -> "Suggested from the name"
                    },
                )
                Row(Modifier.fillMaxWidth(), Arrangement.spacedBy(8.dp), Alignment.CenterVertically) {
                    FilterChip(!draft.reimbursable, { model.edit { it.copy(reimbursable = false) } }, { Text("Company paid") }, Modifier.height(48.dp))
                    FilterChip(draft.reimbursable, { model.edit { it.copy(reimbursable = true) } }, { Text("I paid, pay me back") }, Modifier.height(48.dp))
                }
                if (!draft.reimbursable) Pick("Paid from", model.accounts.firstOrNull { it.id == draft.paidFromId }?.name, { picking = Picking.PAID_FROM })
                OutlinedTextField(
                    draft.notes, { v -> model.edit { it.copy(notes = v.take(2000)) } },
                    Modifier.fillMaxWidth(), label = { Text("Notes, if any") }, shape = MaterialTheme.shapes.medium,
                    keyboardOptions = KeyboardOptions(capitalization = KeyboardCapitalization.Sentences),
                )
            }
            Column(Modifier.padding(PagePadding), Arrangement.spacedBy(8.dp)) {
                val ready = draft.complete && !draft.sending && !draft.reading
                PrimaryButton(if (draft.sending) "Saving" else "Save", { model.sendDraft(false) }, enabled = ready)
                if (model.canApprove) SecondaryButton("Save and approve", { model.sendDraft(true) }, enabled = ready)
            }
        }
    }
    when (picking) {
        Picking.CATEGORY -> AccountSheet(
            "Category", model.accounts.filter { it.takesSpending }, draft.accountId,
            { a -> model.edit { it.copy(accountId = a.id, accountPicked = true) }; picking = null }, { picking = null },
        )
        Picking.PAID_FROM -> AccountSheet(
            "Paid from", model.accounts.filter { it.holdsMoney }, draft.paidFromId,
            { a -> model.edit { it.copy(paidFromId = a.id) }; picking = null }, { picking = null },
        )
        Picking.DATE -> DateDialog(draft.date, { d -> model.edit { it.copy(date = d, dateFound = true) }; picking = null }, { picking = null })
        null -> Unit
    }
    if (dropping) Ask("Discard this expense?", "The photo and what you filled in won't be kept.", "Discard", model::dropDraft) { dropping = false }
}

@Composable
private fun PhotoPart(draft: ReceiptDraft) {
    val photo = draft.photo
    if (photo == null && !draft.reading) return
    Row(Modifier.fillMaxWidth(), Arrangement.spacedBy(14.dp), Alignment.CenterVertically) {
        Box(Modifier.size(84.dp), contentAlignment = Alignment.Center) {
            photo?.let {
                Image(it.preview.asImageBitmap(), "Receipt photo", Modifier.fillMaxSize().clip(MaterialTheme.shapes.medium), contentScale = ContentScale.Crop)
            }
        }
        if (draft.reading) {
            CircularProgressIndicator(Modifier.size(22.dp), strokeWidth = 2.dp)
            Text("Reading your receipt")
        } else {
            Text(
                if (draft.read) "Filled in from the photo. Check it, then save." else "Couldn't read this one. The photo will still be attached.",
                color = MaterialTheme.colorScheme.onSurfaceVariant, style = MaterialTheme.typography.bodyMedium,
            )
        }
    }
}

const val READER_NOTICE = "Receipts are read on this phone with Google's text reader (ML Kit). The photo and its text are not sent to Google. " +
    "Google gets technical information such as device type, app version and how well the reader performed, to run and improve it."

@Composable
private fun ReaderNotice(onRead: () -> Unit) {
    Row(Modifier.fillMaxWidth(), verticalAlignment = Alignment.CenterVertically) {
        Text(READER_NOTICE, Modifier.weight(1f), style = MaterialTheme.typography.bodySmall, color = MaterialTheme.colorScheme.onSurfaceVariant)
        TextButton(onRead) { Text("OK") }
    }
}

@OptIn(ExperimentalMaterial3Api::class)
@Composable
private fun DateDialog(date: LocalDate, onPick: (LocalDate) -> Unit, onClose: () -> Unit) {
    val state = rememberDatePickerState(
        initialSelectedDateMillis = date.atStartOfDay(ZoneOffset.UTC).toInstant().toEpochMilli(),
        selectableDates = object : SelectableDates {
            override fun isSelectableDate(utcTimeMillis: Long) = !toDay(utcTimeMillis).isAfter(LocalDate.now())
        },
    )
    DatePickerDialog(
        onClose,
        confirmButton = { TextButton({ state.selectedDateMillis?.let { onPick(toDay(it)) } ?: onClose() }) { Text("Set date") } },
        dismissButton = { TextButton(onClose) { Text("Not now") } },
    ) { DatePicker(state) }
}

private fun toDay(millis: Long): LocalDate = Instant.ofEpochMilli(millis).atZone(ZoneOffset.UTC).toLocalDate()
