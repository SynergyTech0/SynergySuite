package cloud.synergytech.chat

import cloud.synergytech.chat.data.Channel
import cloud.synergytech.chat.data.Event
import cloud.synergytech.chat.data.Home
import cloud.synergytech.chat.data.Message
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
import cloud.synergytech.chat.ui.wrap
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Test

class ChatTest {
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
        fun told(m: Message, c: Channel, n: Notify = Notify.MENTIONS) = worthTelling(m, c, 1, "Ann", n)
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
}
