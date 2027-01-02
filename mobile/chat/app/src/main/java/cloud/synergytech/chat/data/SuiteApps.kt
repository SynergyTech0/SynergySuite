package cloud.synergytech.chat.data

import java.net.URI
import java.net.URLDecoder

data class SuiteApp(val app: String, val title: String, val url: String, val call: Boolean = false)

private val TITLES = mapOf("whiteboard" to "Whiteboard", "meet" to "Meet", "drive" to "Files", "office" to "Document")
private val OFFICE = Regex("\\.(docx|xlsx|xlsm|pptx)$", RegexOption.IGNORE_CASE)
private val FILE_ID = Regex("^[0-9a-f-]{36}$", RegexOption.IGNORE_CASE)

fun isOfficeFile(name: String) = OFFICE.containsMatchIn(name)

fun siblingOf(server: String, name: String): String = URI(server).let { "${it.scheme}://$name.${it.authority.substringAfter('.')}" }

fun suiteAppOf(server: String, url: String, name: String = ""): SuiteApp? {
    val page = runCatching { URI(url) }.getOrNull() ?: return null
    if (page.scheme != "https" || page.rawAuthority == null || page.rawUserInfo != null) return null
    val app = TITLES.keys.find { siblingOf(server, it).equals("${page.scheme}://${page.rawAuthority}", ignoreCase = true) } ?: return null
    val file = page.rawQuery.orEmpty().split('&').find { app == "drive" && it.startsWith("preview=") }
        ?.let { runCatching { URLDecoder.decode(it.substringAfter('='), "UTF-8") }.getOrNull() }?.takeIf(FILE_ID::matches)
    if (file != null && isOfficeFile(name)) return SuiteApp("office", name, "${siblingOf(server, "office")}/open?drive=$file")
    val call = app == "meet" && page.path.orEmpty().startsWith("/room/")
    return SuiteApp(app, if (call) "Huddle" else if (file != null && name.isNotBlank()) name else TITLES.getValue(app), url, call)
}

fun suiteCookies(vault: Map<String, String>, server: String): List<Pair<String, String>> =
    loginCookies(vault, server) + vault[server].orEmpty().split("; ").filter { '=' in it }.map { server.substringAfter('.') to it }
