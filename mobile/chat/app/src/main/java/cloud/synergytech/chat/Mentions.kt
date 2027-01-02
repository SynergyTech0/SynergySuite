package cloud.synergytech.chat

import cloud.synergytech.chat.data.Channel
import cloud.synergytech.chat.data.Message

private val EVERYONE = Regex("@(channel|here|everyone|everybody)\\b", RegexOption.IGNORE_CASE)

fun mentions(body: String, name: String): Boolean {
    if (EVERYONE.containsMatchIn(body)) return true
    return name.isNotBlank() && Regex("@${Regex.escape(name)}(?![\\p{L}\\p{N}_])", RegexOption.IGNORE_CASE).containsMatchIn(body)
}

fun worthTelling(message: Message, channel: Channel?, me: Long, name: String, notify: Notify): Boolean = when {
    message.user_id == me || message.deleted_at != null || notify == Notify.OFF -> false
    notify == Notify.ALL -> true
    else -> channel?.direct == true || mentions(message.body, name)
}
