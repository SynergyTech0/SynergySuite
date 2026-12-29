package cloud.synergytech.books.data

import kotlinx.coroutines.delay
import java.math.BigDecimal
import java.time.Instant
import java.time.LocalDate

class SampleBooks : Books {
    private val today = LocalDate.now()
    private var serial = 40

    private fun ago(days: Long) = "${today.minusDays(days)}T00:00:00.000Z"

    private val chart = listOf(
        Account("a1010", "1010", "Checking Account", "ASSET", isBankAccount = true),
        Account("a2110", "2110", "Company Credit Card", "LIABILITY"),
        Account("a4020", "4020", "Service Revenue", "REVENUE"),
        Account("a6300", "6300", "Utilities", "EXPENSE"),
        Account("a6400", "6400", "Office Supplies", "EXPENSE"),
        Account("a6600", "6600", "Professional Fees", "EXPENSE"),
        Account("a6700", "6700", "Advertising and Marketing", "EXPENSE"),
        Account("a6800", "6800", "Travel and Entertainment", "EXPENSE"),
        Account("a6950", "6950", "Software and Hosting", "EXPENSE"),
        Account("a7200", "7200", "Bank Fees", "EXPENSE"),
    )

    private fun account(id: String) = chart.first { it.id == id }.let { AccountRef(it.id, it.name) }

    private fun spent(n: Int, days: Long, where: String, amount: String, account: String, status: String, by: String, reimbursable: Boolean = false) = Expense(
        id = "x$n",
        expenseNumber = "EXP-%d-%05d".format(today.year, n),
        expenseDate = ago(days),
        merchant = where,
        amount = BigDecimal(amount),
        status = status,
        accountId = account,
        account = account(account),
        paidFromAccountId = if (reimbursable) null else "a2110",
        reimbursable = reimbursable,
        submittedBy = by,
        createdBy = if (by == "you@example.com") "me" else "other",
        createdAt = Instant.now().minusSeconds(days * 86_400).toString(),
    )

    private var expenses = listOf(
        spent(39, 1, "Harbor Market", "48.12", "a6400", "SUBMITTED", "sam@example.com", reimbursable = true),
        spent(38, 2, "Coastal Air", "312.40", "a6800", "SUBMITTED", "riley@example.com"),
        spent(37, 5, "Blue Heron Grill", "64.80", "a6800", "APPROVED", "you@example.com"),
        spent(36, 9, "Cloud Harbor Hosting", "120.00", "a6950", "APPROVED", "you@example.com"),
    )

    private fun line(id: String, days: Long, text: String, amount: String, into: Boolean, account: String?, by: String, sure: String, why: String? = null) = BankLine(
        id, ago(days), text, BigDecimal(amount), if (into) "CREDIT" else "DEBIT", categoryAccountId = account,
        metadata = LineMetadata(Suggestion(by, sure, why)),
    )

    private var lines = listOf(
        line("l1", 1, "CLOUD HARBOR HOSTING", "120.00", false, "a6950", "you", "high"),
        line("l2", 1, "OFFICE LOFT SUPPLY", "86.35", false, "a6400", "vendor", "high"),
        line("l3", 2, "BLUE HERON GRILL", "64.80", false, "a6800", "ai", "medium"),
        line("l4", 3, "BRIGHTSIDE PRINT AND SIGN", "240.00", false, "a6700", "ai", "low"),
        line("l5", 4, "PAYMENT TO J DOE", "150.00", false, null, "none", "low", "person"),
        line("l6", 5, "DEPOSIT ACME CORP", "2400.00", true, "a4020", "you", "medium"),
    )

    private val allLines = lines

    private var bills = listOf(
        Bill("b1", "BILL-1007", ago(6), "${today.plusDays(9)}T00:00:00.000Z", "PENDING_APPROVAL", BigDecimal("850.00"), BigDecimal("850.00"), BillVendor("Tideline Accounting"), listOf(BillLine("Monthly bookkeeping review", BigDecimal("850.00"), "a6600"))),
        Bill("b2", "BILL-1005", ago(40), ago(8), "APPROVED", BigDecimal("210.00"), BigDecimal("210.00"), BillVendor("Port City Power"), listOf(BillLine("Electric service", BigDecimal("210.00"), "a6300"))),
    )

