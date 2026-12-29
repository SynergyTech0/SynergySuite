package cloud.synergytech.books.data

fun loginCookies(vault: Map<String, String>, server: String): List<Pair<String, String>> {
    val gateway = pairs(vault[server]).map(::name).toSet()
    return vault.filterKeys { it != server }.flatMap { (host, cookies) -> pairs(cookies).filter { name(it) !in gateway }.map { host to it } }
}

private fun pairs(cookies: String?) = cookies.orEmpty().split("; ").filter { '=' in it }

private fun name(pair: String) = pair.substringBefore('=')
