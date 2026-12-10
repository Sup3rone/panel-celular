package net.panelcelular.app

import android.Manifest
import android.annotation.SuppressLint
import android.app.Activity
import android.app.AlertDialog
import android.content.Intent
import android.content.pm.PackageManager
import android.graphics.Bitmap
import android.graphics.Color
import android.media.AudioManager
import android.net.Uri
import android.net.http.SslCertificate
import android.net.http.SslError
import android.os.Build
import android.os.Bundle
import android.os.Handler
import android.os.Looper
import android.provider.Settings
import android.text.InputType
import android.util.Log
import android.util.TypedValue
import android.view.View
import android.view.ViewGroup
import android.view.WindowInsets
import android.view.WindowInsetsController
import android.view.WindowManager
import android.webkit.ConsoleMessage
import android.webkit.CookieManager
import android.webkit.JavascriptInterface
import android.webkit.PermissionRequest
import android.webkit.RenderProcessGoneDetail
import android.webkit.SslErrorHandler
import android.webkit.WebChromeClient
import android.webkit.WebResourceError
import android.webkit.WebResourceRequest
import android.webkit.WebResourceResponse
import android.webkit.WebView
import android.webkit.WebViewClient
import android.widget.Button
import android.widget.EditText
import android.widget.FrameLayout
import android.widget.LinearLayout
import android.widget.TextView
import android.widget.Toast
import java.util.concurrent.Executors

/**
 * La única pantalla: el panel de la PC en un WebView a pantalla completa.
 *
 *  - Por cable carga [Ajustes.urlPanel] (http://localhost:8765/ por el túnel de adb).
 *  - Si el equipo está emparejado con la PC (menú → «Conectar por Wi-Fi»: escanear el QR de la
 *    ventanita de la PC o escribir su código), también puede ir por el Wi-Fi de casa:
 *    https://<IP de la PC>:<puerto>/, aceptando solo el certificado de esa PC (ver [Wifi]).
 *    La vía la elige la app: el cable si responde; si no, el Wi-Fi. Y cambia sola cuando el
 *    cable se va o vuelve (ver [vigilar]).
 *  - Si no carga, muestra «Buscando el panel…» y reintenta cada [REINTENTO_MS]; cuando el
 *    servidor vuelve, la página aparece sola.
 *  - Atrás no sale: abre un menú (recargar, Wi-Fi, arranque automático, salir).
 *  - La página sabe que corre aquí por el sufijo `PanelApp/<versión>` del user-agent y por el
 *    objeto `window.PanelApp` (ver [PuenteJs]).
 *  - Si el WebView del equipo es demasiado viejo para la página (ver [Navegador]), la app no
 *    intenta mostrarla: abre el panel en Chrome y queda como lanzador («modo Chrome»).
 */
class MainActivity : Activity() {
    private lateinit var ajustes: Ajustes
    private lateinit var marcoWeb: FrameLayout
    private lateinit var capa: View
    private lateinit var capaGiro: View
    private lateinit var capaTitulo: TextView
    private lateinit var capaAyuda: TextView
    private lateinit var capaAccion: Button

    private var web: WebView? = null
    private val reloj = Handler(Looper.getMainLooper())
    private var aLaVista = false
    private var fallo = false      // la carga en curso (o la última) falló
    private var buscando = true    // se ve la capa «Buscando el panel…» en vez de la página
    private var versionWeb = 0
    private var modoChrome = false
    private var permisoPendiente: PermissionRequest? = null
    private var menu: AlertDialog? = null

    // Vía de la página que se ve (o que se está cargando) y lo que hace falta para elegirla.
    private var via = VIA_CABLE
    private var hostWifi = ""      // la IP de la PC que contestó la última vez por Wi-Fi
    private var eligiendo = false  // hay una comprobación de vías en curso
    private var cableCaido = 0     // revisiones seguidas en que el cable no contestó
    private val red = Executors.newSingleThreadExecutor()
    private val vigilancia = Runnable { vigilar() }

    private val reintento = Runnable { if (aLaVista && buscando && !modoChrome) cargar() }
    // Sin panel durante un rato, la pantalla puede apagarse sola (la PC la enciende al volver).
    private val soltarPantalla = Runnable { if (buscando) pantallaEncendida(false) }

    override fun onCreate(savedInstanceState: Bundle?) {
        super.onCreate(savedInstanceState)
        ajustes = Ajustes(this)
        setContentView(R.layout.principal)
        marcoWeb = findViewById(R.id.marcoWeb)
        capa = findViewById(R.id.capa)
        capaGiro = findViewById(R.id.capaGiro)
        capaTitulo = findViewById(R.id.capaTitulo)
        capaAyuda = findViewById(R.id.capaAyuda)
        capaAccion = findViewById(R.id.capaAccion)
        findViewById<Button>(R.id.capaAjustes).setOnClickListener { abrirMenu() }
        capaAccion.setOnClickListener { abrirEnChrome() }
        volumeControlStream = AudioManager.STREAM_MUSIC
        ajustarBordes()
        inmersivo()
        pantallaEncendida(true)

        tomarDestino(intent)
        versionWeb = Navegador.versionWebView(this)
        modoChrome = versionWeb < Navegador.CHROME_MINIMO
        if (modoChrome) {
            pintarModoChrome()
            // Solo en un arranque nuevo: si Android recrea la pantalla al volver de Chrome, se
            // queda aquí (si no, nunca se podría llegar a los ajustes).
            if (savedInstanceState == null) abrirEnChrome()
        } else {
            crearWeb()
        }
    }

