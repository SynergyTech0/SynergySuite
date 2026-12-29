package cloud.synergytech.books.ui

import android.net.Uri
import androidx.activity.compose.BackHandler
import androidx.activity.compose.rememberLauncherForActivityResult
import androidx.activity.result.PickVisualMediaRequest
import androidx.activity.result.contract.ActivityResultContracts.PickVisualMedia
import androidx.activity.result.contract.ActivityResultContracts.TakePicture
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.layout.navigationBarsPadding
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.widthIn
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.outlined.AccountBalance
import androidx.compose.material.icons.outlined.Check
import androidx.compose.material.icons.outlined.CheckCircle
import androidx.compose.material.icons.outlined.Home
import androidx.compose.material.icons.outlined.Lock
import androidx.compose.material.icons.outlined.MoreVert
import androidx.compose.material.icons.outlined.PhotoCamera
import androidx.compose.material3.Badge
import androidx.compose.material3.BadgedBox
import androidx.compose.material3.ExperimentalMaterial3Api
import androidx.compose.material3.Icon
import androidx.compose.material3.IconButton
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.ModalBottomSheet
import androidx.compose.material3.NavigationBar
import androidx.compose.material3.NavigationBarItem
import androidx.compose.material3.Scaffold
import androidx.compose.material3.SnackbarDuration
import androidx.compose.material3.SnackbarHost
import androidx.compose.material3.SnackbarHostState
import androidx.compose.material3.SnackbarResult
import androidx.compose.material3.Surface
import androidx.compose.material3.Switch
import androidx.compose.material3.Text
import androidx.compose.material3.TopAppBar
import androidx.compose.material3.pulltorefresh.PullToRefreshBox
import androidx.compose.runtime.Composable
import androidx.compose.runtime.CompositionLocalProvider
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.MutableState
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberCoroutineScope
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.graphics.vector.ImageVector
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.dp
import androidx.core.content.FileProvider
import cloud.synergytech.books.AppModel
import cloud.synergytech.books.BuildConfig
import cloud.synergytech.books.Stage
import cloud.synergytech.books.Tab
import cloud.synergytech.books.data.Expense
import cloud.synergytech.books.receipt.ReceiptPhotos
import cloud.synergytech.ui.PagePadding
import cloud.synergytech.ui.PrimaryButton
import cloud.synergytech.ui.SecondaryButton
import cloud.synergytech.ui.SynergyScreen
import java.io.File
import kotlinx.coroutines.launch

@Composable
fun BooksRoot(model: AppModel, snapRequested: MutableState<Boolean>, onUnlock: () -> Unit) {
    val snackbar = remember { SnackbarHostState() }
    val scope = rememberCoroutineScope()
    LaunchedEffect(model.notice) {
        model.notice?.let {
            val ids = model.undoable
            model.notice = null
            model.undoable = emptyList()
            snackbar.currentSnackbarData?.dismiss()
            scope.launch {
                val answer = snackbar.showSnackbar(
                    it, actionLabel = if (ids.isEmpty()) null else "Undo",
                    duration = if (ids.isEmpty()) SnackbarDuration.Short else SnackbarDuration.Long,
                )
                if (answer == SnackbarResult.ActionPerformed) model.undo(ids)
            }
        }
    }
    val snap = rememberSnap(model)
    LaunchedEffect(snapRequested.value, model.stage, model.locked, model.loadedOnce) {
        if (snapRequested.value && model.stage == Stage.READY && !model.locked && model.loadedOnce) {
            snapRequested.value = false
            if (model.draft == null) snap.camera()
        }
    }
    CompositionLocalProvider(LocalCurrency provides (model.company?.currency ?: "USD")) {
        Surface(color = MaterialTheme.colorScheme.background) {
            when {
                model.locked -> LockScreen(onUnlock, model::signOut)
                model.stage == Stage.WELCOME -> WelcomeScreen(model)
                model.stage == Stage.SIGNING_IN -> SignInScreen(model)
                model.stage == Stage.READY -> model.draft?.let { ReceiptScreen(model, it) } ?: MainScreen(model, snap)
            }
            if (model.stage != Stage.READY || model.draft != null) {
                Box(Modifier.fillMaxSize().navigationBarsPadding(), contentAlignment = Alignment.BottomCenter) { SnackbarHost(snackbar) }
            }
        }
        if (model.stage == Stage.READY && model.draft == null && !model.locked) {
            Box(Modifier.fillMaxSize().navigationBarsPadding().padding(bottom = 84.dp), contentAlignment = Alignment.BottomCenter) { SnackbarHost(snackbar) }
        }
    }
}

