'use strict';
// Lo que el panel hace SOLO para la PC donde corre:
//
//   1. La ventanita (http://localhost:<puerto>/pc): una ventana pequeña de Chrome en modo app
//      que iniciar.cmd abre sola. Muestra los equipos, Discord y las carpetas de fotos y de
//      videos (agregar con el selector de carpetas de Windows, quitar, abrir), y trae los
//      botones Reiniciar panel y Cerrar panel. En sus otras pestañas se cambia la configuración
//      (botones, equipos y su emparejamiento por Wi-Fi con QR, clima, descanso, Discord…): la página manda { clave, valor } a
//      /api/pc/ajuste y server.js lo valida, lo guarda y lo aplica sin reiniciar. server.js
//      solo deja llegar aquí lo que viene del navegador de la PC: por el túnel del cable de un
//      equipo o por la red contesta 403.
//   2. Los tiempos de apagado de pantalla y de suspensión de la PC (powercfg sobre el plan
//      activo). Esto sí lo usa el celular (tarjeta de Control y widget «Pantallas de la PC»),
//      con el token de su página y solo con valores de una lista cerrada.
//
// Todo se guarda en config.json tocando solo la clave que cambia (el resto del archivo y su
// formato se conservan; ver guardarClaves) y se aplica sin reiniciar el panel.

const http = require('http');
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const { spawn, execFile } = require('child_process');
const actualizador = require('./actualizar');
const iconos = require('./iconos');

const MAX_CARPETAS = 10, MAX_CUERPO = 4096, MAX_CUERPO_AJUSTE = 256 * 1024;
// Códigos de salida que entiende iniciar.cmd: 75 = volver a lanzar el panel; 76 = se cerró a
// propósito; 77 = ya había un panel abierto y solo se volvió a mostrar la ventanita.
const SALIDA_REINICIAR = 75, SALIDA_CERRAR = 76, SALIDA_YA_ABIERTO = 77;

// ---------- Ventanita ----------
function buscarChrome() {
  const bases = [process.env.ProgramFiles, process.env['ProgramFiles(x86)'], process.env.LOCALAPPDATA].filter(Boolean);
  for (const b of bases) {
    const exe = path.join(b, 'Google', 'Chrome', 'Application', 'chrome.exe');
    if (fs.existsSync(exe)) return exe;
  }
  return null;
}
// Chrome en modo app (sin pestañas ni barra de direcciones), con un perfil propio dentro de la
// carpeta del panel (.ventana-pc; se puede borrar). Sin Chrome, el navegador predeterminado.
function abrirVentana(raiz, puerto, log) {
  const direccion = `http://localhost:${puerto}/pc`;
  const chrome = buscarChrome();
  try {
    if (chrome) {
      spawn(chrome, [`--app=${direccion}`, '--window-size=420,640', `--user-data-dir=${path.join(raiz, '.ventana-pc')}`,
        '--no-first-run', '--no-default-browser-check', '--disable-extensions', '--disable-sync'], { detached: true, stdio: 'ignore' }).unref();
    } else spawn('explorer.exe', [direccion], { detached: true, stdio: 'ignore' }).unref();
  } catch (e) { if (log) log(`No pude abrir la ventanita (${e.message}). Ábrela a mano: ${direccion}`); }
}
// iniciar.cmd se ejecutó con el panel ya abierto (el puerto está ocupado): si quien contesta es
// el panel, se vuelve a mostrar su ventanita en vez de dejar un error en una consola minimizada.
function mostrarSiYaEstaAbierto(raiz, puerto, alTerminar) {
  const pedido = http.get({ host: '127.0.0.1', port: puerto, path: '/favicon.ico', headers: { Host: `localhost:${puerto}` }, timeout: 2000 }, (r) => {
    r.resume();
    const esPanel = r.statusCode === 204;
    if (esPanel) abrirVentana(raiz, puerto);
    alTerminar(esPanel);
  });
  pedido.on('timeout', () => pedido.destroy(new Error('sin respuesta')));
  pedido.on('error', () => alTerminar(false));
}

