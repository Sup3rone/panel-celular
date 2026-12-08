package net.panelcelular.app

import android.content.BroadcastReceiver
import android.content.Context
import android.content.Intent
import android.os.Build
import android.util.Log

/**
 * Abre el panel solo:
 *  - al encender el equipo (BOOT_COMPLETED). En Android 9 o anterior funciona sin más. Desde
 *    Android 10 el sistema no deja que una app abra una pantalla estando en segundo plano; de
 *    Android 10 a 14 lo permite si la app tiene «Mostrar sobre otras apps» (se ofrece en el menú
 *    de la app); en Android 15 o posterior ya no hay forma para una app normal: ahí quien abre
 *    la app es el servidor de la PC, por adb, al conectar el cable.
 *  - al conectar la corriente o el cable (ACTION_POWER_CONNECTED): solo en Android 7.1 o
 *    anterior. Desde Android 8 ese aviso ya no se entrega a receptores del manifiesto, y
 *    mantener un servicio vivo solo para escucharlo no vale la pena: el servidor abre la app.
 *
 * Android solo entrega estos avisos después de que la app se abrió a mano al menos una vez.
 */
class ArranqueReceiver : BroadcastReceiver() {
    override fun onReceive(contexto: Context, intent: Intent) {
        val ajustes = Ajustes(contexto)
        when (intent.action) {
            Intent.ACTION_BOOT_COMPLETED, "android.intent.action.QUICKBOOT_POWERON" ->
                if (!ajustes.abrirAlEncender) return
            Intent.ACTION_POWER_CONNECTED -> {
                if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O || !ajustes.abrirConCorriente) return
                // Con un WebView viejo el panel vive en Chrome: no se le cambia la página a cada
                // parpadeo del cable (puede estar por la red a propósito).
                if (!Navegador.webViewCapaz(contexto)) return
            }
            else -> return
        }
        try {
            contexto.startActivity(
                Intent(contexto, MainActivity::class.java)
                    .addFlags(Intent.FLAG_ACTIVITY_NEW_TASK)
                    .putExtra(MainActivity.EXTRA_ARRANQUE, true)
            )
        } catch (e: Exception) {
            Log.w("PanelApp", "No pude abrir el panel al arrancar: ${e.message}")
        }
    }
}