    override fun onNewIntent(intent: Intent) {
        super.onNewIntent(intent)
        setIntent(intent)
        val cambio = tomarDestino(intent)
        if (modoChrome) {
            if (vieneDeLaPc(intent) || intent.getBooleanExtra(EXTRA_ARRANQUE, false)) abrirEnChrome()
            return
        }
        // Con la página ya a la vista no se recarga (la PC llama aquí en cada reconexión).
        if (cambio || buscando) cargar()
    }

    override fun onStart() {
        super.onStart()
        aLaVista = true
        web?.onResume()
        if (!modoChrome && buscando) {
            cargar()
            reloj.removeCallbacks(soltarPantalla)
            reloj.postDelayed(soltarPantalla, SOLTAR_PANTALLA_MS)
        } else if (!modoChrome) {
            programarVigilancia(1000)
        }
    }

    override fun onResume() {
        super.onResume()
        inmersivo()
    }

    override fun onStop() {
        aLaVista = false
        reloj.removeCallbacks(reintento)
        reloj.removeCallbacks(soltarPantalla)
        reloj.removeCallbacks(vigilancia)
        web?.onPause()
        super.onStop()
    }

    override fun onDestroy() {
        reloj.removeCallbacksAndMessages(null)
        red.shutdownNow()
        menu?.dismiss()
        permisoPendiente = null
        web?.let { marcoWeb.removeView(it); it.destroy() }
        web = null
        super.onDestroy()
    }

    override fun onWindowFocusChanged(hasFocus: Boolean) {
        super.onWindowFocusChanged(hasFocus)
        if (hasFocus) inmersivo()
    }

    // Atrás no cierra el panel: abre el menú. (El manifiesto desactiva el gesto predictivo de
    // Android 13+ para que esta llamada siga llegando.)
    @Deprecated("El panel no usa el gesto predictivo")
    override fun onBackPressed() {
        abrirMenu()
    }

    // ---------- Destino ----------

    /** Solo el servidor de la PC (por adb) entra por el alias AbrirDesdePc; ver el manifiesto. */
    private fun vieneDeLaPc(intent: Intent?): Boolean =
        intent?.component?.className?.endsWith(".AbrirDesdePc") == true

    /**
     * La PC abre la app con la dirección del panel (`-d http://localhost:<puerto>/?equipo=<serie>`):
     * se guarda para los siguientes arranques. Devuelve true si cambió.
     */
    private fun tomarDestino(intent: Intent?): Boolean {
        if (!vieneDeLaPc(intent)) return false
        var cambio = false
        // Solo para probar (ver Ajustes.soloWifi): `--es via wifi` / `--es via auto`.
        intent?.getStringExtra("via")?.let { pedida ->
            val solo = pedida == "wifi"
            if (ajustes.soloWifi != solo) { ajustes.soloWifi = solo; cambio = true }
        }
        val uri = intent?.data ?: return cambio
        if (!Ajustes.esLocal(uri)) return cambio
        val nueva = uri.toString()
        if (nueva == ajustes.urlPanel) return cambio
        ajustes.urlPanel = nueva
        return true
    }

    // ---------- WebView ----------

    @SuppressLint("SetJavaScriptEnabled")
    private fun crearWeb() {
        WebView.setWebContentsDebuggingEnabled(BuildConfig.DEBUG)
        val w = WebView(this)
        w.setBackgroundColor(Color.BLACK)
        w.overScrollMode = View.OVER_SCROLL_NEVER
        w.isVerticalScrollBarEnabled = false
        w.isHorizontalScrollBarEnabled = false
        w.settings.apply {
            javaScriptEnabled = true
            domStorageEnabled = true            // localStorage (posición de videos, enfoque…)
            mediaPlaybackRequiresUserGesture = false // sonidos y video sin esperar un toque
            useWideViewPort = true
            loadWithOverviewMode = true
            setSupportZoom(false)
            builtInZoomControls = false
            displayZoomControls = false
            allowFileAccess = false
            allowContentAccess = false
            setGeolocationEnabled(false)
            if (Build.VERSION.SDK_INT >= 26) safeBrowsingEnabled = false // solo se abre el panel
            // La página reconoce la app por este sufijo; el resto del user-agent queda igual
            // (de ahí saca la versión de Android para elegir el perfil).
            userAgentString = "$userAgentString PanelApp/${BuildConfig.VERSION_NAME}"
        }
        CookieManager.getInstance().setAcceptCookie(true)
        w.addJavascriptInterface(PuenteJs(), "PanelApp")
        w.webViewClient = Cliente()
        w.webChromeClient = ClienteChrome()
        w.visibility = View.INVISIBLE
        marcoWeb.addView(w, ViewGroup.LayoutParams(ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.MATCH_PARENT))
        web = w
        if (!aLaVista) w.onPause()
    }

