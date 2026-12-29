package cloud.synergytech.books

import android.app.Application
import android.graphics.Bitmap
import android.graphics.BitmapFactory
import android.net.Uri
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateMapOf
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.setValue
import androidx.lifecycle.AndroidViewModel
import androidx.lifecycle.viewModelScope
import cloud.synergytech.books.data.Account
import cloud.synergytech.books.data.BankLine
import cloud.synergytech.books.data.Bill
import cloud.synergytech.books.data.Books
import cloud.synergytech.books.data.BooksError
import cloud.synergytech.books.data.CashSummary
import cloud.synergytech.books.data.Company
import cloud.synergytech.books.data.ConfirmLine
import cloud.synergytech.books.data.Expense
import cloud.synergytech.books.data.HttpBooks
import cloud.synergytech.books.data.LedgerMatch
import cloud.synergytech.books.data.NewExpense
import cloud.synergytech.books.data.SampleBooks
import cloud.synergytech.books.data.SignedOut
import cloud.synergytech.books.data.Unreachable
import cloud.synergytech.books.data.User
import cloud.synergytech.books.receipt.AccountGuess
import cloud.synergytech.books.receipt.ReceiptPhoto
import cloud.synergytech.books.receipt.ReceiptPhotos
import cloud.synergytech.books.receipt.ReceiptReader
import kotlinx.coroutines.CancellationException
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.Job
import kotlinx.coroutines.coroutineScope
import kotlinx.coroutines.launch
import kotlinx.coroutines.withContext
import java.io.IOException
import java.math.BigDecimal
import java.math.RoundingMode
import java.time.Instant
import java.time.LocalDate

enum class Stage { STARTING, WELCOME, SIGNING_IN, READY }

enum class Tab { HOME, BANK, APPROVE }

data class BudgetView(val name: String, val draft: Boolean, val period: String?, val planned: BigDecimal, val spent: BigDecimal?, val starts: LocalDate?)

data class ReceiptDraft(
    val photo: ReceiptPhoto? = null,
    val reading: Boolean = false,
    val read: Boolean = false,
    val merchant: String = "",
    val date: LocalDate = LocalDate.now(),
    val dateFound: Boolean = false,
    val amount: String = "",
    val amountUnsure: Boolean = false,
    val accountId: String? = null,
    val accountPicked: Boolean = false,
    val accountFromHistory: Boolean = false,
    val reimbursable: Boolean = true,
    val paidFromId: String? = null,
    val notes: String = "",
    val sending: Boolean = false,
    val tried: Boolean = false,
    val problem: String? = null,
) {
    val value: BigDecimal? get() = amount.replace(",", "").removePrefix("$").trim().toBigDecimalOrNull()
        ?.takeIf { it.signum() > 0 && it.stripTrailingZeros().scale() <= 2 }?.setScale(2, RoundingMode.UNNECESSARY)
    val complete get() = merchant.isNotBlank() && value != null && accountId != null && (reimbursable || paidFromId != null)
}

class AppModel(app: Application) : AndroidViewModel(app) {
    private val vault = (app as BooksApp).vault
    private val prefs = app.getSharedPreferences("settings", Application.MODE_PRIVATE)
    private var books: Books = SampleBooks()
    private var refreshing: Job? = null
    private var waitingReceipt: Uri? = null
    private var afterRenewal: Pair<String, () -> Unit>? = null
    private var freshSession = false

