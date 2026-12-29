package cloud.synergytech.books.ui

import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.PaddingValues
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.foundation.lazy.items
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.outlined.AccountBalance
import androidx.compose.material.icons.outlined.CheckCircle
import androidx.compose.material.icons.outlined.ChevronRight
import androidx.compose.material.icons.outlined.Receipt
import androidx.compose.material.icons.outlined.Schedule
import androidx.compose.material3.Icon
import androidx.compose.material3.LinearProgressIndicator
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.Surface
import androidx.compose.material3.Text
import androidx.compose.material3.TextButton
import androidx.compose.runtime.Composable
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.vector.ImageVector
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.unit.dp
import cloud.synergytech.books.AppModel
import cloud.synergytech.books.BudgetView
import cloud.synergytech.books.Tab
import cloud.synergytech.books.data.CashSummary
import cloud.synergytech.books.data.Expense
import cloud.synergytech.ui.LoadingState
import cloud.synergytech.ui.PagePadding
import cloud.synergytech.ui.SectionHeader
import cloud.synergytech.ui.StatusPill
import cloud.synergytech.ui.SynergyCard
import cloud.synergytech.ui.Tone
import java.math.BigDecimal

@Composable
fun HomeScreen(model: AppModel, onOpen: (Expense) -> Unit, onType: () -> Unit) {
    if (!model.loadedOnce && model.loading) {
        LoadingState("Opening your books")
        return
    }
    val handlesMoney = model.user?.handlesMoney == true
    LazyColumn(Modifier.fillMaxSize(), contentPadding = PaddingValues(PagePadding), verticalArrangement = Arrangement.spacedBy(14.dp)) {
        model.problem?.let { item { Problem(it, model::refresh) } }
        if (handlesMoney) {
            model.cash?.let { item { CashCard(it) } }
            item { NeedsYou(model) }
            items(model.budgets, key = { it.name }) { BudgetCard(it) }
        }
        if (model.loadedOnce) {
            val mine = model.myExpenses.take(6)
            item {
                SectionHeader("Your receipts", Modifier.padding(top = 6.dp)) {
                    TextButton(onType) { Text("Type one in") }
                }
                SynergyCard {
                    if (mine.isEmpty()) {
                        Text("Nothing yet. Tap Snap and take a picture of a receipt.", color = MaterialTheme.colorScheme.onSurfaceVariant)
                    }
                    mine.forEach { ExpenseRow(it, onOpen) }
                }
            }
        }
    }
}

@Composable
private fun CashCard(cash: CashSummary) {
    val currency = LocalCurrency.current
    SynergyCard {
        Text("Cash", style = MaterialTheme.typography.labelMedium, color = MaterialTheme.colorScheme.onSurfaceVariant)
        Text(money(cash.totalCash, currency), style = MaterialTheme.typography.displaySmall)
        if (cash.accounts.isEmpty()) {
            Text("No bank account is set up in Books yet.", Modifier.padding(top = 6.dp), style = MaterialTheme.typography.bodyMedium, color = MaterialTheme.colorScheme.onSurfaceVariant)
        }
        cash.accounts.forEach { account ->
            val owed = account.type == "CREDIT_CARD" || account.type == "LINE_OF_CREDIT"
            Row(Modifier.fillMaxWidth().padding(top = 10.dp), Arrangement.SpaceBetween, Alignment.CenterVertically) {
                Column(Modifier.weight(1f)) {
                    Text(account.name, style = MaterialTheme.typography.bodyMedium)
                    since(account.lastSynced)?.let {
                        Text("Updated $it", style = MaterialTheme.typography.labelSmall, color = MaterialTheme.colorScheme.onSurfaceVariant)
                    }
                }
                Text(money(account.balance, currency) + if (owed) " owed" else "", style = MaterialTheme.typography.bodyMedium)
            }
        }
    }
}

@Composable
private fun NeedsYou(model: AppModel) {
    val lines = model.linesTotal
    val expenses = model.toApprove.size
    val bills = model.billsToApprove.size
    val overdue = model.billsOverdue
    SectionHeader("Needs you")
    SynergyCard {
        if (lines + expenses + bills + overdue.size == 0) {
            Row(verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(12.dp)) {
                Icon(Icons.Outlined.CheckCircle, null, tint = MaterialTheme.colorScheme.primary)
                Text("You're caught up")
            }
        }
        if (lines > 0) {
            val sure = model.sureLines.size
            Todo(Icons.Outlined.AccountBalance, "${count(lines, "bank line")} to review", if (sure > 0) "$sure ready to add in one tap" else null) { model.tab = Tab.BANK }
        }
        if (expenses > 0) Todo(Icons.Outlined.Receipt, "${count(expenses, "expense")} to approve", null) { model.tab = Tab.APPROVE }
        if (bills > 0) Todo(Icons.Outlined.Receipt, "${count(bills, "bill")} to approve", null) { model.tab = Tab.APPROVE }
        if (overdue.isNotEmpty()) {
            Todo(
                Icons.Outlined.Schedule, "${count(overdue.size, "bill")} past due",
                money(overdue.fold(BigDecimal.ZERO) { sum, b -> sum + b.amountDue }, LocalCurrency.current) + " still owed",
            ) { model.tab = Tab.APPROVE }
        }
    }
}

