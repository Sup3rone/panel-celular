# Los métodos que la página llama por window.PanelApp (ver PuenteJs en MainActivity.kt).
-keepclassmembers class net.panelcelular.app.** {
    @android.webkit.JavascriptInterface <methods>;
}
