package cloud.synergytech.chat

import cloud.synergytech.chat.data.siblingOf
import cloud.synergytech.chat.data.suiteAppOf
import cloud.synergytech.chat.data.suiteCookies
import cloud.synergytech.chat.data.Channel
import cloud.synergytech.chat.data.Event
import cloud.synergytech.chat.data.Home
import cloud.synergytech.chat.data.Message
import cloud.synergytech.chat.data.Person
import cloud.synergytech.chat.data.json
import cloud.synergytech.chat.data.mergeCookies
import cloud.synergytech.chat.ui.Block
import cloud.synergytech.chat.ui.blocks
import cloud.synergytech.chat.ui.Typed
import cloud.synergytech.chat.ui.cardsIn
import cloud.synergytech.chat.ui.fileIn
import cloud.synergytech.chat.ui.insert
import cloud.synergytech.chat.ui.lead
import cloud.synergytech.chat.ui.loopsIn
import cloud.synergytech.chat.ui.plainText
import cloud.synergytech.chat.ui.remindTimes
import cloud.synergytech.chat.ui.sendTimes
import cloud.synergytech.chat.ui.wrap
import java.time.ZoneId
import java.time.ZonedDateTime
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Test

class ChatTest {
    private val noon = ZonedDateTime.parse("2027-01-01T12:00:00Z")

    private fun words(body: String, vararg names: String) = (blocks(body, names.toList()).single() as Block.Words).parts

    @Test
    fun idsArriveAsTextOrNumbers() {
        val home = json.decodeFromString<Home>(
            """{"me":{"id":"1","name":"Ann"},"activeWorkspace":1,"directory":[{"id":"2","name":"Bo"}],"online":[1,2],
               "channels":[{"id":"7","kind":"dm","name":null,"dm_key":"1:2","member_ids":[1,2],"last_read_msg":"5","unread":2}]}""",
        )
        assertEquals(1L, home.me.id)
        assertEquals("Bo", home.title(home.channels.single()))
        val m = json.decodeFromString<Event>("""{"type":"message.new","message":{"id":"9","channel_id":"7","user_id":"2","parent_id":null,"body":"hi","app_item":null,"reactions":[{"emoji":"x","user_id":2}]}}""").message!!
        assertEquals(9L, m.id)
        assertNull(m.parent_id)
        assertTrue(json.decodeFromString<Event>("""{"type":"presence","userId":3,"online":true}""").online.toString() == "true")
    }

    @Test
    fun onlyTheRightMessagesNotify() {
        val room = Channel(7)
        val dm = Channel(8, "dm")
        fun m(body: String, from: Long = 2) = Message(1, 7, from, body = body)
        fun told(m: Message, c: Channel, n: Notify = Notify.MENTIONS) = worthTelling(m, c, Person(1, "Ann"), listOf("Ann"), n, noon)
        assertTrue(told(m("hey @ann look"), room))
        assertTrue(told(m("@everybody hi"), room))
        assertFalse(told(m("hey @Anna look"), room))
        assertFalse(told(m("hey Ann"), room))
        assertTrue(told(m("hello"), dm))
        assertFalse(told(m("hello", from = 1), dm))
        assertTrue(told(m("hello"), room, Notify.ALL))
        assertFalse(told(m("@Ann"), dm, Notify.OFF))
    }

    @Test
    fun eachConversationAndDoNotDisturbDecide() {
        val me = Person(1, "Ann")
        val names = listOf("Ann", "channel", "here", "everyone", "sales")
        fun told(body: String, c: Channel, who: Person = me, n: Notify = Notify.MENTIONS) = worthTelling(Message(1, c.id, 2, body = body), c, who, names, n, noon)
        assertTrue(told("over to @sales, please", Channel(7)))
        assertFalse(told("over to @sales-ops", Channel(7)))
        assertFalse(told("mail ann@sales.test", Channel(7)))
        assertTrue(told("hello", Channel(7, notify = "all")))
        assertFalse(told("@Ann", Channel(7, notify = "off")))
        assertFalse(told("@Ann", Channel(7, notify = "off"), n = Notify.ALL))
        assertFalse(told("hello", Channel(8, "dm", notify = "off")))
        assertFalse(told("@Ann", Channel(7, notify = "all"), me.copy(dnd_until = "2027-01-01T12:30:00Z")))
        assertTrue(told("@Ann", Channel(7), me.copy(dnd_until = "2027-01-01T11:30:00Z")))
        assertTrue(worthChecking(Channel(7, unread = 1, notify = "all"), Notify.MENTIONS))
        assertFalse(worthChecking(Channel(7, unread = 1, has_mention = true, notify = "off"), Notify.ALL))
        assertFalse(worthChecking(Channel(7, unread = 1), Notify.MENTIONS))
    }