    /**
     * Carga el panel por la vía que responda. Sin emparejamiento de Wi-Fi solo existe el cable,
     * y se carga sin más (como siempre). Con él, primero se pregunta (fuera del hilo de la
     * pantalla) si contesta el cable; si no, si contesta la PC por Wi-Fi con SU certificado.
     */
    private fun cargar() {
        reloj.removeCallbacks(reintento)
        if (!ajustes.hayWifi) { cargarCable(); return }
        // Por si la comprobación o la carga se quedan colgadas sin dar error.
        if (buscando) reloj.postDelayed(reintento, CARGA_COLGADA_MS)
        if (eligiendo) return
        eligiendo = true
        val urlCable = ajustes.urlPanel
        val soloWifi = ajustes.soloWifi
        val hosts = hostsWifi()
        val puerto = ajustes.wifiPuerto
        val huella = ajustes.wifiHuella
        try {
            red.execute {
                val porCable = !soloWifi && Wifi.respondeLocal(urlCable, SONDA_MS)
                var host: String? = null
                var otroCertificado = false
                if (!porCable) {
                    for (h in hosts) {
                        val r = Wifi.sondear(h, puerto, huella, SONDA_MS)
                        if (r == Wifi.RESPONDE) { host = h; break }
                        if (r == Wifi.OTRO_CERTIFICADO) {
                            otroCertificado = true
                            Log.w(ETIQUETA, "Wi-Fi: $h presentó un certificado que no es el de la PC emparejada; rechazado")
                        }
                    }
                }
                val elegido = host
                val otro = otroCertificado
                runOnUiThread {
                    eligiendo = false
                    if (isFinishing || web == null) return@runOnUiThread
                    when {
                        porCable -> cargarCable()
                        elegido != null -> cargarWifi(elegido)
                        else -> {
                            if (otro) capaAyuda.setText(R.string.wifi_otro_certificado) else ponerAyuda()
                            falloDeCarga()
                        }
                    }
                }
            }
        } catch (e: Exception) {
            eligiendo = false // la pantalla se está cerrando
        }
    }

    private fun cargarCable() {
        reloj.removeCallbacks(reintento)
        via = VIA_CABLE
        cableCaido = 0
        fallo = false
        ponerAyuda()
        web?.loadUrl(ajustes.urlPanel)
        // Por si la carga se queda colgada sin dar error (túnel a medias).
        if (buscando) reloj.postDelayed(reintento, CARGA_COLGADA_MS)
    }

    /** https://<IP de la PC>:<puerto>/ con el token de este equipo en una cookie. */
    private fun cargarWifi(host: String) {
        reloj.removeCallbacks(reintento)
        via = VIA_WIFI
        hostWifi = host
        fallo = false
        ponerAyuda()
        val origen = "https://$host:${ajustes.wifiPuerto}/"
        val galletas = CookieManager.getInstance()
        galletas.setCookie(origen, "panel_equipo=${ajustes.wifiId}.${ajustes.wifiToken}; Path=/; Secure; Max-Age=31536000")
        galletas.flush()
        Log.i(ETIQUETA, "Wi-Fi: cargo el panel de $origen")
        web?.loadUrl(origen)
        if (buscando) reloj.postDelayed(reintento, CARGA_COLGADA_MS)
    }

    /** Las IP de la PC, primero la que contestó la última vez. */
    private fun hostsWifi(): List<String> {
        val todos = ajustes.wifiHosts
        return if (hostWifi in todos) listOf(hostWifi) + todos.filter { it != hostWifi } else todos
    }

    private fun ponerAyuda() {
        if (modoChrome) return
        capaAyuda.setText(if (ajustes.hayWifi) R.string.buscando_ayuda_wifi else R.string.buscando_ayuda)
    }

    private fun falloDeCarga() {
        fallo = true
        mostrarBuscando()
        reloj.removeCallbacks(reintento)
        reloj.postDelayed(reintento, REINTENTO_MS)
    }

    private fun programarVigilancia(ms: Long = VIGILAR_MS) {
        reloj.removeCallbacks(vigilancia)
        if (aLaVista && !modoChrome && ajustes.hayWifi) reloj.postDelayed(vigilancia, ms)
    }

    /**
     * Con la página a la vista y el equipo emparejado, cada [VIGILAR_MS]: por Wi-Fi, si el
     * cable ya responde se vuelve a él; por cable, si deja de responder dos veces seguidas y la
     * PC contesta por Wi-Fi, se pasa al Wi-Fi. (La página no puede hacerlo: son otros orígenes.)
     */
    private fun vigilar() {
        if (!aLaVista || modoChrome || !ajustes.hayWifi) return
        if (buscando || eligiendo) { programarVigilancia(); return }
        val enCable = via == VIA_CABLE
        val urlCable = ajustes.urlPanel
        val soloWifi = ajustes.soloWifi
        val hosts = hostsWifi()
        val puerto = ajustes.wifiPuerto
        val huella = ajustes.wifiHuella
        try {
            red.execute {
                val cable = !soloWifi && Wifi.respondeLocal(urlCable, SONDA_MS)
                val host = if (enCable && !cable) hosts.firstOrNull { Wifi.sondear(it, puerto, huella, SONDA_MS) == Wifi.RESPONDE } else null
                runOnUiThread {
                    if (isFinishing || web == null || buscando || eligiendo || (via == VIA_CABLE) != enCable) { programarVigilancia(); return@runOnUiThread }
                    if (enCable) {
                        cableCaido = if (cable) 0 else cableCaido + 1
                        if (host != null && (cableCaido >= 2 || soloWifi)) {
                            Log.i(ETIQUETA, "El cable no responde: paso al Wi-Fi")
                            cargarWifi(host)
                        }
                    } else if (cable) {
                        Log.i(ETIQUETA, "El cable responde: vuelvo al cable")
                        cargarCable()
                    }
                    programarVigilancia()
                }
            }
        } catch (e: Exception) {
            // la pantalla se está cerrando
        }
    }

