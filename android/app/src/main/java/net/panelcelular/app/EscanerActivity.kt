@file:Suppress("DEPRECATION") // android.hardware.Camera: la cámara de siempre, que existe desde Android 5 hasta hoy

package net.panelcelular.app

import android.Manifest
import android.app.Activity
import android.content.Intent
import android.content.pm.PackageManager
import android.graphics.Color
import android.hardware.Camera
import android.os.Build
import android.os.Bundle
import android.os.Handler
import android.os.HandlerThread
import android.util.Log
import android.util.TypedValue
import android.view.Gravity
import android.view.Surface
import android.view.SurfaceHolder
import android.view.SurfaceView
import android.view.ViewGroup
import android.view.WindowManager
import android.widget.Button
import android.widget.FrameLayout
import android.widget.LinearLayout
import android.widget.TextView
import android.widget.Toast
import com.google.zxing.BinaryBitmap
import com.google.zxing.PlanarYUVLuminanceSource
import com.google.zxing.ReaderException
import com.google.zxing.common.HybridBinarizer
import com.google.zxing.qrcode.QRCodeReader

/**
 * Lector del código QR que muestra la PC para emparejar por Wi-Fi.
 *
 * Sin Google Play Services: la cámara es la clásica de Android (android.hardware.Camera, que
 * funciona igual de Android 5 a hoy) y el QR lo lee la biblioteca ZXing («core», Apache 2.0),
 * que es solo cálculo. La imagen no sale del equipo ni se guarda: cada cuadro se mira y se tira.
 *
 * Devuelve RESULT_OK con [EXTRA_TEXTO] (el texto del QR, ya comprobado que es del panel), o
 * [RESULTADO_ESCRIBIR] si la persona prefiere escribir el código (o no hay cámara o permiso).
 */
class EscanerActivity : Activity(), SurfaceHolder.Callback, Camera.PreviewCallback {
    private lateinit var marco: FrameLayout
    private lateinit var vista: SurfaceView
    private var camara: Camera? = null
    private var superficie = false
    private var ancho = 0
    private var alto = 0
    private var girada = false // la imagen se ve girada 90° o 270° respecto al sensor
    private val hilo = HandlerThread("lector-qr")
    private lateinit var trabajo: Handler
    private val lector = QRCodeReader()

    @Volatile
    private var terminado = false
    private var ultimoAviso = 0L

    override fun onCreate(savedInstanceState: Bundle?) {
        super.onCreate(savedInstanceState)
        window.addFlags(WindowManager.LayoutParams.FLAG_KEEP_SCREEN_ON)
        hilo.start()
        trabajo = Handler(hilo.looper)

        marco = FrameLayout(this)
        marco.setBackgroundColor(Color.BLACK)
        vista = SurfaceView(this)
        marco.addView(vista, FrameLayout.LayoutParams(ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.MATCH_PARENT, Gravity.CENTER))

        val pie = LinearLayout(this)
        pie.orientation = LinearLayout.VERTICAL
        pie.gravity = Gravity.CENTER_HORIZONTAL
        pie.setBackgroundColor(0xB0000000.toInt())
        val margen = TypedValue.applyDimension(TypedValue.COMPLEX_UNIT_DIP, 16f, resources.displayMetrics).toInt()
        pie.fitsSystemWindows = true // que los botones no queden bajo la barra de navegación
        val ayuda = TextView(this)
        ayuda.setText(R.string.escaner_ayuda)
        ayuda.setTextColor(Color.WHITE)
        ayuda.textSize = 16f
        ayuda.gravity = Gravity.CENTER
        ayuda.setPadding(margen, margen, margen, margen / 2)
        pie.addView(ayuda)
        val botones = LinearLayout(this)
        botones.gravity = Gravity.CENTER
        val escribir = Button(this)
        escribir.setText(R.string.wifi_escribir)
        escribir.setOnClickListener { setResult(RESULTADO_ESCRIBIR); finish() }
        val cancelar = Button(this)
        cancelar.setText(R.string.escaner_cancelar)
        cancelar.setOnClickListener { setResult(RESULT_CANCELED); finish() }
        botones.addView(escribir)
        botones.addView(cancelar)
        pie.addView(botones)
        marco.addView(pie, FrameLayout.LayoutParams(ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.WRAP_CONTENT, Gravity.BOTTOM))
        setContentView(marco)

        vista.holder.addCallback(this)
        if (Build.VERSION.SDK_INT >= 23 && checkSelfPermission(Manifest.permission.CAMERA) != PackageManager.PERMISSION_GRANTED) {
            requestPermissions(arrayOf(Manifest.permission.CAMERA), PEDIR_CAMARA)
        }
    }

