package cloud.synergytech.books

import cloud.synergytech.books.data.Account
import cloud.synergytech.books.data.Expense
import cloud.synergytech.books.receipt.AccountGuess
import cloud.synergytech.books.receipt.Guess
import org.junit.Assert.assertEquals
import org.junit.Assert.assertNull
import org.junit.Test

class AccountGuessTest {
    private val accounts = listOf(
        Account("travel", "6800", "Travel and Entertainment", "EXPENSE"),
        Account("office", "6400", "Office Supplies", "EXPENSE"),
        Account("closed", "6950", "Fuel", "EXPENSE", isActive = false),
        Account("bank", "1010", "Checking Account", "ASSET"),
    )

    private fun spent(where: String, account: String, at: String, status: String = "APPROVED") =
        Expense("e$at", "EXP", "2026-12-01", merchant = where, amount = 1.toBigDecimal(), status = status, accountId = account, createdAt = at)

    @Test
    fun historyWinsAndTheLatestChoiceCounts() {
        val history = listOf(spent("Harbor Market", "travel", "1"), spent("HARBOR MARKET #12", "office", "2"), spent("Harbor Market", "travel", "3", "REJECTED"))
        assertEquals(Guess("office", true), AccountGuess.guess("Harbor Market", history, accounts))
    }

    @Test
    fun knownMerchantsFallBackToAFittingAccount() {
        assertEquals(Guess("travel", false), AccountGuess.guess("Shell", emptyList(), accounts))
        assertEquals(Guess("office", false), AccountGuess.guess("Staples", emptyList(), accounts))
    }

    @Test
    fun noGuessForUnknownMerchantsOrMoneyAccounts() {
        assertNull(AccountGuess.guess("Zebra Holdings", emptyList(), accounts))
        assertNull(AccountGuess.guess("Harbor", listOf(spent("Harbor", "bank", "1")), accounts))
        assertNull(AccountGuess.guess("123", emptyList(), accounts))
    }
}
