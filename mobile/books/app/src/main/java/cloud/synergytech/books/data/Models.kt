package cloud.synergytech.books.data

import kotlinx.serialization.KSerializer
import kotlinx.serialization.Serializable
import kotlinx.serialization.descriptors.PrimitiveKind
import kotlinx.serialization.descriptors.PrimitiveSerialDescriptor
import kotlinx.serialization.encoding.Decoder
import kotlinx.serialization.encoding.Encoder
import kotlinx.serialization.json.JsonDecoder
import kotlinx.serialization.json.JsonEncoder
import kotlinx.serialization.json.JsonPrimitive
import kotlinx.serialization.json.JsonUnquotedLiteral
import java.math.BigDecimal

object MoneySerializer : KSerializer<BigDecimal> {
    override val descriptor = PrimitiveSerialDescriptor("Money", PrimitiveKind.STRING)

    override fun deserialize(decoder: Decoder): BigDecimal =
        ((decoder as JsonDecoder).decodeJsonElement() as JsonPrimitive).content.toBigDecimalOrNull() ?: BigDecimal.ZERO

    @OptIn(kotlinx.serialization.ExperimentalSerializationApi::class)
    override fun serialize(encoder: Encoder, value: BigDecimal) =
        (encoder as JsonEncoder).encodeJsonElement(JsonUnquotedLiteral(value.toPlainString()))
}

typealias Money = @Serializable(with = MoneySerializer::class) BigDecimal

@Serializable
data class Me(val user: User)

@Serializable
data class User(
    val id: String,
    val email: String,
    val firstName: String = "",
    val lastName: String = "",
    val role: String,
    val organizationId: String,
) {
    val handlesMoney get() = role in setOf("ADMIN", "MANAGER", "ACCOUNTANT", "CPA")
}

@Serializable
data class Company(val id: String, val name: String, val currency: String = "USD", val role: String = "", val current: Boolean = false)

@Serializable
data class Page<T>(val items: List<T>, val total: Int)

@Serializable
data class CashSummary(
    val totalCash: Money = BigDecimal.ZERO,
    val totalCreditCardDebt: Money = BigDecimal.ZERO,
    val accounts: List<CashAccount> = emptyList(),
)

@Serializable
data class CashAccount(
    val id: String,
    val name: String,
    val type: String? = null,
    val balance: Money = BigDecimal.ZERO,
    val lastSynced: String? = null,
)

@Serializable
data class BankAccount(val id: String, val plaidItemId: String? = null)

@Serializable
data class Account(
    val id: String,
    val accountNumber: String = "",
    val name: String,
    val accountType: String,
    val accountSubtype: String? = null,
    val isActive: Boolean? = true,
    val isBankAccount: Boolean? = false,
) {
    private val on get() = isActive != false
    val takesSpending get() = on && (accountType == "EXPENSE" || accountSubtype == "FIXED_ASSET" || name == "Prepaid Expenses")
    val holdsMoney
        get() = on && (
            isBankAccount == true ||
                (accountType == "ASSET" && Regex("cash|checking|savings|bank|undeposited", RegexOption.IGNORE_CASE).containsMatchIn(name)) ||
                (accountType == "LIABILITY" && Regex("card|line of credit", RegexOption.IGNORE_CASE).containsMatchIn(name))
            )
    val usable get() = on
}

@Serializable
data class AccountRef(val id: String, val name: String)

@Serializable
data class ReceiptInfo(val fileName: String, val mimeType: String, val fileSize: Int = 0)

@Serializable
data class Expense(
    val id: String,
    val expenseNumber: String,
    val expenseDate: String,
    val merchant: String? = null,
    val description: String = "",
    val amount: Money,
    val status: String,
    val notes: String? = null,
    val accountId: String? = null,
    val account: AccountRef? = null,
    val paidFromAccountId: String? = null,
    val reimbursable: Boolean = false,
    val submittedBy: String? = null,
    val decisionNote: String? = null,
    val reimbursedAt: String? = null,
    val createdBy: String = "",
    val createdAt: String = "",
    val receipt: ReceiptInfo? = null,
) {
    val where get() = merchant ?: description
    val day get() = expenseDate.take(10)
}

@Serializable
data class ExpenseList(val items: List<Expense>, val canApprove: Boolean = false)

@Serializable
data class ReceiptUpload(val fileName: String, val mimeType: String, val base64: String)

@Serializable
data class NewExpense(
    val expenseDate: String,
    val amount: Money,
    val merchant: String,
    val accountId: String,
    val reimbursable: Boolean,
    val paidFromAccountId: String? = null,
    val notes: String? = null,
    val receipt: ReceiptUpload? = null,
)

@Serializable
data class Suggestion(val by: String = "none", val sure: String = "low", val why: String? = null)

@Serializable
data class LineMetadata(val suggestion: Suggestion? = null)

@Serializable
data class BankLine(
    val id: String,
    val transactionDate: String,
    val description: String? = null,
    val amount: Money,
    val transactionType: String,
    val status: String = "UNMATCHED",
    val categoryAccountId: String? = null,
    val metadata: LineMetadata? = null,
) {
    val moneyIn get() = transactionType == "CREDIT"
    val suggestion get() = metadata?.suggestion
    val day get() = transactionDate.take(10)
}

@Serializable
data class LedgerMatch(val journalId: String, val entryNumber: String = "", val reference: String? = null)

@Serializable
data class ConfirmLine(val id: String, val accountId: String)

@Serializable
data class ConfirmLines(val lines: List<ConfirmLine>)

@Serializable
data class SkippedLine(val id: String, val reason: String)

@Serializable
data class ConfirmResult(val added: Int, val skipped: List<SkippedLine> = emptyList())

@Serializable
data class UndoBody(val ids: List<String>)

@Serializable
data class UndoResult(val undone: Int, val skipped: List<SkippedLine> = emptyList())

@Serializable
data class SyncResult(val transactionsImported: Int = 0)

@Serializable
data class SuggestResult(val categorized: Int = 0, val aiCategorized: Int = 0)

data class FeedUpdate(val imported: Int, val suggested: Int, val failed: Int)

@Serializable
data class BillVendor(val name: String)

@Serializable
data class BillLine(val description: String = "", val amount: Money = BigDecimal.ZERO, val accountId: String? = null)

@Serializable
data class Bill(
    val id: String,
    val billNumber: String,
    val billDate: String,
    val dueDate: String,
    val status: String,
    val totalAmount: Money,
    val amountDue: Money = BigDecimal.ZERO,
    val vendor: BillVendor? = null,
    val lines: List<BillLine> = emptyList(),
) {
    val waiting get() = status == "DRAFT" || status == "PENDING_APPROVAL"
    val unpaid get() = status in setOf("APPROVED", "PARTIAL", "OVERDUE") && amountDue.signum() > 0
}

@Serializable
data class BudgetHead(
    val id: String,
    val budgetName: String,
    val fiscalYear: Int,
    val startDate: String,
    val endDate: String,
    val status: String,
    val totals: BudgetTotals = BudgetTotals(),
)

@Serializable
data class BudgetTotals(val expense: Money = BigDecimal.ZERO)

@Serializable
data class BudgetPeriod(val index: Int, val label: String, val start: String, val end: String)

@Serializable
data class BudgetSeries(val budget: List<Money> = emptyList(), val actual: List<Money> = emptyList())

@Serializable
data class VarianceTotals(val expense: BudgetSeries = BudgetSeries())

@Serializable
data class Variance(val periods: List<BudgetPeriod> = emptyList(), val totals: VarianceTotals = VarianceTotals())