    var stage by mutableStateOf(Stage.STARTING)
        private set
    var sample by mutableStateOf(false)
        private set
    var tab by mutableStateOf(Tab.HOME)
    var user by mutableStateOf<User?>(null)
        private set
    var companies by mutableStateOf<List<Company>>(emptyList())
        private set
    var cash by mutableStateOf<CashSummary?>(null)
        private set
    var budgets by mutableStateOf<List<BudgetView>>(emptyList())
        private set
    var accounts by mutableStateOf<List<Account>>(emptyList())
        private set
    var expenses by mutableStateOf<List<Expense>>(emptyList())
        private set
    var canApprove by mutableStateOf(false)
        private set
    var lines by mutableStateOf<List<BankLine>>(emptyList())
        private set
    var linesTotal by mutableStateOf(0)
        private set
    var matches by mutableStateOf<Map<String, LedgerMatch>?>(null)
        private set
    var bills by mutableStateOf<List<Bill>>(emptyList())
        private set
    var loading by mutableStateOf(false)
        private set
    var loadedOnce by mutableStateOf(false)
        private set
    var problem by mutableStateOf<String?>(null)
        private set
    var notice by mutableStateOf<String?>(null)
    var undoable: List<String> = emptyList()
    var updatingFeed by mutableStateOf(false)
        private set
    val picks = mutableStateMapOf<String, String>()
    val busy = mutableStateMapOf<String, Boolean>()
    var draft by mutableStateOf<ReceiptDraft?>(null)
        private set
    var locked by mutableStateOf(false)
    var lockOn by mutableStateOf(prefs.getBoolean("lock", true))
        private set
    var readerNoticeSeen by mutableStateOf(prefs.getBoolean("readerNotice", false))
        private set

    val company get() = companies.firstOrNull { it.current }
    val toApprove get() = if (canApprove) expenses.filter { it.status == "SUBMITTED" } else emptyList()
    val billsToApprove get() = bills.filter { it.waiting }
    val billsOverdue get() = bills.filter { it.unpaid && it.dueDate.take(10) < LocalDate.now().toString() }
    val myExpenses get() = expenses.filter { it.createdBy == user?.id }
    val sureLines get() = matches?.let { found ->
        lines.filter { it.suggestion?.sure == "high" && it.categoryAccountId != null && it.id !in found && it.id !in picks }
    }.orEmpty()

    init {
        ReceiptPhotos.clear(app)
        when {
            BuildConfig.SERVER.isEmpty() || vault.all().isEmpty() -> stage = Stage.WELCOME
            else -> openReal()
        }
    }

    fun signIn() {
        stage = Stage.SIGNING_IN
    }

    fun cancelSignIn() {
        clear()
        stage = Stage.WELCOME
    }

    fun signedIn(cookies: Map<String, String>) {
        vault.save(cookies)
        freshSession = true
        openReal()
    }

    fun signOut() {
        vault.clear()
        clear()
        stage = Stage.WELCOME
    }

    fun openSample() {
        clear()
        books = SampleBooks()
        sample = true
        stage = Stage.READY
        refresh()
    }

    fun setLock(on: Boolean) {
        lockOn = on
        prefs.edit().putBoolean("lock", on).apply()
    }

    fun readerNoticeRead() {
        readerNoticeSeen = true
        prefs.edit().putBoolean("readerNotice", true).apply()
    }

    private fun openReal() {
        val host = Uri.parse(BuildConfig.SERVER).host.orEmpty()
        sample = false
        books = HttpBooks(BuildConfig.SERVER) { vault.cookieFor(host) }
        stage = Stage.READY
        refresh()
    }

    private fun clear() {
        refreshing?.cancel()
        sample = false
        user = null
        companies = emptyList()
        resetCompany()
        draft = null
        waitingReceipt = null
        afterRenewal = null
        tab = Tab.HOME
    }

    private fun resetCompany() {
        cash = null
        budgets = emptyList()
        accounts = emptyList()
        expenses = emptyList()
        canApprove = false
        lines = emptyList()
        linesTotal = 0
        matches = null
        bills = emptyList()
        picks.clear()
        busy.clear()
        loadedOnce = false
        problem = null
    }

