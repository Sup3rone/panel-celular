# Proceso auxiliar de PowerShell que el servidor mantiene abierto.
# Lee un comando por línea en stdin y responde una línea JSON en stdout.
#   teclas 17,16,83   -> pulsa esa combinación de códigos virtuales (VK)
#   escribir <base64> -> escribe ese texto UTF-8 (viene de config.json, nunca del celular)
#   musica            -> qué está sonando (control multimedia de Windows)
#   portada           -> la portada de lo que suena (base64) o datos = null
#   pip               -> ventanas de video flotante (picture-in-picture) de los navegadores
#   foto <handle>     -> foto fija (JPEG en base64) de una de esas ventanas, y solo de esas
#   esconder <handle> -> saca de la pantalla una de esas ventanas (y solo de esas); la posicion la calcula este archivo
#   regresar          -> devuelve a su lugar todas las que escondio (y rescata las que hayan quedado perdidas)
#   hdr [nivel]       -> brillo SDR de los monitores con HDR activo ("nombre|nivel;..."); con nivel, antes lo cambia
# Al terminar (se cerro stdin: el servidor se cerro o lo mataron) regresa lo que haya escondido.
# No ejecuta nada más: el servidor solo le manda códigos numéricos ya validados.

$ErrorActionPreference = 'Stop'
$utf8 = New-Object System.Text.UTF8Encoding $false
[Console]::OutputEncoding = $utf8
[Console]::InputEncoding = $utf8

Add-Type -TypeDefinition @'
using System;
using System.Runtime.InteropServices;
public static class PanelTeclado {
    [DllImport("user32.dll")]
    static extern void keybd_event(byte vk, byte scan, uint flags, UIntPtr extra);
    public static void Combo(byte[] vks) {
        foreach (var vk in vks) keybd_event(vk, 0, 0, UIntPtr.Zero);
        for (int i = vks.Length - 1; i >= 0; i--) keybd_event(vks[i], 0, 2, UIntPtr.Zero);
    }

    // Escribir texto tal cual (acentos, emojis) con SendInput + KEYEVENTF_UNICODE.
    [StructLayout(LayoutKind.Sequential)]
    struct MOUSEINPUT { public int dx, dy; public uint data, flags, time; public IntPtr extra; }
    [StructLayout(LayoutKind.Sequential)]
    struct KEYBDINPUT { public ushort vk, scan; public uint flags, time; public IntPtr extra; }
    [StructLayout(LayoutKind.Explicit)]
    struct UNION { [FieldOffset(0)] public MOUSEINPUT mi; [FieldOffset(0)] public KEYBDINPUT ki; }
    [StructLayout(LayoutKind.Sequential)]
    struct INPUT { public uint type; public UNION u; }
    [DllImport("user32.dll", SetLastError = true)]
    static extern uint SendInput(uint n, INPUT[] inputs, int size);

    static INPUT Tecla(ushort vk, ushort scan, uint flags) {
        var i = new INPUT { type = 1 };
        i.u.ki = new KEYBDINPUT { vk = vk, scan = scan, flags = flags };
        return i;
    }
    public static int Escribir(string texto) {
        var lista = new System.Collections.Generic.List<INPUT>();
        foreach (char c in texto) {
            if (c == '\r') continue;
            if (c == '\n' || c == '\t') {
                ushort vk = (ushort)(c == '\n' ? 0x0D : 0x09);
                lista.Add(Tecla(vk, 0, 0)); lista.Add(Tecla(vk, 0, 2));
            } else {
                lista.Add(Tecla(0, c, 4)); lista.Add(Tecla(0, c, 4 | 2));
            }
        }
        if (lista.Count == 0) return 0;
        return (int)SendInput((uint)lista.Count, lista.ToArray(), Marshal.SizeOf(typeof(INPUT)));
    }
}

// Ventanas flotantes de video (picture-in-picture) de los navegadores. Se LEEN datos de las
// ventanas (titulo, clase, estilo, tamano y, si hace falta, una foto de su contenido) y lo unico
// que se les hace es moverlas fuera de la pantalla y de regreso (Esconder / Regresar), sin
// cambiarles el tamano, el orden ni el foco. Nunca se les manda nada mas.
public static class PanelVentanas {
    delegate bool Recorrer(IntPtr h, IntPtr l);
    [DllImport("user32.dll")] static extern bool EnumWindows(Recorrer cb, IntPtr l);
    [DllImport("user32.dll", CharSet = CharSet.Unicode)] static extern int GetWindowText(IntPtr h, System.Text.StringBuilder s, int n);
    [DllImport("user32.dll", CharSet = CharSet.Unicode)] static extern int GetClassName(IntPtr h, System.Text.StringBuilder s, int n);
    [DllImport("user32.dll")] static extern bool IsWindowVisible(IntPtr h);
    [DllImport("user32.dll")] static extern bool IsIconic(IntPtr h);
    [DllImport("user32.dll")] static extern uint GetWindowThreadProcessId(IntPtr h, out uint pid);
    [DllImport("user32.dll", EntryPoint = "GetWindowLongPtrW")] static extern IntPtr GetWindowLongPtr(IntPtr h, int i);
    [StructLayout(LayoutKind.Sequential)] struct RECT { public int l, t, r, b; }
    [DllImport("dwmapi.dll")] static extern int DwmGetWindowAttribute(IntPtr h, int a, out RECT r, int n);
    [DllImport("dwmapi.dll", EntryPoint = "DwmGetWindowAttribute")] static extern int DwmAtributoInt(IntPtr h, int a, out int v, int n);