    @Test
    fun doNotDisturbHoursCanCrossMidnight() {
        fun at(hour: Int, minute: Int = 0) = noon.withHour(hour).withMinute(minute)
        val night = Person(1, dnd_from = 1320, dnd_to = 420)
        assertTrue(quiet(night, at(22)))
        assertTrue(quiet(night, at(0)))
        assertTrue(quiet(night, at(6, 59)))
        assertFalse(quiet(night, at(7)))
        assertFalse(quiet(night, at(21, 59)))
        val day = Person(1, dnd_from = 540, dnd_to = 600)
        assertTrue(quiet(day, at(9)))
        assertFalse(quiet(day, at(10)))
        assertFalse(quiet(day, at(8, 59)))
        assertFalse(quiet(Person(1), at(3)))
        assertTrue(quiet(night, noon.withHour(23).withZoneSameLocal(ZoneId.of("America/New_York"))))
    }

    @Test
    fun worksWithAndWithoutTheNewServer() {
        val old = json.decodeFromString<Home>("""{"me":{"id":"1","name":"Ann"},"channels":[{"id":"7","name":"x"}]}""")
        assertFalse(old.basics)
        assertEquals(listOf("Ann"), old.called)
        assertEquals("mentions", old.channels.single().notify)
        val new = json.decodeFromString<Home>(
            """{"me":{"id":"1","name":"Ann","status_emoji":"","dnd_until":null,"dnd_from":1320,"dnd_to":420},"users":[{"id":"1","name":"Ann"},{"id":"2","name":"Cy"},{"id":"3","name":"Bo"}],
               "channels":[{"id":"7","kind":"dm","name":null,"member_ids":[1,2,3],"notify":"off","starred":true,"from_team":false,"archived_at":null},{"id":"8","name":"general"}],
               "archived":[{"id":"9","name":"old","archived_at":"2027-01-01T00:00:00Z"}],"elsewhere":[{"id":"20","kind":"dm","name":null,"workspace_id":"4","notify":"off"}],
               "groups":[{"id":1,"handle":"sales","name":"Sales","createdBy":1,"memberIds":[1]}],"emoji":[{"id":3,"name":"parrot","createdBy":1}],"saved":[5],"mentionNames":["Ann","sales"]}""",
        )
        assertTrue(new.basics)
        assertEquals("Bo, Cy", new.title(new.channels[0]))
        assertTrue(new.channels[0].group && new.channels[0].muted && new.elsewhere.single().muted && new.room(9)!!.archived)
        assertFalse(new.channels[1].archivable)
        fun heard(text: String) = json.decodeFromString<Event>(text)
        val after = listOf(
            """{"type":"me.changed","me":{"id":"1","name":"Ann","dnd_until":"2027-01-02T00:00:00Z"}}""",
            """{"type":"user.status","userId":2,"status_emoji":"x","status_text":"Away","status_until":"2027-01-01T13:00:00Z"}""",
            """{"type":"channel.mine","channelId":7,"notify":"all","starred":false}""",
            """{"type":"channel.read","channelId":7,"unread":4}""",
        ).fold(new) { home, event -> home.after(heard(event)) }
        assertEquals("2027-01-02T00:00:00Z", after.me.dnd_until)
        assertTrue(after.person(2)!!.hasStatus(noon.toInstant()))
        assertFalse(after.person(2)!!.hasStatus(noon.plusHours(2).toInstant()))
        assertEquals(listOf("all", false, 4), after.channels[0].let { listOf(it.notify, it.starred, it.unread) })
        val due = heard("""{"type":"reminder.due","id":4,"note":"","message":{"id":9,"parentId":null,"channelId":7,"workspaceId":1,"author":"Bo","body":"hi"}}""")
        assertNull(due.message)
        assertEquals(7L, due.recalled!!.channelId)
        assertNull(heard("""{"type":"reminder.due","id":4,"note":"call","message":null}""").recalled)
    }

    @Test
    fun customEmojiOnlyWhenTheyExist() {
        val parts = (blocks("go :parrot: at 10:30:45 :nope:", emptyList(), listOf("parrot")).single() as Block.Words).parts
        assertEquals("parrot", parts.single { it.emoji != null }.emoji)
        assertEquals("go :parrot: at 10:30:45 :nope:", parts.joinToString("") { it.text })
    }

    @Test
    fun offersSensibleTimes() {
        assertEquals(listOf("2027-01-02T09:00:00Z", "2027-01-04T09:00:00Z"), sendTimes(noon).map { "${it.second}" })
        assertEquals(1, sendTimes(noon.plusDays(2)).size)
        assertEquals("2027-01-01T12:20:00Z", "${remindTimes(noon).first().second}")
    }

