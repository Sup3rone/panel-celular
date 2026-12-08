package net.panelcelular.app

import android.content.Context
import android.net.Uri
import android.webkit.WebSettings

/**
 * Lo que la app recuerda entre arranques (SharedPreferences "panel").
 *
 * El panel llega por dos vías:
 *  - el cable: `adb reverse` hace que el localhost:<puerto> del equipo sea el servidor de la PC
 *    ([urlPanel], HTTP sin cifrar hacia este mismo equipo);
 *  - el Wi-Fi de casa, si el equipo se emparejó con la PC (ver [Wifi]): HTTPS hacia la IP de la
 *    PC, aceptando solo el certificado cuya huella se recibió al emparejar ([wifiHuella]) y con
 *    el token de este equipo ([wifiId], [wifiToken]).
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

    // ---------- Wi-Fi (emparejamiento con la PC) ----------

    /** IP(s) de la PC en la red de casa, como venían en el QR (o la que se escribió a mano). */
    val wifiHosts: List<String>
        get() = (prefs.getString(CLAVE_WIFI_HOSTS, "") ?: "").split(',').filter { it.isNotBlank() }
    val wifiPuerto: Int get() = prefs.getInt(CLAVE_WIFI_PUERTO, 0)
    val wifiId: String get() = prefs.getString(CLAVE_WIFI_ID, "") ?: ""
    val wifiToken: String get() = prefs.getString(CLAVE_WIFI_TOKEN, "") ?: ""

    /** SHA-256 del certificado de la PC, en hexadecimal: el único certificado que se acepta. */
    val wifiHuella: String get() = prefs.getString(CLAVE_WIFI_HUELLA, "") ?: ""
    val hayWifi: Boolean
        get() = wifiHosts.isNotEmpty() && wifiPuerto > 0 && wifiId.isNotEmpty() && wifiToken.isNotEmpty() && wifiHuella.length == 64

    fun guardarWifi(hosts: List<String>, puerto: Int, id: String, token: String, huella: String) {
        prefs.edit()
            .putString(CLAVE_WIFI_HOSTS, hosts.joinToString(","))
            .putInt(CLAVE_WIFI_PUERTO, puerto)
            .putString(CLAVE_WIFI_ID, id)
            .putString(CLAVE_WIFI_TOKEN, token)
            .putString(CLAVE_WIFI_HUELLA, huella.lowercase())
            .putBoolean(CLAVE_WIFI_VINCULADO, false)
            .apply()
    }

    fun olvidarWifi() {
        prefs.edit()
            .remove(CLAVE_WIFI_HOSTS).remove(CLAVE_WIFI_PUERTO).remove(CLAVE_WIFI_ID)
            .remove(CLAVE_WIFI_TOKEN).remove(CLAVE_WIFI_HUELLA).remove(CLAVE_WIFI_VINCULADO)
            .apply()
    }

    /** La PC ya sabe (se lo dijo esta app por el cable) qué equipo es este emparejamiento. */
    var wifiVinculado: Boolean
        get() = prefs.getBoolean(CLAVE_WIFI_VINCULADO, false)
        set(valor) = prefs.edit().putBoolean(CLAVE_WIFI_VINCULADO, valor).apply()

    /**
     * Solo para probar: la PC (por adb) puede pedir que la app use el Wi-Fi aunque el cable
     * responda (`--es via wifi`; `--es via auto` lo quita). No hay opción en pantalla.
     */
    var soloWifi: Boolean
        get() = prefs.getBoolean(CLAVE_SOLO_WIFI, false)
        set(valor) = prefs.edit().putBoolean(CLAVE_SOLO_WIFI, valor).apply()

    /** https://<IP de la PC emparejada>:<puerto>: el panel por Wi-Fi. */
    fun esWifi(uri: Uri?): Boolean {
        if (uri == null || uri.scheme != "https" || !hayWifi) return false
        return uri.port == wifiPuerto && wifiHosts.contains(uri.host)
    }

    /** Direcciones que se muestran dentro de la app; cualquier otra se abre en el navegador. */
    fun esDelPanel(uri: Uri?): Boolean = esLocal(uri) || esWifi(uri)

    companion object {
        const val URL_INICIAL = "http://localhost:8765/"
        private const val CLAVE_WIFI_HOSTS = "wifiHosts"
        private const val CLAVE_WIFI_PUERTO = "wifiPuerto"
        private const val CLAVE_WIFI_ID = "wifiId"
        private const val CLAVE_WIFI_TOKEN = "wifiToken"
        private const val CLAVE_WIFI_HUELLA = "wifiHuella"
        private const val CLAVE_WIFI_VINCULADO = "wifiVinculado"
        private const val CLAVE_SOLO_WIFI = "soloWifi"
        private const val CLAVE_URL = "url"
        private const val CLAVE_ENCENDER = "abrirAlEncender"
        private const val CLAVE_CORRIENTE = "abrirConCorriente"

        /** http://localhost o http://127.0.0.1, con cualquier puerto: el túnel del cable. */
        fun esLocal(uri: Uri?): Boolean {
            if (uri == null || uri.scheme != "http") return false
            val host = uri.host ?: return false
            return host == "localhost" || host == "127.0.0.1"
        }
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