    /** Por el cable, una vez: le dice a la PC cuál es el emparejamiento de Wi-Fi de este equipo. */
    private fun vincularSiFalta() {
        if (via != VIA_CABLE || !ajustes.hayWifi || ajustes.wifiVinculado) return
        val url = ajustes.urlPanel
        val id = ajustes.wifiId
        val token = ajustes.wifiToken
        try {
            red.execute { if (Wifi.vincular(url, id, token) && ajustes.wifiId == id) ajustes.wifiVinculado = true }
        } catch (e: Exception) {
            // la pantalla se está cerrando
        }
    }

    /** La PC contestó 401 por Wi-Fi: allí quitaron este equipo. Se olvida y se sigue por cable. */
    private fun emparejamientoQuitado() {
        Log.w(ETIQUETA, "Wi-Fi: la PC ya no reconoce a este equipo; olvido el emparejamiento")
        ajustes.olvidarWifi()
        via = VIA_CABLE
        Toast.makeText(this, R.string.wifi_quitado, Toast.LENGTH_LONG).show()
        falloDeCarga()
        ponerAyuda()
    }

    private fun mostrarBuscando() {
        if (buscando) return
        buscando = true
        capa.visibility = View.VISIBLE
        web?.visibility = View.INVISIBLE
        reloj.removeCallbacks(soltarPantalla)
        reloj.postDelayed(soltarPantalla, SOLTAR_PANTALLA_MS)
    }

    private fun paginaLista() {
        reloj.removeCallbacks(reintento)
        reloj.removeCallbacks(soltarPantalla)
        buscando = false
        capa.visibility = View.GONE
        web?.visibility = View.VISIBLE
        pantallaEncendida(true)
        vincularSiFalta()
        programarVigilancia()
    }

    /** El proceso del WebView murió (falta de memoria): se crea otro y se vuelve a cargar. */
    private fun reiniciarWeb() {
        web?.let { marcoWeb.removeView(it); it.destroy() }
        web = null
        mostrarBuscando()
        crearWeb()
        if (aLaVista) cargar()
    }

    private fun pantallaEncendida(si: Boolean) {
        if (si) window.addFlags(WindowManager.LayoutParams.FLAG_KEEP_SCREEN_ON)
        else window.clearFlags(WindowManager.LayoutParams.FLAG_KEEP_SCREEN_ON)
    }

    /** Lo que la página puede pedirle a la app: `window.PanelApp`. */
    private inner class PuenteJs {
        @JavascriptInterface
        fun version(): String = BuildConfig.VERSION_NAME

        /**
         * La página avisa cuando la PC deja de responder (false: la pantalla puede apagarse con
         * su tiempo normal) y cuando vuelve (true). En Chrome esto lo hace navigator.wakeLock,
         * que el WebView no tiene.
         */
        @JavascriptInterface
        fun pantallaEncendida(si: Boolean) {
            runOnUiThread { if (!buscando) this@MainActivity.pantallaEncendida(si) }
        }
    }

    private inner class Cliente : WebViewClient() {
        override fun onPageStarted(view: WebView, url: String?, favicon: Bitmap?) {
            fallo = false
        }

        override fun onPageFinished(view: WebView, url: String?) {
            // También se llama al terminar de pintar la página de error del WebView.
            if (!fallo && url != "about:blank") { pasarRecorte(); paginaLista() }
        }

        override fun onReceivedError(view: WebView, request: WebResourceRequest, error: WebResourceError) {
            if (request.isForMainFrame) falloDeCarga()
        }

        @Deprecated("Android 5.x: el aviso nuevo no existe")
        override fun onReceivedError(view: WebView, errorCode: Int, description: String?, failingUrl: String?) {
            if (Build.VERSION.SDK_INT < 23) falloDeCarga()
        }

        override fun onReceivedHttpError(view: WebView, request: WebResourceRequest, errorResponse: WebResourceResponse) {
            if (!request.isForMainFrame || errorResponse.statusCode < 400) return
            if (errorResponse.statusCode == 401 && ajustes.esWifi(request.url)) emparejamientoQuitado() else falloDeCarga()
        }

        /**
         * El certificado de la PC es autofirmado, así que el WebView siempre pregunta aquí. Solo
         * se sigue si la dirección es la de la PC emparejada Y el certificado es exactamente el
         * suyo (misma huella SHA-256 que llegó en el QR). Cualquier otro se rechaza.
         */
        @SuppressLint("WebViewClientOnReceivedSslError")
        override fun onReceivedSslError(view: WebView, handler: SslErrorHandler, error: SslError) {
            val uri = try { Uri.parse(error.url) } catch (e: Exception) { null }
            val der = try { SslCertificate.saveState(error.certificate)?.getByteArray("x509-certificate") } catch (e: Exception) { null }
            if (ajustes.esWifi(uri) && der != null && Wifi.huellaDe(der) == ajustes.wifiHuella) {
                handler.proceed()
                return
            }
            handler.cancel()
            Log.w(ETIQUETA, "Certificado rechazado en ${uri?.host}: no es el de la PC emparejada")
            if (via == VIA_WIFI && uri?.path == "/") {
                capaAyuda.setText(R.string.wifi_otro_certificado)
                falloDeCarga()
            }
        }

        override fun shouldOverrideUrlLoading(view: WebView, request: WebResourceRequest): Boolean = desviar(request.url)

        @Deprecated("Android 5 y 6")
        override fun shouldOverrideUrlLoading(view: WebView, url: String?): Boolean =
            desviar(if (url == null) null else Uri.parse(url))

        override fun onRenderProcessGone(view: WebView, detail: RenderProcessGoneDetail): Boolean {
            Log.w(ETIQUETA, "El proceso del WebView terminó; lo vuelvo a crear")
            reloj.post { if (!isFinishing && view === web) reiniciarWeb() }
            return true
        }
    }

