package cloud.synergytech.chat.data

fun mergeCookies(current: String?, received: List<String>): String? {
    if (received.isEmpty()) return current
    val jar = linkedMapOf<String, String>()
    current.orEmpty().split("; ").filter { '=' in it }.forEach { jar[it.substringBefore('=')] = it.substringAfter('=') }
    for (line in received) {
        val pair = line.substringBefore(';').trim()
        if ('=' !in pair) continue
        val name = pair.substringBefore('=').trim()
        val value = pair.substringAfter('=').trim()
        val gone = value.isEmpty() || Regex(";\\s*max-age=(0|-\\d+)\\s*(;|$)", RegexOption.IGNORE_CASE).containsMatchIn(line)
        if (gone) jar.remove(name) else jar[name] = value
    }
    return jar.entries.joinToString("; ") { "${it.key}=${it.value}" }.ifEmpty { null }
}
