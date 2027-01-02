package cloud.synergytech.chat.ui

import java.net.URI

data class SharedFile(val id: String, val name: String, val url: String, val kind: String, val note: String, val size: String)

sealed interface Block {
    data class Words(val parts: List<Part>, val mark: String = "", val quote: Boolean = false) : Block
    data class Code(val text: String) : Block
}

data class Part(val text: String, val bold: Boolean = false, val italic: Boolean = false, val strike: Boolean = false, val code: Boolean = false, val mention: Boolean = false, val link: String? = null, val emoji: String? = null)

private val FILE = Regex("^📎 \\[([^\\]]*)]\\((\\S+?)\\)(?: · ([^\\n]*))?\\n?([\\s\\S]*)$")
private val ID = Regex("[0-9a-f-]{36}", RegexOption.IGNORE_CASE)
private val KINDS = listOf(
    "image" to setOf("png", "jpg", "jpeg", "gif", "webp", "avif", "bmp"),
    "video" to setOf("mp4", "m4v", "webm", "ogv"),
    "audio" to setOf("mp3", "wav", "ogg", "oga", "m4a", "flac", "weba"),
)

fun fileIn(body: String, drive: String): SharedFile? {
    val m = FILE.find(body) ?: return null
    val uri = runCatching { URI(m.groupValues[2]) }.getOrNull() ?: return null
    val base = runCatching { URI(drive) }.getOrNull() ?: return null
    if (uri.scheme != base.scheme || uri.authority == null || uri.authority != base.authority) return null
    val id = uri.rawQuery.orEmpty().split('&').firstOrNull { it.startsWith("preview=") }?.substringAfter('=').orEmpty()
    if (!ID.matches(id)) return null
    val name = m.groupValues[1]
    val kind = KINDS.firstOrNull { name.substringAfterLast('.', "").lowercase() in it.second }?.first ?: "file"
    return SharedFile(id, name, m.groupValues[2], kind, m.groupValues[4].trim(), m.groupValues[3])
}

private val CARD = Regex("https?://[^\\s/<>\"]+/b/[0-9a-f-]{36}\\?card=([0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12})", RegexOption.IGNORE_CASE)
private val LOOP = Regex("https?://[^\\s/<>\"]+/(?:c|embed)/([0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12})", RegexOption.IGNORE_CASE)

private fun from(pattern: Regex, body: String, server: String): List<MatchResult> {
    val base = runCatching { URI(server) }.getOrNull()?.takeIf { it.authority != null } ?: return emptyList()
    return pattern.findAll(body).filter { m -> runCatching { URI(m.value) }.getOrNull()?.let { it.scheme == base.scheme && it.authority == base.authority } == true }
        .distinctBy { it.groupValues[1].lowercase() }.take(3).toList()
}

fun cardsIn(body: String, planner: String) = from(CARD, body, planner).map { it.groupValues[1].lowercase() }

fun loopsIn(body: String, loop: String) = from(LOOP, body, loop).map { it.value }

data class Typed(val text: String, val start: Int, val end: Int)

fun wrap(t: Typed, before: String, after: String = before): Typed {
    val inner = t.text.substring(t.start, t.end).ifEmpty { "text" }
    val at = t.start + before.length
    return Typed(t.text.take(t.start) + before + inner + after + t.text.drop(t.end), at, at + inner.length)
}

fun lead(t: Typed, mark: String): Typed {
    val line = if (t.start == 0) 0 else t.text.lastIndexOf('\n', t.start - 1) + 1
    return Typed(t.text.take(line) + mark + t.text.drop(line), t.start + mark.length, t.end + mark.length)
}

fun insert(t: Typed, what: String) = (t.start + what.length).let { Typed(t.text.take(t.start) + what + t.text.drop(t.end), it, it) }

private val FENCE = Regex("```\\n?([\\s\\S]*?)```")
private val BULLET = Regex("^\\s*[-*]\\s+(.*)$")
private val NUMBER = Regex("^\\s*(\\d+)\\.\\s+(.*)$")
private val QUOTE = Regex("^\\s*>\\s?(.*)$")

