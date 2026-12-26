package uk.pocketpuck.frostpine

import android.annotation.SuppressLint
import android.net.Uri
import android.os.Build
import android.os.Bundle
import android.view.InputDevice
import android.view.KeyEvent
import android.view.MotionEvent
import android.view.View
import android.view.ViewGroup
import android.view.WindowInsets
import android.view.WindowInsetsController
import android.view.WindowManager
import android.webkit.WebResourceRequest
import android.webkit.WebSettings
import android.webkit.WebView
import android.webkit.WebViewClient
import androidx.activity.ComponentActivity
import androidx.activity.compose.BackHandler
import androidx.activity.compose.setContent
import androidx.activity.enableEdgeToEdge
import androidx.activity.result.contract.ActivityResultContracts
import androidx.compose.foundation.background
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.runtime.Composable
import androidx.compose.ui.Modifier
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.viewinterop.AndroidView
import org.json.JSONObject
import uk.pocketpuck.frostpine.bridge.HapticBridge
import uk.pocketpuck.frostpine.bridge.HostBridge
import uk.pocketpuck.frostpine.bridge.StorageBridge
import uk.pocketpuck.frostpine.ui.theme.PondDeep
import uk.pocketpuck.frostpine.ui.theme.SlapshotPinesTheme
import java.io.BufferedReader
import java.io.InputStreamReader
import java.text.SimpleDateFormat
import java.util.Date
import java.util.Locale
import kotlin.math.abs

/**
 * Jetpack Compose host for Slapshot Pines 4.6.0.
 * Preserves:
 * - Authentic isometric WebView engine with #102B37 immersion & cutout support
 * - Durable native Android SharedPreferences save mirror (PocketPuckStorage)
 * - Zero-permission Storage Access Framework (SAF) JSON backup export & import
 * - Bluetooth / USB hardware gamepad routing (stick + A/X/B/Y/L1/R1/START)
 * - Native haptic feedback, host exit, predictive back, and audio pause/resume
 */
class MainActivity : ComponentActivity() {
    companion object {
        private const val ASSET_PREFIX = "file:///android_asset/"
        private const val ENTRY_URL = ASSET_PREFIX + "index.html"
        private const val BACKGROUND_COLOR = 0xFF102B37.toInt()
    }

    private var rink: WebView? = null
    private var haptics: HapticBridge? = null
    private var host: HostBridge? = null
    private var storage: StorageBridge? = null
    private var pendingExportJson: String? = null

    private val exportBackupLauncher = registerForActivityResult(
        ActivityResultContracts.CreateDocument("application/json")
    ) { uri: Uri? ->
        val payload = pendingExportJson
        pendingExportJson = null
        if (uri != null && payload != null) {
            val ok = runCatching {
                requireNotNull(contentResolver.openOutputStream(uri, "wt")).use { out ->
                    out.write(payload.toByteArray(Charsets.UTF_8))
                    out.flush()
                }
                true
            }.getOrDefault(false)
            notifyJsBackupResult(
                "export",
                ok,
                if (ok) "Backup exported safely." else "Could not write backup file."
            )
        }
    }

    private val importBackupLauncher = registerForActivityResult(
        ActivityResultContracts.OpenDocument()
    ) { uri: Uri? ->
        if (uri == null) return@registerForActivityResult
        val readResult = runCatching {
            contentResolver.openInputStream(uri)?.use { input ->
                val reader = BufferedReader(InputStreamReader(input, Charsets.UTF_8))
                val chunk = CharArray(8192)
                buildString {
                    while (true) {
                        val n = reader.read(chunk)
                        if (n < 0) break
                        require(length + n <= 4 * 1024 * 1024)
                        append(chunk, 0, n)
                    }
                }
            }
        }.getOrNull()
        if (readResult != null && readResult.isNotBlank()) {
            val quoted = JSONObject.quote(readResult)
            rink?.evaluateJavascript(
                "if(window.SlapshotBackup){window.SlapshotBackup.onNativeImport($quoted);}",
                null
            )
        } else {
            notifyJsBackupResult("import", false, "Backup file was empty, too large or unreadable.")
        }
    }

    override fun onCreate(savedInstanceState: Bundle?) {
        enableEdgeToEdge()
        super.onCreate(savedInstanceState)

        window.addFlags(WindowManager.LayoutParams.FLAG_KEEP_SCREEN_ON)
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.P) {
            val attrs = window.attributes
            attrs.layoutInDisplayCutoutMode =
                WindowManager.LayoutParams.LAYOUT_IN_DISPLAY_CUTOUT_MODE_SHORT_EDGES
            window.attributes = attrs
        }