    fun refresh() {
        if (stage != Stage.READY) return
        refreshing?.cancel()
        refreshing = viewModelScope.launch {
            loading = true
            problem = null
            try {
                val me = books.me()
                user = me
                freshSession = false
                coroutineScope {
                    part { companies = books.companies() }
                    part { accounts = books.accounts() }
                    part { books.expenses().let { expenses = it.items; canApprove = it.canApprove } }
                    if (me.handlesMoney) {
                        part { cash = books.cash() }
                        part { bills = books.bills() }
                        part { loadLines() }
                        part { budgets = loadBudgets() }
                    }
                }
                loadedOnce = true
                afterRenewal?.let { (person, retry) -> afterRenewal = null; if (person == me.id) retry() }
                waitingReceipt?.let { waitingReceipt = null; receipt(it) }
            } catch (e: CancellationException) {
                throw e
            } catch (e: Exception) {
                failed(e) { problem = it }
            } finally {
                loading = false
            }
        }
    }

    private fun CoroutineScope.part(work: suspend () -> Unit) = launch {
        try {
            work()
        } catch (e: BooksError) {
            problem = e.message
        }
    }

    private suspend fun loadLines() {
        val page = books.bankLines()
        lines = page.items
        linesTotal = page.total
        picks.keys.retainAll(page.items.map { it.id }.toSet())
        matches = if (page.items.isEmpty()) emptyMap() else books.matches()
    }

    private suspend fun loadBudgets(): List<BudgetView> {
        val today = LocalDate.now().toString()
        val order = listOf("ACTIVE", "APPROVED", "DRAFT")
        val open = books.budgets().filter { it.status in order && it.endDate.take(10) >= today }
        val current = open.filter { it.startDate.take(10) <= today }
        return (current.ifEmpty { open.sortedBy { it.startDate } }).sortedBy { order.indexOf(it.status) }.take(3).map { head ->
            val draft = head.status == "DRAFT"
            if (head.startDate.take(10) > today) {
                BudgetView(head.budgetName, draft, null, head.totals.expense, null, LocalDate.parse(head.startDate.take(10)))
            } else {
                val report = books.variance(head.id)
                val at = report.periods.indexOfFirst { it.start <= today && today <= it.end }
                val series = report.totals.expense
                BudgetView(
                    head.budgetName, draft, report.periods.getOrNull(at)?.label,
                    series.budget.getOrNull(at) ?: BigDecimal.ZERO, series.actual.getOrNull(at) ?: BigDecimal.ZERO, null,
                )
            }
        }
    }

    private fun failed(e: Exception, retry: (() -> Unit)? = null, show: (String) -> Unit) {
        when (e) {
            is SignedOut -> if (freshSession) {
                freshSession = false
                signOut()
                notice = "Books didn't accept that sign-in"
            } else {
                afterRenewal = user?.id?.let { id -> retry?.let { id to it } }
                stage = Stage.SIGNING_IN
            }
            is BooksError, is Unreachable, is IOException -> show(e.message ?: "That didn't work. Try again.")
            else -> show("That didn't work. Try again.")
        }
    }

    private fun act(id: String, done: String?, first: Boolean = true, work: suspend () -> Unit) {
        if (busy[id] == true) return
        busy[id] = true
        viewModelScope.launch {
            try {
                work()
                done?.let { notice = it }
            } catch (e: CancellationException) {
                throw e
            } catch (e: Exception) {
                failed(e, if (first) ({ act(id, done, false, work) }) else null) { notice = it }
            } finally {
                busy.remove(id)
            }
        }
    }

    fun switchCompany(id: String) = act("company", null) {
        books.switchCompany(id)
        resetCompany()
        refresh()
    }

    fun accountFor(line: BankLine) = picks[line.id] ?: line.categoryAccountId

    fun accountsFor(line: BankLine): List<Account> {
        val first = if (line.moneyIn) "REVENUE" else "EXPENSE"
        return accounts.filter { it.usable }.sortedByDescending { it.accountType == first }
    }

