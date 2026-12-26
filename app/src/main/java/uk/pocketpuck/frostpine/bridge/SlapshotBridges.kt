package uk.pocketpuck.frostpine.bridge

import android.app.Activity
import android.app.ActivityManager
import android.content.Context
import android.os.Build
import android.os.VibrationEffect
import android.os.Vibrator
import android.os.VibratorManager
import android.webkit.JavascriptInterface
import org.json.JSONObject

class HostBridge(private val activity: Activity) {
    @JavascriptInterface
    fun exitApp() {
        activity.runOnUiThread { activity.finishAndRemoveTask() }
    }

    @JavascriptInterface
    fun getDeviceProfile(): String {
        val am = activity.applicationContext.getSystemService(Context.ACTIVITY_SERVICE) as? ActivityManager
        val mi = ActivityManager.MemoryInfo()
        am?.getMemoryInfo(mi)
        val ramMb = (mi.totalMem / (1024L * 1024L)).toInt()
        val lowRam = am?.isLowRamDevice ?: false
        val cores = Runtime.getRuntime().availableProcessors()
        return JSONObject().apply {
            put("ramMb", ramMb)
            put("lowRam", lowRam)
            put("cores", cores)
            put("sdk", Build.VERSION.SDK_INT)
        }.toString()
    }
}

class StorageBridge(
    context: Context,
    private val onExportBackup: (String) -> Unit,
    private val onImportBackup: () -> Unit
) {
    companion object {
        private const val SAVE_PREFS = "slapshot_pines_v4_saves"
    }

    private val prefs = context.applicationContext.getSharedPreferences(SAVE_PREFS, Context.MODE_PRIVATE)

    @JavascriptInterface
    fun getItem(key: String): String? = prefs.getString(key, null)

    @JavascriptInterface
    fun setItem(key: String, value: String) {
        prefs.edit().putString(key, value).apply()
    }

    @JavascriptInterface
    fun removeItem(key: String) {
        prefs.edit().remove(key).apply()
    }

    @JavascriptInterface
    fun getAllJson(): String {
        val obj = JSONObject()
        for ((k, v) in prefs.all) {
            if (v is String) obj.put(k, v)
        }
        return obj.toString()
    }

    @JavascriptInterface
    fun exportBackup(jsonPayload: String) {
        onExportBackup(jsonPayload)
    }

    @JavascriptInterface
    fun importBackup() {
        onImportBackup()
    }
}

class HapticBridge(context: Context) {
    private val vibrator: Vibrator? = run {
        val appCtx = context.applicationContext
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.S) {
            val manager = appCtx.getSystemService(Context.VIBRATOR_MANAGER_SERVICE) as? VibratorManager
            manager?.defaultVibrator
        } else {
            @Suppress("DEPRECATION")
            appCtx.getSystemService(Context.VIBRATOR_SERVICE) as? Vibrator
        }
    }

    @JavascriptInterface
    fun vibrate(durationMs: Int, amplitude: Int) {
        val v = vibrator ?: return
        if (!v.hasVibrator()) return
        val clampedMs = durationMs.toLong().coerceIn(8L, 180L)
        val clampedAmp = amplitude.coerceIn(1, 255)
        try {
            if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) {
                v.vibrate(VibrationEffect.createOneShot(clampedMs, clampedAmp))
            } else {
                @Suppress("DEPRECATION")
                v.vibrate(clampedMs)
            }
        } catch (_: SecurityException) {
        } catch (_: IllegalArgumentException) {
        }
    }
}
