package cloud.synergytech.chat

import android.app.Application
import android.net.ConnectivityManager
import android.net.Uri
import cloud.synergytech.chat.data.ChatApi
import cloud.synergytech.chat.data.Home
import cloud.synergytech.chat.data.LiveFeed
import cloud.synergytech.chat.data.SessionVault
import cloud.synergytech.chat.notify.ListenService
import cloud.synergytech.chat.notify.Notices
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.SupervisorJob
import java.io.File

enum class Notify { MENTIONS, ALL, OFF }

class ChatApp : Application() {
    val scope = CoroutineScope(SupervisorJob() + Dispatchers.Default)
    val vault by lazy { SessionVault(this) }
    val api by lazy { ChatApi(BuildConfig.SERVER, vault) }
    val live by lazy { LiveFeed(scope, getSystemService(ConnectivityManager::class.java), api::listen) }
    val notices by lazy { Notices(this) }
    private val prefs by lazy { getSharedPreferences("settings", MODE_PRIVATE) }

    val signedIn get() = BuildConfig.SERVER.isNotEmpty() && vault.cookieFor(Uri.parse(BuildConfig.SERVER).host.orEmpty()) != null

    var notify: Notify
        get() = runCatching { Notify.valueOf(prefs.getString("notify", null)!!) }.getOrDefault(Notify.MENTIONS)
        set(value) = prefs.edit().putString("notify", value.name).apply()

    @Volatile
    var home: Home? = null

    @Volatile
    var showing: Long? = null

    override fun onCreate() {
        super.onCreate()
        Notices.prepare(this)
    }

    fun listen() {
        if (signedIn && notify != Notify.OFF) ListenService.start(this) else ListenService.stop(this)
    }

    fun signOut() {
        ListenService.stop(this)
        vault.clear()
        home = null
        showing = null
        notices.clear()
        File(cacheDir, "files").deleteRecursively()
    }
}
