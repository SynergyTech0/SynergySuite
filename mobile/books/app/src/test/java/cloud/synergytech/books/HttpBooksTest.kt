package cloud.synergytech.books

import cloud.synergytech.books.data.BooksError
import cloud.synergytech.books.data.ConfirmLine
import cloud.synergytech.books.data.HttpBooks
import cloud.synergytech.books.data.NewExpense
import cloud.synergytech.books.data.SignedOut
import cloud.synergytech.books.data.Unreachable
import com.sun.net.httpserver.HttpServer
import kotlinx.coroutines.runBlocking
import org.junit.After
import org.junit.Assert.assertEquals
import org.junit.Assert.assertThrows
import org.junit.Assert.assertTrue
import org.junit.Test
import java.math.BigDecimal
import java.net.InetSocketAddress

class HttpBooksTest {
    private data class Seen(val method: String, val path: String, val cookie: String?, val body: String)

    private val seen = mutableListOf<Seen>()
    private val answers = mutableMapOf(
        "/api/auth/me" to (200 to """{"user":{"id":"u1","email":"a@example.com","role":"ADMIN","organizationId":"org 1"},"suiteDomain":null}"""),
    )
    private val server = HttpServer.create(InetSocketAddress("127.0.0.1", 0), 0).apply {
        createContext("/") { exchange ->
            seen += Seen(exchange.requestMethod, exchange.requestURI.toString(), exchange.requestHeaders.getFirst("Cookie"), exchange.requestBody.readBytes().decodeToString())
            val (status, body) = answers[exchange.requestURI.rawPath] ?: (404 to """{"message":"Not found"}""")
            if (status == 302) exchange.responseHeaders.add("Location", "https://sso.example.com/oauth2/start")
            val bytes = body.encodeToByteArray()
            exchange.sendResponseHeaders(status, if (bytes.isEmpty()) -1 else bytes.size.toLong())
            exchange.responseBody.use { if (bytes.isNotEmpty()) it.write(bytes) }
        }
        start()
    }
    private val books = HttpBooks("http://127.0.0.1:${server.address.port}") { "session=abc" }

    @After
    fun stop() = server.stop(0)

    @Test
    fun sendsTheSessionAndWorksInThePersonsCompany() = runBlocking {
        answers["/api/organizations/org%201/bank-accounts/summary"] =
            200 to """{"totalCash":1500.5,"totalCreditCardDebt":0,"accounts":[{"id":"b","name":"Checking","type":"CHECKING","balance":"1500.5000","lastSynced":null}]}"""
        val cash = books.cash()
        assertEquals(BigDecimal("1500.5"), cash.totalCash)
        assertEquals(BigDecimal("1500.5000"), cash.accounts.single().balance)
        assertTrue(seen.all { it.cookie == "session=abc" })
    }

    @Test
    fun aRedirectToSignInMeansSignedOut() {
        answers["/api/auth/me"] = 302 to ""
        assertThrows(SignedOut::class.java) { runBlocking { books.me() } }
        assertEquals(1, seen.size)
    }

    @Test
    fun problemsAreShownInBooksOwnWords() {
        answers["/api/organizations/org%201/expenses/e1/approve"] = 400 to """{"message":["Pick an account","And a date"],"statusCode":400}"""
        val e = assertThrows(BooksError::class.java) { runBlocking { books.approveExpense("e1") } }
        assertEquals("Pick an account, And a date", e.message)
        assertEquals(400, e.status)
    }

    @Test
    fun moneyIsSentAsAnExactNumber() = runBlocking {
        answers["/api/organizations/org%201/expenses"] =
            201 to """{"id":"e1","expenseNumber":"EXP-1","expenseDate":"2026-12-29T00:00:00.000Z","amount":"19.99","status":"SUBMITTED"}"""
        books.addExpense(NewExpense("2026-12-29", BigDecimal("19.99"), "Shop", "a1", true))
        assertEquals("""{"expenseDate":"2026-12-29","amount":19.99,"merchant":"Shop","accountId":"a1","reimbursable":true}""", seen.last().body)
    }

    @Test
    fun linesAreConfirmedTogether() = runBlocking {
        answers["/api/organizations/org%201/bank-transactions/confirm"] = 201 to """{"added":1,"skipped":[{"id":"2","reason":"No longer in review"}]}"""
        val result = books.addLines(listOf(ConfirmLine("1", "a"), ConfirmLine("2", "a")))
        assertEquals(1, result.added)
        assertEquals("""{"lines":[{"id":"1","accountId":"a"},{"id":"2","accountId":"a"}]}""", seen.last().body)
    }

    @Test
    fun addedLinesCanBeTakenBack() = runBlocking {
        answers["/api/organizations/org%201/bank-transactions/undo"] = 201 to """{"undone":1,"skipped":[{"id":"2","reason":"It is not in the ledger"}]}"""
        val result = books.undoLines(listOf("1", "2"))
        assertEquals(1, result.undone)
        assertEquals("It is not in the ledger", result.skipped.single().reason)
        assertEquals("""{"ids":["1","2"]}""", seen.last().body)
    }

    @Test
    fun noConnectionIsSaidPlainly() {
        server.stop(0)
        assertThrows(Unreachable::class.java) { runBlocking { books.me() } }
    }
}
