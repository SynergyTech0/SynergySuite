package cloud.synergytech.chat.data

import kotlinx.serialization.SerialName
import kotlinx.serialization.Serializable
import kotlinx.serialization.json.JsonElement
import kotlinx.serialization.json.decodeFromJsonElement
import java.time.Instant

@Serializable
data class Person(
    val id: Long,
    val name: String = "",
    val email: String = "",
    val color: String = "#5b6af0",
    val is_app: Boolean = false,
    val channel_id: Long? = null,
    val status_emoji: String = "",
    val status_text: String = "",
    val status_until: String? = null,
    val dnd_until: String? = null,
    val dnd_from: Int? = null,
    val dnd_to: Int? = null,
) {
    fun hasStatus(now: Instant = Instant.now()) = (status_emoji.isNotEmpty() || status_text.isNotEmpty()) && instant(status_until)?.isBefore(now) != true
    fun withStatus(emoji: String?, text: String?, until: String?) = copy(status_emoji = emoji.orEmpty(), status_text = text.orEmpty(), status_until = until)
}

fun instant(text: String?): Instant? = text?.let { runCatching { Instant.parse(it) }.getOrNull() }

@Serializable
data class Workspace(val id: Long, val name: String)

@Serializable
data class Channel(
    val id: Long,
    val kind: String = "public",
    val name: String? = null,
    val topic: String = "",
    val created_by: Long? = null,
    val member_count: Int = 0,
    val member_ids: List<Long> = emptyList(),
    val last_read_msg: Long = 0,
    val unread: Int = 0,
    val has_mention: Boolean = false,
    val notify: String = "mentions",
    val starred: Boolean = false,
    val archived_at: String? = null,
    val from_team: Boolean = false,
) {
    val direct get() = kind == "dm"
    val group get() = direct && member_ids.size > 2
    val muted get() = notify == "off"
    val archived get() = archived_at != null
    val archivable get() = !direct && !from_team && name != "general"
    fun others(me: Long) = member_ids.filter { it != me }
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
    val plannerUrl: String = "",
    val archived: List<Channel> = emptyList(),
    val elsewhere: List<Channel> = emptyList(),
    val groups: List<Team> = emptyList(),
    val emoji: List<CustomEmoji> = emptyList(),
    val saved: List<Long> = emptyList(),
    val mentionNames: List<String>? = null,
) {
    val basics get() = mentionNames != null
    val called get() = mentionNames ?: listOf(me.name)
    fun person(id: Long) = people[id]
    fun room(id: Long) = channels.firstOrNull { it.id == id } ?: archived.firstOrNull { it.id == id }
    fun title(channel: Channel) = when {
        channel.group -> channel.others(me.id).mapNotNull { person(it)?.name }.sorted().joinToString(", ").ifEmpty { "Group message" }
        channel.direct -> person(channel.other(me.id))?.name ?: "Direct message"
        else -> channel.name.orEmpty()
    }

    fun changed(id: Long, how: (Channel) -> Channel) = copy(
        channels = channels.map { if (it.id == id) how(it) else it },
        archived = archived.map { if (it.id == id) how(it) else it },
        elsewhere = elsewhere.map { if (it.id == id) how(it) else it },
    )

    fun after(event: Event): Home = when (event.type) {
        "me.changed" -> event.me?.let { now -> copy(me = now, users = users.map { if (it.id == now.id) it.withStatus(now.status_emoji, now.status_text, now.status_until) else it }) } ?: this
        "user.status" -> copy(users = users.map { if (it.id == event.userId) it.withStatus(event.status_emoji, event.status_text, event.status_until) else it })
        "channel.mine" -> event.channelId?.let { id -> changed(id) { it.copy(notify = event.notify ?: it.notify, starred = event.starred ?: it.starred) } } ?: this
        "channel.read" -> event.channelId?.let { id -> changed(id) { it.copy(unread = event.unread ?: 0, has_mention = it.has_mention && (event.unread ?: 0) > 0) } } ?: this
        else -> this
    }

    private val people by lazy { (directory + users + apps).associateBy { it.id } }
}

@Serializable
data class Team(val id: Long, val handle: String, val name: String = "", val createdBy: Long? = null, val memberIds: List<Long> = emptyList())

@Serializable
data class CustomEmoji(val id: Long, val name: String, val createdBy: Long? = null)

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
    val pinned: Boolean = false,
    val pinned_by: Long? = null,
    val pinned_at: String? = null,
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
    val parent_id: Long? = null,
)

@Serializable
data class Mine(val notify: String = "mentions", val starred: Boolean = false)

@Serializable
data class Unread(val unread: Int = 0)

@Serializable
data class Kept(
    val messageId: Long,
    val channelId: Long,
    val parentId: Long? = null,
    val userId: Long? = null,
    val author: String = "",
    val body: String = "",
    val createdAt: String = "",
    val kind: String = "public",
    val channelName: String? = null,
    val with: String? = null,
)

