package cloud.synergytech.books

import cloud.synergytech.books.receipt.Piece
import cloud.synergytech.books.receipt.ReceiptParser
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Test
import java.math.BigDecimal
import java.time.LocalDate

class ReceiptParserTest {
    private val today = LocalDate.of(2026, 12, 29)
    private fun read(vararg rows: String) = ReceiptParser.read(rows.toList(), today)

    @Test
    fun groceryReceipt() {
        val r = read(
            "HARBOR MARKET #0412", "12 Example St", "Wilmington, NC 28401", "(910) 555-0100",
            "12/27/2026 14:22", "PAPER TOWELS 8.99", "COFFEE 12.49", "SUBTOTAL 21.48", "TAX 1.50",
            "TOTAL $22.98", "CASH 40.00", "CHANGE 17.02", "TOTAL SAVINGS 3.00",
        )
        assertEquals("Harbor Market", r.merchant)
        assertEquals(LocalDate.of(2026, 12, 27), r.date)
        assertEquals(BigDecimal("22.98"), r.total)
        assertTrue(r.totalLabelled)
    }

    @Test
    fun grandTotalWinsOverTotal() {
        assertEquals(BigDecimal("64.80"), read("Blue Heron Grill", "Total 54.00", "Tip 10.80", "Grand Total 64.80").total)
    }

    @Test
    fun totalOnTheNextRow() {
        assertEquals(BigDecimal("1204.10"), read("Coastal Print Co", "Amount due", "$1,204.10").total)
    }

    @Test
    fun withoutALabelTheLargestPriceIsAGuess() {
        val r = read("Corner Cafe", "Latte 5.25", "Muffin 3.75", "9.63", "Cash 20.00")
        assertEquals(BigDecimal("9.63"), r.total)
        assertFalse(r.totalLabelled)
    }

    @Test
    fun datesInOtherShapes() {
        assertEquals(LocalDate.of(2026, 11, 3), read("Shop", "Nov 3, 2026").date)
        assertEquals(LocalDate.of(2026, 11, 3), read("Shop", "03-Nov-26").date)
        assertEquals(LocalDate.of(2026, 11, 3), read("Shop", "2026-11-03 09:10").date)
        assertEquals(LocalDate.of(2026, 12, 25), read("Shop", "25/12/2026").date)
        assertEquals(LocalDate.of(2026, 2, 5), read("Shop", "2/5/26").date)
    }

    @Test
    fun impossibleDatesAreIgnored() {
        assertNull(read("Shop", "01/02/2031").date)
        assertNull(read("Shop", "01/02/2011").date)
        assertNull(read("Shop", "phone 910-555-0100").date)
    }

    @Test
    fun percentagesAndPhoneNumbersAreNotPrices() {
        assertEquals(BigDecimal("10.70"), read("Shop", "Tax 7.00%", "Total 10.70").total)
    }

    @Test
    fun merchantSkipsGreetingsAndAddresses() {
        assertEquals("Seaside Hardware", read("WELCOME TO", "123 Ocean Hwy", "SEASIDE HARDWARE", "Total 4.00").merchant)
        assertEquals("Mike's Tires", read("MIKE'S TIRES", "Total 4.00").merchant)
    }

    @Test
    fun nothingReadable() {
        assertTrue(read("...", "--").foundNothing)
        assertTrue(ReceiptParser.read(emptyList(), today).foundNothing)
    }

    @Test
    fun columnsAreJoinedIntoRows() {
        val rows = ReceiptParser.rows(
            listOf(
                Piece("22.98", 400, 102, 460, 122),
                Piece("TOTAL", 10, 100, 90, 120),
                Piece("TAX", 10, 70, 60, 90),
                Piece("1.50", 410, 71, 460, 91),
            ),
        )
        assertEquals(listOf("TAX 1.50", "TOTAL 22.98"), rows)
    }
}
