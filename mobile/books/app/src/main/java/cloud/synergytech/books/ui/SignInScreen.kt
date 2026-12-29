package cloud.synergytech.books.ui

import android.annotation.SuppressLint
import android.content.Intent
import android.graphics.Bitmap
import android.net.Uri
import android.view.ViewGroup.LayoutParams
import android.view.ViewGroup.LayoutParams.MATCH_PARENT
import android.webkit.CookieManager
import android.webkit.WebResourceError
import android.webkit.WebResourceRequest
import android.webkit.WebStorage
import android.webkit.WebView
import android.webkit.WebViewClient
import androidx.activity.compose.BackHandler
import androidx.compose.foundation.Image
import androidx.compose.foundation.background
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.widthIn
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.outlined.Close
import androidx.compose.material3.Icon
import androidx.compose.material3.IconButton
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.Text
import androidx.compose.material3.TextButton
import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.res.painterResource
import androidx.compose.ui.text.style.TextAlign
import androidx.compose.ui.unit.dp
import androidx.compose.ui.viewinterop.AndroidView
import cloud.synergytech.books.AppModel
import cloud.synergytech.books.BooksApp
import cloud.synergytech.books.BuildConfig
import cloud.synergytech.books.R
import cloud.synergytech.books.data.loginCookies
import cloud.synergytech.ui.LoadingState
import cloud.synergytech.ui.PagePadding
import cloud.synergytech.ui.PrimaryButton
import cloud.synergytech.ui.SecondaryButton
import cloud.synergytech.ui.SynergyScreen

@Composable
fun WelcomeScreen(model: AppModel) {
    val connected = BuildConfig.SERVER.isNotEmpty()
    SynergyScreen {
        Column(
            Modifier.align(Alignment.Center).widthIn(max = 420.dp).padding(24.dp),
            horizontalAlignment = Alignment.CenterHorizontally,
        ) {
            Image(painterResource(R.drawable.synergy_mark), null, Modifier.height(72.dp))
            Spacer(Modifier.height(20.dp))
            Text("SynergyBooks", style = MaterialTheme.typography.headlineMedium)
            Text(
                "Snap receipts, clear bank lines and approve spending.",
                Modifier.padding(top = 8.dp, bottom = 32.dp),
                style = MaterialTheme.typography.bodyLarge, textAlign = TextAlign.Center, color = MaterialTheme.colorScheme.onSurfaceVariant,
            )
            if (connected) {
                PrimaryButton("Sign in", model::signIn)
                Spacer(Modifier.height(12.dp))
                SecondaryButton("Look around with sample data", model::openSample)
            } else {
                PrimaryButton("Look around with sample data", model::openSample)
                Text(
                    "This build isn't connected to a company's books.",
                    Modifier.padding(top = 16.dp), style = MaterialTheme.typography.bodySmall, color = MaterialTheme.colorScheme.onSurfaceVariant,
                )
            }
        }
    }
}

private class SuiteSignIn(
    private val server: Uri,
    known: Set<String>,
    private val onForm: (Boolean) -> Unit,
    private val onProblem: () -> Unit,
    private val onDone: (Map<String, String>) -> Unit,
) : WebViewClient() {
    private val suite = server.host.orEmpty().substringAfter('.')
    private val seen = known.mapTo(linkedSetOf()) { it to origin(it, server) }
    private var finished = false

    private fun ours(uri: Uri) = uri.scheme == "https" && uri.host.orEmpty().let { it == suite || it.endsWith(".$suite") }

    override fun shouldOverrideUrlLoading(view: WebView, request: WebResourceRequest): Boolean {
        if (ours(request.url)) return false
        if (request.isForMainFrame && request.hasGesture() && request.url.scheme == "https") {
            runCatching { view.context.startActivity(Intent(Intent.ACTION_VIEW, request.url)) }
        }
        return true
    }

    override fun onPageStarted(view: WebView, url: String, favicon: Bitmap?) {
        if (Uri.parse(url).host == server.host) onForm(false)
        Uri.parse(url).takeIf(::ours)?.let { seen += it.host.orEmpty() to origin(it.host.orEmpty(), server) }
    }

    override fun onPageFinished(view: WebView, url: String) {
        val page = Uri.parse(url)
        if (finished || !ours(page)) return
        if (page.host != server.host) {
            view.evaluateJavascript(HIDE_PASSKEY, null)
            onForm(true)
            return
        }
        finished = true
        val jar = CookieManager.getInstance()
        val cookies = seen.mapNotNull { (host, origin) -> jar.getCookie(origin)?.let { host to it } }.toMap()
        forget(view)
        if (cookies[server.host] == null) onProblem() else onDone(cookies)
    }

    override fun onReceivedError(view: WebView, request: WebResourceRequest, error: WebResourceError) {
        if (request.isForMainFrame && !finished) onProblem()
    }
}