    override fun onRequestPermissionsResult(requestCode: Int, permissions: Array<out String>, grantResults: IntArray) {
        super.onRequestPermissionsResult(requestCode, permissions, grantResults)
        if (requestCode != PEDIR_CAMARA) return
        if (grantResults.isNotEmpty() && grantResults[0] == PackageManager.PERMISSION_GRANTED) {
            abrirCamara()
        } else {
            Toast.makeText(this, R.string.escaner_sin_permiso, Toast.LENGTH_LONG).show()
            setResult(RESULTADO_ESCRIBIR)
            finish()
        }
    }

    override fun onResume() {
        super.onResume()
        abrirCamara()
    }

    override fun onPause() {
        soltarCamara()
        super.onPause()
    }

    override fun onDestroy() {
        terminado = true
        soltarCamara()
        hilo.quitSafely()
        super.onDestroy()
    }

    override fun surfaceCreated(holder: SurfaceHolder) {
        superficie = true
        abrirCamara()
    }

    override fun surfaceChanged(holder: SurfaceHolder, format: Int, width: Int, height: Int) {}

    override fun surfaceDestroyed(holder: SurfaceHolder) {
        superficie = false
        soltarCamara()
    }

    private fun tienePermiso(): Boolean =
        Build.VERSION.SDK_INT < 23 || checkSelfPermission(Manifest.permission.CAMERA) == PackageManager.PERMISSION_GRANTED

    private fun abrirCamara() {
        if (camara != null || !superficie || terminado || !tienePermiso()) return
        try {
            // La cámara de atrás; si no hay, la primera que exista.
            var id = 0
            val info = Camera.CameraInfo()
            for (i in 0 until Camera.getNumberOfCameras()) {
                Camera.getCameraInfo(i, info)
                if (info.facing == Camera.CameraInfo.CAMERA_FACING_BACK) { id = i; break }
            }
            Camera.getCameraInfo(id, info)
            val c = Camera.open(id)
            camara = c
            val p = c.parameters
            // El tamaño de vista previa más grande que no pase de 1280 de ancho: sobra para un QR.
            val tamano = p.supportedPreviewSizes.filter { it.width <= 1280 }.maxByOrNull { it.width * it.height }
                ?: p.supportedPreviewSizes.minByOrNull { it.width * it.height }
            if (tamano != null) p.setPreviewSize(tamano.width, tamano.height)
            val enfoques = p.supportedFocusModes ?: emptyList()
            when {
                enfoques.contains(Camera.Parameters.FOCUS_MODE_CONTINUOUS_PICTURE) -> p.focusMode = Camera.Parameters.FOCUS_MODE_CONTINUOUS_PICTURE
                enfoques.contains(Camera.Parameters.FOCUS_MODE_CONTINUOUS_VIDEO) -> p.focusMode = Camera.Parameters.FOCUS_MODE_CONTINUOUS_VIDEO
                enfoques.contains(Camera.Parameters.FOCUS_MODE_AUTO) -> p.focusMode = Camera.Parameters.FOCUS_MODE_AUTO
            }
            c.parameters = p
            ancho = c.parameters.previewSize.width
            alto = c.parameters.previewSize.height

            val giroPantalla = when (windowManager.defaultDisplay.rotation) {
                Surface.ROTATION_90 -> 90
                Surface.ROTATION_180 -> 180
                Surface.ROTATION_270 -> 270
                else -> 0
            }
            val giro = if (info.facing == Camera.CameraInfo.CAMERA_FACING_FRONT) {
                (360 - (info.orientation + giroPantalla) % 360) % 360
            } else {
                (info.orientation - giroPantalla + 360) % 360
            }
            c.setDisplayOrientation(giro)
            girada = giro == 90 || giro == 270
            ajustarVista()
            c.setPreviewDisplay(vista.holder)
            c.startPreview()
            c.setOneShotPreviewCallback(this)
        } catch (e: Exception) {
            Log.w(ETIQUETA, "No pude abrir la cámara: ${e.message}")
            soltarCamara()
            Toast.makeText(this, R.string.escaner_sin_camara, Toast.LENGTH_LONG).show()
            setResult(RESULTADO_ESCRIBIR)
            finish()
        }
    }

