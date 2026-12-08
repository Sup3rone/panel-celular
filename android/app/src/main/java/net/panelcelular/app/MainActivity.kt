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
import android.os.Build
import android.os.Bundle
import android.os.Handler
import android.os.Looper
import android.provider.Settings
import android.util.Log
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
import android.webkit.WebChromeClient
import android.webkit.WebResourceError
import android.webkit.WebResourceRequest
import android.webkit.WebResourceResponse
import android.webkit.WebView
import android.webkit.WebViewClient
import android.widget.Button
import android.widget.FrameLayout
import android.widget.TextView
import android.widget.Toast

/**
 * La única pantalla: el panel de la PC en un WebView a pantalla completa.
 *
 *  - Carga [Ajustes.urlPanel] (http://localhost:8765/ por el túnel de adb).
 *  - Si no carga, muestra «Buscando el panel…» y reintenta cada [REINTENTO_MS]; cuando el
 *    servidor vuelve, la página aparece sola.
 *  - Atrás no sale: abre un menú (recargar, arranque automático, salir).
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
        web?.onPause()
        super.onStop()
    }

    override fun onDestroy() {
        reloj.removeCallbacksAndMessages(null)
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
        val uri = intent?.data ?: return false
        if (!Ajustes.esLocal(uri)) return false
        val nueva = uri.toString()
        if (nueva == ajustes.urlPanel) return false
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

    private fun cargar() {
        reloj.removeCallbacks(reintento)
        fallo = false
        web?.loadUrl(ajustes.urlPanel)
        // Por si la carga se queda colgada sin dar error (túnel a medias).
        if (buscando) reloj.postDelayed(reintento, CARGA_COLGADA_MS)
    }

    private fun falloDeCarga() {
        fallo = true
        mostrarBuscando()
        reloj.removeCallbacks(reintento)
        reloj.postDelayed(reintento, REINTENTO_MS)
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
            if (!fallo && url != "about:blank") paginaLista()
        }

        override fun onReceivedError(view: WebView, request: WebResourceRequest, error: WebResourceError) {
            if (request.isForMainFrame) falloDeCarga()
        }

        @Deprecated("Android 5.x: el aviso nuevo no existe")
        override fun onReceivedError(view: WebView, errorCode: Int, description: String?, failingUrl: String?) {
            if (Build.VERSION.SDK_INT < 23) falloDeCarga()
        }

        override fun onReceivedHttpError(view: WebView, request: WebResourceRequest, errorResponse: WebResourceResponse) {
            if (request.isForMainFrame && errorResponse.statusCode >= 400) falloDeCarga()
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
        if (Ajustes.esDelPanel(uri)) return false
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
        // Pestaña Cámara del panel: solo video, solo para la página del panel.
        override fun onPermissionRequest(request: PermissionRequest) {
            runOnUiThread {
                val pideCamara = request.resources.contains(PermissionRequest.RESOURCE_VIDEO_CAPTURE)
                if (!pideCamara || !Ajustes.esDelPanel(request.origin)) {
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

    /**
     * El panel ocupa toda la pantalla salvo el recorte de la cámara frontal (queda en negro) y,
     * en Android 11+, el teclado (para que no tape lo que se escribe).
     */
    private fun ajustarBordes() {
        if (Build.VERSION.SDK_INT < 28) return
        window.attributes = window.attributes.apply {
            layoutInDisplayCutoutMode = WindowManager.LayoutParams.LAYOUT_IN_DISPLAY_CUTOUT_MODE_SHORT_EDGES
        }
        findViewById<View>(R.id.raiz).setOnApplyWindowInsetsListener { vista, insets ->
            val recorte = insets.displayCutout
            val teclado = if (Build.VERSION.SDK_INT >= 30) insets.getInsets(WindowInsets.Type.ime()).bottom else 0
            vista.setPadding(
                recorte?.safeInsetLeft ?: 0,
                recorte?.safeInsetTop ?: 0,
                recorte?.safeInsetRight ?: 0,
                maxOf(recorte?.safeInsetBottom ?: 0, teclado),
            )
            insets
        }
    }

    companion object {
        /** Lo pone ArranqueReceiver: la app se abrió sola (encendido o corriente). */
        const val EXTRA_ARRANQUE = "net.panelcelular.app.ARRANQUE"
        private const val ETIQUETA = "PanelApp"
        private const val REINTENTO_MS = 3000L
        private const val CARGA_COLGADA_MS = 20000L
        private const val SOLTAR_PANTALLA_MS = 2 * 60 * 1000L
        private const val PEDIR_CAMARA = 1
    }
}
