package cloud.synergytech.books.receipt

import cloud.synergytech.books.data.Account
import cloud.synergytech.books.data.Expense

data class Guess(val accountId: String, val fromHistory: Boolean)

object AccountGuess {
    private val kinds = listOf(
        "shell|exxon|chevron|circle k|\\bbp\\b|sunoco|speedway|wawa|sheetz|marathon|valero|gas|fuel|petro" to
            listOf("fuel", "gas", "vehicle", "auto", "travel"),
        "uber(?! ?eats)|lyft|taxi|delta|american air|united air|southwest|jetblue|airline|hotel|marriott|hilton|hyatt|holiday inn|hampton|airbnb|expedia|hertz|enterprise rent|avis|parking|toll" to
            listOf("travel"),
        "restaurant|grill|cafe|coffee|starbucks|pizza|domino|burger|mcdonald|subway|chipotle|taco|bbq|diner|bistro|bakery|kitchen|sushi|eats|doordash|grubhub|brew" to
            listOf("meal", "entertainment"),
        "aws|amazon web|azure|google cloud|digitalocean|ovh|cloudflare|godaddy|namecheap|hosting|hetzner|linode" to
            listOf("hosting", "software", "computer", "internet"),
        "adobe|microsoft|github|openai|anthropic|slack|zoom|atlassian|dropbox|figma|notion|software|jetbrains" to
            listOf("software", "subscription", "computer"),
        "staples|office depot|officemax|best buy|walmart|target|costco|sam's|amazon" to
            listOf("office supplies", "supplies"),
        "fedex|ups store|\\bups\\b|usps|postal|dhl|stamps" to
            listOf("postage", "shipping", "freight", "office supplies"),
        "verizon|at&t|t-mobile|spectrum|comcast|xfinity|duke energy|electric|water|utility" to
            listOf("telephone", "internet", "utilities"),
        "facebook|meta ads|google ads|linkedin|vistaprint|printing|marketing" to
            listOf("advertising", "marketing"),
        "insurance|geico|progressive|state farm" to listOf("insurance"),
        "attorney|law|cpa|accounting|consult|legal" to listOf("professional", "legal"),
    ).map { (merchant, accounts) -> Regex(merchant, RegexOption.IGNORE_CASE) to accounts }

    fun guess(merchant: String, history: List<Expense>, accounts: List<Account>): Guess? {
        val key = key(merchant)
        if (key.isEmpty()) return null
        val spending = accounts.filter { it.takesSpending }
        val ids = spending.map { it.id }.toSet()
        history.filter { it.accountId in ids && it.status != "REJECTED" && key(it.where) == key }
            .maxByOrNull { it.createdAt }
            ?.accountId?.let { return Guess(it, true) }
        for ((pattern, names) in kinds) {
            if (!pattern.containsMatchIn(merchant)) continue
            for (name in names) {
                spending.firstOrNull { it.accountType == "EXPENSE" && it.name.contains(name, ignoreCase = true) }?.let { return Guess(it.id, false) }
            }
        }
        return null
    }

    fun key(merchant: String) = merchant.lowercase().replace(Regex("[^a-z ]"), "").replace(Regex("""\b(inc|llc|co|the|store)\b"""), "").trim().replace(Regex("\\s+"), " ")
}