@Serializable
data class Reminder(val id: Long, val note: String = "", val dueAt: String = "", val due: Boolean = false, val messageId: Long? = null, val message: Kept? = null)

@Serializable
data class Scheduled(
    val id: Long,
    val channelId: Long,
    val body: String = "",
    val parentId: Long? = null,
    val sendAt: String = "",
    val state: String = "waiting",
    val problem: String? = null,
    val kind: String = "public",
    val channelName: String? = null,
    val with: String? = null,
)

@Serializable
data class Later(val saved: List<Kept> = emptyList(), val reminders: List<Reminder> = emptyList(), val scheduled: List<Scheduled> = emptyList()) {
    val failed get() = scheduled.count { it.state == "failed" }
    val waiting get() = failed + reminders.count { it.due }
}

@Serializable
data class Recalled(val id: Long, val channelId: Long, val parentId: Long? = null, val author: String = "", val body: String = "")

@Serializable
data class Event(
    val type: String,
    val channelId: Long? = null,
    val userId: Long? = null,
    val messageId: Long? = null,
    val parentId: Long? = null,
    @SerialName("message") val about: JsonElement? = null,
    val online: JsonElement? = null,
    val item: String? = null,
    val key: String? = null,
    val cardId: String? = null,
    val id: Long? = null,
    val note: String = "",
    val me: Person? = null,
    val status_emoji: String? = null,
    val status_text: String? = null,
    val status_until: String? = null,
    val notify: String? = null,
    val starred: Boolean? = null,
    val unread: Int? = null,
    val workspaceId: Long? = null,
) {
    val message: Message? by lazy { about?.takeIf { type.startsWith("message.") }?.let { runCatching { json.decodeFromJsonElement<Message>(it) }.getOrNull() } }
    val recalled: Recalled? by lazy { about?.takeIf { type == "reminder.due" }?.let { runCatching { json.decodeFromJsonElement<Recalled>(it) }.getOrNull() } }
}

@Serializable
data class Choice(val value: String, val label: String)

@Serializable
data class ItemAction(val id: String, val label: String, val pick: String = "", val value: String = "", val options: List<Choice> = emptyList())

@Serializable
data class ItemReply(val to: String = "")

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
    val reply: ItemReply? = null,
)

@Serializable
data class FileRow(val messageId: Long, val userId: Long, val name: String, val url: String, val createdAt: String = "")

@Serializable
data class Board(val id: String, val title: String = "")

@Serializable
data class BoardLink(val boardId: String, val title: String = "", val events: List<String> = emptyList(), val paused: Boolean = false, val url: String = "")

@Serializable
data class BoardLinks(val boards: List<BoardLink> = emptyList())

@Serializable
data class Assignee(val id: String, val name: String = "")

@Serializable
data class Card(
    val id: String,
    val key: String? = null,
    val title: String = "",
    val list: String = "",
    val board: String = "",
    val done: Boolean = false,
    val dueDate: String? = null,
    val members: List<String> = emptyList(),
    val assignee: Assignee? = null,
    val listId: String? = null,
    val canChange: Boolean = false,
    val url: String = "",
)

@Serializable
data class CardPerson(val id: String, val name: String = "", val me: Boolean = false)

@Serializable
data class CardOptions(val lists: List<Board> = emptyList(), val people: List<CardPerson> = emptyList(), val agents: List<Person> = emptyList())

@Serializable
data class NewCard(val id: String, val warning: String? = null)

@Serializable
data class AppEvent(val id: String, val label: String)

@Serializable
data class AppKind(val id: String, val name: String, val about: String = "", val color: String = "#5b6af0", val targets: Boolean = false, val events: List<AppEvent> = emptyList())

@Serializable
data class AppOptions(val hour: Int? = null, val minutes: Int? = null)

@Serializable
data class AppLink(
    val id: Long,
    val app: String,
    val target: String = "",
    val targetName: String = "",
    val events: List<String> = emptyList(),
    val paused: Boolean = false,
    val options: AppOptions = AppOptions(),
)

@Serializable
data class ChannelApps(val apps: List<AppKind> = emptyList(), val links: List<AppLink> = emptyList())

@Serializable
data class Target(val id: String, val name: String = "")

@Serializable
data class Hook(
    val id: Long,
    val name: String,
    val url: String? = null,
    val on: String = "mention",
    val hasAuth: Boolean = false,
    val paused: Boolean = false,
    val active: Boolean = true,
    val lastError: String? = null,
    val address: String? = null,
    val secret: String? = null,
)

@Serializable
data class Opened(val id: Long, val workspaceId: Long)

@Serializable
data class Whiteboard(val url: String)

@Serializable
data class Huddle(val url: String)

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
