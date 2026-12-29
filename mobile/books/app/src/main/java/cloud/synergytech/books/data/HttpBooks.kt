package cloud.synergytech.books.data

import kotlinx.coroutines.CancellationException
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.withContext
import kotlinx.serialization.Serializable
import kotlinx.serialization.json.Json
import kotlinx.serialization.json.JsonArray
import kotlinx.serialization.json.JsonObject
import kotlinx.serialization.json.JsonPrimitive
import java.io.IOException
import java.net.HttpURLConnection
import java.net.URL
import java.net.URLEncoder

@Serializable
private data class CategorizeBody(val accountId: String)

@Serializable
private data class MatchBody(val journalEntryId: String)

@Serializable
private data class RejectBody(val reason: String)

@Serializable
private data class SuggestBody(val useAi: Boolean)

class HttpBooks(private val server: String, private val cookie: () -> String?) : Books {
    private val json = Json { ignoreUnknownKeys = true; explicitNulls = false; coerceInputValues = true }

    @Volatile
    private var organization: String? = null

    override suspend fun me(): User = get<Me>("/auth/me").user.also { organization = it.organizationId }

    override suspend fun companies(): List<Company> = get("/companies")

    override suspend fun switchCompany(id: String) {
        call("POST", "/companies/${part(id)}/switch", "{}")
        organization = null
    }

    override suspend fun cash(): CashSummary = get("${org()}/bank-accounts/summary")

    override suspend fun accounts(): List<Account> = get("${org()}/accounts")

    override suspend fun expenses(): ExpenseList = get("${org()}/expenses")

    override suspend fun addExpense(expense: NewExpense): Expense =
        json.decodeFromString(text("POST", "${org()}/expenses", json.encodeToString(expense)))

    override suspend fun approveExpense(id: String) {
        call("PUT", "${org()}/expenses/${part(id)}/approve", "{}")
    }

    override suspend fun rejectExpense(id: String, reason: String) {
        call("PUT", "${org()}/expenses/${part(id)}/reject", json.encodeToString(RejectBody(reason)))
    }

    override suspend fun receipt(id: String): ByteArray = call("GET", "${org()}/expenses/${part(id)}/receipt")

    override suspend fun bankLines(): Page<BankLine> = get("${org()}/bank-transactions?status=UNMATCHED&take=200")

    override suspend fun matches(): Map<String, LedgerMatch> = get("${org()}/bank-transactions/match-suggestions")

    override suspend fun addLine(id: String, accountId: String) {
        call("POST", "${org()}/bank-transactions/${part(id)}/categorize", json.encodeToString(CategorizeBody(accountId)))
    }

    override suspend fun addLines(lines: List<ConfirmLine>): ConfirmResult =
        json.decodeFromString(text("POST", "${org()}/bank-transactions/confirm", json.encodeToString(ConfirmLines(lines))))

    override suspend fun undoLines(ids: List<String>): UndoResult =
        json.decodeFromString(text("POST", "${org()}/bank-transactions/undo", json.encodeToString(UndoBody(ids))))

    override suspend fun matchLine(id: String, journalId: String) {
        call("POST", "${org()}/bank-transactions/${part(id)}/match", json.encodeToString(MatchBody(journalId)))
    }

    override suspend fun leaveOutLine(id: String) {
        call("POST", "${org()}/bank-transactions/${part(id)}/exclude", "{}")
    }

    override suspend fun updateFeed(): FeedUpdate {
        val linked = get<List<BankAccount>>("${org()}/bank-accounts").filter { it.plaidItemId != null }
        var imported = 0
        var failed = 0
        for (account in linked) {
            try {
                imported += json.decodeFromString<SyncResult>(
                    text("POST", "${org()}/bank-link/${part(account.id)}/sync", "{}"),
                ).transactionsImported
            } catch (e: BooksError) {
                failed++
            }
        }
        val suggested = json.decodeFromString<SuggestResult>(
            text("POST", "${org()}/bank-transactions/auto-categorize", json.encodeToString(SuggestBody(true))),
        )
        return FeedUpdate(imported, suggested.categorized + suggested.aiCategorized, failed)
    }

    override suspend fun bills(): List<Bill> = get<Page<Bill>>("${org()}/bills?take=1000").items

    override suspend fun bill(id: String): Bill = get("${org()}/bills/${part(id)}")

    override suspend fun approveBill(id: String) {
        call("POST", "${org()}/bills/${part(id)}/approve", "{}")
    }

    override suspend fun budgets(): List<BudgetHead> = get("${org()}/budgets")

    override suspend fun variance(budgetId: String): Variance = get("${org()}/budgets/${part(budgetId)}/variance")

    private suspend fun org() = "/organizations/${part(organization ?: me().organizationId)}"

    private fun part(value: String) = URLEncoder.encode(value, "UTF-8").replace("+", "%20")

    private suspend inline fun <reified T> get(path: String): T = try {
        json.decodeFromString(text("GET", path))
    } catch (e: IllegalArgumentException) {
        throw BooksError("Books sent something this app doesn't understand. An update may be needed.")
    }

    private suspend fun text(method: String, path: String, body: String? = null) = call(method, path, body).decodeToString()

    private suspend fun call(method: String, path: String, body: String? = null): ByteArray = withContext(Dispatchers.IO) {
        val connection = URL("$server/api$path").openConnection() as HttpURLConnection
        try {
            connection.requestMethod = method
            connection.instanceFollowRedirects = false
            connection.connectTimeout = 15_000
            connection.readTimeout = 60_000
            connection.useCaches = false
            connection.setRequestProperty("Accept", "application/json")
            cookie()?.let { connection.setRequestProperty("Cookie", it) }
            if (body != null) {
                val bytes = body.encodeToByteArray()
                connection.doOutput = true
                connection.setRequestProperty("Content-Type", "application/json")
                connection.setFixedLengthStreamingMode(bytes.size)
                connection.outputStream.use { it.write(bytes) }
            }
            val status = connection.responseCode
            when {
                status == 401 || status in 300..399 -> throw SignedOut()
                status in 200..299 -> connection.inputStream.use { it.readBytes() }
                else -> throw BooksError(problem(status, connection.errorStream?.use { it.readBytes() }), status)
            }
        } catch (e: CancellationException) {
            throw e
        } catch (e: IOException) {
            throw Unreachable(e)
        } finally {
            connection.disconnect()
        }
    }

    private fun problem(status: Int, body: ByteArray?): String {
        val message = runCatching { (json.parseToJsonElement(body!!.decodeToString()) as JsonObject)["message"] }.getOrNull()
        val text = when (message) {
            is JsonPrimitive -> message.content
            is JsonArray -> message.joinToString(", ") { (it as? JsonPrimitive)?.content.orEmpty() }
            else -> ""
        }
        return text.ifBlank { if (status >= 500) "Books had a problem. Try again in a minute." else "Books refused that ($status)." }
    }
}