    /** Dentro de la app solo se navega por el panel; lo demás (p. ej. la vía por red) va al navegador. */
    private fun desviar(uri: Uri?): Boolean {
        if (ajustes.esDelPanel(uri)) return false
        if (uri != null && (uri.scheme == "http" || uri.scheme == "https")) {
            try {
                startActivity(Intent(Intent.ACTION_VIEW, uri).addFlags(Intent.FLAG_ACTIVITY_NEW_TASK))
            } catch (e: Exception) {
                Log.w(ETIQUETA, "No pude abrir fuera de la app: ${e.message}")
            }
        }
        return true
    }

    private inner class ClienteChrome : WebChromeClient() {
        // Pestaña Cámara del panel: solo video y solo para la página que va por cable (por
        // Wi-Fi la cámara está desactivada en la página y en el servidor).
        override fun onPermissionRequest(request: PermissionRequest) {
            runOnUiThread {
                val pideCamara = request.resources.contains(PermissionRequest.RESOURCE_VIDEO_CAPTURE)
                if (!pideCamara || !Ajustes.esLocal(request.origin)) {
                    request.deny()
                } else if (Build.VERSION.SDK_INT < 23 || checkSelfPermission(Manifest.permission.CAMERA) == PackageManager.PERMISSION_GRANTED) {
                    request.grant(arrayOf(PermissionRequest.RESOURCE_VIDEO_CAPTURE))
                } else {
                    permisoPendiente?.deny()
                    permisoPendiente = request
                    requestPermissions(arrayOf(Manifest.permission.CAMERA), PEDIR_CAMARA)
                }
            }
        }

        override fun onPermissionRequestCanceled(request: PermissionRequest) {
            runOnUiThread { if (permisoPendiente === request) permisoPendiente = null }
        }

        override fun onConsoleMessage(mensaje: ConsoleMessage): Boolean {
            if (mensaje.messageLevel() == ConsoleMessage.MessageLevel.ERROR) {
                Log.e(ETIQUETA, "página: ${mensaje.message()} (línea ${mensaje.lineNumber()})")
            } else if (BuildConfig.DEBUG) {
                Log.d(ETIQUETA, "página: ${mensaje.message()}")
            }
            return true
        }
    }

    override fun onRequestPermissionsResult(requestCode: Int, permissions: Array<out String>, grantResults: IntArray) {
        super.onRequestPermissionsResult(requestCode, permissions, grantResults)
        if (requestCode != PEDIR_CAMARA) return
        val pedido = permisoPendiente ?: return
        permisoPendiente = null
        if (grantResults.isNotEmpty() && grantResults[0] == PackageManager.PERMISSION_GRANTED) {
            pedido.grant(arrayOf(PermissionRequest.RESOURCE_VIDEO_CAPTURE))
        } else {
            pedido.deny()
        }
    }

    // ---------- Modo Chrome (WebView demasiado viejo) ----------

    private fun pintarModoChrome() {
        capaGiro.visibility = View.GONE
        capaTitulo.text = getString(R.string.webview_viejo, if (versionWeb > 0) versionWeb.toString() else "?")
        capaAyuda.text = getString(R.string.webview_viejo_ayuda)
        capaAccion.visibility = View.VISIBLE
        // Esta pantalla no es el panel: que se apague con el tiempo normal del equipo.
        pantallaEncendida(false)
    }

    private fun abrirEnChrome() {
        val ver = Intent(Intent.ACTION_VIEW, Uri.parse(ajustes.urlPanel))
            .addFlags(Intent.FLAG_ACTIVITY_NEW_TASK)
            // El mismo identificador que usa el servidor: Chrome reutiliza la pestaña del panel.
            .putExtra("com.android.browser.application_id", "panel-celular")
        try {
            startActivity(Intent(ver).setPackage("com.android.chrome"))
        } catch (e: Exception) {
            try {
                startActivity(ver)
            } catch (e2: Exception) {
                capaAyuda.text = getString(R.string.sin_navegador)
            }
        }
    }