    fun addLine(line: BankLine) {
        val account = accountFor(line) ?: return
        act(line.id, "Added to the ledger") {
            books.addLine(line.id, account)
            dropLine(line.id)
            undoable = listOf(line.id)
        }
    }

    fun matchLine(line: BankLine, match: LedgerMatch) = act(line.id, "Matched to ${match.reference ?: match.entryNumber}") {
        books.matchLine(line.id, match.journalId)
        dropLine(line.id)
    }

    fun leaveOut(line: BankLine) = act(line.id, "Left out of the books") {
        books.leaveOutLine(line.id)
        dropLine(line.id)
    }

    fun addSure(chosen: List<BankLine>) = act("sure", null) {
        val result = books.addLines(chosen.mapNotNull { l -> l.categoryAccountId?.let { ConfirmLine(l.id, it) } })
        val skipped = result.skipped.map { it.id }.toSet()
        undoable = chosen.map { it.id } - skipped
        notice = if (skipped.isEmpty()) "Added ${result.added} to the ledger"
        else "Added ${result.added}. ${result.skipped.size} stayed in review: ${result.skipped.first().reason}"
        loadLines()
        cash = books.cash()
    }

    fun undo(ids: List<String>) = act("undo", null) {
        val result = books.undoLines(ids)
        notice = result.skipped.firstOrNull()?.let { "Not undone: ${it.reason}" }
            ?: if (result.undone == 1) "Back in review" else "${result.undone} are back in review"
        loadLines()
    }

    private fun dropLine(id: String) {
        lines = lines.filterNot { it.id == id }
        linesTotal = (linesTotal - 1).coerceAtLeast(0)
        picks.remove(id)
    }

    fun updateFeed() {
        if (updatingFeed) return
        updatingFeed = true
        viewModelScope.launch {
            try {
                val update = books.updateFeed()
                loadLines()
                cash = books.cash()
                notice = when {
                    update.failed > 0 -> "Some accounts couldn't be checked. ${update.imported} new lines came in."
                    update.imported == 0 -> "No new bank lines"
                    else -> "${update.imported} new bank ${if (update.imported == 1) "line" else "lines"}"
                }
            } catch (e: CancellationException) {
                throw e
            } catch (e: Exception) {
                failed(e) { notice = it }
            } finally {
                updatingFeed = false
            }
        }
    }

    fun approve(expense: Expense) = act(expense.id, "Approved and posted") {
        books.approveExpense(expense.id)
        reloadExpenses()
    }

    fun reject(expense: Expense, reason: String) = act(expense.id, "Sent back") {
        books.rejectExpense(expense.id, reason)
        reloadExpenses()
    }

    fun approve(bill: Bill) = act(bill.id, "Approved and posted") {
        books.approveBill(bill.id)
        bills = books.bills()
    }

    suspend fun billDetail(id: String): Bill? = quietly { books.bill(id) }

    suspend fun receiptImage(expense: Expense): Bitmap? {
        if (expense.receipt?.mimeType?.startsWith("image/") != true) return null
        val bytes = quietly { books.receipt(expense.id) } ?: return null
        return withContext(Dispatchers.Default) { BitmapFactory.decodeByteArray(bytes, 0, bytes.size) }
    }

    private suspend fun <T> quietly(work: suspend () -> T): T? = try {
        work()
    } catch (e: CancellationException) {
        throw e
    } catch (e: Exception) {
        failed(e) { notice = it }
        null
    }

    private suspend fun reloadExpenses() {
        books.expenses().let { expenses = it.items; canApprove = it.canApprove }
    }

