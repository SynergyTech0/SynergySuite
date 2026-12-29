package cloud.synergytech.books.ui

import android.graphics.Bitmap
import androidx.compose.foundation.Image
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.PaddingValues
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.imePadding
import androidx.compose.foundation.layout.navigationBarsPadding
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.foundation.lazy.items
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.verticalScroll
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.outlined.AttachFile
import androidx.compose.material.icons.outlined.DoneAll
import androidx.compose.material3.ExperimentalMaterial3Api
import androidx.compose.material3.Icon
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.ModalBottomSheet
import androidx.compose.material3.OutlinedTextField
import androidx.compose.material3.Text
import androidx.compose.material3.rememberModalBottomSheetState
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.focus.FocusRequester
import androidx.compose.ui.focus.focusRequester
import androidx.compose.ui.graphics.asImageBitmap
import androidx.compose.ui.layout.ContentScale
import androidx.compose.ui.text.style.TextAlign
import androidx.compose.ui.unit.dp
import cloud.synergytech.books.AppModel
import cloud.synergytech.books.data.Bill
import cloud.synergytech.books.data.Expense
import cloud.synergytech.ui.EmptyState
import cloud.synergytech.ui.LoadingState
import cloud.synergytech.ui.PagePadding
import cloud.synergytech.ui.SectionHeader
import cloud.synergytech.ui.StatusPill
import cloud.synergytech.ui.SynergyCard
import cloud.synergytech.ui.Tone

@Composable
fun ApproveScreen(model: AppModel, onOpen: (Expense) -> Unit) {
    var openBill by remember { mutableStateOf<Bill?>(null) }
    if (!model.loadedOnce && model.loading) {
        LoadingState("Getting what needs approval")
        return
    }
    val expenses = model.toApprove
    val bills = model.billsToApprove
    val overdue = model.billsOverdue
    LazyColumn(Modifier.fillMaxSize(), contentPadding = PaddingValues(PagePadding), verticalArrangement = Arrangement.spacedBy(12.dp)) {
        model.problem?.let { item(key = "problem") { Problem(it, model::refresh) } }
        if (expenses.isNotEmpty()) {
            item(key = "expenses") { SectionHeader("Expenses") }
            items(expenses, key = { it.id }) { ExpenseCard(model, it, onOpen) }
        }
        if (bills.isNotEmpty()) {
            item(key = "bills") { SectionHeader("Bills") }
            items(bills, key = { it.id }) { BillCard(it) { openBill = it } }
        }
        if (overdue.isNotEmpty()) {
            item(key = "overdue") { SectionHeader("Past due", subtitle = "Approved but not paid. Record payments in Books on the web.") }
            items(overdue, key = { "o" + it.id }) { BillCard(it) { openBill = it } }
        }
        if (model.loadedOnce && expenses.isEmpty() && bills.isEmpty() && overdue.isEmpty()) {
            item(key = "empty") { EmptyState("Nothing to approve", "Expenses and bills that need a yes show up here.", icon = Icons.Outlined.DoneAll) }
        }
    }
    openBill?.let { BillSheet(model, it) { openBill = null } }
}

@Composable
private fun ExpenseCard(model: AppModel, expense: Expense, onOpen: (Expense) -> Unit) {
    SynergyCard(onClick = { onOpen(expense) }) {
        Row(Modifier.fillMaxWidth(), Arrangement.spacedBy(12.dp)) {
            Column(Modifier.weight(1f)) {
                Text(expense.where, style = MaterialTheme.typography.titleMedium)
                Text(
                    listOfNotNull(day(expense.day), expense.submittedBy).joinToString(", "),
                    style = MaterialTheme.typography.bodySmall, color = MaterialTheme.colorScheme.onSurfaceVariant,
                )
                Text(
                    expense.account?.name ?: "No category",
                    Modifier.padding(top = 4.dp), style = MaterialTheme.typography.bodyMedium,
                )
            }
            Column(horizontalAlignment = Alignment.End) {
                Text(money(expense.amount, LocalCurrency.current), style = MaterialTheme.typography.titleMedium)
                if (expense.receipt != null) Icon(Icons.Outlined.AttachFile, "Has a receipt", Modifier.padding(top = 6.dp).size(18.dp), MaterialTheme.colorScheme.onSurfaceVariant)
            }
        }
        Row(Modifier.fillMaxWidth().padding(top = 12.dp), Arrangement.spacedBy(8.dp)) {
            SmallButton("Look", { onOpen(expense) }, Modifier.weight(1f))
            SmallButton("Approve", { model.approve(expense) }, Modifier.weight(1f), primary = true, busy = model.busy[expense.id] == true)
        }
    }
}

@Composable
private fun BillCard(bill: Bill, onOpen: () -> Unit) {
    SynergyCard(onClick = onOpen) {
        Row(Modifier.fillMaxWidth(), Arrangement.spacedBy(12.dp)) {
            Column(Modifier.weight(1f)) {
                Text(bill.vendor?.name ?: "Bill", style = MaterialTheme.typography.titleMedium)
                Text("${bill.billNumber}, due ${day(bill.dueDate)}", style = MaterialTheme.typography.bodySmall, color = MaterialTheme.colorScheme.onSurfaceVariant)
            }
            Text(money(if (bill.waiting) bill.totalAmount else bill.amountDue, LocalCurrency.current), style = MaterialTheme.typography.titleMedium)
        }
    }
}