    // ---------- Menú (botón Atrás) ----------

    private fun abrirMenu() {
        if (isFinishing) return
        menu?.dismiss()
        val opciones = ArrayList<Pair<String, () -> Unit>>()
        if (modoChrome) {
            opciones += getString(R.string.boton_abrir_chrome) to { abrirEnChrome() }
        } else {
            opciones += getString(R.string.menu_recargar) to { cargar() }
            opciones += getString(if (ajustes.hayWifi) R.string.menu_wifi_si else R.string.menu_wifi) to { abrirWifi() }
        }
        opciones += getString(if (ajustes.abrirAlEncender) R.string.menu_encender_si else R.string.menu_encender_no) to {
            ajustes.abrirAlEncender = !ajustes.abrirAlEncender
            abrirMenu()
        }
        // Solo donde ese aviso llega (Android 7.1 o anterior) y la app muestra el panel ella misma.
        if (Build.VERSION.SDK_INT < Build.VERSION_CODES.O && !modoChrome) {
            opciones += getString(if (ajustes.abrirConCorriente) R.string.menu_corriente_si else R.string.menu_corriente_no) to {
                ajustes.abrirConCorriente = !ajustes.abrirConCorriente
                abrirMenu()
            }
        }
        // Android 10 a 14: con este permiso el sistema deja abrir la app sola al encender.
        if (Build.VERSION.SDK_INT in 29..34 && ajustes.abrirAlEncender && !Settings.canDrawOverlays(this)) {
            opciones += getString(R.string.menu_permiso_encender) to { pedirPermisoEncender() }
        }
        opciones += getString(R.string.menu_salir) to { finish() }

        menu = AlertDialog.Builder(this)
            .setTitle(getString(R.string.menu_titulo, BuildConfig.VERSION_NAME))
            .setItems(opciones.map { it.first }.toTypedArray()) { _, i -> opciones[i].second() }
            .setNegativeButton(R.string.menu_cancelar, null)
            .setOnDismissListener { inmersivo() }
            .show()
    }

    // ---------- Conectar por Wi-Fi (emparejar con la PC) ----------

    private fun dialogo(): AlertDialog.Builder = AlertDialog.Builder(this).setOnDismissListener { inmersivo() }

    private fun avisar(texto: String) {
        if (isFinishing) return
        menu?.dismiss()
        menu = dialogo().setMessage(texto).setPositiveButton(R.string.wifi_entendido, null).show()
    }

    private fun abrirWifi() {
        if (isFinishing) return
        menu?.dismiss()
        val opciones = ArrayList<Pair<String, () -> Unit>>()
        opciones += getString(R.string.wifi_escanear) to { escanear() }
        opciones += getString(R.string.wifi_escribir) to { escribirCodigo() }
        if (ajustes.hayWifi) {
            opciones += getString(R.string.wifi_olvidar) to {
                ajustes.olvidarWifi()
                Toast.makeText(this, R.string.wifi_olvidado, Toast.LENGTH_LONG).show()
                if (via == VIA_WIFI) { via = VIA_CABLE; mostrarBuscando(); cargar() }
            }
        }
        menu = dialogo()
            .setTitle(if (ajustes.hayWifi) getString(R.string.wifi_titulo_si, ajustes.wifiHosts.joinToString(", ")) else getString(R.string.wifi_titulo))
            .setItems(opciones.map { it.first }.toTypedArray()) { _, i -> opciones[i].second() }
            .setNegativeButton(R.string.menu_cancelar, null)
            .show()
    }

    private fun escanear() {
        if (!packageManager.hasSystemFeature(PackageManager.FEATURE_CAMERA_ANY)) { escribirCodigo(); return }
        @Suppress("DEPRECATION")
        startActivityForResult(Intent(this, EscanerActivity::class.java), PEDIR_QR)
    }

    @Deprecated("Sin bibliotecas de AndroidX: la forma clásica de recibir el resultado")
    override fun onActivityResult(requestCode: Int, resultCode: Int, data: Intent?) {
        @Suppress("DEPRECATION")
        super.onActivityResult(requestCode, resultCode, data)
        if (requestCode != PEDIR_QR) return
        inmersivo()
        when (resultCode) {
            RESULT_OK -> {
                val invitacion = Wifi.leerQr(data?.getStringExtra(EscanerActivity.EXTRA_TEXTO) ?: "")
                if (invitacion == null) avisar(getString(R.string.wifi_qr_malo)) else emparejar(invitacion)
            }
            EscanerActivity.RESULTADO_ESCRIBIR -> escribirCodigo()
        }
    }