        haptics = HapticBridge(this)
        host = HostBridge(this)
        storage = StorageBridge(
            context = this,
            onExportBackup = { payload -> runOnUiThread { launchExportBackup(payload) } },
            onImportBackup = { runOnUiThread { launchImportBackup() } }
        )

        setContent {
            SlapshotPinesTheme {
                BackHandler {
                    dispatchBackToGame()
                }
                SlapshotRinkHost(
                    createWebView = { context ->
                        createConfiguredWebView(context).also { rink = it }
                    }
                )
            }
        }

        applyImmersiveMode()
    }

    @SuppressLint("SetJavaScriptEnabled")
    private fun createConfiguredWebView(context: android.content.Context): WebView {
        return WebView(context).apply {
            layoutParams = ViewGroup.LayoutParams(
                ViewGroup.LayoutParams.MATCH_PARENT,
                ViewGroup.LayoutParams.MATCH_PARENT
            )
            setBackgroundColor(BACKGROUND_COLOR)
            overScrollMode = View.OVER_SCROLL_NEVER
            isHorizontalScrollBarEnabled = false
            isVerticalScrollBarEnabled = false
            isHapticFeedbackEnabled = false
            isLongClickable = false
            setOnLongClickListener { true }
            haptics?.let { addJavascriptInterface(it, "PocketPuckHaptics") }
            host?.let { addJavascriptInterface(it, "PocketPuckHost") }
            storage?.let { addJavascriptInterface(it, "PocketPuckStorage") }
            if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) {
                setRendererPriorityPolicy(WebView.RENDERER_PRIORITY_IMPORTANT, true)
            }
            settings.apply {
                javaScriptEnabled = true
                domStorageEnabled = true
                allowFileAccess = false
                allowContentAccess = false
                blockNetworkLoads = true
                setSupportZoom(false)
                builtInZoomControls = false
                displayZoomControls = false
                useWideViewPort = false
                loadWithOverviewMode = false
                setGeolocationEnabled(false)
                @Suppress("DEPRECATION")
                databaseEnabled = false
                textZoom = 100
                mediaPlaybackRequiresUserGesture = false
                cacheMode = WebSettings.LOAD_NO_CACHE
            }
            webViewClient = object : WebViewClient() {
                override fun shouldOverrideUrlLoading(
                    view: WebView?,
                    request: WebResourceRequest?
                ): Boolean {
                    val url = request?.url?.toString() ?: ""
                    return !url.startsWith(ASSET_PREFIX)
                }

                override fun onPageFinished(view: WebView?, url: String?) {
                    super.onPageFinished(view, url)
                    applyImmersiveMode()
                }
            }
            loadUrl(ENTRY_URL)
        }
    }

    // --- Hardware Gamepad / Bluetooth Controller Routing ---

    override fun onGenericMotionEvent(event: MotionEvent): Boolean {
        val isJoystick = (event.source and InputDevice.SOURCE_JOYSTICK) == InputDevice.SOURCE_JOYSTICK
        if (isJoystick && event.action == MotionEvent.ACTION_MOVE) {
            val x = event.getAxisValue(MotionEvent.AXIS_X)
            val y = event.getAxisValue(MotionEvent.AXIS_Y)
            val hx = event.getAxisValue(MotionEvent.AXIS_HAT_X)
            val hy = event.getAxisValue(MotionEvent.AXIS_HAT_Y)
            val finalX = if (abs(x) >= 0.08f) x else hx
            val finalY = if (abs(y) >= 0.08f) y else hy
            val r2 = event.getAxisValue(MotionEvent.AXIS_RTRIGGER)
            val js = String.format(
                Locale.US,
                "if(window.SlapshotGamepad){window.SlapshotGamepad.axis(%.3f,%.3f,%.3f);}",
                finalX.coerceIn(-1f, 1f),
                finalY.coerceIn(-1f, 1f),
                r2.coerceIn(0f, 1f)
            )
            rink?.evaluateJavascript(js, null)
            return true
        }
        return super.onGenericMotionEvent(event)
    }

    override fun onKeyDown(keyCode: Int, event: KeyEvent): Boolean {
        if (event.repeatCount > 0) return true
        val mapped = mapGamepadKey(keyCode)
        if (mapped != null) {
            rink?.evaluateJavascript(
                "if(window.SlapshotGamepad){window.SlapshotGamepad.button('$mapped',true);}",
                null
            )
            return true
        }
        return super.onKeyDown(keyCode, event)
    }

    override fun onKeyUp(keyCode: Int, event: KeyEvent): Boolean {
        val mapped = mapGamepadKey(keyCode)
        if (mapped != null) {
            rink?.evaluateJavascript(
                "if(window.SlapshotGamepad){window.SlapshotGamepad.button('$mapped',false);}",
                null
            )
            return true
        }
        return super.onKeyUp(keyCode, event)
    }

    private fun mapGamepadKey(keyCode: Int): String? = when (keyCode) {
        KeyEvent.KEYCODE_BUTTON_A -> "pass"
        KeyEvent.KEYCODE_BUTTON_X -> "shoot"
        KeyEvent.KEYCODE_BUTTON_B, KeyEvent.KEYCODE_BUTTON_R1 -> "sprint"
        KeyEvent.KEYCODE_BUTTON_Y, KeyEvent.KEYCODE_BUTTON_L1 -> "switch"
        KeyEvent.KEYCODE_BUTTON_START -> "pause"
        KeyEvent.KEYCODE_BUTTON_SELECT -> "back"
        else -> null
    }

    // --- Zero-Permission SAF Backup Export / Import ---

    private fun launchExportBackup(jsonPayload: String) {
        pendingExportJson = jsonPayload
        val stamp = SimpleDateFormat("yyyyMMdd", Locale.US).format(Date())
        exportBackupLauncher.launch("slapshot-pines-backup-$stamp.json")
    }

    private fun launchImportBackup() {
        importBackupLauncher.launch(arrayOf("application/json", "text/plain"))
    }

    private fun notifyJsBackupResult(kind: String, ok: Boolean, message: String) {
        val qMsg = JSONObject.quote(message)
        rink?.evaluateJavascript(
            "if(window.SlapshotBackup){window.SlapshotBackup.onNativeStatus('$kind',$ok,$qMsg);}",
            null
        )
    }

    // --- Lifecycle & System Bars ---

    private fun dispatchBackToGame() {
        rink?.evaluateJavascript(
            "if (typeof handleAndroidBack === 'function') { handleAndroidBack(); }",
            null
        )
    }

    override fun onWindowFocusChanged(hasFocus: Boolean) {
        super.onWindowFocusChanged(hasFocus)
        if (hasFocus) {
            applyImmersiveMode()
        }
    }

    @Suppress("DEPRECATION")
    private fun applyImmersiveMode() {
        if (Build.VERSION.SDK_INT >= 30) {
            window.setDecorFitsSystemWindows(false)
            window.insetsController?.apply {
                hide(WindowInsets.Type.systemBars())
                systemBarsBehavior = WindowInsetsController.BEHAVIOR_SHOW_TRANSIENT_BARS_BY_SWIPE
            }
        } else {
            window.decorView.systemUiVisibility = View.SYSTEM_UI_FLAG_IMMERSIVE_STICKY or
                View.SYSTEM_UI_FLAG_LAYOUT_STABLE or View.SYSTEM_UI_FLAG_FULLSCREEN or
                View.SYSTEM_UI_FLAG_HIDE_NAVIGATION or View.SYSTEM_UI_FLAG_LAYOUT_HIDE_NAVIGATION or
                View.SYSTEM_UI_FLAG_LAYOUT_FULLSCREEN
        }
    }

    override fun onPause() {
        rink?.let { webView ->
            webView.evaluateJavascript(
                "if (typeof handleAppPause === 'function') { handleAppPause(); } if (window.PocketPuckAudio) { window.PocketPuckAudio.backgroundMode(true); }",
                null
            )
            webView.onPause()
        }
        super.onPause()
    }

    override fun onResume() {
        super.onResume()
        applyImmersiveMode()
        rink?.let { webView ->
            webView.onResume()
            webView.evaluateJavascript(
                "if (window.PocketPuckAudio) { window.PocketPuckAudio.backgroundMode(false); }",
                null
            )
        }
    }

    override fun onDestroy() {
        rink?.let { webView ->
            (webView.parent as? ViewGroup)?.removeView(webView)
            webView.removeJavascriptInterface("PocketPuckHaptics")
            webView.removeJavascriptInterface("PocketPuckHost")
            webView.removeJavascriptInterface("PocketPuckStorage")
            webView.stopLoading()
            webView.destroy()
        }
        rink = null
        haptics = null
        host = null
        storage = null
        super.onDestroy()
    }
}

@Composable
private fun SlapshotRinkHost(
    createWebView: (android.content.Context) -> WebView
) {
    Box(
        modifier = Modifier
            .fillMaxSize()
            .background(PondDeep)
            .testTag("slapshot_rink_container")
    ) {
        AndroidView(
            factory = createWebView,
            modifier = Modifier
                .fillMaxSize()
                .testTag("slapshot_rink_webview")
        )
    }
}
