// «Panel del celular.exe»: el panel como una sola aplicación, sin consola.
//
// Arranca `node server.js` oculto, pone un icono junto al reloj (bandeja del sistema) y guarda lo
// que el panel escribe en panel.log. Hace lo mismo que iniciar.cmd: vuelve a lanzar el panel cuando
// sale con 75 (Reiniciar, o al guardar la configuración) y se cierra con 76 (Cerrar panel).
//
// Lo compila lanzador\compilar.ps1 con el compilador de C# que ya trae Windows (.NET Framework 4),
// así que está escrito en C# 5: nada de $"...", ?. ni nameof.
//
//   "Panel del celular.exe"          arranca el panel y abre la ventanita
//   "Panel del celular.exe" /inicio  igual, pero sin abrir la ventanita (al encender la PC)
//
// Si ya está abierto, abrirlo otra vez solo vuelve a mostrar la ventanita.
using System;
using System.Collections.Generic;
using System.Diagnostics;
using System.Drawing;
using System.IO;
using System.Text;
using System.Threading;
using System.Windows.Forms;
using Microsoft.Win32;

[assembly: System.Reflection.AssemblyTitle("Panel del celular")]
[assembly: System.Reflection.AssemblyProduct("Panel del celular")]
[assembly: System.Reflection.AssemblyDescription("Lanzador del panel del celular: icono junto al reloj, sin consola")]

static class Programa
{
    const string NOMBRE_MUTEX = "Local\\PanelDelCelular-Lanzador";
    const string NOMBRE_AVISO = "Local\\PanelDelCelular-Mostrar";

    [STAThread]
    static void Main(string[] args)
    {
        bool alInicio = false;
        foreach (string a in args) if (a.Equals("/inicio", StringComparison.OrdinalIgnoreCase)) alInicio = true;

        bool primero;
        using (Mutex unico = new Mutex(true, NOMBRE_MUTEX, out primero))
        {
            if (!primero)
            {
                // Ya hay un lanzador: se le pide que muestre la ventanita y este se va.
                if (!alInicio)
                {
                    try { using (EventWaitHandle aviso = EventWaitHandle.OpenExisting(NOMBRE_AVISO)) aviso.Set(); }
                    catch (Exception) { /* el otro aún está arrancando */ }
                }
                return;
            }
            Application.EnableVisualStyles();
            Application.SetCompatibleTextRenderingDefault(false);
            using (EventWaitHandle aviso = new EventWaitHandle(false, EventResetMode.AutoReset, NOMBRE_AVISO))
            {
                Application.Run(new Lanzador(!alInicio, aviso));
            }
            GC.KeepAlive(unico);
        }
    }
}

class Lanzador : ApplicationContext
{
    const int SALIDA_REINICIAR = 75, SALIDA_CERRAR = 76;
    const string CLAVE_INICIO = @"Software\Microsoft\Windows\CurrentVersion\Run";
    const string VALOR_INICIO = "PanelDelCelular";

    readonly string raiz = AppDomain.CurrentDomain.BaseDirectory.TrimEnd('\\');
    readonly string exe = Application.ExecutablePath;
    readonly string registro;
    readonly object candado = new object();
    readonly Control ui = new Control();
    readonly NotifyIcon icono = new NotifyIcon();
    readonly ToolStripMenuItem opcionInicio;
    readonly EventWaitHandle aviso;
    readonly List<DateTime> caidas = new List<DateTime>();

    string node;
    Process panel;
    StreamWriter archivo;
    bool saliendo;