    /** Sin cámara: la IP y el código de 6 dígitos que la PC muestra bajo el QR. */
    private fun escribirCodigo() {
        if (isFinishing) return
        menu?.dismiss()
        val margen = TypedValue.applyDimension(TypedValue.COMPLEX_UNIT_DIP, 20f, resources.displayMetrics).toInt()
        val caja = LinearLayout(this)
        caja.orientation = LinearLayout.VERTICAL
        caja.setPadding(margen, margen / 2, margen, 0)
        fun campo(pista: Int, tipo: Int, valor: String): EditText {
            val c = EditText(this)
            c.setHint(pista)
            c.inputType = tipo
            c.setText(valor)
            c.setSingleLine()
            caja.addView(c, LinearLayout.LayoutParams(LinearLayout.LayoutParams.MATCH_PARENT, LinearLayout.LayoutParams.WRAP_CONTENT))
            return c
        }
        val ip = campo(R.string.wifi_campo_ip, InputType.TYPE_CLASS_TEXT or InputType.TYPE_TEXT_VARIATION_URI, ajustes.wifiHosts.firstOrNull() ?: "")
        val puerto = campo(R.string.wifi_campo_puerto, InputType.TYPE_CLASS_NUMBER, (if (ajustes.wifiPuerto > 0) ajustes.wifiPuerto else PUERTO_WIFI).toString())
        val codigo = campo(R.string.wifi_campo_codigo, InputType.TYPE_CLASS_NUMBER, "")
        ip.id = R.id.wifiIp
        puerto.id = R.id.wifiPuerto
        codigo.id = R.id.wifiCodigo
        menu = dialogo()
            .setTitle(R.string.wifi_escribir)
            .setMessage(R.string.wifi_escribir_ayuda)
            .setView(caja)
            .setNegativeButton(R.string.menu_cancelar, null)
            .setPositiveButton(R.string.wifi_conectar) { _, _ ->
                val host = ip.text.toString().trim()
                val p = puerto.text.toString().trim().toIntOrNull() ?: 0
                val c = codigo.text.toString().filter { it.isDigit() }
                if (!Wifi.esIp(host) || p !in 1024..65535 || c.length != 6) {
                    avisar(getString(R.string.wifi_datos_malos))
                } else {
                    confirmarHuella(host, p, c)
                }
            }
            .show()
    }

    /**
     * Escribiendo el código no hay QR que diga cuál es el certificado de la PC: se le pide al
     * que conteste en esa IP y se le muestra a la persona, que lo compara con el de la ventanita
     * de la PC. Hasta que dice que sí, no se manda el código.
     */
    private fun confirmarHuella(host: String, puerto: Int, codigo: String) {
        Toast.makeText(this, R.string.wifi_buscando_pc, Toast.LENGTH_SHORT).show()
        red.execute {
            val huella = Wifi.huellaDelServidor(host, puerto, 5000)
            runOnUiThread {
                if (isFinishing) return@runOnUiThread
                if (huella == null) { avisar(getString(R.string.wifi_sin_pc, host, puerto)); return@runOnUiThread }
                menu?.dismiss()
                menu = dialogo()
                    .setTitle(R.string.wifi_huella_titulo)
                    .setMessage(getString(R.string.wifi_huella, Wifi.huellaCorta(huella)))
                    .setNegativeButton(R.string.wifi_huella_no, null)
                    .setPositiveButton(R.string.wifi_huella_si) { _, _ -> emparejar(Wifi.Invitacion(listOf(host), puerto, codigo, huella)) }
                    .show()
            }
        }
    }

    /** Busca a la PC de la invitación (con SU certificado) y cambia el código por el token. */
    private fun emparejar(inv: Wifi.Invitacion) {
        Toast.makeText(this, R.string.wifi_emparejando, Toast.LENGTH_SHORT).show()
        val nombre = "${Build.MANUFACTURER.replaceFirstChar { it.uppercase() }} ${Build.MODEL}".trim()
        red.execute {
            var host: String? = null
            var otro = false
            for (h in inv.hosts) {
                val r = Wifi.sondear(h, inv.puerto, inv.huella, 4000)
                if (r == Wifi.RESPONDE) { host = h; break }
                if (r == Wifi.OTRO_CERTIFICADO) otro = true
            }
            val elegido = host
            val r = if (elegido == null) null else Wifi.emparejar(elegido, inv.puerto, inv.codigo, inv.huella, nombre)
            runOnUiThread {
                if (isFinishing) return@runOnUiThread
                if (elegido == null || r == null) {
                    if (otro) Log.w(ETIQUETA, "Wi-Fi: al emparejar, la PC presentó un certificado distinto al del QR; rechazado")
                    avisar(if (otro) getString(R.string.wifi_otro_certificado) else getString(R.string.wifi_sin_pc, inv.hosts.joinToString(", "), inv.puerto))
                } else if (!r.ok) {
                    avisar(r.error)
                } else {
                    ajustes.guardarWifi(listOf(elegido) + inv.hosts.filter { it != elegido }, inv.puerto, r.id, r.token, inv.huella)
                    hostWifi = elegido
                    Log.i(ETIQUETA, "Wi-Fi: emparejado con la PC en $elegido:${inv.puerto}")
                    Toast.makeText(this, R.string.wifi_emparejado, Toast.LENGTH_LONG).show()
                    ponerAyuda()
                    // Por cable ya hay página: solo se avisa a la PC de quién es. Sin cable, se entra por Wi-Fi.
                    if (buscando) cargar() else { vincularSiFalta(); programarVigilancia(1000) }
                }
            }
        }
    }