@OptIn(ExperimentalMaterial3Api::class)
@Composable
fun ExpenseSheet(model: AppModel, expense: Expense, onClose: () -> Unit) {
    var photo by remember { mutableStateOf<Bitmap?>(null) }
    var sendingBack by remember { mutableStateOf(false) }
    var reason by remember { mutableStateOf("") }
    val deciding = model.canApprove && expense.status == "SUBMITTED"
    LaunchedEffect(expense.id) { photo = model.receiptImage(expense) }
    ModalBottomSheet(onClose, sheetState = rememberModalBottomSheetState(skipPartiallyExpanded = true)) {
        Column(Modifier.verticalScroll(rememberScrollState()).padding(horizontal = PagePadding).navigationBarsPadding().imePadding(), Arrangement.spacedBy(12.dp)) {
            Row(Modifier.fillMaxWidth(), Arrangement.spacedBy(12.dp), Alignment.CenterVertically) {
                Text(expense.where, Modifier.weight(1f), style = MaterialTheme.typography.titleLarge)
                Text(money(expense.amount, LocalCurrency.current), style = MaterialTheme.typography.titleLarge)
            }
            ExpenseStatus(expense)
            Fact("Date", day(expense.day))
            Fact("Category", expense.account?.name ?: "None")
            Fact("Paid", if (expense.reimbursable) "By a person, to be paid back" else model.accounts.firstOrNull { it.id == expense.paidFromAccountId }?.name ?: "By the company")
            expense.submittedBy?.let { Fact("From", it) }
            expense.notes?.let { Fact("Notes", it) }
            expense.decisionNote?.let { Fact("Sent back because", it) }
            photo?.let {
                Image(it.asImageBitmap(), "Receipt", Modifier.fillMaxWidth().clip(MaterialTheme.shapes.medium), contentScale = ContentScale.FillWidth)
            }
            when (expense.receipt?.mimeType) {
                null -> StatusPill("No receipt", Tone.Warn)
                "application/pdf" -> Text("The receipt is a PDF. Open it in Books on the web.", style = MaterialTheme.typography.bodySmall)
                else -> if (photo == null) Text("Getting the receipt", style = MaterialTheme.typography.bodySmall)
            }
            if (deciding) {
                if (sendingBack) {
                    val field = remember { FocusRequester() }
                    LaunchedEffect(Unit) { field.requestFocus() }
                    OutlinedTextField(reason, { reason = it.take(1000) }, Modifier.fillMaxWidth().focusRequester(field), label = { Text("What needs fixing?") }, shape = MaterialTheme.shapes.medium)
                    SmallButton("Send back", { model.reject(expense, reason.trim()); onClose() }, Modifier.fillMaxWidth(), primary = true, enabled = reason.isNotBlank())
                } else {
                    Row(Modifier.fillMaxWidth(), Arrangement.spacedBy(8.dp)) {
                        SmallButton("Send back", { sendingBack = true }, Modifier.weight(1f))
                        SmallButton("Approve", { model.approve(expense); onClose() }, Modifier.weight(1f), primary = true)
                    }
                }
            }
            Spacer(Modifier.height(8.dp))
        }
    }
}

@OptIn(ExperimentalMaterial3Api::class)
@Composable
private fun BillSheet(model: AppModel, bill: Bill, onClose: () -> Unit) {
    var full by remember { mutableStateOf<Bill?>(null) }
    val currency = LocalCurrency.current
    LaunchedEffect(bill.id) { full = model.billDetail(bill.id) }
    ModalBottomSheet(onClose, sheetState = rememberModalBottomSheetState(skipPartiallyExpanded = true)) {
        Column(Modifier.verticalScroll(rememberScrollState()).padding(horizontal = PagePadding).navigationBarsPadding(), Arrangement.spacedBy(12.dp)) {
            Row(Modifier.fillMaxWidth(), Arrangement.spacedBy(12.dp), Alignment.CenterVertically) {
                Text(bill.vendor?.name ?: "Bill", Modifier.weight(1f), style = MaterialTheme.typography.titleLarge)
                Text(money(bill.totalAmount, currency), style = MaterialTheme.typography.titleLarge)
            }
            Fact("Bill", bill.billNumber)
            Fact("Dated", day(bill.billDate))
            Fact("Due", day(bill.dueDate))
            if (!bill.waiting) Fact("Still owed", money(bill.amountDue, currency))
            val lines = full?.lines
            if (lines == null) Text("Getting the details", style = MaterialTheme.typography.bodySmall)
            lines?.forEach { line ->
                Column {
                    Row(Modifier.fillMaxWidth(), Arrangement.spacedBy(12.dp)) {
                        Text(line.description, Modifier.weight(1f))
                        Text(money(line.amount, currency))
                    }
                    Text(
                        model.accounts.firstOrNull { it.id == line.accountId }?.name ?: "No category. Set one in Books on the web first.",
                        style = MaterialTheme.typography.bodySmall, color = MaterialTheme.colorScheme.onSurfaceVariant,
                    )
                }
            }
            if (bill.waiting) {
                SmallButton(
                    "Approve and post", { model.approve(bill); onClose() }, Modifier.fillMaxWidth(), primary = true,
                    enabled = lines?.isNotEmpty() == true && lines.all { it.accountId != null },
                )
                Text("This posts what you owe. It doesn't send money.", Modifier.padding(bottom = 16.dp), style = MaterialTheme.typography.bodySmall, color = MaterialTheme.colorScheme.onSurfaceVariant)
            }
        }
    }
}

@Composable
private fun Fact(label: String, value: String) {
    Row(Modifier.fillMaxWidth(), Arrangement.spacedBy(16.dp)) {
        Text(label, style = MaterialTheme.typography.bodyMedium, color = MaterialTheme.colorScheme.onSurfaceVariant)
        Text(value, Modifier.weight(1f), style = MaterialTheme.typography.bodyMedium, textAlign = TextAlign.End)
    }
}
