package cloud.synergytech.books.ui

import androidx.compose.animation.animateColorAsState
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.PaddingValues
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.foundation.lazy.items
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.outlined.DoneAll
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.Text
import androidx.compose.material3.TextButton
import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.unit.dp
import cloud.synergytech.books.AppModel
import cloud.synergytech.books.data.BankLine
import cloud.synergytech.books.data.LedgerMatch
import cloud.synergytech.ui.EmptyState
import cloud.synergytech.ui.Emerald500
import cloud.synergytech.ui.LoadingState
import cloud.synergytech.ui.PagePadding
import cloud.synergytech.ui.StatusPill
import cloud.synergytech.ui.SynergyCard
import cloud.synergytech.ui.Tone
import java.math.BigDecimal

private val waiting = mapOf(
    "person" to "Payment to or from a person",
    "personal" to "Looks personal",
    "transfer" to "Looks like a transfer, card or loan payment",
    "payout" to "Card payout, waiting until it is settled whose money it is",
    "payout-recorded" to "Card payout. Check it isn't counted twice",
    "returned" to "Returned payment",
    "health" to "May mention health care, so it wasn't sent to AI",
    "unclear" to "Not clear what this is",
    "left-out" to "You left this out last time",
)

@Composable
fun BankScreen(model: AppModel) {
    var picking by remember { mutableStateOf<BankLine?>(null) }
    var leaving by remember { mutableStateOf<BankLine?>(null) }
    var addingSure by remember { mutableStateOf<List<BankLine>?>(null) }
    val currency = LocalCurrency.current
    if (!model.loadedOnce && model.loading) {
        LoadingState("Getting your bank lines")
        return
    }
    LazyColumn(Modifier.fillMaxSize(), contentPadding = PaddingValues(PagePadding), verticalArrangement = Arrangement.spacedBy(12.dp)) {
        item(key = "top") {
            Row(Modifier.fillMaxWidth(), Arrangement.SpaceBetween, Alignment.CenterVertically) {
                Text(if (model.linesTotal == 0) "Nothing to review" else "${count(model.linesTotal, "line")} to review", style = MaterialTheme.typography.titleLarge)
                SmallButton("Check bank", model::updateFeed, busy = model.updatingFeed)
            }
        }
        model.problem?.let { item(key = "problem") { Problem(it, model::refresh) } }
        val sure = model.sureLines
        if (sure.size > 1) {
            item(key = "sure") {
                SynergyCard {
                    Text("${sure.size} lines are a sure match", style = MaterialTheme.typography.titleMedium)
                    Text(
                        "Books knows these vendors from your past choices or its vendor list.",
                        Modifier.padding(top = 2.dp, bottom = 12.dp), style = MaterialTheme.typography.bodySmall, color = MaterialTheme.colorScheme.onSurfaceVariant,
                    )
                    SmallButton("Add all ${sure.size}", { addingSure = sure }, Modifier.fillMaxWidth(), primary = true, busy = model.busy["sure"] == true)
                }
            }
        }
        items(model.lines, key = { it.id }) { line ->
            LineCard(model, line, currency, { picking = line }, { leaving = line })
        }
        if (model.linesTotal > model.lines.size) {
            item(key = "more") { Text("Showing the newest ${model.lines.size}. More appear as you clear these.", style = MaterialTheme.typography.bodySmall, color = MaterialTheme.colorScheme.onSurfaceVariant) }
        }
        if (model.loadedOnce && model.lines.isEmpty()) {
            item(key = "empty") { EmptyState("You're caught up", "New bank lines show up here after Books checks your bank.", icon = Icons.Outlined.DoneAll) }
        }
    }
    picking?.let { line ->
        AccountSheet("Category", model.accounts.filter { it.usable }, model.accountFor(line), { model.picks[line.id] = it.id; picking = null }, { picking = null })
    }
    leaving?.let { line ->
        Ask(
            "Leave this out of the books?",
            "${line.description ?: "This line"}, ${money(line.amount, currency)}. It won't be posted. You can find it under Excluded in Books on the web.",
            "Leave out", { model.leaveOut(line) }, { leaving = null },
        )
    }
    addingSure?.let { lines ->
        val out = lines.filterNot { it.moneyIn }.fold(BigDecimal.ZERO) { sum, l -> sum + l.amount }
        val into = lines.filter { it.moneyIn }.fold(BigDecimal.ZERO) { sum, l -> sum + l.amount }
        val sums = listOfNotNull(
            "${money(out, currency)} out".takeIf { out.signum() > 0 },
            "${money(into, currency)} in".takeIf { into.signum() > 0 },
        ).joinToString(" and ")
        Ask("Add ${lines.size} lines to the ledger?", "$sums, each under its suggested category.", "Add ${lines.size}", { model.addSure(lines) }, { addingSure = null })
    }
}

