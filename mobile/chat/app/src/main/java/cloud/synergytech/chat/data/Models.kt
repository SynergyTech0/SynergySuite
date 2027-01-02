package cloud.synergytech.chat.data

import kotlinx.serialization.Serializable
import kotlinx.serialization.json.JsonElement

@Serializable
data class Person(
    val id: Long,
    val name: String = "",
    val email: String = "",
    val color: String = "#5b6af0",
    val is_app: Boolean = false,
    val channel_id: Long? = null,
)

@Serializable
data class Workspace(val id: Long, val name: String)

@Serializable
data class Channel(
    val id: Long,
    val kind: String = "public",
    val name: String? = null,
    val topic: String = "",
    val member_count: Int = 0,
    val member_ids: List<Long> = emptyList(),
    val last_read_msg: Long = 0,
    val unread: Int = 0,
    val has_mention: Boolean = false,
) {
    val direct get() = kind == "dm"
    fun other(me: Long) = member_ids.firstOrNull { it != me } ?: me
}

@Serializable
data class Home(
    val me: Person,
    val workspaces: List<Workspace> = emptyList(),
    val activeWorkspace: Long? = null,
    val users: List<Person> = emptyList(),
    val directory: List<Person> = emptyList(),
    val apps: List<Person> = emptyList(),
    val channels: List<Channel> = emptyList(),
    val browsable: List<Channel> = emptyList(),
    val online: List<Long> = emptyList(),
    val driveUrl: String = "",
) {
    fun person(id: Long) = people[id]
    fun title(channel: Channel) = if (channel.direct) person(channel.other(me.id))?.name ?: "Direct message" else channel.name.orEmpty()
    private val people by lazy { (directory + users + apps).associateBy { it.id } }
}

@Serializable
data class Reaction(val emoji: String, val user_id: Long)

@Serializable
data class AppRef(val app: String, val key: String)

@Serializable
data class Message(
    val id: Long,
    val channel_id: Long,
    val user_id: Long,
    val parent_id: Long? = null,
    val body: String = "",
    val created_at: String = "",
    val edited_at: String? = null,
    val deleted_at: String? = null,
    val reply_count: Int = 0,
    val reactions: List<Reaction> = emptyList(),
    val app_item: AppRef? = null,
    val notice: String? = null,
)

@Serializable
data class Found(
    val id: Long,
    val channel_id: Long,
    val user_id: Long,
    val body: String = "",
    val created_at: String = "",
    val channel_name: String? = null,
    val kind: String = "public",
)

@Serializable
data class Event(
    val type: String,
    val channelId: Long? = null,
    val userId: Long? = null,
    val messageId: Long? = null,
    val parentId: Long? = null,
    val message: Message? = null,
    val online: JsonElement? = null,
    val item: String? = null,
    val key: String? = null,
)

@Serializable
data class Choice(val value: String, val label: String)

@Serializable
data class ItemAction(val id: String, val label: String, val pick: String = "", val value: String = "", val options: List<Choice> = emptyList())

@Serializable
data class AppItem(
    val title: String,
    val url: String = "",
    val top: List<String> = emptyList(),
    val state: String = "",
    val tone: String = "",
    val facts: List<String> = emptyList(),
    val actions: List<ItemAction> = emptyList(),
    val warning: String? = null,
)

@Serializable
data class Uploaded(val id: String, val name: String, val url: String, val body: String)

@Serializable
data class DlpMatch(val name: String, val count: Int = 1)

@Serializable
data class Dlp(val action: String = "block", val matches: List<DlpMatch> = emptyList(), val outside: List<String> = emptyList())

open class ChatError(message: String, val status: Int = 0, val dlp: Dlp? = null) : Exception(message)

class SignedOut : ChatError("Sign in again to keep going.")

class Unreachable(cause: Throwable) : ChatError("Can't reach Chat. Check your connection.") {
    init { initCause(cause) }
}