    fun receipt(uri: Uri) {
        if (stage != Stage.READY || !loadedOnce) {
            waitingReceipt = uri
            return
        }
        val last = myExpenses.maxByOrNull { it.createdAt }
        val money = accounts.filter { it.holdsMoney }
        val paidFrom = last?.paidFromAccountId?.takeIf { id -> money.any { it.id == id } }
        val fresh = ReceiptDraft(
            reading = true,
            reimbursable = last?.reimbursable ?: (user?.handlesMoney != true || money.isEmpty()),
            paidFromId = paidFrom ?: (money.firstOrNull { it.isBankAccount == true } ?: money.firstOrNull())?.id,
        )
        draft = fresh
        viewModelScope.launch {
            val photo = try {
                ReceiptPhotos.load(getApplication(), uri)
            } catch (e: IOException) {
                draft = null
                notice = e.message ?: "That photo can't be opened"
                return@launch
            }
            draft = draft?.copy(photo = photo)
            val read = ReceiptReader.read(photo.preview)
            draft = draft?.let { d ->
                val filled = d.copy(
                    reading = false,
                    read = !read.foundNothing,
                    merchant = d.merchant.ifBlank { read.merchant.orEmpty() },
                    date = read.date ?: d.date,
                    dateFound = read.date != null,
                    amount = d.amount.ifBlank { read.total?.toPlainString().orEmpty() },
                    amountUnsure = d.amount.isBlank() && read.total != null && !read.totalLabelled,
                )
                guessed(filled)
            }
            ReceiptPhotos.clear(getApplication())
        }
    }

    fun typedExpense() {
        val money = accounts.filter { it.holdsMoney }
        draft = ReceiptDraft(reimbursable = money.isEmpty() || user?.handlesMoney != true, paidFromId = money.firstOrNull()?.id, dateFound = true)
    }

    fun edit(change: (ReceiptDraft) -> ReceiptDraft) {
        val before = draft ?: return
        val after = change(before).copy(problem = null)
        draft = if (after.merchant != before.merchant) guessed(after) else after
    }

    private fun guessed(d: ReceiptDraft): ReceiptDraft {
        if (d.accountPicked) return d
        val guess = AccountGuess.guess(d.merchant, expenses, accounts)
        return d.copy(accountId = guess?.accountId, accountFromHistory = guess?.fromHistory == true)
    }

    fun dropDraft() {
        draft = null
    }

    fun sendDraft(approveToo: Boolean) = sendDraft(approveToo, true)

    private fun sendDraft(approveToo: Boolean, first: Boolean) {
        val d = draft?.takeIf { it.complete && !it.sending } ?: return
        draft = d.copy(sending = true, problem = null)
        viewModelScope.launch {
            try {
                val saved = (if (d.tried) alreadySaved(d) else null) ?: books.addExpense(
                    NewExpense(
                        expenseDate = d.date.toString(),
                        amount = d.value!!,
                        merchant = d.merchant.trim(),
                        accountId = d.accountId!!,
                        reimbursable = d.reimbursable,
                        paidFromAccountId = if (d.reimbursable) null else d.paidFromId,
                        notes = d.notes.trim().ifBlank { null },
                        receipt = d.photo?.upload,
                    ),
                )
                draft = null
                notice = if (approveToo && canApprove) {
                    try {
                        books.approveExpense(saved.id)
                        "Saved, approved and posted"
                    } catch (e: BooksError) {
                        "Saved, but not approved: ${e.message}"
                    }
                } else "Saved. It's waiting for approval."
                reloadExpenses()
            } catch (e: CancellationException) {
                throw e
            } catch (e: Exception) {
                draft = draft?.copy(sending = false, tried = true)
                failed(e, if (first) ({ sendDraft(approveToo, false) }) else null) { message -> if (draft != null) draft = draft?.copy(problem = message) else notice = message }
            }
        }
    }

    private suspend fun alreadySaved(d: ReceiptDraft): Expense? {
        val since = Instant.now().minusSeconds(3600)
        return books.expenses().items.firstOrNull {
            it.createdBy == user?.id && it.status == "SUBMITTED" && it.day == d.date.toString() &&
                it.amount.compareTo(d.value) == 0 && it.where == d.merchant.trim() &&
                runCatching { Instant.parse(it.createdAt) > since }.getOrDefault(false)
        }
    }
}