    // Titulo exacto de la ventana PiP segun el navegador y su idioma. Edge: "Imagen con imagen" /
    // "Imagen en imagen"; Chrome y derivados: "Pantalla en pantalla" / "Imagen en imagen";
    // Firefox: "Picture-in-Picture" (tambien en es-MX) / "Imagen en imagen"; ingles en todos.
    static readonly System.Text.RegularExpressions.Regex Titulo = new System.Text.RegularExpressions.Regex(
        "^(imagen[- ](en|con)[- ]imagen|pantalla en pantalla|picture[- ]in[- ]picture)$",
        System.Text.RegularExpressions.RegexOptions.IgnoreCase | System.Text.RegularExpressions.RegexOptions.CultureInvariant);

    // Navegadores admitidos, por nombre de proceso y clase de ventana.
    static readonly System.Collections.Generic.HashSet<string> Chromium = new System.Collections.Generic.HashSet<string> {
        "chrome", "msedge", "brave", "vivaldi", "opera", "chromium" };

    // Devuelve una fila por ventana: { handle, ancho, alto }.
    // Para contar como PiP debe cumplir TODO: visible, sin minimizar, titulo exacto, siempre
    // encima (topmost), no oculta por Windows (otro escritorio virtual) y ser:
    //  - de un navegador Chromium (clase Chrome_WidgetWin_1, sin botones de minimizar/maximizar), o
    //  - de Firefox (clase MozillaDialogClass o MozillaWindowClass, proceso firefox.exe).
    public static long[][] Pip() {
        var lista = new System.Collections.Generic.List<long[]>();
        var texto = new System.Text.StringBuilder(128);
        EnumWindows((h, l) => {
            if (!IsWindowVisible(h) || IsIconic(h)) return true;
            texto.Length = 0; GetClassName(h, texto, 128);
            string clase = texto.ToString();
            // Firefox abre su PiP como MozillaDialogClass (verificado con Firefox 161 el 2026-12-01).
            bool mozilla = clase == "MozillaDialogClass" || clase == "MozillaWindowClass";
            if (!mozilla && clase != "Chrome_WidgetWin_1") return true;
            texto.Length = 0; GetWindowText(h, texto, 128);
            if (!Titulo.IsMatch(texto.ToString())) return true;
            long ex = GetWindowLongPtr(h, -20).ToInt64(), estilo = GetWindowLongPtr(h, -16).ToInt64();
            if ((ex & 0x8) == 0 || (!mozilla && (estilo & 0x30000) != 0)) return true;
            int oculta; if (DwmAtributoInt(h, 14, out oculta, 4) == 0 && oculta != 0) return true;
            uint pid; GetWindowThreadProcessId(h, out pid);
            string exe;
            try { exe = System.Diagnostics.Process.GetProcessById((int)pid).ProcessName.ToLowerInvariant(); } catch { return true; }
            if (mozilla ? exe != "firefox" : !Chromium.Contains(exe)) return true;
            RECT r; if (DwmGetWindowAttribute(h, 9, out r, 16) != 0) return true; // tamano real en pixeles
            lista.Add(new long[] { h.ToInt64(), r.r - r.l, r.b - r.t, -1, -1 });
            return true;
        }, IntPtr.Zero);
        return lista.ToArray();
    }

    // ---- Reproductor VLC ----
    // La ventana principal de VLC (proceso vlc.exe, clase Qt, titulo "<archivo> - Reproductor
    // multimedia VLC" o "... - VLC media player") con un video en pantalla. La captura toma el
    // area interna de la ventana (menu + video + controles), asi que se devuelve tambien donde
    // esta el video dentro de ella (la ventana hija "VLC video main") para recortarlo.
    // Fila: { handle, ancho del video, alto del video, x del video, y del video } en pixeles reales.
    delegate bool RecorrerHijas(IntPtr h, IntPtr l);
    [DllImport("user32.dll")] static extern bool EnumChildWindows(IntPtr padre, RecorrerHijas cb, IntPtr l);
    [DllImport("user32.dll")] static extern bool ClientToScreen(IntPtr h, ref POINT p);
    [DllImport("user32.dll")] static extern bool GetClientRect(IntPtr h, out RECT r);
    static readonly System.Text.RegularExpressions.Regex TituloVlc = new System.Text.RegularExpressions.Regex(
        " - (Reproductor multimedia VLC|VLC media player)$", System.Text.RegularExpressions.RegexOptions.CultureInvariant);
    public static long[][] Vlc() {
        var lista = new System.Collections.Generic.List<long[]>();
        var texto = new System.Text.StringBuilder(512);
        EnumWindows((h, l) => {
            if (!IsWindowVisible(h) || IsIconic(h)) return true;
            texto.Length = 0; GetClassName(h, texto, 128);
            if (!texto.ToString().StartsWith("Qt")) return true;
            texto.Length = 0; GetWindowText(h, texto, 512);
            if (!TituloVlc.IsMatch(texto.ToString())) return true;
            int oculta; if (DwmAtributoInt(h, 14, out oculta, 4) == 0 && oculta != 0) return true;
            uint pid; GetWindowThreadProcessId(h, out pid);
            try { if (System.Diagnostics.Process.GetProcessById((int)pid).ProcessName.ToLowerInvariant() != "vlc") return true; } catch { return true; }
            RECT cli; if (!GetClientRect(h, out cli)) return true;
            POINT o = new POINT(); if (!ClientToScreen(h, ref o)) return true;
            long[] fila = null;
            var clase = new System.Text.StringBuilder(128);
            EnumChildWindows(h, (c, l2) => {
                if (!IsWindowVisible(c)) return true;
                clase.Length = 0; GetClassName(c, clase, 128);
                if (!clase.ToString().StartsWith("VLC video main")) return true;
                RECT v; if (!GetWindowRect(c, out v)) return true;
                // Recortado al area interna, por si la hija se sale de ella.
                int x = Math.Max(0, v.l - o.x), y = Math.Max(0, v.t - o.y);
                int w = Math.Min(cli.r, v.r - o.x) - x, alto = Math.Min(cli.b, v.b - o.y) - y;
                w -= w % 2; alto -= alto % 2; // pares, para el codificador
                if (w >= 32 && alto >= 32) fila = new long[] { h.ToInt64(), w, alto, x, y };
                return fila == null;
            }, IntPtr.Zero);
            if (fila != null) lista.Add(fila);
            return true;
        }, IntPtr.Zero);
        return lista.ToArray();
    }