    public Lanzador(bool abrirVentanita, EventWaitHandle aviso)
    {
        this.aviso = aviso;
        registro = Path.Combine(raiz, "panel.log");
        ui.CreateControl(); // para volver al hilo de la interfaz desde los eventos del proceso

        ContextMenuStrip menu = new ContextMenuStrip();
        ToolStripMenuItem abrir = new ToolStripMenuItem("Abrir la ventanita", null, delegate { AbrirVentanita(); });
        abrir.Font = new Font(abrir.Font, FontStyle.Bold);
        menu.Items.Add(abrir);
        opcionInicio = new ToolStripMenuItem("Arrancar con Windows", null, delegate { CambiarInicio(); });
        menu.Items.Add(opcionInicio);
        menu.Items.Add(new ToolStripMenuItem("Ver el registro", null, delegate { VerRegistro(); }));
        menu.Items.Add(new ToolStripSeparator());
        menu.Items.Add(new ToolStripMenuItem("Reiniciar el panel", null, delegate { Reiniciar(); }));
        menu.Items.Add(new ToolStripMenuItem("Cerrar el panel", null, delegate { Cerrar(); }));
        menu.Opening += delegate { opcionInicio.Checked = ArrancaConWindows(); };

        icono.Icon = CargarIcono();
        icono.Text = "Panel del celular";
        icono.ContextMenuStrip = menu;
        icono.MouseClick += delegate(object s, MouseEventArgs e) { if (e.Button == MouseButtons.Left) AbrirVentanita(); };
        icono.Visible = true;

        SystemEvents.SessionEnding += delegate { saliendo = true; PedirAlPanel("cerrar"); };

        // Abrir el lanzador otra vez (acceso directo) avisa aquí: se muestra la ventanita.
        Thread espera = new Thread(delegate ()
        {
            while (true)
            {
                aviso.WaitOne();
                EnInterfaz(delegate { AbrirVentanita(); });
            }
        });
        espera.IsBackground = true;
        espera.Start();

        node = BuscarNode();
        if (node == null || !File.Exists(Path.Combine(raiz, "server.js")))
        {
            MessageBox.Show(node == null
                ? "No encuentro Node.js. Ejecuta primero instalar.cmd."
                : "No encuentro server.js junto a este programa. Debe estar en la carpeta del panel.",
                "Panel del celular", MessageBoxButtons.OK, MessageBoxIcon.Warning);
            Salir();
            return;
        }
        AbrirRegistro();
        Arrancar(abrirVentanita, false);
    }

    // ---------- El proceso del panel ----------
    void Arrancar(bool abrirVentanita, bool reinicio)
    {
        ProcessStartInfo psi = new ProcessStartInfo(node, "server.js");
        psi.WorkingDirectory = raiz;
        psi.UseShellExecute = false;
        psi.CreateNoWindow = true;
        psi.RedirectStandardInput = true;
        psi.RedirectStandardOutput = true;
        psi.RedirectStandardError = true;
        psi.StandardOutputEncoding = Encoding.UTF8;
        psi.StandardErrorEncoding = Encoding.UTF8;
        psi.EnvironmentVariables["PANEL_LANZADOR"] = "1";
        psi.EnvironmentVariables["PANEL_LANZADOR_ENTRADA"] = "1";
        psi.EnvironmentVariables["PANEL_VENTANA"] = abrirVentanita ? "1" : "0";
        if (reinicio) psi.EnvironmentVariables["PANEL_REINICIO"] = "1";
        else psi.EnvironmentVariables.Remove("PANEL_REINICIO");

        Process p = new Process();
        p.StartInfo = psi;
        p.EnableRaisingEvents = true;
        p.OutputDataReceived += delegate(object s, DataReceivedEventArgs e) { Escribir(e.Data); };
        p.ErrorDataReceived += delegate(object s, DataReceivedEventArgs e) { Escribir(e.Data); };
        p.Exited += delegate { EnInterfaz(delegate { AlTerminar(p); }); };
        try { p.Start(); }
        catch (Exception e) { Escribir("[lanzador] No pude arrancar Node.js: " + e.Message); Detenido(); return; }
        p.BeginOutputReadLine();
        p.BeginErrorReadLine();
        panel = p;
        icono.Text = "Panel del celular";
    }

