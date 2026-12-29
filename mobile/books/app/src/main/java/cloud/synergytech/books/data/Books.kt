package cloud.synergytech.books.data

class SignedOut : Exception("Your sign-in ended")

class BooksError(message: String, val status: Int = 0) : Exception(message)

class Unreachable(cause: Throwable) : Exception("Can't reach Books. Check your connection and try again.", cause)

interface Books {
    suspend fun me(): User
    suspend fun companies(): List<Company>
    suspend fun switchCompany(id: String)
    suspend fun cash(): CashSummary
    suspend fun accounts(): List<Account>
    suspend fun expenses(): ExpenseList
    suspend fun addExpense(expense: NewExpense): Expense
    suspend fun approveExpense(id: String)
    suspend fun rejectExpense(id: String, reason: String)
    suspend fun receipt(id: String): ByteArray
    suspend fun bankLines(): Page<BankLine>
    suspend fun matches(): Map<String, LedgerMatch>
    suspend fun addLine(id: String, accountId: String)
    suspend fun addLines(lines: List<ConfirmLine>): ConfirmResult
    suspend fun undoLines(ids: List<String>): UndoResult
    suspend fun matchLine(id: String, journalId: String)
    suspend fun leaveOutLine(id: String)
    suspend fun updateFeed(): FeedUpdate
    suspend fun bills(): List<Bill>
    suspend fun bill(id: String): Bill
    suspend fun approveBill(id: String)
    suspend fun budgets(): List<BudgetHead>
    suspend fun variance(budgetId: String): Variance
}
