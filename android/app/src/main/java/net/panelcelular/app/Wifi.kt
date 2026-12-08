package net.panelcelular.app

import android.util.Base64
import org.json.JSONObject
import java.net.HttpURLConnection
import java.net.URL
import java.security.MessageDigest
import java.security.cert.CertificateException
import java.security.cert.X509Certificate
import javax.net.ssl.HttpsURLConnection
import javax.net.ssl.SSLContext
import javax.net.ssl.SSLHandshakeException
import javax.net.ssl.X509TrustManager

/**
 * El panel por el Wi-Fi de casa: lo que la app habla con la PC fuera del WebView.
 *
 * La PC sirve el panel por HTTPS con un certificado autofirmado propio. Ninguna autoridad lo
 * firma: se confía en él solo porque su huella (SHA-256 del certificado entero) es la que la PC
 * mostró al emparejar, en el QR. Todo lo de aquí compara esa huella y rechaza cualquier otro
 * certificado; el nombre del certificado no importa (la PC se busca por su IP, que cambia).
 *
 * Nada de esto se llama en el hilo de la pantalla.
 */
object Wifi {
    /** Lo que trae el QR de la PC (o lo que se escribió a mano más la huella que se confirmó). */
    class Invitacion(val hosts: List<String>, val puerto: Int, val codigo: String, val huella: String)

    class Resultado(val ok: Boolean, val error: String = "", val id: String = "", val token: String = "")

    const val RESPONDE = 0
    const val SIN_RESPUESTA = 1
    const val OTRO_CERTIFICADO = 2

    private val IPV4 = Regex("^(?:(?:25[0-5]|2[0-4]\\d|1?\\d?\\d)\\.){3}(?:25[0-5]|2[0-4]\\d|1?\\d?\\d)$")
    private val CODIGO = Regex("^(?:\\d{6}|[A-Za-z0-9_-]{22})$")

    fun esIp(texto: String): Boolean = IPV4.matches(texto)

    /** `panelcelular:1?h=<ip>[,<ip>…]&p=<puerto>&c=<clave de un uso>&f=<huella en base64url>` */
    fun leerQr(texto: String): Invitacion? {
        val prefijo = "panelcelular:1?"
        if (!texto.startsWith(prefijo) || texto.length > 400) return null
        val campos = HashMap<String, String>()
        for (par in texto.substring(prefijo.length).split('&')) {
            val i = par.indexOf('=')
            if (i > 0) campos[par.substring(0, i)] = par.substring(i + 1)
        }
        val hosts = (campos["h"] ?: return null).split(',').filter { esIp(it) }.take(8)
        val puerto = campos["p"]?.toIntOrNull() ?: return null
        val codigo = campos["c"] ?: return null
        val huella = try {
            Base64.decode(campos["f"] ?: return null, Base64.URL_SAFE or Base64.NO_PADDING or Base64.NO_WRAP)
        } catch (e: IllegalArgumentException) {
            return null
        }
        if (hosts.isEmpty() || puerto !in 1024..65535 || !CODIGO.matches(codigo) || huella.size != 32) return null
        return Invitacion(hosts, puerto, codigo, hex(huella))
    }

    private fun hex(bytes: ByteArray): String {
        val s = StringBuilder(bytes.size * 2)
        for (b in bytes) s.append(String.format("%02x", b.toInt() and 0xff))
        return s.toString()
    }

    /** SHA-256 de un certificado (DER), en hexadecimal. */
    fun huellaDe(certificado: ByteArray): String = hex(MessageDigest.getInstance("SHA-256").digest(certificado))

    /** Como la muestra la ventanita de la PC: los primeros 48 bits, «A1B2-C3D4-E5F6». */
    fun huellaCorta(huella: String): String = huella.take(12).uppercase().chunked(4).joinToString("-")

    /**
     * Solo da por bueno el certificado cuya huella es [esperada]. Con [esperada] vacía no
     * comprueba nada y solo anota la huella que vio: se usa una vez, al emparejar a mano, para
     * mostrársela a la persona antes de mandar nada.
     */
    private class Confianza(private val esperada: String) : X509TrustManager {
        @Volatile
        var vista = ""

        override fun checkServerTrusted(cadena: Array<out X509Certificate>?, tipo: String?) {
            val hoja = cadena?.firstOrNull() ?: throw CertificateException("sin certificado")
            val huella = huellaDe(hoja.encoded)
            vista = huella
            if (esperada.isNotEmpty() && !MessageDigest.isEqual(huella.toByteArray(), esperada.toByteArray())) {
                throw CertificateException("no es el certificado de la PC emparejada")
            }
        }

        override fun checkClientTrusted(cadena: Array<out X509Certificate>?, tipo: String?) {
            throw CertificateException("no se usa")
        }

        override fun getAcceptedIssuers(): Array<X509Certificate> = arrayOf()
    }

