package cloud.synergytech.books.receipt

import java.math.BigDecimal
import java.time.LocalDate
import java.time.temporal.ChronoUnit
import java.util.Locale

data class Piece(val text: String, val left: Int, val top: Int, val right: Int, val bottom: Int) {
    val middle get() = (top + bottom) / 2
    val height get() = (bottom - top).coerceAtLeast(1)
}

data class ReceiptRead(
    val merchant: String? = null,
    val date: LocalDate? = null,
    val total: BigDecimal? = null,
    val totalLabelled: Boolean = false,
) {
    val foundNothing get() = merchant == null && date == null && total == null
}

object ReceiptParser {
    private val amount = Regex("""(?<![\d.,/-])\$?\s?(\d{1,3}(?:,\d{3})+|\d{1,7})\s?[.,]\s?(\d{2})(?![\d%/.-])""")
    private val grandTotal = Regex("""grand\s*total|(amount|balance|total)\s*(due|paid|charged)|total\s*(amount|sale|usd|purchase)\b""", RegexOption.IGNORE_CASE)
    private val total = Regex("""\bt[o0]ta[l1i]\b""", RegexOption.IGNORE_CASE)
    private val notTotal = Regex(
        """sub\s*-?\s*t[o0]ta[l1i]|saving|saved|discount|items?\b|total\s*tax|tax\s*total|points|gallons|qty|tendered|change|before""",
        RegexOption.IGNORE_CASE,
    )
    private val notPrice = Regex("""cash|tender|change|saving|saved|discount|coupon|auth|approval|balance\s*fwd|points|gift\s*card\s*bal""", RegexOption.IGNORE_CASE)
    private val notMerchant = Regex(
        """receipt|invoice|order\b|welcome|thank|customer|copy|cashier|server|table|guest|register|terminal|store\s*#|manager|www\.|http|@|\btel\b|phone|\b(st|street|ave|avenue|rd|road|blvd|hwy|highway|suite|ste|drive|dr|lane|ln|pkwy)\b\.?|\b[A-Z]{2}\s+\d{5}""",
        RegexOption.IGNORE_CASE,
    )
    private val months = listOf("jan", "feb", "mar", "apr", "may", "jun", "jul", "aug", "sep", "oct", "nov", "dec")
    private val numericDate = Regex("""(?<!\d)(\d{1,2})\s?[/.-]\s?(\d{1,2})\s?[/.-]\s?(\d{4}|\d{2})(?!\d)""")
    private val isoDate = Regex("""(?<!\d)(20\d{2})[/.-](\d{1,2})[/.-](\d{1,2})(?!\d)""")
    private val monthFirst = Regex("""\b(jan|feb|mar|apr|may|jun|jul|aug|sep|oct|nov|dec)[a-z]*\.?\s+(\d{1,2})(?:st|nd|rd|th)?,?\s+(\d{4}|\d{2})\b""", RegexOption.IGNORE_CASE)
    private val dayFirst = Regex("""(?<!\d)(\d{1,2})[\s-](jan|feb|mar|apr|may|jun|jul|aug|sep|oct|nov|dec)[a-z]*\.?,?[\s-](\d{4}|\d{2})\b""", RegexOption.IGNORE_CASE)

    fun rows(pieces: List<Piece>): List<String> {
        val rows = mutableListOf<MutableList<Piece>>()
        for (piece in pieces.sortedBy { it.middle }) {
            val row = rows.lastOrNull()?.takeIf { row ->
                val middle = row.map { it.middle }.average()
                val height = row.minOf { it.height }.coerceAtMost(piece.height)
                kotlin.math.abs(piece.middle - middle) < height * 0.55
            }
            if (row != null) row += piece else rows += mutableListOf(piece)
        }
        return rows.map { row -> row.sortedBy { it.left }.joinToString(" ") { it.text.trim() } }.filter { it.isNotBlank() }
    }

    fun read(rows: List<String>, today: LocalDate): ReceiptRead {
        val labelled = labelledTotal(rows)
        return ReceiptRead(
            merchant = merchant(rows),
            date = rows.firstNotNullOfOrNull { date(it, today) },
            total = labelled ?: rows.filterNot { notPrice.containsMatchIn(it) }.flatMap(::amounts).maxOrNull(),
            totalLabelled = labelled != null,
        )
    }

    private fun labelledTotal(rows: List<String>): BigDecimal? {
        for (label in listOf(grandTotal, total)) {
            val found = rows.indices.filter { label.containsMatchIn(rows[it]) && !notTotal.containsMatchIn(rows[it]) }
                .mapNotNull { i -> amounts(rows[i]).lastOrNull() ?: rows.getOrNull(i + 1)?.takeIf { it.none(Char::isLetter) }?.let { amounts(it).lastOrNull() } }
                .filter { it.signum() > 0 }
            if (found.isNotEmpty()) return found.max()
        }
        return null
    }

    private fun amounts(row: String): List<BigDecimal> =
        amount.findAll(row).map { BigDecimal(it.groupValues[1].replace(",", "") + "." + it.groupValues[2]) }.toList()

    private fun date(row: String, today: LocalDate): LocalDate? {
        val tries = sequence {
            isoDate.find(row)?.destructured?.let { (y, m, d) -> yield(day(y, m, d)) }
            for (match in numericDate.findAll(row)) {
                val (a, b, y) = match.destructured
                yield(day(y, a, b) ?: day(y, b, a))
            }
            monthFirst.find(row)?.destructured?.let { (m, d, y) -> yield(day(y, month(m), d)) }
            dayFirst.find(row)?.destructured?.let { (d, m, y) -> yield(day(y, month(m), d)) }
        }
        return tries.filterNotNull().firstOrNull { it <= today.plusDays(1) && ChronoUnit.DAYS.between(it, today) <= 730 }
    }

    private fun month(name: String) = (months.indexOf(name.take(3).lowercase(Locale.US)) + 1).toString()

    private fun day(year: String, month: String, day: String): LocalDate? = runCatching {
        val y = year.toInt().let { if (it < 100) 2000 + it else it }
        LocalDate.of(y, month.toInt(), day.toInt())
    }.getOrNull()

    private fun merchant(rows: List<String>): String? = rows.take(8)
        .firstOrNull { row ->
            val letters = row.count(Char::isLetter)
            letters >= 3 && letters >= row.count(Char::isDigit) && !notMerchant.containsMatchIn(row) && amounts(row).isEmpty()
        }
        ?.replace(Regex("""\s*(#|no\.?\s?)\s*\d+.*$""", RegexOption.IGNORE_CASE), "")
        ?.trim { !it.isLetterOrDigit() && it != '\'' }
        ?.let(::readable)
        ?.take(200)
        ?.ifBlank { null }

    private fun readable(name: String): String =
        if (name.any(Char::isLowerCase)) name
        else name.lowercase(Locale.US).replace(Regex("""(^|[\s&/-])(\p{L})""")) { it.value.uppercase(Locale.US) }
}
