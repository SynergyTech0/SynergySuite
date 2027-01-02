package cloud.synergytech.chat

import cloud.synergytech.chat.data.Channel
import cloud.synergytech.chat.data.Message
import cloud.synergytech.chat.data.Person
import cloud.synergytech.chat.data.instant
import java.time.ZonedDateTime

private const val BEFORE = "(?<![\\p{L}\\p{N}_])"
private const val AFTER = "(?![\\p{L}\\p{N}_-])"
private val EVERYONE = Regex("$BEFORE@(channel|here|everyone|everybody)$AFTER", RegexOption.IGNORE_CASE)

fun mentions(body: String, names: List<String>): Boolean {
    if (EVERYONE.containsMatchIn(body)) return true
    return names.any { it.isNotBlank() && Regex("$BEFORE@${Regex.escape(it)}$AFTER", RegexOption.IGNORE_CASE).containsMatchIn(body) }
}

fun quiet(me: Person, now: ZonedDateTime): Boolean {
    if (instant(me.dnd_until)?.isAfter(now.toInstant()) == true) return true
    val from = me.dnd_from ?: return false
    val to = me.dnd_to ?: return false
    val minute = now.hour * 60 + now.minute
    return if (from < to) minute in from until to else minute >= from || minute < to
}

fun worthTelling(message: Message, channel: Channel?, me: Person, names: List<String>, notify: Notify, now: ZonedDateTime): Boolean = when {
    message.user_id == me.id || message.deleted_at != null || notify == Notify.OFF || channel?.muted == true || quiet(me, now) -> false
    notify == Notify.ALL || channel?.notify == "all" -> true
    else -> channel?.direct == true || mentions(message.body, names)
}

fun worthChecking(channel: Channel, notify: Notify) =
    channel.unread > 0 && !channel.muted && (channel.direct || channel.has_mention || channel.notify == "all" || notify == Notify.ALL)