private class Snap(val camera: () -> Unit, val library: () -> Unit)

@Composable
private fun rememberSnap(model: AppModel): Snap {
    val context = LocalContext.current
    var shot by rememberSaveable { mutableStateOf<String?>(null) }
    val camera = rememberLauncherForActivityResult(TakePicture()) { taken ->
        val file = shot?.let(::File)
        shot = null
        if (taken && file != null) model.receipt(FileProvider.getUriForFile(context, "${context.packageName}.photos", file))
    }
    val library = rememberLauncherForActivityResult(PickVisualMedia()) { uri: Uri? -> uri?.let(model::receipt) }
    return remember {
        Snap(
            camera = {
                val file = ReceiptPhotos.newShot(context)
                shot = file.path
                runCatching { camera.launch(FileProvider.getUriForFile(context, "${context.packageName}.photos", file)) }
                    .onFailure { model.notice = "No camera app was found. Pick a photo instead." }
            },
            library = { library.launch(PickVisualMediaRequest(PickVisualMedia.ImageOnly)) },
        )
    }
}

@Composable
private fun LockScreen(onUnlock: () -> Unit, onSignOut: () -> Unit) {
    LaunchedEffect(Unit) { onUnlock() }
    SynergyScreen {
        Column(Modifier.align(Alignment.Center).widthIn(max = 420.dp).padding(24.dp), Arrangement.spacedBy(16.dp), Alignment.CenterHorizontally) {
            Icon(Icons.Outlined.Lock, null, Modifier.size(40.dp), MaterialTheme.colorScheme.primary)
            Text("SynergyBooks is locked", style = MaterialTheme.typography.titleLarge)
            PrimaryButton("Unlock", onUnlock)
            SecondaryButton("Sign out", onSignOut)
        }
    }
}