    private fun abrir(host: String, puerto: Int, ruta: String, confianza: Confianza, ms: Int): HttpsURLConnection {
        val contexto = SSLContext.getInstance("TLS")
        contexto.init(null, arrayOf(confianza), null)
        val c = URL("https", host, puerto, ruta).openConnection() as HttpsURLConnection
        c.sslSocketFactory = contexto.socketFactory
        // El certificado ya se comprobó entero por su huella; su nombre no dice nada.
        c.setHostnameVerifier { _, _ -> true }
        c.connectTimeout = ms
        c.readTimeout = ms
        c.useCaches = false
        c.instanceFollowRedirects = false
        return c
    }

    /** ¿Contesta ahí la PC emparejada (la del certificado con esa huella)? */
    fun sondear(host: String, puerto: Int, huella: String, ms: Int): Int {
        if (!esIp(host) || huella.length != 64) return SIN_RESPUESTA
        val confianza = Confianza(huella)
        var c: HttpsURLConnection? = null
        return try {
            c = abrir(host, puerto, "/favicon.ico", confianza, ms)
            if (c.responseCode == 204) RESPONDE else SIN_RESPUESTA
        } catch (e: SSLHandshakeException) {
            if (confianza.vista.isNotEmpty() && confianza.vista != huella) OTRO_CERTIFICADO else SIN_RESPUESTA
        } catch (e: Exception) {
            SIN_RESPUESTA
        } finally {
            c?.disconnect()
        }
    }

    /** La huella del certificado que presenta quien conteste ahí, o null. No manda ningún dato. */
    fun huellaDelServidor(host: String, puerto: Int, ms: Int): String? {
        if (!esIp(host)) return null
        val confianza = Confianza("")
        var c: HttpsURLConnection? = null
        return try {
            c = abrir(host, puerto, "/favicon.ico", confianza, ms)
            if (c.responseCode == 204 && confianza.vista.length == 64) confianza.vista else null
        } catch (e: Exception) {
            null
        } finally {
            c?.disconnect()
        }
    }

    /** Cambia el código de un solo uso por el token de este equipo. Solo ante el certificado de [huella]. */
    fun emparejar(host: String, puerto: Int, codigo: String, huella: String, nombre: String): Resultado {
        var c: HttpsURLConnection? = null
        return try {
            c = abrir(host, puerto, "/api/emparejar", Confianza(huella), 8000)
            c.requestMethod = "POST"
            c.doOutput = true
            c.setRequestProperty("Content-Type", "application/json")
            c.outputStream.use { it.write(JSONObject().put("codigo", codigo).put("nombre", nombre).toString().toByteArray()) }
            val estado = c.responseCode
            val texto = (if (estado in 200..299) c.inputStream else c.errorStream)?.bufferedReader()?.use { it.readText() } ?: ""
            val d = try { JSONObject(texto) } catch (e: Exception) { JSONObject() }
            val id = d.optString("id")
            val token = d.optString("token")
            if (estado == 200 && d.optBoolean("ok") && id.length == 12 && token.length == 64) {
                Resultado(true, id = id, token = token)
            } else {
                Resultado(false, error = d.optString("error").ifEmpty { "La PC contestó $estado" })
            }
        } catch (e: SSLHandshakeException) {
            Resultado(false, error = "La PC presentó otro certificado")
        } catch (e: Exception) {
            Resultado(false, error = "No hubo respuesta de la PC")
        } finally {
            c?.disconnect()
        }
    }

    // ---------- Por el cable (HTTP hacia este mismo equipo) ----------

    /** ¿Contesta el panel por el túnel del cable? [urlPanel] es http://localhost:<puerto>/… */
    fun respondeLocal(urlPanel: String, ms: Int): Boolean {
        var c: HttpURLConnection? = null
        return try {
            c = URL(URL(urlPanel), "/favicon.ico").openConnection() as HttpURLConnection
            c.connectTimeout = ms
            c.readTimeout = ms
            c.useCaches = false
            c.responseCode == 204
        } catch (e: Exception) {
            false
        } finally {
            c?.disconnect()
        }
    }

    /**
     * Por el cable, le dice a la PC cuál es el emparejamiento de Wi-Fi de este equipo: así la
     * PC sabe que el equipo que entra por Wi-Fi es el mismo que ve por USB (su nombre, su perfil).
     */
    fun vincular(urlPanel: String, id: String, token: String): Boolean {
        var c: HttpURLConnection? = null
        return try {
            c = URL(URL(urlPanel), "/api/wifi/vincular").openConnection() as HttpURLConnection
            c.connectTimeout = 3000
            c.readTimeout = 3000
            c.requestMethod = "POST"
            c.doOutput = true
            c.setRequestProperty("Content-Type", "application/json")
            c.outputStream.use { it.write(JSONObject().put("id", id).put("token", token).toString().toByteArray()) }
            c.responseCode == 200
        } catch (e: Exception) {
            false
        } finally {
            c?.disconnect()
        }
    }
}