    // Para "Pasar al celular": el titulo de la ventana (de ahi sale el nombre del archivo) y
    // pausar + minimizar VLC. Solo actuan sobre una ventana que AHORA MISMO pasa la regla Vlc().
    // La pausa va como WM_APPCOMMAND (APPCOMMAND_MEDIA_PAUSE) directo a esa ventana, no como
    // tecla multimedia global (que tambien le llegaria a Spotify u otro reproductor).
    [DllImport("user32.dll")] static extern bool PostMessage(IntPtr h, uint m, IntPtr w, IntPtr l);
    [DllImport("user32.dll")] static extern bool ShowWindow(IntPtr h, int c);
    static bool EsVlc(long hwnd) { foreach (var f in Vlc()) if (f[0] == hwnd) return true; return false; }
    public static string TituloDeVlc(long hwnd) {
        if (!EsVlc(hwnd)) return "";
        var t = new System.Text.StringBuilder(512); GetWindowText(new IntPtr(hwnd), t, 512);
        return t.ToString();
    }
    public static bool PausarVlc(long hwnd, bool minimizar) {
        if (!EsVlc(hwnd)) return false;
        IntPtr h = new IntPtr(hwnd);
        PostMessage(h, 0x0319, h, new IntPtr(47 << 16));
        if (minimizar) ShowWindow(h, 7); // SW_SHOWMINNOACTIVE: minimiza sin quitarle el foco a nadie
        return true;
    }

    // Todo lo que el panel puede mostrar en el celular: primero las PiP, despues VLC.
    // Columnas: handle, ancho, alto, x del recorte, y del recorte (-1 = sin recorte).
    public static long[][] Candidatas() {
        var l = new System.Collections.Generic.List<long[]>(Pip());
        l.AddRange(Vlc());
        return l.ToArray();
    }

    // ---- Esconder la ventana flotante fuera de la pantalla mientras el celular la muestra ----
    // La captura (Windows Graphics Capture) sigue funcionando con la ventana fuera del escritorio.
    // Solo se mueven ventanas que en ese momento pasan la regla de Pip(); la posicion escondida
    // se calcula aqui (nadie manda coordenadas) y la original se guarda para devolverla exacta.
    [DllImport("user32.dll")] static extern bool GetWindowRect(IntPtr h, out RECT r);
    [DllImport("user32.dll")] static extern bool SetWindowPos(IntPtr h, IntPtr despues, int x, int y, int cx, int cy, uint f);
    [DllImport("user32.dll")] static extern int GetSystemMetrics(int i);
    [DllImport("user32.dll")] static extern IntPtr MonitorFromRect(ref RECT r, uint f);
    [StructLayout(LayoutKind.Sequential)] struct POINT { public int x, y; }
    [DllImport("user32.dll")] static extern IntPtr MonitorFromPoint(POINT p, uint f);
    [StructLayout(LayoutKind.Sequential)] struct MONITORINFO { public int tam; public RECT monitor, trabajo; public uint flags; }
    [DllImport("user32.dll")] static extern bool GetMonitorInfo(IntPtr m, ref MONITORINFO i);
    [DllImport("user32.dll")] static extern IntPtr SetThreadDpiAwarenessContext(IntPtr c);

    const int MARGEN = 100; // pixeles entre el borde derecho del escritorio y la ventana escondida
    // handle -> { x original, y original, x escondida, y escondida }
    static readonly System.Collections.Generic.Dictionary<long, int[]> Escondidas = new System.Collections.Generic.Dictionary<long, int[]>();

    // Coordenadas en pixeles reales aunque PowerShell no declare que entiende el escalado (DPI).
    static IntPtr PixelesReales() { try { return SetThreadDpiAwarenessContext(new IntPtr(-4)); } catch { return IntPtr.Zero; } }
    static void Restaurar(IntPtr previo) { if (previo != IntPtr.Zero) { try { SetThreadDpiAwarenessContext(previo); } catch { } } }