    private fun soltarCamara() {
        val c = camara ?: return
        camara = null
        try {
            c.setOneShotPreviewCallback(null)
            c.stopPreview()
        } catch (e: Exception) {
            // ya estaba parada
        }
        try {
            c.release()
        } catch (e: Exception) {
            // ya estaba suelta
        }
    }

    /** La imagen llena la pantalla sin deformarse (se recorta lo que sobre por los lados). */
    private fun ajustarVista() {
        val w = marco.width
        val h = marco.height
        if (w == 0 || h == 0 || ancho == 0 || alto == 0) return
        val imagenAncho = if (girada) alto else ancho
        val imagenAlto = if (girada) ancho else alto
        val escala = maxOf(w.toFloat() / imagenAncho, h.toFloat() / imagenAlto)
        vista.layoutParams = FrameLayout.LayoutParams((imagenAncho * escala).toInt(), (imagenAlto * escala).toInt(), Gravity.CENTER)
    }

    override fun onPreviewFrame(datos: ByteArray?, c: Camera?) {
        if (terminado || datos == null || c == null || c !== camara) return
        val w = ancho
        val h = alto
        trabajo.post {
            val texto = leer(datos, w, h)
            if (texto != null && Wifi.leerQr(texto) != null) {
                terminado = true
                runOnUiThread {
                    setResult(RESULT_OK, Intent().putExtra(EXTRA_TEXTO, texto))
                    finish()
                }
                return@post
            }
            runOnUiThread {
                if (texto != null && System.currentTimeMillis() - ultimoAviso > 4000) {
                    // Leyó un QR, pero no es el de emparejar del panel.
                    ultimoAviso = System.currentTimeMillis()
                    Toast.makeText(this, R.string.escaner_otro_qr, Toast.LENGTH_SHORT).show()
                }
                try {
                    if (!terminado) camara?.setOneShotPreviewCallback(this)
                } catch (e: Exception) {
                    // la cámara se soltó mientras se leía el cuadro
                }
            }
        }
    }

    /** El texto del QR que haya en el cuadro (formato NV21: primero viene la luminancia), o null. */
    private fun leer(datos: ByteArray, w: Int, h: Int): String? {
        if (datos.size < w * h) return null
        return try {
            val fuente = PlanarYUVLuminanceSource(datos, w, h, 0, 0, w, h, false)
            lector.decode(BinaryBitmap(HybridBinarizer(fuente))).text
        } catch (e: ReaderException) {
            null
        } catch (e: Exception) {
            null
        } finally {
            lector.reset()
        }
    }

    companion object {
        const val EXTRA_TEXTO = "net.panelcelular.app.QR"
        const val RESULTADO_ESCRIBIR = Activity.RESULT_FIRST_USER
        private const val ETIQUETA = "PanelApp"
        private const val PEDIR_CAMARA = 1
    }
}
