package cloud.synergytech.chat.ui

import android.Manifest
import android.annotation.SuppressLint
import android.app.Activity
import android.content.Context
import android.content.Intent
import android.content.pm.PackageManager
import android.graphics.Bitmap
import android.net.Uri
import android.os.Message
import android.view.View
import android.view.ViewGroup.LayoutParams
import android.view.ViewGroup.LayoutParams.MATCH_PARENT
import android.webkit.CookieManager
import android.webkit.PermissionRequest
import android.webkit.RenderProcessGoneDetail
import android.webkit.URLUtil
import android.webkit.ValueCallback
import android.webkit.WebChromeClient
import android.webkit.WebResourceError
import android.webkit.WebResourceRequest
import android.webkit.WebView
import android.webkit.WebViewClient
import androidx.activity.compose.BackHandler
import androidx.activity.compose.rememberLauncherForActivityResult
import androidx.activity.result.contract.ActivityResultContracts.CreateDocument
import androidx.activity.result.contract.ActivityResultContracts.RequestMultiplePermissions
import androidx.activity.result.contract.ActivityResultContracts.StartActivityForResult
import androidx.compose.foundation.background
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.WindowInsets
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.safeDrawing
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.statusBarsPadding
import androidx.compose.foundation.layout.windowInsetsPadding
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.automirrored.outlined.ArrowBack
import androidx.compose.material.icons.automirrored.outlined.OpenInNew
import androidx.compose.material.icons.outlined.Close
import androidx.compose.material.icons.outlined.Headphones
import androidx.compose.material3.AlertDialog
import androidx.compose.material3.Icon
import androidx.compose.material3.IconButton
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.Surface
import androidx.compose.material3.Text
import androidx.compose.material3.TextButton
import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberUpdatedState
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.platform.LocalUriHandler
import androidx.compose.ui.text.style.TextAlign
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.dp
import androidx.compose.ui.viewinterop.AndroidView
import cloud.synergytech.chat.AppModel
import cloud.synergytech.chat.BuildConfig
import cloud.synergytech.chat.ChatApp
import cloud.synergytech.chat.Stage
import cloud.synergytech.chat.data.SuiteApp
import cloud.synergytech.chat.data.suiteAppOf
import cloud.synergytech.chat.data.suiteCookies
import cloud.synergytech.ui.LoadingState
import cloud.synergytech.ui.PagePadding

private enum class Page { LOADING, SHOWN, OFFLINE, SIGNED_OUT }

private val CAPTURE = mapOf(
    PermissionRequest.RESOURCE_AUDIO_CAPTURE to Manifest.permission.RECORD_AUDIO,
    PermissionRequest.RESOURCE_VIDEO_CAPTURE to Manifest.permission.CAMERA,
)

private const val HIDE_SUITE_BAR =
    "{ const s = new CSSStyleSheet(); s.replaceSync('synergy-app-bar { display: none !important; }'); document.adoptedStyleSheets = [...document.adoptedStyleSheets, s]; }"

@Composable
fun CallBar(model: AppModel) {
    Surface(color = MaterialTheme.colorScheme.secondaryContainer) {
        Row(Modifier.fillMaxWidth().statusBarsPadding().padding(start = 16.dp, end = 4.dp), verticalAlignment = Alignment.CenterVertically) {
            Icon(Icons.Outlined.Headphones, null, Modifier.size(20.dp))
            Text("You're in a huddle", Modifier.weight(1f).padding(start = 12.dp), style = MaterialTheme.typography.titleSmall)
            TextButton({ model.showCall() }) { Text("Return") }
            TextButton({ model.leaveCall() }) { Text("Leave") }
        }
    }
}

@Composable
fun SwitchCallDialog(model: AppModel, next: SuiteApp) {
    AlertDialog(
        onDismissRequest = { model.nextCall = null },
        confirmButton = { TextButton({ model.switchCall(next) }) { Text("Leave and join") } },
        dismissButton = { TextButton({ model.nextCall = null }) { Text("Stay") } },
        title = { Text("Leave your huddle?") },
        text = { Text("You can be in one huddle at a time.") },
    )
}