    private fun pedirPermisoEncender() {
        try {
            startActivity(Intent(Settings.ACTION_MANAGE_OVERLAY_PERMISSION, Uri.parse("package:$packageName")))
            Toast.makeText(this, R.string.permiso_encender_ayuda, Toast.LENGTH_LONG).show()
        } catch (e: Exception) {
            Log.w(ETIQUETA, "No pude abrir los ajustes del permiso: ${e.message}")
        }
    }

    // ---------- Pantalla completa ----------

    /** Sin barra de estado ni de navegación; reaparecen un momento al deslizar desde el borde. */
    private fun inmersivo() {
        if (Build.VERSION.SDK_INT >= 30) {
            window.setDecorFitsSystemWindows(false)
            window.insetsController?.let {
                it.hide(WindowInsets.Type.systemBars())
                it.systemBarsBehavior = WindowInsetsController.BEHAVIOR_SHOW_TRANSIENT_BARS_BY_SWIPE
            }
        } else {
            @Suppress("DEPRECATION")
            window.decorView.systemUiVisibility = (
                View.SYSTEM_UI_FLAG_FULLSCREEN
                    or View.SYSTEM_UI_FLAG_HIDE_NAVIGATION
                    or View.SYSTEM_UI_FLAG_IMMERSIVE_STICKY
                    or View.SYSTEM_UI_FLAG_LAYOUT_STABLE
                    or View.SYSTEM_UI_FLAG_LAYOUT_FULLSCREEN
                    or View.SYSTEM_UI_FLAG_LAYOUT_HIDE_NAVIGATION
                )
        }
    }

    /** Recorte de la cámara frontal en px CSS (izq, arriba, der, abajo); lo aplica la página. */
    private var recorteCss = intArrayOf(0, 0, 0, 0)
    private var gestoInferiorCss = 24

    /**
     * El panel ocupa TODA la pantalla, también la franja del recorte de la cámara frontal: el
     * fondo del tema llega hasta el borde y la página solo aparta su contenido de esa franja
     * (variables CSS --app-recorte-*, ver pasarRecorte). En Android 11+ el teclado sí empuja
     * la vista para no tapar lo que se escribe.
     */
    private fun ajustarBordes() {
        if (Build.VERSION.SDK_INT < 28) return
        window.attributes = window.attributes.apply {
            layoutInDisplayCutoutMode = WindowManager.LayoutParams.LAYOUT_IN_DISPLAY_CUTOUT_MODE_SHORT_EDGES
        }
        findViewById<View>(R.id.raiz).setOnApplyWindowInsetsListener { vista, insets ->
            val recorte = insets.displayCutout
            val teclado = if (Build.VERSION.SDK_INT >= 30) insets.getInsets(WindowInsets.Type.ime()).bottom else 0
            vista.setPadding(0, 0, 0, teclado)
            val d = resources.displayMetrics.density
            val css = { px: Int? -> Math.round((px ?: 0) / d) }
            val barras = if (Build.VERSION.SDK_INT >= 30) insets.getInsets(WindowInsets.Type.systemBars()) else null
            recorteCss = intArrayOf(
                css(maxOf(recorte?.safeInsetLeft ?: 0, barras?.left ?: 0)),
                css(maxOf(recorte?.safeInsetTop ?: 0, barras?.top ?: 0)),
                css(maxOf(recorte?.safeInsetRight ?: 0, barras?.right ?: 0)),
                css(maxOf(recorte?.safeInsetBottom ?: 0, barras?.bottom ?: 0)),
            )
            gestoInferiorCss = when {
                Build.VERSION.SDK_INT >= 30 -> css(insets.getInsets(WindowInsets.Type.mandatorySystemGestures()).bottom)
                Build.VERSION.SDK_INT >= 29 -> css(insets.mandatorySystemGestureInsets.bottom)
                else -> 24
            }
            pasarRecorte()
            insets
        }
    }

    /** Le dice a la página cuánto apartar su contenido del recorte de la cámara. */
    private fun pasarRecorte() {
        val (i, a, d, b) = recorteCss.toList()
        web?.evaluateJavascript(
            "(function(s){s.setProperty('--app-recorte-izq','${i}px');s.setProperty('--app-recorte-sup','${a}px');" +
                "s.setProperty('--app-recorte-der','${d}px');s.setProperty('--app-recorte-inf','${b}px');})" +
                "(document.documentElement.style);" +
                "document.documentElement.style.setProperty('--app-gesto-inf','${gestoInferiorCss}px');",
            null,
        )
    }

    companion object {
        /** Lo pone ArranqueReceiver: la app se abrió sola (encendido o corriente). */
        const val EXTRA_ARRANQUE = "net.panelcelular.app.ARRANQUE"
        private const val ETIQUETA = "PanelApp"
        private const val REINTENTO_MS = 3000L
        private const val CARGA_COLGADA_MS = 20000L
        private const val SOLTAR_PANTALLA_MS = 2 * 60 * 1000L
        private const val PEDIR_CAMARA = 1
        private const val PEDIR_QR = 2
        private const val VIA_CABLE = "cable"
        private const val VIA_WIFI = "wifi"
        private const val PUERTO_WIFI = 8766
        private const val SONDA_MS = 2000
        private const val VIGILAR_MS = 6000L
    }
}