    void AlTerminar(Process p)
    {
        if (p != panel) return;
        int codigo;
        try { codigo = p.ExitCode; } catch (Exception) { codigo = -1; }
        panel = null;
        p.Dispose();
        if (saliendo || codigo == SALIDA_CERRAR) { Salir(); return; }
        if (codigo == SALIDA_REINICIAR) { Arrancar(true, true); return; }
        // 77: este lanzador arrancó con otro panel ya abierto (desde iniciar.cmd): ese mostró su
        // ventanita y aquí no queda nada que hacer.
        if (codigo == 77) { Salir(); return; }

        Escribir("[lanzador] El panel se detuvo (código " + codigo + ").");
        DateTime ahora = DateTime.Now;
        caidas.RemoveAll(delegate(DateTime t) { return (ahora - t).TotalSeconds > 60; });
        caidas.Add(ahora);
        if (caidas.Count >= 3) { Detenido(); return; }
        // Se vuelve a intentar en unos segundos (por ejemplo, si el puerto tardó en liberarse).
        System.Windows.Forms.Timer t2 = new System.Windows.Forms.Timer();
        t2.Interval = 3000;
        t2.Tick += delegate { t2.Stop(); t2.Dispose(); if (panel == null && !saliendo) Arrancar(false, true); };
        t2.Start();
    }

    void Detenido()
    {
        icono.Text = "Panel del celular (detenido)";
        icono.ShowBalloonTip(8000, "Panel del celular",
            "El panel se detuvo. Mira «Ver el registro» y luego «Reiniciar el panel».", ToolTipIcon.Warning);
    }

    void PedirAlPanel(string orden)
    {
        Process p = panel;
        if (p == null) return;
        try { p.StandardInput.WriteLine(orden); p.StandardInput.Flush(); }
        catch (Exception) { /* ya se estaba cerrando */ }
    }

    // Si el panel no responde a la orden en unos segundos, se cierra a la fuerza (con sus hijos).
    void PlazoParaCerrar(Process p)
    {
        System.Windows.Forms.Timer t = new System.Windows.Forms.Timer();
        t.Interval = 6000;
        t.Tick += delegate
        {
            t.Stop(); t.Dispose();
            if (panel != p) return;
            Escribir("[lanzador] El panel no respondió; se cierra a la fuerza.");
            try { Process.Start(new ProcessStartInfo("taskkill.exe", "/PID " + p.Id + " /T /F") { CreateNoWindow = true, UseShellExecute = false }); }
            catch (Exception) { /* nada más que hacer */ }
        };
        t.Start();
    }

    void Reiniciar()
    {
        caidas.Clear();
        if (panel == null) { Arrancar(true, false); return; }
        PedirAlPanel("reiniciar");
        PlazoParaCerrar(panel);
    }

    void Cerrar()
    {
        saliendo = true;
        if (panel == null) { Salir(); return; }
        PedirAlPanel("cerrar");
        PlazoParaCerrar(panel);
    }

    void Salir()
    {
        icono.Visible = false;
        lock (candado) { if (archivo != null) { archivo.Dispose(); archivo = null; } }
        ExitThread();
    }

    // La ventanita la abre el propio panel: se lanza `node server.js` otra vez con PANEL_VENTANA=1;
    // ve el puerto ocupado por el panel, abre la ventanita y sale (código 77), como iniciar.cmd.
    void AbrirVentanita()
    {
        if (panel == null) { caidas.Clear(); Arrancar(true, false); return; }
        try
        {
            ProcessStartInfo psi = new ProcessStartInfo(node, "server.js");
            psi.WorkingDirectory = raiz;
            psi.UseShellExecute = false;
            psi.CreateNoWindow = true;
            psi.EnvironmentVariables["PANEL_VENTANA"] = "1";
            psi.EnvironmentVariables.Remove("PANEL_LANZADOR");
            psi.EnvironmentVariables.Remove("PANEL_LANZADOR_ENTRADA");
            Process.Start(psi).Dispose();
        }
        catch (Exception e) { Escribir("[lanzador] No pude abrir la ventanita: " + e.Message); }
    }