@SuppressLint("SetJavaScriptEnabled")
@Composable
fun SuiteAppView(model: AppModel, what: SuiteApp, shown: Boolean, hide: () -> Unit, close: () -> Unit) {
    val context = LocalContext.current
    val links by rememberUpdatedState(LocalUriHandler.current)
    val end by rememberUpdatedState(close)
    var page by remember { mutableStateOf(Page.LOADING) }
    var web by remember { mutableStateOf<WebView?>(null) }
    var picking by remember { mutableStateOf<ValueCallback<Array<Uri>>?>(null) }
    var asking by remember { mutableStateOf<PermissionRequest?>(null) }
    var saving by remember { mutableStateOf<String?>(null) }
    val pick = rememberLauncherForActivityResult(StartActivityForResult()) {
        picking?.onReceiveValue(if (it.resultCode == Activity.RESULT_OK) chosen(it.data) else null)
        picking = null
    }
    val ask = rememberLauncherForActivityResult(RequestMultiplePermissions()) {
        asking?.let { request -> answer(context, request) { model.notice = "Turn on the camera and microphone for Chat in the phone's settings to be seen and heard." } }
        asking = null
    }
    val save = rememberLauncherForActivityResult(CreateDocument("*/*")) { to ->
        val from = saving
        saving = null
        if (to != null && from != null) model.saveDownload(from, CookieManager.getInstance().getCookie(from), to)
    }
    fun start() {
        page = Page.LOADING
        web?.loadUrl(what.url)
    }
    BackHandler(shown) {
        if (!what.call && page == Page.SHOWN && web?.canGoBack() == true) web?.goBack() else hide()
    }
    val chrome = remember {
        object : WebChromeClient() {
            override fun onShowFileChooser(view: WebView, callback: ValueCallback<Array<Uri>>, params: FileChooserParams): Boolean {
                picking?.onReceiveValue(null)
                picking = callback
                val intent = params.createIntent().putExtra(Intent.EXTRA_ALLOW_MULTIPLE, params.mode == FileChooserParams.MODE_OPEN_MULTIPLE)
                return runCatching { pick.launch(intent) }.onFailure { picking = null }.isSuccess
            }

            override fun onPermissionRequest(request: PermissionRequest) {
                val wants = request.resources.mapNotNull(CAPTURE::get)
                if (suiteAppOf(BuildConfig.SERVER, request.origin.toString().trimEnd('/'))?.app != "meet" || wants.isEmpty()) return request.deny()
                if (wants.all { context.checkSelfPermission(it) == PackageManager.PERMISSION_GRANTED }) return request.grant(request.resources.filter(CAPTURE::containsKey).toTypedArray())
                asking?.deny()
                asking = request
                ask.launch(wants.toTypedArray())
            }

            override fun onPermissionRequestCanceled(request: PermissionRequest) {
                if (asking == request) asking = null
            }

            override fun onCreateWindow(view: WebView, isDialog: Boolean, isUserGesture: Boolean, result: Message): Boolean {
                if (!isUserGesture) return false
                val probe = WebView(view.context)
                probe.webViewClient = object : WebViewClient() {
                    override fun shouldOverrideUrlLoading(from: WebView, request: WebResourceRequest): Boolean {
                        links.openUri(request.url.toString())
                        from.post(from::destroy)
                        return true
                    }
                }
                (result.obj as WebView.WebViewTransport).webView = probe
                result.sendToTarget()
                return true
            }
        }
    }
    val client = remember {
        object : WebViewClient() {
            private var failed = false

            override fun shouldOverrideUrlLoading(view: WebView, request: WebResourceRequest): Boolean {
                if (!request.isForMainFrame) return false
                val to = request.url.toString()
                if (suiteAppOf(BuildConfig.SERVER, to)?.app == what.app || request.isRedirect || signIn(request.url)) return false
                links.openUri(to)
                return true
            }

            override fun onPageStarted(view: WebView, url: String, favicon: Bitmap?) {
                failed = false
            }

            override fun onPageFinished(view: WebView, url: String) {
                view.evaluateJavascript(HIDE_SUITE_BAR, null)
                if (!failed) page = if (suiteAppOf(BuildConfig.SERVER, url) != null) Page.SHOWN else Page.SIGNED_OUT
            }

            override fun onReceivedError(view: WebView, request: WebResourceRequest, error: WebResourceError) {
                if (!request.isForMainFrame) return
                failed = true
                page = Page.OFFLINE
            }

            override fun onRenderProcessGone(view: WebView, detail: RenderProcessGoneDetail): Boolean {
                model.notice = "${what.title} stopped. Open it again."
                end()
                return true
            }
        }
    }
    Column(if (shown) Modifier.fillMaxSize().background(MaterialTheme.colorScheme.background).windowInsetsPadding(WindowInsets.safeDrawing) else Modifier.size(1.dp)) {
        if (shown) Row(Modifier.fillMaxWidth().padding(horizontal = 4.dp), verticalAlignment = Alignment.CenterVertically) {
            IconButton(hide) { Icon(Icons.AutoMirrored.Outlined.ArrowBack, "Back to Chat") }
            Text(what.title, Modifier.weight(1f).padding(horizontal = 4.dp), style = MaterialTheme.typography.titleMedium, maxLines = 1, overflow = TextOverflow.Ellipsis)
            IconButton({
                val at = web?.url?.takeIf { suiteAppOf(BuildConfig.SERVER, it) != null } ?: what.url
                runCatching { context.startActivity(Intent(Intent.ACTION_VIEW, Uri.parse(at))) }.onFailure { model.notice = "No browser is available." }
            }) { Icon(Icons.AutoMirrored.Outlined.OpenInNew, "Open in the browser") }
            IconButton(close) { Icon(Icons.Outlined.Close, if (what.call) "Leave huddle" else "Close ${what.title}") }
        }
        Box(Modifier.fillMaxSize()) {
            AndroidView(
                modifier = Modifier.fillMaxSize(),
                factory = { at ->
                    WebView(at).apply {
                        layoutParams = LayoutParams(MATCH_PARENT, MATCH_PARENT)
                        settings.javaScriptEnabled = true
                        settings.domStorageEnabled = true
                        settings.allowFileAccess = false
                        settings.allowContentAccess = false
                        settings.mediaPlaybackRequiresUserGesture = false
                        settings.setSupportMultipleWindows(true)
                        settings.setGeolocationEnabled(false)
                        keepScreenOn = what.call
                        CookieManager.getInstance().setAcceptThirdPartyCookies(this, false)
                        webViewClient = client
                        webChromeClient = chrome
                        setDownloadListener { url, _, disposition, type, _ ->
                            if (suiteAppOf(BuildConfig.SERVER, url) != null) {
                                saving = url
                                runCatching { save.launch(URLUtil.guessFileName(url, disposition, type)) }.onFailure { saving = null }
                            } else model.notice = "To keep this file, use Save to Drive, or open it in the browser."
                        }
                        web = this
                        enter(at)
                        start()
                    }
                },
                update = { it.importantForAccessibility = if (shown) View.IMPORTANT_FOR_ACCESSIBILITY_AUTO else View.IMPORTANT_FOR_ACCESSIBILITY_NO_HIDE_DESCENDANTS },
                onRelease = {
                    web = null
                    it.stopLoading()
                    it.destroy()
                    if (model.call == null && model.page == null && model.stage != Stage.SIGNING_IN) forget(null)
                },
            )
            if (shown && page != Page.SHOWN) Box(Modifier.fillMaxSize().background(MaterialTheme.colorScheme.background), contentAlignment = Alignment.Center) {
                if (page == Page.LOADING) LoadingState("Opening ${what.title}")
                else Column(Modifier.padding(PagePadding), Arrangement.spacedBy(12.dp), Alignment.CenterHorizontally) {
                    Text(if (page == Page.OFFLINE) "Can't reach ${what.title}. Check your connection." else "Your sign-in has ended.", textAlign = TextAlign.Center)
                    if (page == Page.OFFLINE) TextButton(::start) { Text("Try again") } else TextButton(model::expired) { Text("Sign in again") }
                }
            }
        }
    }
}