    @Test
    fun formatsMessages() {
        val parts = words("see **bold** and `a_b` at https://x.test/a. @Ann Lee", "Ann", "Ann Lee")
        assertEquals("bold", parts.single { it.bold }.text)
        assertEquals("a_b", parts.single { it.code }.text)
        assertEquals("https://x.test/a", parts.single { it.link != null }.link)
        assertEquals("@Ann Lee", parts.single { it.mention }.text)
        assertEquals("go", words("[**go**](https://x.test)").single().text)
        assertEquals("snake_case_name", words("snake_case_name").single().text)
        val list = blocks("Hi\n- one\n2. two\n> said\n```\nx = **1**\n```", emptyList())
        assertEquals(listOf("", "•", "2.", ""), list.filterIsInstance<Block.Words>().map { it.mark })
        assertEquals("x = **1**", (list.last() as Block.Code).text)
        assertEquals("a b", plainText("**a** [b](https://x.test)"))
    }

    @Test
    fun findsFilesOnlyOnOurDrive() {
        val id = "0f8fad5b-d9cb-469f-a165-70867728950e"
        val file = fileIn("📎 [a (1).PNG](https://drive.x.test/?library=2&preview=$id) · 12 KB\nlook", "https://drive.x.test")!!
        assertEquals(listOf(id, "a (1).PNG", "image", "look", "12 KB"), listOf(file.id, file.name, file.kind, file.note, file.size))
        assertNull(fileIn("📎 [a.png](https://evil.test/?preview=$id)", "https://drive.x.test"))
        assertNull(fileIn("📎 [a.png](https://drive.x.test/?preview=nope)", "https://drive.x.test"))
        assertNull(fileIn("plain", "https://drive.x.test"))
    }

    @Test
    fun keepsTheSessionFresh() {
        assertEquals("a=1; b=2", mergeCookies("a=1; b=2", emptyList()))
        assertEquals("a=9; b=2; c=x=y", mergeCookies("a=1; b=2", listOf("a=9; Path=/; HttpOnly", "c=x=y; Max-Age=60")))
        assertEquals("b=2", mergeCookies("a=1; b=2", listOf("a=; Max-Age=0", "a=z; max-age=0; Path=/")))
    }

    @Test
    fun formatsWhatIsTyped() {
        assertEquals(Typed("a **b** c", 4, 5), wrap(Typed("a b c", 2, 3), "**"))
        assertEquals(Typed("`text`", 1, 5), wrap(Typed("", 0, 0), "`"))
        assertEquals(Typed("one\n- two", 9, 9), lead(Typed("one\ntwo", 7, 7), "- "))
        assertEquals(Typed("> one\ntwo", 2, 2), lead(Typed("one\ntwo", 0, 0), "> "))
        assertEquals(Typed("hi @", 4, 4), insert(Typed("hi ", 3, 3), "@"))
    }

    @Test
    fun cardsAndListsOnlyFromTheSuite() {
        val board = "11111111-1111-4111-8111-111111111111"
        val card = "22222222-2222-4222-8222-222222222222"
        val good = "https://planner.x.test/b/$board?card=$card"
        assertEquals(listOf(card), cardsIn("see $good and $good", "https://planner.x.test"))
        assertEquals(emptyList<String>(), cardsIn("see $good", "https://other.x.test"))
        assertEquals(emptyList<String>(), cardsIn("see $good", ""))
        assertEquals(1, loopsIn("https://loop.x.test/c/$card", "https://loop.x.test").size)
        assertEquals("https://loop.suite.x.test", siblingOf("https://chat.suite.x.test", "loop"))
    }

    @Test
    fun suiteAppsOpenInsideChat() {
        val chat = "https://chat.x.test"
        val file = "0b5e2d2c-1111-4222-8333-444455556666"
        assertEquals("Whiteboard", suiteAppOf(chat, "https://whiteboard.x.test/b/1")?.title)
        assertEquals(true, suiteAppOf(chat, "https://meet.x.test/room/chat-1-ab")?.call)
        assertEquals(false, suiteAppOf(chat, "https://meet.x.test/")?.call)
        assertEquals("https://office.x.test/open?drive=$file", suiteAppOf(chat, "https://drive.x.test/?library=1&preview=$file", "Plan.docx")?.url)
        assertEquals("drive", suiteAppOf(chat, "https://drive.x.test/?preview=$file", "roof.pdf")?.app)
        assertEquals("drive", suiteAppOf(chat, "https://drive.x.test/?preview=%2e%2e", "Plan.docx")?.app)
        for (url in listOf("https://auth.x.test/", "https://planner.x.test/", "http://meet.x.test/", "https://meet.x.test.evil.test/", "https://a@meet.x.test/", "https://meet.x.test:8443/", "javascript:alert(1)", "nonsense ")) assertEquals(url, null, suiteAppOf(chat, url))
    }

    @Test
    fun suiteAppsShareTheGatewaySession() {
        val vault = mapOf("chat.x.test" to "gate=1", "auth.x.test" to "gate=1; login=2")
        assertEquals(listOf("auth.x.test" to "login=2", "x.test" to "gate=1"), suiteCookies(vault, "chat.x.test"))
    }
}