fun blocks(body: String, names: List<String>, emoji: List<String> = emptyList()): List<Block> {
    val out = mutableListOf<Block>()
    val inline = Inline(names, emoji)
    fun words(text: String) {
        val plain = mutableListOf<String>()
        fun flush() {
            val joined = plain.joinToString("\n").trim('\n')
            if (joined.isNotBlank()) out += Block.Words(inline.parts(joined))
            plain.clear()
        }
        for (line in text.split('\n')) {
            val bullet = BULLET.find(line)
            val number = NUMBER.find(line)
            val quote = QUOTE.find(line)
            when {
                bullet != null -> { flush(); out += Block.Words(inline.parts(bullet.groupValues[1]), "•") }
                number != null -> { flush(); out += Block.Words(inline.parts(number.groupValues[2]), "${number.groupValues[1]}.") }
                quote != null -> { flush(); out += Block.Words(inline.parts(quote.groupValues[1]), quote = true) }
                else -> plain += line
            }
        }
        flush()
    }
    var at = 0
    for (m in FENCE.findAll(body)) {
        words(body.substring(at, m.range.first))
        out += Block.Code(m.groupValues[1].removeSuffix("\n"))
        at = m.range.last + 1
    }
    words(body.substring(at))
    return out
}

private class Inline(names: List<String>, emoji: List<String>) {
    private val people = (names.filter { it.isNotBlank() }.sortedByDescending { it.length }.map(Regex::escape) + listOf("channel", "here", "everyone", "everybody")).joinToString("|")
    private val token = Regex(
        "`([^`\\n]+)`" +
            "|\\*\\*([^*]+)\\*\\*" +
            "|~~([^~]+)~~" +
            "|(?<![\\p{L}\\p{N}_])_([^_\\n]+)_(?![\\p{L}\\p{N}_])" +
            "|\\[([^\\]]+)]\\((https?://[^\\s)]+)\\)" +
            "|(https?://[^\\s<]+)" +
            "|(@(?:$people)(?![\\p{L}\\p{N}_-]))" +
            if (emoji.isEmpty()) "" else "|:(${emoji.joinToString("|", transform = Regex::escape)}):",
    )

    fun parts(text: String, style: Part = Part("")): List<Part> {
        val out = mutableListOf<Part>()
        var at = 0
        for (m in token.findAll(text)) {
            if (m.range.first > at) out += style.copy(text = text.substring(at, m.range.first))
            val g = m.groups
            when {
                g[1] != null -> out += style.copy(text = g[1]!!.value, code = true)
                g[2] != null -> out += parts(g[2]!!.value, style.copy(bold = true))
                g[3] != null -> out += parts(g[3]!!.value, style.copy(strike = true))
                g[4] != null -> out += parts(g[4]!!.value, style.copy(italic = true))
                g[5] != null -> out += parts(g[5]!!.value, style.copy(link = g[6]!!.value)).map { it.copy(link = g[6]!!.value) }
                g[7] != null -> {
                    val url = g[7]!!.value.trimEnd('.', ',', ';', ':', '!', '?', ')')
                    out += style.copy(text = url, link = url)
                    if (url.length < g[7]!!.value.length) out += style.copy(text = g[7]!!.value.drop(url.length))
                }
                g[8] != null -> out += style.copy(text = m.value, mention = true)
                else -> out += style.copy(text = m.value, emoji = g[9]!!.value)
            }
            at = m.range.last + 1
        }
        if (at < text.length) out += style.copy(text = text.substring(at))
        return out
    }
}

fun plainText(body: String): String = blocks(body, emptyList()).joinToString("\n") { block ->
    when (block) {
        is Block.Code -> block.text
        is Block.Words -> (if (block.mark.isEmpty()) "" else "${block.mark} ") + block.parts.joinToString("") { it.text }
    }
}