    // ---------- Registro (panel.log) ----------
    void AbrirRegistro()
    {
        try
        {
            // Se guarda solo el último arranque y el anterior, para que no crezca sin fin.
            if (File.Exists(registro))
            {
                string anterior = Path.Combine(raiz, "panel-anterior.log");
                if (File.Exists(anterior)) File.Delete(anterior);
                File.Move(registro, anterior);
            }
            archivo = new StreamWriter(registro, false, new UTF8Encoding(false));
            archivo.AutoFlush = true;
        }
        catch (Exception) { archivo = null; /* sin registro: el panel funciona igual */ }
        Escribir("[lanzador] " + DateTime.Now.ToString("yyyy-MM-dd HH:mm:ss") + " arrancando el panel");
    }

    void Escribir(string linea)
    {
        if (linea == null) return;
        lock (candado)
        {
            if (archivo == null) return;
            try { archivo.WriteLine(linea); } catch (Exception) { /* disco lleno o similar */ }
        }
    }

    void VerRegistro()
    {
        try { Process.Start("notepad.exe", "\"" + registro + "\"").Dispose(); }
        catch (Exception) { /* sin bloc de notas */ }
    }

    // ---------- Arrancar con Windows (HKCU\...\Run: se ve y se apaga también en el Administrador de tareas) ----------
    bool ArrancaConWindows()
    {
        using (RegistryKey k = Registry.CurrentUser.OpenSubKey(CLAVE_INICIO))
        {
            object v = k == null ? null : k.GetValue(VALOR_INICIO);
            return v != null && v.ToString().IndexOf(exe, StringComparison.OrdinalIgnoreCase) >= 0;
        }
    }

    void CambiarInicio()
    {
        try
        {
            using (RegistryKey k = Registry.CurrentUser.CreateSubKey(CLAVE_INICIO))
            {
                if (ArrancaConWindows()) k.DeleteValue(VALOR_INICIO, false);
                else k.SetValue(VALOR_INICIO, "\"" + exe + "\" /inicio");
            }
        }
        catch (Exception e)
        {
            MessageBox.Show("No pude cambiar el arranque con Windows: " + e.Message, "Panel del celular",
                MessageBoxButtons.OK, MessageBoxIcon.Warning);
        }
    }

    // ---------- Utilidades ----------
    void EnInterfaz(MethodInvoker accion)
    {
        try { if (ui.IsHandleCreated) ui.BeginInvoke(accion); } catch (Exception) { /* cerrando */ }
    }

    string BuscarNode()
    {
        string ruta = Environment.GetEnvironmentVariable("PATH") ?? "";
        foreach (string dir in ruta.Split(';'))
        {
            if (dir.Trim().Length == 0) continue;
            try
            {
                string candidato = Path.Combine(Environment.ExpandEnvironmentVariables(dir.Trim().Trim('"')), "node.exe");
                if (File.Exists(candidato)) return candidato;
            }
            catch (Exception) { /* entrada rara en el PATH */ }
        }
        string pf = Environment.GetEnvironmentVariable("ProgramFiles");
        if (pf != null && File.Exists(Path.Combine(pf, "nodejs\\node.exe"))) return Path.Combine(pf, "nodejs\\node.exe");
        return null;
    }

    Icon CargarIcono()
    {
        string ico = Path.Combine(raiz, "lanzador\\panel.ico");
        try { if (File.Exists(ico)) return new Icon(ico, SystemInformation.SmallIconSize); }
        catch (Exception) { /* se usa el del programa */ }
        try { return Icon.ExtractAssociatedIcon(exe); } catch (Exception) { return SystemIcons.Application; }
    }

    protected override void Dispose(bool disposing)
    {
        if (disposing) { icono.Dispose(); ui.Dispose(); }
        base.Dispose(disposing);
    }
}