    // true si algun pedazo de ese rectangulo cae en algun monitor.
    static bool EnPantalla(RECT r) { return MonitorFromRect(ref r, 0) != IntPtr.Zero; }
    // SWP_NOSIZE | SWP_NOZORDER | SWP_NOACTIVATE: solo cambia de lugar, sin quitarle el foco a nadie.
    static void Mover(IntPtr h, int x, int y) { SetWindowPos(h, IntPtr.Zero, x, y, 0, 0, 0x0001 | 0x0004 | 0x0010); }
    // Esquina inferior derecha del area de trabajo del monitor principal (donde los navegadores
    // suelen abrir su ventana flotante), para una ventana de ese tamano.
    static int[] Esquina(RECT r) {
        var info = new MONITORINFO(); info.tam = Marshal.SizeOf(typeof(MONITORINFO));
        var p = new POINT(); // (0,0) siempre es del monitor principal
        if (!GetMonitorInfo(MonitorFromPoint(p, 1), ref info)) return new int[] { 40, 40 };
        int x = info.trabajo.r - (r.r - r.l) - 24, y = info.trabajo.b - (r.b - r.t) - 24;
        return new int[] { Math.Max(info.trabajo.l, x), Math.Max(info.trabajo.t, y) };
    }
    // A donde debe volver: su posicion original, o la esquina visible si esa posicion ya no cae
    // en ningun monitor (cambio la configuracion de pantallas).
    static int[] Destino(RECT ahora, int x, int y) {
        RECT o; o.l = x; o.t = y; o.r = x + (ahora.r - ahora.l); o.b = y + (ahora.b - ahora.t);
        return EnPantalla(o) ? new int[] { x, y } : Esquina(ahora);
    }

    // Estado de una ventana PiP: 0 = a la vista, 1 = escondida por el panel, 2 = perdida (fuera
    // de todos los monitores sin que el panel la haya escondido).
    static int Estado(long hwnd) {
        IntPtr h = new IntPtr(hwnd); RECT r;
        if (!GetWindowRect(h, out r)) return 0;
        bool visible = EnPantalla(r);
        int[] e;
        if (!Escondidas.TryGetValue(hwnd, out e)) return visible ? 0 : 2;
        if (!visible) { e[2] = r.l; e[3] = r.t; return 1; }
        // Estaba escondida y ahora se ve. Si sigue donde se dejo es que cambiaron las pantallas:
        // se devuelve a su lugar. Si esta en otro lado, alguien la movio: se queda donde la pusieron.
        Escondidas.Remove(hwnd);
        if (r.l == e[2] && r.t == e[3]) { var d = Destino(r, e[0], e[1]); Mover(h, d[0], d[1]); }
        return 0;
    }

    // Como Pip() pero con una cuarta columna: el estado (ver Estado). De paso olvida las
    // ventanas escondidas que ya se cerraron.
    public static long[][] PipConEstado() {
        IntPtr dpi = PixelesReales();
        try {
            var lista = Candidatas();
            var vivas = new System.Collections.Generic.HashSet<long>();
            var filas = new long[lista.Length][];
            for (int i = 0; i < lista.Length; i++) {
                vivas.Add(lista[i][0]);
                filas[i] = new long[] { lista[i][0], lista[i][1], lista[i][2], Estado(lista[i][0]), lista[i][3], lista[i][4] };
            }
            foreach (long k in new System.Collections.Generic.List<long>(Escondidas.Keys)) if (!vivas.Contains(k)) Escondidas.Remove(k);
            return filas;
        } finally { Restaurar(dpi); }
    }

    // Saca la ventana de la pantalla: a la derecha del borde derecho de todo el escritorio (todos
    // los monitores juntos) mas un margen, a la misma altura. Devuelve "ok", "no_es_pip" o "fallo".
    public static string Esconder(long hwnd) {
        IntPtr dpi = PixelesReales();
        try {
            bool es = false;
            foreach (var f in Candidatas()) if (f[0] == hwnd) es = true;
            if (!es) return "no_es_pip";
            if (Estado(hwnd) == 1) return "ok"; // ya estaba escondida
            IntPtr h = new IntPtr(hwnd); RECT r;
            if (!GetWindowRect(h, out r)) return "fallo";
            // Si ya estaba perdida, su "posicion original" pasa a ser la esquina visible.
            int[] o = EnPantalla(r) ? new int[] { r.l, r.t } : Esquina(r);
            int x = GetSystemMetrics(76) + GetSystemMetrics(78) + MARGEN; // SM_XVIRTUALSCREEN + SM_CXVIRTUALSCREEN
            Mover(h, x, o[1]);
            RECT n;
            if (!GetWindowRect(h, out n) || EnPantalla(n)) { Mover(h, o[0], o[1]); return "fallo"; } // no se dejo: queda como estaba
            Escondidas[hwnd] = new int[] { o[0], o[1], n.l, n.t };
            return "ok";
        } finally { Restaurar(dpi); }
    }

    // Devuelve a su lugar todo lo escondido y, de paso, trae a la esquina visible cualquier PiP
    // reconocida que este fuera de todos los monitores (p. ej. la escondio un proceso anterior
    // que murio sin poder regresarla). Devuelve cuantas ventanas movio.
    public static int Regresar() {
        IntPtr dpi = PixelesReales();
        try {
            int n = 0;
            foreach (var f in Candidatas()) {
                IntPtr h = new IntPtr(f[0]); RECT r; int[] e;
                if (!GetWindowRect(h, out r)) continue;
                bool nuestra = Escondidas.TryGetValue(f[0], out e);
                if (EnPantalla(r)) continue; // ya esta a la vista (la movieron): no se toca
                int[] d = nuestra ? Destino(r, e[0], e[1]) : Esquina(r);
                Mover(h, d[0], d[1]); n++;
            }
            Escondidas.Clear();
            return n;
        } finally { Restaurar(dpi); }
    }
}
'@