@Composable
private fun LineCard(model: AppModel, line: BankLine, currency: String, onPick: () -> Unit, onLeave: () -> Unit) {
    val match = model.matches?.get(line.id)
    val busy = model.busy[line.id] == true
    val account = model.accountFor(line)
    val moneyColor by animateColorAsState(if (line.moneyIn) Emerald500 else MaterialTheme.colorScheme.onSurface, label = "amount")
    SynergyCard {
        Row(Modifier.fillMaxWidth(), Arrangement.spacedBy(12.dp)) {
            Column(Modifier.weight(1f)) {
                Text(line.description ?: "Bank line", style = MaterialTheme.typography.titleMedium, maxLines = 2)
                Text(day(line.day), style = MaterialTheme.typography.bodySmall, color = MaterialTheme.colorScheme.onSurfaceVariant)
            }
            Text((if (line.moneyIn) "+" else "") + money(line.amount, currency), style = MaterialTheme.typography.titleMedium, color = moneyColor)
        }
        if (match != null) MatchPart(model, line, match, busy, onLeave)
        else {
            Row(Modifier.padding(top = 10.dp, bottom = 8.dp)) { Why(line, picked = line.id in model.picks) }
            Pick("Category", model.accounts.firstOrNull { it.id == account }?.name, onPick)
            Row(Modifier.fillMaxWidth().padding(top = 12.dp), Arrangement.spacedBy(8.dp), Alignment.CenterVertically) {
                TextButton(onLeave, enabled = !busy) { Text("Leave out") }
                SmallButton("Add", { model.addLine(line) }, Modifier.weight(1f), primary = true, enabled = account != null && model.matches != null, busy = busy)
            }
        }
    }
}

@Composable
private fun MatchPart(model: AppModel, line: BankLine, match: LedgerMatch, busy: Boolean, onLeave: () -> Unit) {
    val name = match.reference?.ifBlank { null } ?: match.entryNumber
    Text(
        "Looks like $name, already in the ledger. Matching keeps it from counting twice.",
        Modifier.padding(top = 10.dp), style = MaterialTheme.typography.bodyMedium, color = MaterialTheme.colorScheme.onSurfaceVariant,
    )
    Row(Modifier.fillMaxWidth().padding(top = 12.dp), Arrangement.spacedBy(8.dp), Alignment.CenterVertically) {
        TextButton(onLeave, enabled = !busy) { Text("Leave out") }
        SmallButton("Match to $name", { model.matchLine(line, match) }, Modifier.weight(1f), primary = true, busy = busy)
    }
}

@Composable
private fun Why(line: BankLine, picked: Boolean) {
    val suggestion = line.suggestion
    if (picked) {
        StatusPill("Your pick", Tone.Info)
        return
    }
    if (line.categoryAccountId == null) {
        StatusPill(waiting[suggestion?.why] ?: "Needs a category from you", Tone.Neutral)
        return
    }
    val sure = when (suggestion?.sure) {
        "high" -> "Sure"
        "medium" -> "Likely"
        else -> "A guess"
    }
    val from = when {
        suggestion?.why == "mixed" -> "you've used more than one category"
        suggestion?.by == "you" -> "your last choice"
        suggestion?.by == "vendor" -> "known vendor"
        suggestion?.by == "ai" -> "AI suggestion"
        else -> null
    }
    StatusPill(listOfNotNull(sure, from).joinToString(", "), if (suggestion?.sure == "high") Tone.Good else Tone.Warn)
}