private const val HIDE_PASSKEY =
    "if (!window.PublicKeyCredential) document.querySelectorAll('button[type=button]').forEach(b => { if (/passkey/i.test(b.textContent)) b.style.display = 'none' })"

private fun origin(host: String, server: Uri) = "https://$host" + if (server.port > 0) ":${server.port}" else ""

private fun forget(view: WebView?) {
    CookieManager.getInstance().apply { removeAllCookies(null); flush() }
    WebStorage.getInstance().deleteAllData()
    view?.apply { clearCache(true); clearHistory(); clearFormData() }
}

private fun restore(vault: Map<String, String>, server: Uri) {
    val jar = CookieManager.getInstance()
    jar.removeAllCookies(null)
    for ((host, pair) in loginCookies(vault, server.host.orEmpty())) {
        jar.setCookie(origin(host, server), "$pair; Path=/; Secure; HttpOnly; SameSite=Lax")
    }
}

@SuppressLint("SetJavaScriptEnabled")
@Composable
fun SignInScreen(model: AppModel) {
    var form by remember { mutableStateOf(false) }
    var problem by remember { mutableStateOf(false) }
    var web by remember { mutableStateOf<WebView?>(null) }
    val again = model.user != null
    fun start() {
        problem = false
        web?.loadUrl("${BuildConfig.SERVER}/api/auth/me")
    }
    BackHandler { if (web?.canGoBack() == true && form) web?.goBack() else model.cancelSignIn() }
    SynergyScreen {
        Column(Modifier.fillMaxSize()) {
            Row(Modifier.fillMaxWidth().padding(horizontal = 4.dp), verticalAlignment = Alignment.CenterVertically) {
                IconButton(model::cancelSignIn) { Icon(Icons.Outlined.Close, "Cancel sign-in") }
                Text(if (again) "Sign in again" else "Sign in", style = MaterialTheme.typography.titleMedium)
            }
            Box(Modifier.fillMaxSize()) {
                AndroidView(
                    modifier = Modifier.fillMaxSize(),
                    factory = { context ->
                        WebView(context).apply {
                            layoutParams = LayoutParams(MATCH_PARENT, MATCH_PARENT)
                            settings.javaScriptEnabled = true
                            settings.domStorageEnabled = true
                            settings.allowFileAccess = false
                            settings.allowContentAccess = false
                            settings.setGeolocationEnabled(false)
                            CookieManager.getInstance().setAcceptThirdPartyCookies(this, false)
                            val server = Uri.parse(BuildConfig.SERVER)
                            val vault = (context.applicationContext as BooksApp).vault.all()
                            restore(vault, server)
                            webViewClient = SuiteSignIn(server, vault.keys, { form = it }, { problem = true }, model::signedIn)
                            web = this
                            start()
                        }
                    },
                    onRelease = {
                        forget(it)
                        it.destroy()
                    },
                )
                if (problem || !form) {
                    Box(Modifier.fillMaxSize().background(MaterialTheme.colorScheme.background), contentAlignment = Alignment.Center) {
                        if (problem) {
                            Column(Modifier.padding(PagePadding), Arrangement.spacedBy(12.dp), Alignment.CenterHorizontally) {
                                Text("Can't reach the sign-in page. Check your connection.", textAlign = TextAlign.Center)
                                TextButton(::start) { Text("Try again") }
                            }
                        } else LoadingState(if (again) "Signing you back in" else "Opening sign-in")
                    }
                }
            }
        }
    }
}