# Foto fija de una ventana (PrintWindow), para cuando el video esta en pausa y la captura en
# vivo todavia no entrega ningun cuadro. Va aparte: si System.Drawing fallara, lo demas sigue.
$script:fotoLista = $false
try {
    Add-Type -AssemblyName System.Drawing
    Add-Type -ReferencedAssemblies System.Drawing -TypeDefinition @'
using System;
using System.Drawing;
using System.Drawing.Imaging;
using System.Runtime.InteropServices;
public static class PanelFoto {
    [StructLayout(LayoutKind.Sequential)] struct RECT { public int l, t, r, b; }
    [DllImport("user32.dll")] static extern bool GetClientRect(IntPtr h, out RECT r);
    [DllImport("user32.dll")] static extern bool PrintWindow(IntPtr h, IntPtr hdc, uint f);
    // JPEG en base64, o cadena vacia si no se pudo.
    // x, y, w, alto: recorte dentro del area interna (x < 0 = la ventana entera).
    public static string Jpeg(long hwnd, long x, long y, long w, long alto) {
        IntPtr h = new IntPtr(hwnd); RECT r;
        if (!GetClientRect(h, out r) || r.r < 2 || r.b < 2 || r.r > 8192 || r.b > 8192) return "";
        using (var bmp = new Bitmap(r.r, r.b, PixelFormat.Format32bppRgb)) {
            bool ok;
            using (var g = Graphics.FromImage(bmp)) { IntPtr dc = g.GetHdc(); ok = PrintWindow(h, dc, 3); g.ReleaseHdc(dc); }
            if (!ok) return "";
            Bitmap final = bmp;
            if (x >= 0 && y >= 0 && w >= 2 && alto >= 2 && x + w <= r.r && y + alto <= r.b)
                final = bmp.Clone(new Rectangle((int)x, (int)y, (int)w, (int)alto), PixelFormat.Format32bppRgb);
            try {
                using (var ms = new System.IO.MemoryStream()) { final.Save(ms, ImageFormat.Jpeg); return Convert.ToBase64String(ms.ToArray()); }
            } finally { if (final != bmp) final.Dispose(); }
        }
    }
}
'@
    $script:fotoLista = $true
} catch {
    [Console]::Error.WriteLine("Foto de ventana no disponible: $($_.Exception.Message)")
}

# --- Control multimedia (WinRT). Si falla, la música simplemente no aparece. ---
$script:gestor = $null
try {
    Add-Type -AssemblyName System.Runtime.WindowsRuntime
    $script:asTask = ([System.WindowsRuntimeSystemExtensions].GetMethods() | Where-Object {
        $_.Name -eq 'AsTask' -and $_.GetParameters().Count -eq 1 -and
        $_.GetParameters()[0].ParameterType.Name -eq 'IAsyncOperation`1'
    })[0]
    function Esperar($op, [Type]$tipo) {
        $t = $script:asTask.MakeGenericMethod($tipo).Invoke($null, @($op))
        $null = $t.Wait(3000)
        $t.Result
    }
    $null = [Windows.Media.Control.GlobalSystemMediaTransportControlsSessionManager, Windows.Media.Control, ContentType = WindowsRuntime]
    $script:gestor = Esperar ([Windows.Media.Control.GlobalSystemMediaTransportControlsSessionManager]::RequestAsync()) ([Windows.Media.Control.GlobalSystemMediaTransportControlsSessionManager])
    # Tipos para leer la portada (Thumbnail) de lo que suena.
    $null = [Windows.Storage.Streams.IRandomAccessStreamWithContentType, Windows.Storage.Streams, ContentType = WindowsRuntime]
    $null = [Windows.Storage.Streams.DataReader, Windows.Storage.Streams, ContentType = WindowsRuntime]
} catch {
    [Console]::Error.WriteLine("Control multimedia no disponible: $($_.Exception.Message)")
}

