package cloud.synergytech.books.ui

import androidx.compose.runtime.staticCompositionLocalOf
import java.math.BigDecimal
import java.text.NumberFormat
import java.time.Duration
import java.time.Instant
import java.time.LocalDate
import java.time.format.DateTimeFormatter
import java.util.Currency
import java.util.Locale

val LocalCurrency = staticCompositionLocalOf { "USD" }

fun money(value: BigDecimal, currency: String): String = NumberFormat.getCurrencyInstance(Locale.US).apply {
    runCatching { this.currency = Currency.getInstance(currency) }
}.format(value)

fun wholeMoney(value: BigDecimal, currency: String): String = NumberFormat.getCurrencyInstance(Locale.US).apply {
    runCatching { this.currency = Currency.getInstance(currency) }
    maximumFractionDigits = 0
}.format(value)

fun day(iso: String): String = runCatching { day(LocalDate.parse(iso.take(10))) }.getOrDefault("")

fun day(date: LocalDate): String {
    val now = LocalDate.now()
    return when (date) {
        now -> "Today"
        now.minusDays(1) -> "Yesterday"
        else -> date.format(DateTimeFormatter.ofPattern(if (date.year == now.year) "MMM d" else "MMM d, yyyy", Locale.US))
    }
}

fun since(iso: String?): String? {
    val then = iso?.let { runCatching { Instant.parse(it) }.getOrNull() } ?: return null
    val gone = Duration.between(then, Instant.now())
    return when {
        gone.toMinutes() < 2 -> "just now"
        gone.toHours() < 1 -> "${gone.toMinutes()} min ago"
        gone.toDays() < 1 -> "${gone.toHours()} h ago"
        else -> "${gone.toDays()} d ago"
    }
}

fun count(n: Int, one: String, many: String = one + "s") = "$n ${if (n == 1) one else many}"