    override suspend fun me() = User("me", "you@example.com", "Sample", "Person", "ADMIN", "sample")
    override suspend fun companies() = listOf(Company("sample", "Sample Company", current = true))
    override suspend fun switchCompany(id: String) = Unit
    override suspend fun cash() = CashSummary(
        BigDecimal("18425.60"), BigDecimal("642.18"),
        listOf(CashAccount("c1", "Operating Checking", "CHECKING", BigDecimal("18425.60"), Instant.now().minusSeconds(3600).toString()), CashAccount("c2", "Company Card", "CREDIT_CARD", BigDecimal("642.18"))),
    )

    override suspend fun accounts() = chart
    override suspend fun expenses() = ExpenseList(expenses, canApprove = true)

    override suspend fun addExpense(expense: NewExpense): Expense {
        delay(400)
        val added = spent(serial++, 0, expense.merchant, expense.amount.toPlainString(), expense.accountId, "SUBMITTED", "you@example.com", expense.reimbursable)
            .copy(expenseDate = "${expense.expenseDate}T00:00:00.000Z", notes = expense.notes, createdAt = Instant.now().toString())
        expenses = listOf(added) + expenses
        return added
    }

    override suspend fun approveExpense(id: String) = decide(id, "APPROVED", null)
    override suspend fun rejectExpense(id: String, reason: String) = decide(id, "REJECTED", reason)

    private fun decide(id: String, status: String, note: String?) {
        expenses = expenses.map { if (it.id == id) it.copy(status = status, decisionNote = note) else it }
    }

    override suspend fun receipt(id: String): ByteArray = throw BooksError("Sample expenses have no receipt", 404)
    override suspend fun bankLines() = Page(lines, lines.size)
    override suspend fun matches() = if (lines.any { it.id == "l3" }) mapOf("l3" to LedgerMatch("j1", "JE-0031", expenses.last { it.where == "Blue Heron Grill" }.expenseNumber)) else emptyMap()
    override suspend fun addLine(id: String, accountId: String) = drop(listOf(id))
    override suspend fun addLines(lines: List<ConfirmLine>) = ConfirmResult(lines.size).also { drop(lines.map { it.id }) }
    override suspend fun undoLines(ids: List<String>): UndoResult {
        lines = allLines.filter { it.id in ids || it in lines }
        return UndoResult(ids.size)
    }

    override suspend fun matchLine(id: String, journalId: String) = drop(listOf(id))
    override suspend fun leaveOutLine(id: String) = drop(listOf(id))

    private fun drop(ids: List<String>) {
        lines = lines.filterNot { it.id in ids }
    }

    override suspend fun updateFeed() = FeedUpdate(0, 0, 0)
    override suspend fun bills() = bills
    override suspend fun bill(id: String) = bills.first { it.id == id }
    override suspend fun approveBill(id: String) {
        bills = bills.map { if (it.id == id) it.copy(status = "APPROVED") else it }
    }

    override suspend fun budgets() = listOf(BudgetHead("g1", "Operating budget", today.year, "${today.year}-01-01", "${today.year}-12-31", "ACTIVE", BudgetTotals(BigDecimal("42000"))))
    override suspend fun variance(budgetId: String): Variance {
        val periods = (1..12).map { m ->
            val start = LocalDate.of(today.year, m, 1)
            BudgetPeriod(m - 1, start.month.name.take(3), start.toString(), start.plusMonths(1).minusDays(1).toString())
        }
        return Variance(periods, VarianceTotals(BudgetSeries(List(12) { BigDecimal("3500") }, List(12) { if (it < today.monthValue) BigDecimal("2140.55") else BigDecimal.ZERO })))
    }
}