$script:identidadMusica = $null
$script:idSesionMusica = $null
function Identidad-Musica($sesion, $propiedades) {
    return ConvertTo-Json -Compress -InputObject @($sesion.SourceAppUserModelId, $propiedades.Title, $propiedades.Artist, $propiedades.AlbumTitle)
}
function Cambiar-PosicionMusica([string]$argumentos) {
    $sinCambio = @{ ok = $false }
    if ($argumentos -notmatch '^([a-f0-9]{32}) ([0-9]{1,12})$' -or $null -eq $script:gestor) { return $sinCambio }
    $id = $Matches[1]
    $ms = [long]$Matches[2]
    $s = $script:gestor.GetCurrentSession()
    if ($null -eq $s -or $id -ne $script:idSesionMusica -or -not $s.GetPlaybackInfo().Controls.IsPlaybackPositionEnabled) { return $sinCambio }
    $p = Esperar ($s.TryGetMediaPropertiesAsync()) ([Windows.Media.Control.GlobalSystemMediaTransportControlsSessionMediaProperties])
    if ((Identidad-Musica $s $p) -cne $script:identidadMusica) { return $sinCambio }
    $tl = $s.GetTimelineProperties()
    $ticks = $tl.StartTime.Ticks + $ms * 10000L
    if ($ticks -gt $tl.EndTime.Ticks + 100000L) { return $sinCambio }
    $destino = [math]::Min($ticks, $tl.EndTime.Ticks)
    $ok = Esperar ($s.TryChangePlaybackPositionAsync([long]$destino)) ([bool])
    return @{ ok = [bool]$ok }
}
function Obtener-Musica {
    if ($null -eq $script:gestor) { return @{ ok = $true; musica = $null } }
    $s = $script:gestor.GetCurrentSession()
    if ($null -eq $s) { $script:identidadMusica = $null; $script:idSesionMusica = $null; return @{ ok = $true; musica = $null } }
    $p = Esperar ($s.TryGetMediaPropertiesAsync()) ([Windows.Media.Control.GlobalSystemMediaTransportControlsSessionMediaProperties])
    $tl = $s.GetTimelineProperties()
    $identidad = Identidad-Musica $s $p
    if ($identidad -cne $script:identidadMusica) {
        $script:identidadMusica = $identidad
        $script:idSesionMusica = [guid]::NewGuid().ToString('N')
    }
    return @{
        ok = $true
        musica = @{
            titulo   = $p.Title
            artista  = $p.Artist
            album    = $p.AlbumTitle
            app      = $s.SourceAppUserModelId
            estado   = $s.GetPlaybackInfo().PlaybackStatus.ToString()
            # Posición en segundos tal como estaba en "medido" (ms desde 1970); el panel la extrapola.
            posicion = [math]::Round(($tl.Position - $tl.StartTime).TotalSeconds, 2)
            idSesion = $script:idSesionMusica
            permitePosicion = $s.GetPlaybackInfo().Controls.IsPlaybackPositionEnabled
            duracion = [math]::Round(($tl.EndTime - $tl.StartTime).TotalSeconds, 2)
            medido   = $tl.LastUpdatedTime.ToUnixTimeMilliseconds()
        }
    }
}

# Portada de lo que suena, en base64. PowerShell 5.1 entrega el flujo como un __ComObject sin
# tipo (no deja convertirlo ni llamar sus métodos directamente): se llama a cada método por
# reflexión a través de su interfaz. Sin portada (o muy grande) devuelve datos = $null.
function Obtener-Portada {
    $nada = @{ ok = $true; datos = $null }
    if ($null -eq $script:gestor) { return $nada }
    $s = $script:gestor.GetCurrentSession()
    if ($null -eq $s) { return $nada }
    $p = Esperar ($s.TryGetMediaPropertiesAsync()) ([Windows.Media.Control.GlobalSystemMediaTransportControlsSessionMediaProperties])
    if ($null -eq $p -or $null -eq $p.Thumbnail) { return $nada }
    $st = Esperar ($p.Thumbnail.OpenReadAsync()) ([Windows.Storage.Streams.IRandomAccessStreamWithContentType])
    if ($null -eq $st) { return $nada }
    try {
        $iras = [Windows.Storage.Streams.IRandomAccessStream]
        $tam = [uint64]$iras.GetProperty('Size').GetValue($st)
        if ($tam -eq 0 -or $tam -gt 4MB) { return $nada }
        $entrada = $iras.GetMethod('GetInputStreamAt').Invoke($st, @([uint64]0))
        $lector = [Windows.Storage.Streams.DataReader].GetConstructor(@([Windows.Storage.Streams.IInputStream])).Invoke(@($entrada))
        $leidos = Esperar ($lector.LoadAsync([uint32]$tam)) ([uint32])
        if ($leidos -ne $tam) { return $nada }
        $bytes = New-Object byte[] $tam
        $lector.ReadBytes($bytes)
        try { $lector.Dispose() } catch {}
        return @{ ok = $true; datos = [Convert]::ToBase64String($bytes) }
    } finally {
        try { [IDisposable].GetMethod('Dispose').Invoke($st, $null) } catch {}
    }
}

# --- Procesos: % de CPU entre dos lecturas, agrupado por nombre (p. ej. todos los "chrome") ---
$script:cpuPrevio = @{}
$script:tPrevio = $null
$nucleos = [Environment]::ProcessorCount
function Obtener-Procesos {
    $ahora = [DateTime]::UtcNow
    $lista = Get-Process -ErrorAction SilentlyContinue
    $cpuActual = @{}
    $grupos = @{}
    foreach ($p in $lista) {
        if ($p.Id -eq 0) { continue }
        $t = $null
        try { $t = $p.TotalProcessorTime.TotalSeconds } catch {}
        $uso = 0
        if ($null -ne $t) {
            $cpuActual[$p.Id] = $t
            if ($null -ne $script:tPrevio -and $script:cpuPrevio.ContainsKey($p.Id)) {
                $seg = ($ahora - $script:tPrevio).TotalSeconds
                if ($seg -gt 0) { $uso = ($t - $script:cpuPrevio[$p.Id]) / $seg / $nucleos * 100 }
            }
        }
        $g = $grupos[$p.ProcessName]
        if ($null -eq $g) { $g = @{ nombre = $p.ProcessName; cpu = 0.0; ram = [long]0; n = 0 }; $grupos[$p.ProcessName] = $g }
        $g.cpu += [math]::Max(0, $uso)
        $g.ram += $p.WorkingSet64
        $g.n += 1
    }
    $script:cpuPrevio = $cpuActual
    $script:tPrevio = $ahora
    $todos = @($grupos.Values | ForEach-Object { @{ nombre = $_.nombre; cpu = [math]::Round($_.cpu, 1); ram = $_.ram; n = $_.n } })
    return @{ ok = $true; procesos = $todos }
}