@OptIn(ExperimentalMaterial3Api::class)
@Composable
private fun MainScreen(model: AppModel, snap: Snap) {
    var menu by remember { mutableStateOf(false) }
    var snapping by remember { mutableStateOf(false) }
    var openExpense by remember { mutableStateOf<Expense?>(null) }
    val handlesMoney = model.user?.handlesMoney == true
    BackHandler(model.tab != Tab.HOME) { model.tab = Tab.HOME }
    Scaffold(
        topBar = {
            TopAppBar(
                title = {
                    Column {
                        Text(model.company?.name ?: "SynergyBooks", maxLines = 1, overflow = TextOverflow.Ellipsis, style = MaterialTheme.typography.titleLarge)
                        if (model.sample) Text("Sample data, nothing here is real", style = MaterialTheme.typography.labelSmall, color = MaterialTheme.colorScheme.primary)
                    }
                },
                actions = { IconButton({ menu = true }) { Icon(Icons.Outlined.MoreVert, "Menu") } },
            )
        },
        bottomBar = {
            NavigationBar {
                @Composable
                fun tab(tab: Tab, icon: ImageVector, label: String, waiting: Int) = NavigationBarItem(
                    selected = model.tab == tab, onClick = { model.tab = tab }, label = { Text(label) },
                    icon = { BadgedBox(badge = { if (waiting > 0) Badge { Text(if (waiting > 99) "99+" else "$waiting") } }) { Icon(icon, null) } },
                )
                tab(Tab.HOME, Icons.Outlined.Home, "Home", 0)
                NavigationBarItem(
                    selected = false, onClick = { snap.camera() }, label = { Text("Snap") },
                    icon = {
                        Surface(shape = MaterialTheme.shapes.large, color = MaterialTheme.colorScheme.primary) {
                            Icon(Icons.Outlined.PhotoCamera, "Snap a receipt", Modifier.padding(horizontal = 16.dp, vertical = 4.dp), MaterialTheme.colorScheme.onPrimary)
                        }
                    },
                )
                if (handlesMoney) {
                    tab(Tab.BANK, Icons.Outlined.AccountBalance, "Bank", model.linesTotal)
                    tab(Tab.APPROVE, Icons.Outlined.CheckCircle, "Approve", model.toApprove.size + model.billsToApprove.size)
                }
            }
        },
    ) { inside ->
        PullToRefreshBox(model.loading && model.loadedOnce, model::refresh, Modifier.padding(inside).fillMaxSize()) {
            Box(Modifier.align(Alignment.TopCenter).widthIn(max = 640.dp).fillMaxSize()) {
                when (model.tab) {
                    Tab.HOME -> HomeScreen(model, { openExpense = it }, { snapping = true })
                    Tab.BANK -> BankScreen(model)
                    Tab.APPROVE -> ApproveScreen(model) { openExpense = it }
                }
            }
        }
    }
    openExpense?.let { ExpenseSheet(model, it) { openExpense = null } }
    if (snapping) OtherWays({ snapping = false; snap.library() }, { snapping = false; model.typedExpense() }, { snapping = false })
    if (menu) MenuSheet(model) { menu = false }
}

@OptIn(ExperimentalMaterial3Api::class)
@Composable
private fun OtherWays(onLibrary: () -> Unit, onType: () -> Unit, onClose: () -> Unit) {
    ModalBottomSheet(onClose) {
        Column(Modifier.padding(PagePadding).navigationBarsPadding(), Arrangement.spacedBy(10.dp)) {
            PrimaryButton("Pick a photo", onLibrary)
            SecondaryButton("Type it in", onType)
        }
    }
}

@OptIn(ExperimentalMaterial3Api::class)
@Composable
private fun MenuSheet(model: AppModel, onClose: () -> Unit) {
    ModalBottomSheet(onClose) {
        Column(Modifier.padding(horizontal = PagePadding).navigationBarsPadding(), Arrangement.spacedBy(12.dp)) {
            model.user?.let { Text(it.email, style = MaterialTheme.typography.titleMedium) }
            if (model.companies.size > 1) {
                model.companies.forEach { company ->
                    Surface({ if (!company.current) model.switchCompany(company.id); onClose() }) {
                        Row(Modifier.fillMaxWidth().heightIn(min = 48.dp), verticalAlignment = Alignment.CenterVertically) {
                            Text(company.name, Modifier.weight(1f))
                            if (company.current) Icon(Icons.Outlined.Check, "Open now", tint = MaterialTheme.colorScheme.primary)
                        }
                    }
                }
            }
            if (!model.sample) {
                Row(Modifier.fillMaxWidth(), Arrangement.spacedBy(12.dp), Alignment.CenterVertically) {
                    Column(Modifier.weight(1f)) {
                        Text("Lock the app")
                        Text("Asks for your fingerprint, face or phone PIN", style = MaterialTheme.typography.bodySmall, color = MaterialTheme.colorScheme.onSurfaceVariant)
                    }
                    Switch(model.lockOn, model::setLock)
                }
            }
            Text(READER_NOTICE, style = MaterialTheme.typography.bodySmall, color = MaterialTheme.colorScheme.onSurfaceVariant)
            SecondaryButton(if (model.sample) "Leave sample data" else "Sign out", { onClose(); model.signOut() })
            Text("Version ${BuildConfig.VERSION_NAME}", Modifier.padding(bottom = 16.dp), style = MaterialTheme.typography.labelSmall, color = MaterialTheme.colorScheme.onSurfaceVariant)
        }
    }
}
