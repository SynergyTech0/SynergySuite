package cloud.synergytech.books

import cloud.synergytech.books.data.loginCookies
import org.junit.Assert.assertEquals
import org.junit.Test

class LoginCookiesTest {
    @Test
    fun renewingKeepsTheLoginButNotTheOldGatewaySession() {
        val vault = mapOf(
            "auth.example.com" to "_oauth2_proxy=old; sid=me",
            "sso.example.com" to "_oauth2_proxy=old",
            "books.example.com" to "_oauth2_proxy=old",
        )
        assertEquals(listOf("auth.example.com" to "sid=me"), loginCookies(vault, "books.example.com"))
    }
}