function Cerrar-Proceso([string]$nombre) {
    $ps = @(Get-Process -Name $nombre -ErrorAction SilentlyContinue)
    # Códigos en ASCII: PowerShell 5.1 lee este archivo como ANSI y estropearía los acentos.
    if ($ps.Count -eq 0) { return @{ ok = $false; error = 'no_abierto' } }
    $fallos = 0
    foreach ($p in $ps) { try { $p.Kill() } catch { $fallos++ } }
    if ($fallos -eq $ps.Count) { return @{ ok = $false; error = 'sin_permiso' } }
    return @{ ok = $true; cerrados = $ps.Count - $fallos }
}

# Brillo del contenido SDR con HDR activo (el control "Brillo del contenido SDR" de Windows,
# Configuracion > Pantalla > HDR). Leer usa la API documentada (tipo 11, SDR white level);
# escribir usa el tipo no documentado 0xFFFFFFEE, el mismo que usa el propio Windows. Solo se
# toca a los monitores que tienen HDR ACTIVO. Nivel: 1000 = 80 nits; Windows va de 80 a 480 nits.
# Va aparte (como la foto): si fallara, lo demas sigue funcionando.
$script:hdrLista = $false
try {
    Add-Type -TypeDefinition @'
using System; using System.Text; using System.Runtime.InteropServices; using System.Collections.Generic;
public static class PanelHdr {
  [StructLayout(LayoutKind.Sequential)] struct LUID { public uint Low; public int High; }
  [StructLayout(LayoutKind.Sequential)] struct PATH_SOURCE { public LUID adapterId; public uint id; public uint modeInfoIdx; public uint statusFlags; }
  [StructLayout(LayoutKind.Sequential)] struct RATIONAL { public uint n; public uint d; }
  [StructLayout(LayoutKind.Sequential)] struct PATH_TARGET { public LUID adapterId; public uint id; public uint modeInfoIdx; public uint outputTechnology; public uint rotation; public uint scaling; public RATIONAL refreshRate; public uint scanLineOrdering; public int targetAvailable; public uint statusFlags; }
  [StructLayout(LayoutKind.Sequential)] struct PATH_INFO { public PATH_SOURCE sourceInfo; public PATH_TARGET targetInfo; public uint flags; }
  [StructLayout(LayoutKind.Sequential, Size = 64)] struct MODE_INFO { public uint infoType; public uint id; public LUID adapterId; }
  [StructLayout(LayoutKind.Sequential)] struct HEADER { public uint type; public uint size; public LUID adapterId; public uint id; }
  [StructLayout(LayoutKind.Sequential)] struct ADV_COLOR { public HEADER header; public uint value; public uint colorEncoding; public uint bitsPerColorChannel; }
  [StructLayout(LayoutKind.Sequential)] struct SDR_WHITE { public HEADER header; public uint level; }
  [StructLayout(LayoutKind.Sequential)] struct SET_SDR { public HEADER header; public uint level; public byte finalValue; }
  [StructLayout(LayoutKind.Sequential, CharSet = CharSet.Unicode)] struct TARGET_NAME { public HEADER header; public uint flags; public uint outputTechnology; public ushort edidManufactureId; public ushort edidProductCodeId; public uint connectorInstance; [MarshalAs(UnmanagedType.ByValTStr, SizeConst = 64)] public string nombre; [MarshalAs(UnmanagedType.ByValTStr, SizeConst = 128)] public string ruta; }
  [DllImport("user32.dll")] static extern int GetDisplayConfigBufferSizes(uint flags, out uint np, out uint nm);
  [DllImport("user32.dll")] static extern int QueryDisplayConfig(uint flags, ref uint np, [Out] PATH_INFO[] p, ref uint nm, [Out] MODE_INFO[] m, IntPtr t);
  [DllImport("user32.dll")] static extern int DisplayConfigGetDeviceInfo(ref ADV_COLOR i);
  [DllImport("user32.dll")] static extern int DisplayConfigGetDeviceInfo(ref SDR_WHITE i);
  [DllImport("user32.dll")] static extern int DisplayConfigGetDeviceInfo(ref TARGET_NAME i);
  [DllImport("user32.dll")] static extern int DisplayConfigSetDeviceInfo(ref SET_SDR i);
  static HEADER Cabeza(uint tipo, uint tam, PATH_TARGET t) { var h = new HEADER(); h.type = tipo; h.size = tam; h.adapterId = t.adapterId; h.id = t.id; return h; }
  // Devuelve "nombre|nivel" de cada monitor con HDR activo. Si nivel > 0, antes lo pone en todos ellos.
  public static string[] Monitores(uint nivel) {
    uint np, nm;
    if (GetDisplayConfigBufferSizes(2, out np, out nm) != 0) return new string[0];
    var p = new PATH_INFO[np]; var m = new MODE_INFO[nm];
    if (QueryDisplayConfig(2, ref np, p, ref nm, m, IntPtr.Zero) != 0) return new string[0];
    var r = new List<string>();
    for (int i = 0; i < np; i++) {
      var t = p[i].targetInfo;
      var a = new ADV_COLOR(); a.header = Cabeza(9, (uint)Marshal.SizeOf(typeof(ADV_COLOR)), t);
      if (DisplayConfigGetDeviceInfo(ref a) != 0 || (a.value & 2) == 0) continue; // sin HDR activo
      if (nivel > 0) {
        var s = new SET_SDR(); s.header = Cabeza(0xFFFFFFEE, (uint)Marshal.SizeOf(typeof(SET_SDR)), t); s.level = nivel; s.finalValue = 1;
        DisplayConfigSetDeviceInfo(ref s);
      }
      var w = new SDR_WHITE(); w.header = Cabeza(11, (uint)Marshal.SizeOf(typeof(SDR_WHITE)), t);
      if (DisplayConfigGetDeviceInfo(ref w) != 0) continue;
      var n = new TARGET_NAME(); n.header = Cabeza(2, (uint)Marshal.SizeOf(typeof(TARGET_NAME)), t);
      string nombre = DisplayConfigGetDeviceInfo(ref n) == 0 && !string.IsNullOrEmpty(n.nombre) ? n.nombre : "Monitor " + (i + 1);
      r.Add(nombre.Replace("|", " ") + "|" + w.level);
    }
    return r.ToArray();
  }
}
'@
    $script:hdrLista = $true
} catch {}