// ---------- config.json: cambiar una lista sin tocar el resto ni el formato ----------
// Busca la clave en el primer nivel del texto y devuelve dónde empieza y termina su valor.
function ubicarClave(texto, clave) {
  let nivel = 0, i = 0;
  const saltarCadena = (j) => { for (j++; j < texto.length; j++) { if (texto[j] === '\\') j++; else if (texto[j] === '"') return j; } return -1; };
  while (i < texto.length) {
    const c = texto[i];
    if (c === '"') {
      const fin = saltarCadena(i);
      if (fin < 0) return null;
      if (nivel === 1 && texto.slice(i, fin + 1) === JSON.stringify(clave)) {
        const m = /^\s*:\s*/.exec(texto.slice(fin + 1));
        if (m) {
          // El valor: de aquí hasta que cierre su corchete o llave (o hasta la coma si es simple).
          let k = fin + 1 + m[0].length, prof = 0;
          const inicio = k;
          for (; k < texto.length; k++) {
            const x = texto[k];
            if (x === '"') { k = saltarCadena(k); if (k < 0) return null; if (prof === 0) return { inicio, fin: k + 1, clave: i }; }
            else if (x === '[' || x === '{') prof++;
            else if (x === ']' || x === '}') { prof--; if (prof === 0) return { inicio, fin: k + 1, clave: i }; if (prof < 0) return { inicio, fin: k, clave: i }; }
            else if (prof === 0 && (x === ',' || x === '\n' || x === '\r')) return { inicio, fin: k, clave: i };
          }
          return null;
        }
      }
      i = fin + 1; continue;
    }
    if (c === '{' || c === '[') nivel++;
    else if (c === '}' || c === ']') nivel--;
    i++;
  }
  return null;
}
// Texto JSON de un valor con el estilo del archivo: las listas, un elemento por línea (cada
// botón en la suya); un objeto de objetos ("equipos"), una entrada por línea; lo demás, en línea.
function enLinea(v, espacios) {
  if (Array.isArray(v)) return `[${v.map((x) => enLinea(x)).join(', ')}]`;
  if (v !== null && typeof v === 'object') {
    const partes = Object.entries(v).filter(([, x]) => x !== undefined).map(([k, x]) => `${JSON.stringify(k)}: ${enLinea(x)}`);
    return !partes.length ? '{}' : espacios ? `{ ${partes.join(', ')} }` : `{${partes.join(', ')}}`;
  }
  return JSON.stringify(v);
}
function formatear(valor, sangria, salto) {
  const esObjeto = (x) => x !== null && typeof x === 'object' && !Array.isArray(x);
  if (Array.isArray(valor)) {
    return valor.length ? `[${salto}${valor.map((x) => sangria + sangria + enLinea(x)).join(',' + salto)}${salto}${sangria}]` : '[]';
  }
  if (esObjeto(valor) && Object.values(valor).some(esObjeto)) {
    return `{${salto}${Object.entries(valor).map(([k, x]) => `${sangria}${sangria}${JSON.stringify(k)}: ${enLinea(x, true)}`).join(',' + salto)}${salto}${sangria}}`;
  }
  return enLinea(valor, true);
}
// Devuelve el texto con la clave cambiada (valor === undefined: sin la clave).
function conClave(texto, clave, valor) {
  const salto = texto.includes('\r\n') ? '\r\n' : '\n';
  const sangria = (/^([ \t]+)"/m.exec(texto) || [0, '  '])[1];
  const u = ubicarClave(texto, clave);
  if (valor === undefined) {
    if (!u) return texto;
    const antes = texto.slice(0, u.clave), despues = texto.slice(u.fin);
    // Con otra clave detrás se va su coma; si era la última, la coma de la anterior.
    if (/^\s*,/.test(despues)) return antes.replace(/[ \t]*$/, '') + despues.replace(/^\s*,[ \t]*\r?\n?/, '');
    return antes.replace(/,\s*$/, '') + despues;
  }
  const nuevo = formatear(valor, sangria, salto);
  if (u) return texto.slice(0, u.inicio) + nuevo + texto.slice(u.fin);
  // La clave no existía: va al final, antes de la última llave.
  const cierre = texto.lastIndexOf('}');
  if (cierre < 0) throw new Error('sin llave de cierre');
  const antes = texto.slice(0, cierre).replace(/\s+$/, '');
  return `${antes}${antes.endsWith('{') ? '' : ','}${salto}${sangria}${JSON.stringify(clave)}: ${nuevo}${salto}${texto.slice(cierre)}`;
}
// Cambia claves del primer nivel de config.json ({ clave: valor }; undefined = quitarla) sin
// tocar el resto ni su formato. Escritura atómica (temporal + renombrar). Si el cambio
// «quirúrgico» no deja exactamente el objeto esperado, se escribe el archivo entero con el
// formato normal de JSON (2 espacios).
function guardarClaves(archivo, cambios) {
  const crudo = fs.readFileSync(archivo, 'utf8');
  const bom = crudo.startsWith('﻿') ? '﻿' : '';
  const texto = crudo.slice(bom.length);
  const esperado = JSON.parse(texto);
  if (esperado === null || typeof esperado !== 'object' || Array.isArray(esperado)) throw new Error('config.json no es un objeto');
  for (const [clave, valor] of Object.entries(cambios)) { if (valor === undefined) delete esperado[clave]; else esperado[clave] = valor; }
  let nuevo;
  try {
    nuevo = texto;
    for (const [clave, valor] of Object.entries(cambios)) nuevo = conClave(nuevo, clave, valor);
    if (JSON.stringify(JSON.parse(nuevo)) !== JSON.stringify(esperado)) throw new Error('no coincide');
  } catch { nuevo = JSON.stringify(esperado, null, 2) + '\n'; }
  const temporal = `${archivo}.${process.pid}.tmp`;
  try {
    fs.writeFileSync(temporal, bom + nuevo);
    fs.renameSync(temporal, archivo);
  } catch (e) {
    try { fs.unlinkSync(temporal); } catch { /* no se llegó a crear */ }
    throw e;
  }
}
const guardarLista = (archivo, clave, lista) => guardarClaves(archivo, { [clave]: lista });

// ---------- Selector de carpetas de Windows ----------
// PowerShell en modo STA muestra el diálogo moderno de «Seleccionar carpeta» (IFileOpenDialog);
// si no se pudiera, el clásico de árbol. El dueño es una ventana invisible «siempre encima»,
// para que el diálogo salga al frente aunque lo lance un proceso sin ventana.
const PS_ELEGIR = String.raw`
$ErrorActionPreference = 'Stop'
[Console]::OutputEncoding = [Text.Encoding]::UTF8
Add-Type -AssemblyName System.Windows.Forms
$titulo = '__TITULO__'
$carpetas = __CARPETAS__
$dueno = New-Object System.Windows.Forms.Form
$dueno.TopMost = $true; $dueno.ShowInTaskbar = $false; $dueno.FormBorderStyle = 'None'
$dueno.StartPosition = 'CenterScreen'; $dueno.Size = New-Object System.Drawing.Size(1, 1); $dueno.Opacity = 0
$dueno.Show(); $dueno.Activate()
$ruta = $null
try {
  Add-Type -TypeDefinition @"
using System;
using System.Runtime.InteropServices;
[ComImport, Guid("DC1C5A9C-E88A-4dde-A5A1-60F82A20AEF7")] class PanelDialogoAbrir {}
[ComImport, Guid("43826D1E-E718-42EE-BC55-A1E261C37BFE"), InterfaceType(ComInterfaceType.InterfaceIsIUnknown)]
interface IPanelShellItem {
  void BindToHandler(IntPtr pbc, ref Guid bhid, ref Guid riid, out IntPtr ppv);
  void GetParent(out IPanelShellItem ppsi);
  void GetDisplayName(uint sigdnName, [MarshalAs(UnmanagedType.LPWStr)] out string ppszName);
}
[ComImport, Guid("42f85136-db7e-439c-85f1-e4075d135fc8"), InterfaceType(ComInterfaceType.InterfaceIsIUnknown)]
interface IPanelFileDialog {
  [PreserveSig] int Show(IntPtr parent);
  void SetFileTypes(uint cFileTypes, IntPtr rgFilterSpec);
  void SetFileTypeIndex(uint iFileType);
  void GetFileTypeIndex(out uint piFileType);
  void Advise(IntPtr pfde, out uint pdwCookie);
  void Unadvise(uint dwCookie);
  void SetOptions(uint fos);
  void GetOptions(out uint pfos);
  void SetDefaultFolder(IPanelShellItem psi);
  void SetFolder(IPanelShellItem psi);
  void GetFolder(out IPanelShellItem ppsi);
  void GetCurrentSelection(out IPanelShellItem ppsi);
  void SetFileName([MarshalAs(UnmanagedType.LPWStr)] string pszName);
  void GetFileName([MarshalAs(UnmanagedType.LPWStr)] out string pszName);
  void SetTitle([MarshalAs(UnmanagedType.LPWStr)] string pszTitle);
  void SetOkButtonLabel([MarshalAs(UnmanagedType.LPWStr)] string pszText);
  void SetFileNameLabel([MarshalAs(UnmanagedType.LPWStr)] string pszLabel);
  void GetResult(out IPanelShellItem ppsi);
}
public static class PanelSelectorCarpeta {
  public static string Elegir(IntPtr dueno, string titulo, bool carpetas) {
    IPanelFileDialog d = (IPanelFileDialog)new PanelDialogoAbrir();
    uint o; d.GetOptions(out o);
    d.SetOptions(o | 0x40 | (carpetas ? 0x20u : 0u)); // FOS_FORCEFILESYSTEM (| FOS_PICKFOLDERS)
    d.SetTitle(titulo);
    if (d.Show(dueno) != 0) return "";
    IPanelShellItem i; d.GetResult(out i);
    string s; i.GetDisplayName(0x80058000, out s); // SIGDN_FILESYSPATH
    return s;
  }
}
"@
  $ruta = [PanelSelectorCarpeta]::Elegir($dueno.Handle, $titulo, $carpetas)
} catch {
  if ($carpetas) {
    $d = New-Object System.Windows.Forms.FolderBrowserDialog
    $d.Description = $titulo; $d.ShowNewFolderButton = $true
    if ($d.ShowDialog($dueno) -eq 'OK') { $ruta = $d.SelectedPath } else { $ruta = '' }
  } else {
    $d = New-Object System.Windows.Forms.OpenFileDialog
    $d.Title = $titulo; $d.CheckFileExists = $true
    if ($d.ShowDialog($dueno) -eq 'OK') { $ruta = $d.FileName } else { $ruta = '' }
  }
}
$dueno.Close()
[Console]::Out.Write($ruta)
`;
let eligiendo = null; // un solo diálogo a la vez
// que = 'carpeta' (lo normal) o 'archivo' (para el destino de un botón «abrir»).
function elegirCarpeta(titulo, que = 'carpeta') {
  // Solo para probar sin abrir ninguna ventana en el escritorio: PANEL_PRUEBA_CARPETA=<ruta>
  // hace de «carpeta elegida» (sigue pasando por toda la validación de agregarCarpeta) y
  // PANEL_PRUEBA_ARCHIVO=<ruta> de «archivo elegido». Con PANEL_PRUEBA=1 nunca se abre un diálogo.
  const dePrueba = que === 'archivo' ? process.env.PANEL_PRUEBA_ARCHIVO : process.env.PANEL_PRUEBA_CARPETA;
  if (dePrueba) return Promise.resolve(dePrueba);
  if (process.env.PANEL_PRUEBA === '1') return Promise.resolve('');
  if (eligiendo) return Promise.reject(Object.assign(new Error('Ya hay un selector abierto en la PC'), { codigo: 409 }));
  const guion = PS_ELEGIR.replace('__TITULO__', titulo.replace(/'/g, "''")).replace('__CARPETAS__', que === 'archivo' ? '$false' : '$true');
  eligiendo = new Promise((ok, err) => {
    execFile('powershell.exe', ['-NoProfile', '-STA', '-ExecutionPolicy', 'Bypass', '-EncodedCommand', Buffer.from(guion, 'utf16le').toString('base64')],
      { windowsHide: true, timeout: 5 * 60000, encoding: 'utf8' }, (e, salida) => {
        eligiendo = null;
        if (e) return err(new Error(e.killed ? 'El selector se cerró por tardar demasiado' : 'No pude abrir el selector de Windows'));
        ok(String(salida || '').replace(/^\uFEFF/, '').trim());
      });
  });
  return eligiendo;
}

// ---------- Energía: apagar pantalla y suspender (powercfg, plan activo) ----------
// Lista blanca, en segundos: 1, 5, 10, 15, 30 y 60 minutos, y 0 = nunca.
const TIEMPOS = [60, 300, 600, 900, 1800, 3600, 0];
const AJUSTES = { pantalla: ['SUB_VIDEO', 'VIDEOIDLE'], suspender: ['SUB_SLEEP', 'STANDBYIDLE'] };
const powercfg = (args) => new Promise((ok) =>
  execFile('powercfg.exe', args, { windowsHide: true, timeout: 8000, encoding: 'latin1' }, (e, salida) => ok(e ? null : String(salida))));
// La salida viene en el idioma de Windows: no se leen textos, solo los índices en hexadecimal.
// Los dos últimos son el valor con corriente (AC) y con batería (DC), en segundos.
async function leerAjuste(que) {
  const salida = await powercfg(['/query', 'SCHEME_CURRENT', ...AJUSTES[que]]);
  const hex = salida && salida.match(/0x[0-9a-f]{8}\b/gi);
  if (!hex || hex.length < 2) return null;
  const [ac, dc] = hex.slice(-2).map((h) => parseInt(h, 16));
  return { ac, dc };
}
// ¿La PC tiene batería? ¿Está enchufada? (según BatteryStatus). Sin batería contesta "0".
function leerBateria() {
  if (process.env.PANEL_PRUEBA_BATERIA === '1') return Promise.resolve({ bateria: true, fuente: 'ac' }); // solo para probar en una PC de escritorio
  return new Promise((ok) => execFile('powershell.exe', ['-NoProfile', '-NonInteractive', '-Command',
    "$b = @(Get-CimInstance Win32_Battery); if ($b.Count) { '1 ' + $b[0].BatteryStatus } else { '0' }"],
  { windowsHide: true, timeout: 15000 }, (e, salida) => {
    const m = /^(\d)(?: (\d+))?/.exec(String(salida || '').trim());
    if (e || !m) return ok(null);
    // 1, 4 y 5 = descargándose (normal, baja, crítica); lo demás es con el cargador puesto.
    ok({ bateria: m[1] === '1', fuente: m[1] === '1' && ['1', '4', '5'].includes(m[2]) ? 'dc' : 'ac' });
  }));
}

function crear(ctx) {
  const { raiz, puerto, log } = ctx;
  const TOKEN_PC = crypto.randomBytes(16).toString('hex');
  const ORIGENES = new Set([`http://localhost:${puerto}`, `http://127.0.0.1:${puerto}`]);
  const ARCHIVO_CONFIG = path.join(raiz, 'config.json');
  const PAGINA = fs.readFileSync(path.join(raiz, 'public', 'pc.html'), 'utf8').replace('{{TOKEN}}', TOKEN_PC)
    .replace('{{ICONOS}}', () => iconos.paraPagina()); // los mismos iconos de línea del celular (iconos.js)
  const CLAVES = { fotos: 'carpetasFotos', video: 'carpetasVideo' };
  let ventanaVista = 0; // última vez que la ventanita pidió algo (para no abrir otra al reiniciar)
  const act = actualizador.crear({ raiz, log }); // «Buscar actualización» (actualizar.js)

  const json = (res, codigo, datos) => { res.writeHead(codigo, { 'Content-Type': 'application/json', 'Cache-Control': 'no-store' }); res.end(JSON.stringify(datos)); };
  const leerCuerpo = (req, max = MAX_CUERPO) => new Promise((ok, err) => {
    const partes = []; let n = 0;
    req.on('data', (d) => { n += d.length; if (n > max) { err(new Error('demasiado grande')); req.destroy(); } else partes.push(d); });
    req.on('end', () => { try { ok(JSON.parse(Buffer.concat(partes).toString('utf8') || '{}')); } catch (e) { err(e); } });
    req.on('error', err);
  });
  const tokenBueno = (req) => {
    const dado = Buffer.from(String(req.headers['x-pc-token'] || '')), bueno = Buffer.from(TOKEN_PC);
    return dado.length === bueno.length && crypto.timingSafeEqual(dado, bueno);
  };

  // ----- Energía -----
  let energia = null, hayBateria = null, colaEnergia = Promise.resolve(), ultimaBateria = 0;
  async function leerEnergia() {
    // Si hay batería se pregunta una sola vez; si está enchufada, como mucho cada minuto.
    if (hayBateria === null || (hayBateria.bateria && Date.now() - ultimaBateria > 50000)) {
      const b = await leerBateria();
      if (b) { hayBateria = b; ultimaBateria = Date.now(); }
    }
    const [pantalla, suspender] = [await leerAjuste('pantalla'), await leerAjuste('suspender')];
    if (!pantalla && !suspender) { if (!energia) log('Pantallas de la PC: powercfg no devolvió los tiempos del plan activo'); return energia; }
    energia = { bateria: Boolean(hayBateria && hayBateria.bateria), fuente: (hayBateria && hayBateria.fuente) || 'ac', opciones: TIEMPOS, pantalla, suspender };
    ctx.difundir('energia', energia, true);
    return energia;
  }
  const enCola = (fn) => { const p = colaEnergia.then(fn, fn); colaEnergia = p.catch(() => {}); return p; };
  async function cambiarEnergia(que, fuente, seg) {
    const [sub, ajuste] = AJUSTES[que];
    const r = await powercfg([fuente === 'dc' ? '/setdcvalueindex' : '/setacvalueindex', 'SCHEME_CURRENT', sub, ajuste, String(seg)]);
    // /setactive hace que Windows tome el valor ya, sin cambiar de plan.
    if (r === null || await powercfg(['/setactive', 'SCHEME_CURRENT']) === null) throw new Error('Windows no aceptó el cambio (powercfg)');
    const e = await leerEnergia();
    if (!e || !e[que] || e[que][fuente] !== seg) throw new Error('Windows no guardó el cambio');
    log(`Pantallas de la PC: ${que === 'pantalla' ? 'apagar pantalla' : 'suspender'} (${fuente === 'dc' ? 'con batería' : 'con corriente'}) → ${seg ? seg / 60 + ' min' : 'nunca'}`);
    return e;
  }
  // POST /api/energia { que, fuente, seg } y POST /api/energia/apagar. Las llama el celular con
  // el token de su página (server.js ya cortó la red de casa, que es de solo lectura).
  function atenderEnergia(req, res, url, token) {
    if (req.method !== 'POST') { res.writeHead(404); return res.end(); }
    if (req.headers['x-panel-token'] !== token) { req.resume(); res.writeHead(403); return res.end(); }
    if (url.pathname === '/api/energia/apagar') {
      req.resume();
      try { ctx.apagarPantallas(); } catch (e) { return json(res, 500, { ok: false, error: e.message }); }
      return json(res, 200, { ok: true });
    }
    if (url.pathname !== '/api/energia') { req.resume(); res.writeHead(404); return res.end(); }
    leerCuerpo(req).then((d) => {
      const que = d && d.que, fuente = d && d.fuente, seg = d && d.seg;
      if (!Object.hasOwn(AJUSTES, String(que)) || (fuente !== 'ac' && fuente !== 'dc') || !TIEMPOS.includes(seg)) return json(res, 400, { ok: false, error: 'Petición inválida' });
      if (!energia || !energia[que]) return json(res, 409, { ok: false, error: 'Esta PC no deja cambiar ese tiempo' });
      if (fuente === 'dc' && !energia.bateria) return json(res, 400, { ok: false, error: 'Esta PC no tiene batería' });
      enCola(() => cambiarEnergia(que, fuente, seg)).then(() => json(res, 200, { ok: true }), (e) => { log('Pantallas de la PC:', e.message); json(res, 502, { ok: false, error: e.message }); });
    }, () => json(res, 400, { ok: false, error: 'Petición inválida' }));
  }

  // ----- Carpetas -----
  const igual = (a, b) => a.toLowerCase() === b.toLowerCase();
  function limpiarRuta(r) {
    r = path.win32.normalize(String(r || '').trim());
    if (r.length > 3) r = r.replace(/\\+$/, '');
    return r;
  }
  function listaGuardada(tipo) {
    try {
      const v = JSON.parse(fs.readFileSync(ARCHIVO_CONFIG, 'utf8').replace(/^\uFEFF/, ''))[CLAVES[tipo]];
      return Array.isArray(v) ? v.filter((x) => typeof x === 'string') : [];
    } catch { return []; }
  }
  // Guarda la lista y la aplica en caliente: las listas que usa server.js se cambian en su
  // sitio y se avisa a las páginas de los equipos para que vuelvan a pedir fotos y videos.
  function aplicarCarpetas(tipo, lista) {
    guardarLista(ARCHIVO_CONFIG, CLAVES[tipo], lista);
    const viva = ctx.carpetas[tipo];
    viva.length = 0;
    for (const r of lista) viva.push(path.resolve(r));
    ctx.alCambiarCarpetas(tipo);
  }
  function agregarCarpeta(tipo, elegida) {
    const ruta = limpiarRuta(elegida);
    const mal = (m) => { throw Object.assign(new Error(m), { codigo: 400 }); };
    if (!ruta || ruta.length > 240 || !path.win32.isAbsolute(ruta) || !/^(?:[A-Za-z]:\\|\\\\)/.test(ruta)) mal('Esa no es una carpeta de esta PC (elige una con ruta completa, como D:\\Fotos)');
    let st = null;
    try { st = fs.statSync(ruta); } catch { /* no existe */ }
    if (!st) mal(`No encuentro la carpeta «${ruta}»`);
    if (!st.isDirectory()) mal(`«${ruta}» es un archivo, no una carpeta`);
    const lista = listaGuardada(tipo);
    if (lista.some((x) => igual(limpiarRuta(x), ruta))) mal('Esa carpeta ya está en la lista');
    if (lista.length >= MAX_CARPETAS) mal(`Máximo ${MAX_CARPETAS} carpetas`);
    lista.push(ruta);
    aplicarCarpetas(tipo, lista);
    log(`Carpetas de ${tipo === 'fotos' ? 'fotos' : 'videos'}: agregada ${ruta}`);
  }
  function quitarCarpeta(tipo, ruta) {
    const lista = listaGuardada(tipo), i = lista.findIndex((x) => x === ruta);
    if (i < 0) throw Object.assign(new Error('Esa carpeta ya no está en la lista'), { codigo: 404 });
    lista.splice(i, 1);
    aplicarCarpetas(tipo, lista);
    log(`Carpetas de ${tipo === 'fotos' ? 'fotos' : 'videos'}: quitada ${ruta}`);
  }

  function estado() {
    const p = ctx.preferencias() || {};
    return {
      tema: p.tema, acento: p.acento, puerto,
      equipos: ctx.equipos(), adb: ctx.adb(), discord: ctx.discord(),
      carpetas: { fotos: listaGuardada('fotos'), video: listaGuardada('video') },
      configurar: Boolean(ctx.configurar), reinicio: Boolean(ctx.lanzador), eligiendo: Boolean(eligiendo),
      // Lo que se puede cambiar desde aquí (botones, equipos, clima…); lo arma server.js.
      ajustes: ctx.ajustes(),
      // Wi-Fi con emparejamiento: encendido o no, el código y el QR vigentes y los equipos emparejados.
      wifi: ctx.wifi ? ctx.wifi() : null,
      // Versión instalada y si hay una nueva en GitHub.
      actualizacion: act.estado(),
    };
  }

  // /pc y /api/pc/*. server.js ya comprobó el Host y que la petición NO viene de un equipo.
  function atender(req, res, url) {
    if (req.method === 'GET' && url.pathname === '/pc') {
      ventanaVista = Date.now();
      res.writeHead(200, {
        'Content-Type': 'text/html; charset=utf-8', 'Cache-Control': 'no-store',
        'Content-Security-Policy': "default-src 'none'; script-src 'unsafe-inline'; style-src 'unsafe-inline'; connect-src 'self'; form-action 'none'; frame-ancestors 'none'",
        'X-Content-Type-Options': 'nosniff', 'Referrer-Policy': 'no-referrer',
      });
      return res.end(PAGINA.replace('{{DATOS}}', () => JSON.stringify(estado()).replace(/</g, '\\u003c')));
    }
    if (!tokenBueno(req)) { req.resume(); return json(res, 403, { ok: false, error: 'La ventana caducó' }); }
    if (req.method === 'GET' && url.pathname === '/api/pc/estado') { ventanaVista = Date.now(); return json(res, 200, estado()); }
    if (req.method !== 'POST') { req.resume(); res.writeHead(404); return res.end(); }
    // Además del token: solo JSON y solo desde la propia página (otra web abierta en la PC no pasa).
    if (req.headers.origin && !ORIGENES.has(req.headers.origin)) { req.resume(); return json(res, 403, { ok: false, error: 'Origen no permitido' }); }
    if (!/^application\/json\b/i.test(req.headers['content-type'] || '')) { req.resume(); return json(res, 415, { ok: false, error: 'Petición inválida' }); }
    leerCuerpo(req, url.pathname === '/api/pc/ajuste' ? MAX_CUERPO_AJUSTE : MAX_CUERPO).then(async (d) => {
      // Los errores de validación (codigo 400) pueden decir en qué campo están: campo, indice, paso.
      const fallo = (e) => { if (!e.codigo) log('Ventanita:', e.message); json(res, e.codigo || 500, { ok: false, error: e.codigo ? e.message : `No se pudo (${e.code || e.message})`, campo: e.campo, indice: e.indice, paso: e.paso, errores: e.errores }); };
      const tipo = d && Object.hasOwn(CLAVES, String(d.tipo)) ? d.tipo : null;
      try {
        switch (url.pathname) {
          case '/api/pc/carpeta/agregar': {
            if (!tipo) return json(res, 400, { ok: false, error: 'Petición inválida' });
            const elegida = await elegirCarpeta(tipo === 'fotos' ? 'Elige una carpeta de fotos' : 'Elige una carpeta de videos');
            if (!elegida) return json(res, 200, { ok: true, cancelado: true, ...estado() });
            agregarCarpeta(tipo, elegida);
            return json(res, 200, { ok: true, ...estado() });
          }
          case '/api/pc/carpeta/quitar':
            if (!tipo || typeof d.ruta !== 'string') return json(res, 400, { ok: false, error: 'Petición inválida' });
            quitarCarpeta(tipo, d.ruta);
            return json(res, 200, { ok: true, ...estado() });
          case '/api/pc/carpeta/abrir':
            // Solo abre carpetas que estén en la lista guardada: la página no manda rutas libres.
            if (!tipo || !listaGuardada(tipo).includes(d.ruta)) return json(res, 404, { ok: false, error: 'Esa carpeta ya no está en la lista' });
            if (!fs.existsSync(d.ruta)) return json(res, 404, { ok: false, error: 'Esa carpeta ya no existe en la PC' });
            ctx.abrir(path.win32.normalize(d.ruta));
            return json(res, 200, { ok: true });
          case '/api/pc/ajuste': {
            // Un cambio de configuración: { clave, valor }. server.js lo valida, lo guarda en
            // config.json y lo aplica sin reiniciar. Lo que devuelva (p. ej. un aviso) va tal cual.
            if (!d || typeof d.clave !== 'string') return json(res, 400, { ok: false, error: 'Petición inválida' });
            const r = await ctx.cambiarAjuste(d.clave, d.valor);
            return json(res, 200, { ok: true, ...(r || {}), ...estado() });
          }
          // Wi-Fi con emparejamiento (server.js): pedir un código con su QR, cancelarlo y quitar
          // un equipo. Todo vuelve con el estado, que ya trae lo que hay que pintar.
          case '/api/pc/wifi/emparejar':
            ctx.emparejarWifi();
            return json(res, 200, { ok: true, ...estado() });
          case '/api/pc/wifi/cancelar':
            ctx.cancelarWifi();
            return json(res, 200, { ok: true, ...estado() });
          case '/api/pc/wifi/quitar':
            if (!d || typeof d.id !== 'string' || !ctx.quitarWifi(d.id)) return json(res, 404, { ok: false, error: 'Ese equipo ya no está emparejado', ...estado() });
            return json(res, 200, { ok: true, ...estado() });
          case '/api/pc/elegir': {
            // Selector de Windows para el destino de un botón «abrir»: solo devuelve la ruta a
            // la página (no guarda nada; se valida cuando se guarda el botón).
            const que = d && d.que === 'archivo' ? 'archivo' : d && d.que === 'carpeta' ? 'carpeta' : null;
            if (!que) return json(res, 400, { ok: false, error: 'Petición inválida' });
            const elegida = await elegirCarpeta(que === 'archivo' ? 'Elige el archivo o programa que abrirá el botón' : 'Elige la carpeta que abrirá el botón', que);
            if (!elegida) return json(res, 200, { ok: true, cancelado: true });
            if (elegida.length > 2000 || !path.win32.isAbsolute(elegida)) return json(res, 400, { ok: false, error: 'Esa ruta no sirve' });
            return json(res, 200, { ok: true, ruta: path.win32.normalize(elegida) });
          }
          case '/api/pc/abrir-panel':
            ctx.abrir(raiz);
            return json(res, 200, { ok: true });
          case '/api/pc/configurar':
            if (!ctx.configurar) return json(res, 404, { ok: false, error: 'Aquí no hay página de configuración' });
            ctx.abrir(`http://localhost:${puerto}/configurar`);
            return json(res, 200, { ok: true });
          case '/api/pc/actualizar/buscar':
            await act.buscar();
            return json(res, 200, { ok: true, ...estado() });
          case '/api/pc/actualizar/instalar': {
            const r = await act.instalar();
            if (!ctx.lanzador) return json(res, 200, { ok: true, version: r.version, reiniciar: false, ...estado() });
            // Como «Reiniciar panel»: iniciar.cmd lo vuelve a lanzar ya con el código nuevo.
            res.once('finish', () => setTimeout(() => ctx.salir(SALIDA_REINICIAR), 800));
            return json(res, 200, { ok: true, version: r.version, reiniciar: true, ...estado() });
          }
          case '/api/pc/reiniciar':
            if (!ctx.lanzador) return json(res, 409, { ok: false, error: 'Para reiniciar desde aquí, abre el panel con iniciar.cmd' });
            log('Ventanita: reiniciar el panel');
            res.once('finish', () => setTimeout(() => ctx.salir(SALIDA_REINICIAR), 300));
            return json(res, 200, { ok: true });
          case '/api/pc/cerrar':
            log('Ventanita: cerrar el panel');
            res.once('finish', () => setTimeout(() => ctx.salir(ctx.lanzador ? SALIDA_CERRAR : 0), 300));
            return json(res, 200, { ok: true });
          default:
            res.writeHead(404); return res.end();
        }
      } catch (e) { fallo(e); }
    }, () => json(res, 400, { ok: false, error: 'Petición inválida' }));
  }

  // Se llama cuando el servidor ya escucha.
  function iniciar() {
    leerEnergia().catch(() => {});
    setInterval(() => enCola(leerEnergia).catch(() => {}), 60000);
    // Se mira si hay versión nueva al arrancar y luego cada 12 h (una consulta a GitHub).
    if (!act.estado().desarrollo) {
      setTimeout(() => act.buscar().catch(() => {}), 15000);
      setInterval(() => act.buscar().catch(() => {}), 12 * 3600 * 1000).unref();
    }
    if (process.env.PANEL_VENTANA !== '1') return; // la ventanita solo se abre desde iniciar.cmd
    // Si quedó una ventanita abierta (de antes de cerrar el panel, o tras un reinicio), vuelve a
    // conectarse sola en un par de segundos: se espera un momento y solo se abre otra si nadie
    // apareció. Tras un reinicio se espera más, porque la página tarda en notar que volvió.
    setTimeout(() => { if (!ventanaVista) abrirVentana(raiz, puerto, log); }, process.env.PANEL_REINICIO === '1' ? 6000 : 2500);
  }

  return { atender, atenderEnergia, iniciar };
}

module.exports = { crear, mostrarSiYaEstaAbierto, guardarLista, guardarClaves, SALIDA_REINICIAR, SALIDA_CERRAR, SALIDA_YA_ABIERTO };