@Composable
private fun Todo(icon: ImageVector, title: String, detail: String?, onClick: () -> Unit) {
    Surface(onClick, color = Color.Transparent) {
        Row(Modifier.fillMaxWidth().padding(vertical = 10.dp), Arrangement.spacedBy(12.dp), Alignment.CenterVertically) {
            Icon(icon, null, tint = MaterialTheme.colorScheme.primary)
            Column(Modifier.weight(1f)) {
                Text(title, style = MaterialTheme.typography.titleMedium)
                detail?.let { Text(it, style = MaterialTheme.typography.bodySmall, color = MaterialTheme.colorScheme.onSurfaceVariant) }
            }
            Icon(Icons.Outlined.ChevronRight, null, Modifier.size(20.dp), MaterialTheme.colorScheme.onSurfaceVariant)
        }
    }
}

@Composable
private fun BudgetCard(budget: BudgetView) {
    val currency = LocalCurrency.current
    SynergyCard {
        Row(Modifier.fillMaxWidth(), Arrangement.spacedBy(8.dp), Alignment.CenterVertically) {
            Text(budget.name, Modifier.weight(1f), style = MaterialTheme.typography.titleMedium)
            if (budget.draft) StatusPill("Draft")
        }
        if (budget.starts != null || budget.spent == null) {
            Text(
                "${wholeMoney(budget.planned, currency)} of spending planned" + (budget.starts?.let { ", from ${day(it)}" } ?: ""),
                Modifier.padding(top = 6.dp), color = MaterialTheme.colorScheme.onSurfaceVariant,
            )
            return@SynergyCard
        }
        val left = budget.planned - budget.spent
        val over = left.signum() < 0
        Text(
            if (over) "${wholeMoney(left.negate(), currency)} over for ${budget.period}" else "${wholeMoney(left, currency)} left for ${budget.period}",
            Modifier.padding(top = 6.dp), style = MaterialTheme.typography.headlineSmall, fontWeight = FontWeight.SemiBold,
            color = if (over) MaterialTheme.colorScheme.error else MaterialTheme.colorScheme.onSurface,
        )
        val share = if (budget.planned.signum() > 0) (budget.spent.toFloat() / budget.planned.toFloat()).coerceIn(0f, 1f) else if (over) 1f else 0f
        LinearProgressIndicator(
            progress = { share },
            modifier = Modifier.fillMaxWidth().padding(vertical = 10.dp).height(8.dp),
            color = if (over) MaterialTheme.colorScheme.error else MaterialTheme.colorScheme.primary,
            trackColor = MaterialTheme.colorScheme.surfaceContainerHigh,
        )
        Text("${wholeMoney(budget.spent, currency)} spent of ${wholeMoney(budget.planned, currency)}", style = MaterialTheme.typography.bodySmall, color = MaterialTheme.colorScheme.onSurfaceVariant)
    }
}

@Composable
fun ExpenseStatus(expense: Expense) = when {
    expense.status == "REJECTED" -> StatusPill("Sent back", Tone.Bad)
    expense.status != "APPROVED" -> StatusPill("Waiting", Tone.Warn)
    expense.reimbursable && expense.reimbursedAt == null -> StatusPill("Owed back", Tone.Info)
    else -> StatusPill("Done", Tone.Good)
}

@Composable
private fun ExpenseRow(expense: Expense, onOpen: (Expense) -> Unit) {
    Surface({ onOpen(expense) }, color = Color.Transparent) {
        Row(Modifier.fillMaxWidth().padding(vertical = 10.dp), Arrangement.spacedBy(10.dp), Alignment.CenterVertically) {
            Column(Modifier.weight(1f)) {
                Text(expense.where, style = MaterialTheme.typography.bodyLarge, maxLines = 1)
                Text("${day(expense.day)}, ${money(expense.amount, LocalCurrency.current)}", style = MaterialTheme.typography.bodySmall, color = MaterialTheme.colorScheme.onSurfaceVariant)
            }
            ExpenseStatus(expense)
        }
    }
}