# Si un proceso anterior murio con una ventana flotante escondida, aqui se rescata.
try { $null = [PanelVentanas]::Regresar() } catch {}

try {
while ($null -ne ($linea = [Console]::In.ReadLine())) {
    try {
        $partes = $linea.Trim().Split(' ', 2)
        switch ($partes[0]) {
            'teclas' {
                $vks = [byte[]]($partes[1].Split(',') | ForEach-Object { [byte][int]$_ })
                [PanelTeclado]::Combo($vks)
                $r = @{ ok = $true }
            }
            'escribir' {
                # El texto llega en base64 (UTF-8) para no romper acentos ni saltos de linea.
                $texto = [Text.Encoding]::UTF8.GetString([Convert]::FromBase64String($partes[1]))
                $null = [PanelTeclado]::Escribir($texto)
                $r = @{ ok = $true }
            }
            'musica' { $r = Obtener-Musica }
            'musica-posicion' { $r = Cambiar-PosicionMusica $partes[1] }
            'portada' { $r = Obtener-Portada }
            'procesos' { $r = Obtener-Procesos }
            'cerrar' { $r = Cerrar-Proceso $partes[1] }
            'pip' {
                # Ventanas de video flotante y de VLC: "handle,ancho,alto,estado,x,y" separadas por ";"
                # (estado: 0 a la vista, 1 escondida por el panel, 2 perdida fuera de la pantalla;
                # x,y: donde empieza el video dentro de la ventana, -1 si se usa la ventana entera).
                $filas = @([PanelVentanas]::PipConEstado() | ForEach-Object { $_ -join ',' })
                $r = @{ ok = $true; pip = ($filas -join ';') }
            }
            'foto' {
                # Solo se fotografia una ventana que AHORA MISMO cuenta como PiP (se vuelve a comprobar).
                $h = [long]$partes[1]
                $fila = @([PanelVentanas]::Candidatas() | Where-Object { $_[0] -eq $h }) | Select-Object -First 1
                # En VLC se recorta solo el video (columnas 3 y 4 = posicion dentro del area interna).
                if ($script:fotoLista -and $fila) { $r = @{ ok = $true; jpeg = [PanelFoto]::Jpeg($h, $fila[3], $fila[4], $fila[1], $fila[2]) } }
                else { $r = @{ ok = $false; error = 'no_es_pip' } }
            }
            'vlctitulo' {
                $t = [PanelVentanas]::TituloDeVlc([long]$partes[1])
                if ($t) { $r = @{ ok = $true; titulo = $t } } else { $r = @{ ok = $false; error = 'no_es_vlc' } }
            }
            'vlcpausa' {
                # "vlcpausa <hwnd>" solo pausa; "vlcpausa <hwnd> min" ademas minimiza.
                $args2 = $partes[1].Split(' ')
                if ([PanelVentanas]::PausarVlc([long]$args2[0], $args2.Count -gt 1 -and $args2[1] -eq 'min')) { $r = @{ ok = $true } }
                else { $r = @{ ok = $false; error = 'no_es_vlc' } }
            }
            'esconder' {
                # Solo se mueve una ventana que AHORA MISMO cuenta como PiP (Esconder lo vuelve a comprobar).
                $e = [PanelVentanas]::Esconder([long]$partes[1])
                if ($e -eq 'ok') { $r = @{ ok = $true } } else { $r = @{ ok = $false; error = $e } }
            }
            'regresar' { $r = @{ ok = $true; movidas = [PanelVentanas]::Regresar() } }
            'hdr' {
                # "hdr" solo lee; "hdr <nivel>" (1000-6000, ya validado por el servidor) lo pone antes.
                $nivel = 0
                if ($partes.Count -gt 1) { $nivel = [uint32]$partes[1]; if ($nivel -lt 1000 -or $nivel -gt 6000) { throw 'nivel fuera de rango' } }
                if ($script:hdrLista) { $r = @{ ok = $true; monitores = (([PanelHdr]::Monitores($nivel)) -join ';') } }
                else { $r = @{ ok = $false; error = 'hdr_no_disponible' } }
            }
            default  { $r = @{ ok = $false; error = "Comando desconocido: $($partes[0])" } }
        }
    } catch {
        $r = @{ ok = $false; error = $_.Exception.Message }
    }
    [Console]::Out.WriteLine(($r | ConvertTo-Json -Compress -Depth 4))
    [Console]::Out.Flush()
}
} finally {
    # Se cerro stdin (el servidor termino, aunque lo hayan matado a la fuerza) o este proceso se
    # esta deteniendo: ninguna ventana se queda escondida.
    try { $null = [PanelVentanas]::Regresar() } catch {}
}
