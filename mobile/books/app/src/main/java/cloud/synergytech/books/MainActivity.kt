package cloud.synergytech.books

import android.app.KeyguardManager
import android.content.Intent
import android.hardware.biometrics.BiometricManager.Authenticators.BIOMETRIC_WEAK
import android.hardware.biometrics.BiometricManager.Authenticators.DEVICE_CREDENTIAL
import android.hardware.biometrics.BiometricPrompt
import android.net.Uri
import android.os.Build
import android.os.Bundle
import android.os.CancellationSignal
import android.os.SystemClock
import androidx.activity.ComponentActivity
import androidx.activity.compose.setContent
import androidx.activity.enableEdgeToEdge
import androidx.activity.result.contract.ActivityResultContracts.StartActivityForResult
import androidx.activity.viewModels
import androidx.compose.runtime.mutableStateOf
import cloud.synergytech.books.ui.BooksRoot
import cloud.synergytech.ui.SynergyTheme

class MainActivity : ComponentActivity() {
    private val model: AppModel by viewModels()
    private val snapRequested = mutableStateOf(false)
    private var leftAt = 0L
    private var asking = false

    private val confirmCredential = registerForActivityResult(StartActivityForResult()) {
        asking = false
        if (it.resultCode == RESULT_OK) model.locked = false
    }

    override fun onCreate(savedInstanceState: Bundle?) {
        super.onCreate(savedInstanceState)
        enableEdgeToEdge()
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.TIRAMISU) setRecentsScreenshotEnabled(false)
        if (savedInstanceState == null) {
            model.locked = shouldLock()
            handle(intent)
        }
        setContent {
            SynergyTheme { BooksRoot(model, snapRequested, ::unlock) }
        }
    }

    override fun onNewIntent(intent: Intent) {
        super.onNewIntent(intent)
        handle(intent)
    }

    override fun onStart() {
        super.onStart()
        if (leftAt > 0 && SystemClock.elapsedRealtime() - leftAt > LOCK_AFTER && shouldLock()) model.locked = true
        leftAt = 0
    }

    override fun onStop() {
        super.onStop()
        if (!isChangingConfigurations) leftAt = SystemClock.elapsedRealtime()
    }

    private fun handle(intent: Intent) {
        when (intent.action) {
            ACTION_SNAP -> snapRequested.value = true
            Intent.ACTION_SEND -> sharedFile(intent)?.let(model::receipt)
        }
        setIntent(Intent(Intent.ACTION_MAIN))
    }

    private fun sharedFile(intent: Intent): Uri? {
        val uri = if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.TIRAMISU) {
            intent.getParcelableExtra(Intent.EXTRA_STREAM, Uri::class.java)
        } else {
            @Suppress("DEPRECATION")
            intent.getParcelableExtra(Intent.EXTRA_STREAM)
        }
        return uri?.takeIf { it.scheme == "content" && it.authority?.startsWith(packageName) == false }
    }

    private fun shouldLock() = model.lockOn && !model.sample && model.stage == Stage.READY &&
        getSystemService(KeyguardManager::class.java).isDeviceSecure

    private fun unlock() {
        if (asking || !model.locked) return
        val keyguard = getSystemService(KeyguardManager::class.java)
        if (!keyguard.isDeviceSecure) {
            model.locked = false
            return
        }
        asking = true
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.R) {
            BiometricPrompt.Builder(this)
                .setTitle("Open SynergyBooks")
                .setAllowedAuthenticators(BIOMETRIC_WEAK or DEVICE_CREDENTIAL)
                .build()
                .authenticate(
                    CancellationSignal(), mainExecutor,
                    object : BiometricPrompt.AuthenticationCallback() {
                        override fun onAuthenticationSucceeded(result: BiometricPrompt.AuthenticationResult?) {
                            asking = false
                            model.locked = false
                        }

                        override fun onAuthenticationError(code: Int, message: CharSequence?) {
                            asking = false
                        }
                    },
                )
        } else {
            @Suppress("DEPRECATION")
            confirmCredential.launch(keyguard.createConfirmDeviceCredentialIntent("Open SynergyBooks", null))
        }
    }

    private companion object {
        const val ACTION_SNAP = "cloud.synergytech.books.SNAP"
        const val LOCK_AFTER = 120_000L
    }
}
