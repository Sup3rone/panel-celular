package net.panelcelular.app

import android.content.Context
import android.net.Uri
import android.webkit.WebSettings

/**
 * Lo que la app recuerda entre arranques (SharedPreferences "panel").
 *
 * Hoy el panel solo llega por el cable: `adb reverse` hace que el localhost:<puerto> del equipo
 * sea el servidor de la PC. La dirección se guarda entera ([urlPanel]) para que la fase por
 * Wi-Fi solo tenga que escribir aquí otra dirección y ampliar [esDelPanel] (y
 * res/xml/network_security_config.xml, que hoy solo deja HTTP hacia este mismo equipo).
 */
class Ajustes(contexto: Context) {
    private val prefs = contexto.applicationContext.getSharedPreferences("panel", Context.MODE_PRIVATE)

    /** Dirección del panel. La PC puede cambiarla al abrir la app (otro puerto, ?equipo=<serie>). */
    var urlPanel: String
        get() = prefs.getString(CLAVE_URL, null)?.takeIf { esLocal(Uri.parse(it)) } ?: URL_INICIAL
        set(valor) = prefs.edit().putString(CLAVE_URL, valor).apply()

    /** Abrir la app al encender el equipo (BOOT_COMPLETED). */
    var abrirAlEncender: Boolean
        get() = prefs.getBoolean(CLAVE_ENCENDER, true)
        set(valor) = prefs.edit().putBoolean(CLAVE_ENCENDER, valor).apply()

    /** Abrir la app al conectar la corriente o el cable (solo llega en Android 7.1 o anterior). */
    var abrirConCorriente: Boolean
        get() = prefs.getBoolean(CLAVE_CORRIENTE, true)
        set(valor) = prefs.edit().putBoolean(CLAVE_CORRIENTE, valor).apply()

    companion object {
        const val URL_INICIAL = "http://localhost:8765/"
        private const val CLAVE_URL = "url"
        private const val CLAVE_ENCENDER = "abrirAlEncender"
        private const val CLAVE_CORRIENTE = "abrirConCorriente"

        /** http://localhost o http://127.0.0.1, con cualquier puerto: el túnel del cable. */
        fun esLocal(uri: Uri?): Boolean {
            if (uri == null || uri.scheme != "http") return false
            val host = uri.host ?: return false
            return host == "localhost" || host == "127.0.0.1"
        }

        /** Direcciones que se muestran dentro de la app; cualquier otra se abre en el navegador. */
        fun esDelPanel(uri: Uri?): Boolean = esLocal(uri)
    }
}

/** El WebView del sistema: en equipos viejos no se actualiza y no entiende la página del panel. */
object Navegador {
    /** La página usa JavaScript de 2020 (`?.`, `??`): Chrome/WebView 80 o posterior. */
    const val CHROME_MINIMO = 80

    /** Versión mayor del WebView del sistema (39, 95, 143…), o 0 si no hay o no se pudo saber. */
    fun versionWebView(contexto: Context): Int = try {
        Regex("Chrome/(\\d+)").find(WebSettings.getDefaultUserAgent(contexto))
            ?.groupValues?.get(1)?.toIntOrNull() ?: 0
    } catch (e: Throwable) {
        0
    }

    fun webViewCapaz(contexto: Context): Boolean = versionWebView(contexto) >= CHROME_MINIMO
}