private fun chosen(data: Intent?): Array<Uri>? {
    val many = data?.clipData?.let { clip -> List(clip.itemCount) { clip.getItemAt(it).uri } }.orEmpty().filterNotNull()
    return many.ifEmpty { listOfNotNull(data?.data) }.filter { it.scheme == "content" }.toTypedArray().takeIf { it.isNotEmpty() }
}

private fun answer(context: Context, request: PermissionRequest, refused: () -> Unit) {
    val allowed = request.resources.filter { kind -> CAPTURE[kind]?.let { context.checkSelfPermission(it) == PackageManager.PERMISSION_GRANTED } == true }
    if (allowed.isEmpty()) {
        request.deny()
        refused()
    } else request.grant(allowed.toTypedArray())
}

private fun signIn(page: Uri): Boolean {
    val server = Uri.parse(BuildConfig.SERVER)
    val suite = server.host.orEmpty().substringAfter('.')
    return page.scheme == "https" && page.port == server.port && page.host in listOf("sso.$suite", "auth.$suite")
}

private fun enter(context: Context) {
    val server = Uri.parse(BuildConfig.SERVER)
    val jar = CookieManager.getInstance()
    val shared = server.host.orEmpty().substringAfter('.')
    for ((host, pair) in suiteCookies((context.applicationContext as ChatApp).vault.all(), server.host.orEmpty())) {
        val domain = if (host == shared) "; Domain=$shared" else ""
        jar.setCookie(origin(if (host == shared) server.host.orEmpty() else host, server), "$pair; Path=/; Secure; HttpOnly; SameSite=Lax$domain")
    }
}
