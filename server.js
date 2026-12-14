'use strict';
// Panel de escritorio para el celular.
// Servidor local sin dependencias: escucha SOLO en 127.0.0.1 y llega al celular
// por el cable USB con `adb reverse`. No abre nada a la red ni a internet, salvo que
// config.json traiga "red" o "wifi" (ver "Acceso por la red local" y "Wi-Fi con emparejamiento").
//
// Un solo código para todos: lo básico funciona sin tocar nada y los extras están APAGADOS
// hasta que config.json los enciende con su clave:
//   "claudeCode"        sesiones, avisos y permisos de Claude Code (ver "Sesiones de Claude Code")
//   "avatar"            widget del personaje 3D (necesita el proyecto avatar-harness)
//   "red"               acceso por la red local, solo lectura y solo para las IP de una lista
//   "wifi"              acceso por Wi-Fi (HTTPS) para equipos emparejados con un QR, desde la app
//   "internetPorCable"  compartir el internet de la PC por el cable (necesita la carpeta gnirehtet)
//   "wifi" (dentro de un equipo) adb por Wi-Fi como respaldo del cable

const http = require('http');
const https = require('https');
const fs = require('fs');
const path = require('path');
const os = require('os');
const net = require('net');
const crypto = require('crypto');
const { spawn, execFile } = require('child_process');
const discordRPC = require('./discord');
const ventanaPC = require('./pc');
const configurar = require('./configurar');
const certificado = require('./certificado');
const qr = require('./qr');
const iconos = require('./iconos');

const RAIZ = __dirname;
const ARCHIVO_CONFIG = path.join(RAIZ, 'config.json');
// Variables de entorno, solo para probar sin tocar nada (ver LEEME.md, "Modo de prueba"):
//   PANEL_PUERTO=8799        usa ese puerto en vez del de config.json
//   PANEL_SIN_ADB=1          no ejecuta adb: ningún celular se conecta ni se le abre Chrome
//   PANEL_SIN_NAVEGADOR=1    no abre el navegador de la PC en el primer arranque
//   PANEL_SIN_AUXILIAR=1     no arranca worker.ps1 (sin teclas, música, procesos ni video flotante)
//   PANEL_SIN_LANZAR=1       «Abrir Spotify» no lanza nada: solo contesta qué habría hecho
//   PANEL_PRUEBA=1           las cuatro anteriores a la vez
const PRUEBA = process.env.PANEL_PRUEBA === '1';
const SIN_ADB = PRUEBA || process.env.PANEL_SIN_ADB === '1';
const SIN_NAVEGADOR = PRUEBA || process.env.PANEL_SIN_NAVEGADOR === '1';
const SIN_AUXILIAR = PRUEBA || process.env.PANEL_SIN_AUXILIAR === '1';
const SIN_LANZAR = PRUEBA || process.env.PANEL_SIN_LANZAR === '1';
// Solo para probar el acceso por Wi-Fi sin Wi-Fi: PANEL_WIFI_LOCAL=1 hace que su servidor HTTPS
// escuche también en 127.0.0.1 (se llega con `adb reverse tcp:<puerto wifi> tcp:<puerto wifi>`).
const WIFI_LOCAL = process.env.PANEL_WIFI_LOCAL === '1';
const PUERTO_ENV = /^\d{4,5}$/.test(process.env.PANEL_PUERTO || '') ? Number(process.env.PANEL_PUERTO) : 0;

// Primer arranque: sin config.json no hay panel todavía. Se abre en el navegador de la PC una
// página local (http://localhost:<puerto>/configurar) que lo escribe; al guardar, este mismo
// archivo se vuelve a cargar y el panel arranca normal.
if (!fs.existsSync(ARCHIVO_CONFIG)) {
  configurar.primerArranque({
    raiz: RAIZ, puerto: PUERTO_ENV || 8765, abrirNavegador: !SIN_NAVEGADOR,
    alGuardar: () => { delete require.cache[__filename]; require(__filename); },
  });
  return;
}

let config;
try { config = JSON.parse(fs.readFileSync(ARCHIVO_CONFIG, 'utf8').replace(/^﻿/, '')); }
catch (e) { throw new Error(`config.json no se pudo leer (${e.message}). Corrígelo, o bórralo para volver a la página de configuración.`); }
if (config === null || typeof config !== 'object' || Array.isArray(config)) throw new Error('config.json debe ser un objeto { … }');
const PUERTO = PUERTO_ENV || config.puerto || 8765;
// Token nuevo en cada arranque. La página lo recibe incrustado; un sitio web
// abierto en la PC no puede leerlo, así que no puede pulsar botones por ti.
const TOKEN = crypto.randomBytes(16).toString('hex');
const HOSTS = new Set([`localhost:${PUERTO}`, `127.0.0.1:${PUERTO}`]);
// Los equipos que entran por la red local reciben otro token: el de arriba nunca viaja por el
// Wi-Fi (va sin cifrar) y el de la red solo sirve para las rutas de lectura de RUTAS_RED.
const TOKEN_RED = crypto.randomBytes(16).toString('hex');

const log = (...a) => console.log(new Date().toLocaleTimeString('es-MX', { hourCycle: 'h23' }), ...a);
// "discord" (opcional): { "clientId": "…", "redirectUri": "http://localhost" }. Se valida aquí,
// al arrancar; sin la clave la función queda apagada. Todo lo demás está en discord.js.
let DISCORD_CFG = discordRPC.validarConfig(config.discord); // cambia si se configura desde la ventanita

// ---------- Teclas ----------
const VK = {
  ctrl: 0x11, shift: 0x10, alt: 0x12, win: 0x5b, esc: 0x1b, enter: 0x0d, tab: 0x09,
  space: 0x20, backspace: 0x08, delete: 0x2e, printscreen: 0x2c,
  left: 0x25, up: 0x26, right: 0x27, down: 0x28,
  home: 0x24, end: 0x23, pageup: 0x21, pagedown: 0x22, insert: 0x2d,
  volume_mute: 0xad, volume_down: 0xae, volume_up: 0xaf,
  next: 0xb0, prev: 0xb1, stop: 0xb2, play_pause: 0xb3,
};
function aVK(combo) {
  return String(combo).toLowerCase().split('+').map((t) => {
    t = t.trim();
    if (VK[t] != null) return VK[t];
    if (/^[a-z]$/.test(t)) return t.toUpperCase().charCodeAt(0);
    if (/^[0-9]$/.test(t)) return t.charCodeAt(0);
    const f = /^f([1-9]|1[0-2])$/.exec(t);
    if (f) return 0x6f + Number(f[1]);
    throw new Error(`Tecla desconocida: "${t}"`);
  });
}

// Botones fijos de música + los de config.json. El celular solo manda un id;
// lo que hace cada id lo decide este archivo, nunca el celular.
const BOTONES = new Map();
// Macros: una lista de pasos que se ejecutan en orden. Cada paso tiene UNA sola clave:
//   { "teclas": "ctrl+c" }  { "escribir": "texto" }  { "esperar": 500 }  { "abrir": "ruta o URL" }
const MAX_PASOS = 40, MAX_ESPERA = 10000, MAX_TEXTO = 2000, MAX_BOTONES = 120;
// Los errores de validación llevan .campo (y .paso en las macros) para que la ventanita de la PC
// marque dónde está el problema; al arrancar solo se muestra el mensaje.
const errorDe = (mensaje, campo, paso) => Object.assign(new Error(mensaje), { campo, paso });
function validarPaso(p, id, n) {
  const claves = p && typeof p === 'object' && !Array.isArray(p) ? Object.keys(p) : [];
  const mal = (m) => { throw errorDe(`Macro "${id}": ${m} en ${JSON.stringify(p)}`, 'pasos', n); };
  if (claves.length !== 1) mal('cada paso necesita exactamente una clave');
  const [k] = claves, v = p[k];
  if (k === 'teclas') { try { aVK(v); } catch (e) { throw errorDe(e.message, 'pasos', n); } }
  else if (k === 'escribir') { if (typeof v !== 'string' || !v || v.length > MAX_TEXTO) mal(`texto vacío o de más de ${MAX_TEXTO} caracteres`); }
  else if (k === 'esperar') { if (!Number.isInteger(v) || v < 0 || v > MAX_ESPERA) mal(`esperar va de 0 a ${MAX_ESPERA} ms`); }
  else if (k === 'abrir') { if (typeof v !== 'string' || !v) mal('abrir necesita una ruta o URL'); }
  else mal(`paso desconocido "${k}"`);
}
const COLOR = /^#(?:[0-9a-f]{3}|[0-9a-f]{6})$/i;
// Botones "sistema": { "tipo": "sistema", "accion": "apagarPantalla" | "hibernar" }
const ACCIONES_SISTEMA = ['apagarPantalla', 'hibernar'];
// Valida un botón de config.json. "vistos" = ids ya usados por los botones anteriores.
function validarBoton(b, vistos) {
  if (!b || typeof b !== 'object' || Array.isArray(b)) throw errorDe(`Botón inválido: ${JSON.stringify(b)}`, 'id');
  if (typeof b.id !== 'string' || !b.id || b.id.length > 60 || vistos.has(b.id) || b.id.startsWith('musica:')) throw errorDe(`Botón sin id o repetido: ${JSON.stringify(b).slice(0, 200)}`, 'id');
  if (b.tipo === 'teclas') { try { aVK(b.teclas); } catch (e) { throw errorDe(e.message, 'teclas'); } }
  else if (b.tipo === 'abrir') { if (typeof b.destino !== 'string' || !b.destino || b.destino.length > 2000) throw errorDe(`Botón inválido: ${b.id} (a "abrir" le falta "destino": una ruta o una dirección web)`, 'destino'); }
  else if (b.tipo === 'macro') {
    if (!Array.isArray(b.pasos) || !b.pasos.length || b.pasos.length > MAX_PASOS) throw errorDe(`Macro "${b.id}": necesita de 1 a ${MAX_PASOS} pasos`, 'pasos');
    b.pasos.forEach((p, n) => validarPaso(p, b.id, n));
  } else if (b.tipo === 'sistema') {
    if (!ACCIONES_SISTEMA.includes(b.accion)) throw errorDe(`Botón "${b.id}": accion de sistema inválida "${b.accion}" (usa ${ACCIONES_SISTEMA.join(' o ')})`, 'accion');
  } else throw errorDe(`Botón "${b.id}": tipo desconocido "${b.tipo}" (usa teclas, abrir, macro o sistema)`, 'tipo');
  if (b.color != null && !COLOR.test(b.color)) throw errorDe(`Botón "${b.id}": color inválido "${b.color}" (usa #rgb o #rrggbb)`, 'color');
  for (const [k, max] of [['texto', 60], ['icono', 16], ['grupo', 40]]) {
    if (b[k] != null && (typeof b[k] !== 'string' || b[k].length > max)) throw errorDe(`Botón "${b.id}": "${k}" debe ser un texto de hasta ${max} caracteres`, k);
  }
  if (b.confirmar != null && typeof b.confirmar !== 'boolean') throw errorDe(`Botón "${b.id}": "confirmar" debe ser true o false`, 'confirmar');
}
// Valida la lista entera (lanza en el primer error, con .indice del botón) y devuelve el mapa
// id -> botón, con los fijos de música. Se usa al arrancar y al guardar desde la ventanita.
function mapaDeBotones(lista) {
  if (lista != null && !Array.isArray(lista)) throw errorDe('"botones" debe ser una lista', 'id');
  if ((lista || []).length > MAX_BOTONES) throw errorDe(`Máximo ${MAX_BOTONES} botones`, 'id');
  const mapa = new Map();
  for (const m of ['prev', 'play_pause', 'next']) mapa.set(`musica:${m}`, { tipo: 'teclas', teclas: m });
  (lista || []).forEach((b, indice) => {
    try { validarBoton(b, mapa); } catch (e) { e.indice = indice; throw e; }
    mapa.set(b.id, b);
  });
  return mapa;
}
for (const [id, b] of mapaDeBotones(config.botones)) BOTONES.set(id, b);

// ---------- Proceso auxiliar de PowerShell (teclas y música) ----------
class Auxiliar {
  constructor() {
    this.cola = [];
    // Modo de prueba: sin worker.ps1; todo lo que lo usa contesta "auxiliar reiniciándose".
    if (SIN_AUXILIAR) { this.vivo = false; return; }
    this.iniciar();
  }
  iniciar() {
    this.buf = '';
    this.vivo = true;
    // PowerShell se lanza dentro de un cmd, como "nieto" de node, a propósito: si a node lo matan
    // a la fuerza, Windows mata con él a sus hijos directos (node los mete en un "job"), pero no a
    // los nietos. Así worker.ps1 sobrevive lo justo para notar que se cerró su stdin y regresar a
    // su lugar la ventana flotante que tuviera escondida (ver "Esconder" en worker.ps1).
    this.p = spawn(process.env.ComSpec || 'cmd.exe',
      ['/d', '/s', '/c', `"powershell.exe -NoProfile -NonInteractive -ExecutionPolicy Bypass -File "${path.join(RAIZ, 'worker.ps1')}""`],
      { windowsHide: true, windowsVerbatimArguments: true });
    this.p.stdout.setEncoding('utf8');
    this.p.stdout.on('data', (d) => {
      this.buf += d;
      let i;
      while ((i = this.buf.indexOf('\n')) >= 0) {
        const linea = this.buf.slice(0, i).replace(/^\uFEFF/, '').trim();
        this.buf = this.buf.slice(i + 1);
        if (!linea) continue;
        const t = this.cola.shift();
        if (!t) continue;
        clearTimeout(t.timer);
        try { t.ok(JSON.parse(linea)); } catch (e) { t.err(e); }
      }
    });
    this.p.stderr.on('data', (d) => log('[auxiliar]', String(d).trim()));
    this.p.stdin.on('error', () => { /* el proceso ya murió; el evento "exit" lo reinicia */ });
    this.p.on('exit', (c) => {
      this.vivo = false;
      log('[auxiliar] terminó con código', c, '— reiniciando');
      // Lo que tuviera escondido ya no lo recuerda nadie: el proceso nuevo lo rescata al arrancar.
      this.alMorir?.();
      for (const t of this.cola.splice(0)) { clearTimeout(t.timer); t.err(new Error('auxiliar reiniciado')); }
      setTimeout(() => this.iniciar(), 2000);
    });
  }
  pedir(linea) {
    return new Promise((ok, err) => {
      // Mientras se reinicia no hay a quién pedirle: encolar aquí descuadraría las respuestas del nuevo.
      if (!this.vivo) return err(new Error('auxiliar reiniciándose'));
      // Si se cuelga se mata el árbol completo (el cmd y su PowerShell), no solo el cmd.
      const timer = setTimeout(() => {
        err(new Error('sin respuesta'));
        execFile('taskkill', ['/PID', String(this.p.pid), '/T', '/F'], { windowsHide: true }, () => {});
      }, 8000);
      this.cola.push({ ok, err, timer });
      this.p.stdin.write(linea + '\n');
    });
  }
}
const auxiliar = new Auxiliar();

async function pulsar(teclas) {
  const r = await auxiliar.pedir('teclas ' + aVK(teclas).join(','));
  if (!r.ok) throw new Error(r.error);
}
// explorer.exe abre URLs con el navegador predeterminado y carpetas/archivos con su app.
const abrir = (destino) => spawn('explorer.exe', [destino], { detached: true, stdio: 'ignore' }).unref();
const dormir = (ms) => new Promise((ok) => setTimeout(ok, ms));

// Acciones de energía de la PC. Se lanzan con un pequeño retraso para que la respuesta al
// botón llegue antes a la tablet (si no, la página se queda esperando y marca error).
function accionSistema(accion) {
  if (accion === 'apagarPantalla') {
    // SC_MONITORPOWER (2 = apagar) a todas las ventanas con PostMessage (no se bloquea como SendMessage).
    // El monitor vuelve a encender al mover el mouse o tocar una tecla.
    const ps = "Add-Type -Name M -Namespace P -MemberDefinition '[DllImport(\"user32.dll\")] public static extern bool PostMessage(int h, int m, int w, int l);';" +
      ' [P.M]::PostMessage(0xffff, 0x0112, 0xF170, 2) | Out-Null';
    setTimeout(() => execFile('powershell.exe', ['-NoProfile', '-NonInteractive', '-Command', ps],
      { windowsHide: true }, (e) => { if (e) log('Apagar pantalla falló:', e.message); }), 600);
    log('Botón: apagar la pantalla de la PC');
    return;
  }
  if (accion === 'hibernar') {
    log('Botón: hibernar la PC');
    setTimeout(() => execFile('shutdown.exe', ['/h'], { windowsHide: true },
      (e) => { if (e) log('Hibernar falló:', e.message); }), 1500);
    return;
  }
  throw new Error('Acción de sistema desconocida');
}

// ---------- «Abrir Spotify» (botón de la música del celular) ----------
//   "musica": { "botonSpotify": false }   esconde el botón (por defecto se muestra)
// El celular solo puede pedir «abre Spotify»: aquí no entra ningún dato suyo. Lo que se lanza
// es fijo y se elige en esta PC: la app de Microsoft Store si está instalada, si no el
// instalador clásico (%APPDATA%\Spotify\Spotify.exe) y, si no hay ninguno, el enlace spotify:
// (Windows ofrece instalarla). Si Spotify ya estaba abierto, lanzarlo otra vez solo trae su
// ventana al frente (es de una sola instancia). Siempre con lista de argumentos, sin shell.
function validarMusica(m) {
  if (m == null) return { botonSpotify: true };
  const mal = (x) => { throw new Error(`config.json, "musica": ${x}`); };
  if (typeof m !== 'object' || Array.isArray(m)) mal('debe ser un objeto, p. ej. { "botonSpotify": false }');
  for (const k of Object.keys(m)) if (k !== 'botonSpotify') mal(`clave desconocida "${k}" (usa botonSpotify)`);
  if (m.botonSpotify != null && typeof m.botonSpotify !== 'boolean') mal('"botonSpotify" debe ser true o false');
  return { botonSpotify: m.botonSpotify !== false };
}
let MUSICA_CFG = validarMusica(config.musica);
const SPOTIFY_TIENDA = 'SpotifyAB.SpotifyMusic_zpdnekdrzrea0';
function metodoSpotify() {
  const local = process.env.LOCALAPPDATA, roaming = process.env.APPDATA;
  if (local && fs.existsSync(path.join(local, 'Packages', SPOTIFY_TIENDA))) return { metodo: 'tienda', exe: 'explorer.exe', args: [`shell:AppsFolder\\${SPOTIFY_TIENDA}!Spotify`] };
  const exe = roaming ? path.join(roaming, 'Spotify', 'Spotify.exe') : '';
  if (exe && fs.existsSync(exe)) return { metodo: 'exe', exe, args: [] };
  return { metodo: 'enlace', exe: 'explorer.exe', args: ['spotify:'] };
}
const spotifyAbierto = () => new Promise((ok) => execFile('tasklist.exe', ['/FI', 'IMAGENAME eq Spotify.exe', '/FO', 'CSV', '/NH'],
  { windowsHide: true, timeout: 4000 }, (e, salida) => ok(!e && /^"Spotify\.exe"/im.test(String(salida)))));
let spotifyUltimo = 0;
async function abrirSpotify() {
  const yaAbierto = await spotifyAbierto();
  const { metodo, exe, args } = metodoSpotify();
  if (SIN_LANZAR) return { metodo, yaAbierto, simulado: true };
  // Varios toques seguidos (o varios equipos a la vez) cuentan como uno.
  if (Date.now() - spotifyUltimo < 3000) return { metodo, yaAbierto, repetido: true };
  spotifyUltimo = Date.now();
  const hijo = spawn(exe, args, { detached: true, stdio: 'ignore', windowsHide: true });
  hijo.on('error', (e) => log('Abrir Spotify falló:', e.message));
  hijo.unref();
  log(`Música: abrir Spotify (${metodo}${yaAbierto ? '; ya estaba abierto: al frente' : ''})`);
  return { metodo, yaAbierto };
}

const macrosEnCurso = new Set();
async function ejecutar(b) {
  if (b.tipo === 'teclas') {
    await pulsar(b.teclas);
    if (b.teclas.startsWith('volume') || b.id?.startsWith('musica:')) setTimeout(actualizarMusica, 400);
    return;
  }
  if (b.tipo === 'abrir') return abrir(b.destino);
  if (b.tipo === 'sistema') return accionSistema(b.accion);
  // Macro: no se encima consigo misma si la tocas dos veces seguidas.
  if (macrosEnCurso.has(b.id)) { const e = new Error('Esa macro ya se está ejecutando'); e.codigo = 409; throw e; }
  macrosEnCurso.add(b.id);
  try {
    for (const p of b.pasos) {
      if (p.teclas != null) await pulsar(p.teclas);
      else if (p.escribir != null) {
        const r = await auxiliar.pedir('escribir ' + Buffer.from(p.escribir, 'utf8').toString('base64'));
        if (!r.ok) throw new Error(r.error);
      } else if (p.esperar != null) { await dormir(p.esperar); continue; }
      else if (p.abrir != null) abrir(p.abrir);
      await dormir(60); // respiro para que la app de destino procese cada paso
    }
  } finally { macrosEnCurso.delete(b.id); }
}

// ---------- Estadísticas del sistema ----------
let cpuPrevio = os.cpus();
function usoCpu() {
  const ahora = os.cpus();
  let libre = 0, total = 0;
  ahora.forEach((c, i) => {
    const p = cpuPrevio[i]?.times; if (!p) return;
    for (const k of Object.keys(c.times)) total += c.times[k] - p[k];
    libre += c.times.idle - p.idle;
  });
  cpuPrevio = ahora;
  return total ? Math.round(100 * (1 - libre / total)) : 0;
}

let gpu = null;
function leerGpu() {
  execFile('nvidia-smi',
    ['--query-gpu=name,utilization.gpu,memory.used,memory.total,temperature.gpu', '--format=csv,noheader,nounits'],
    { windowsHide: true, timeout: 5000 },
    (err, out) => {
      if (err) { gpu = null; return; }
      const [nombre, uso, usada, total, temp] = out.split('\n')[0].split(',').map((s) => s.trim());
      gpu = { nombre: nombre.replace(/^NVIDIA (GeForce )?/, ''), uso: +uso, vramUsada: +usada, vramTotal: +total, temp: Math.round(+temp) };
    });
}

function leerSistema() {
  let disco = null;
  try {
    const s = fs.statfsSync(config.disco || 'C:\\');
    disco = { unidad: (config.disco || 'C:\\').replace(/\\$/, ''), total: s.blocks * s.bsize, usado: (s.blocks - s.bavail) * s.bsize };
  } catch { /* sin disco */ }
  return {
    cpu: { uso: usoCpu(), nucleos: os.cpus().length },
    ram: { total: os.totalmem(), usada: os.totalmem() - os.freemem() },
    gpu, disco,
    // bateriaCel: la del primer equipo conectado (lo de siempre); baterias: la de cada equipo
    // por su serie, para que cada panel muestre la suya.
    bateriaCel: bateriaPrincipal(),
    baterias: bateriasEquipos(),
    encendida: os.uptime(),
  };
}

// ---------- Sesiones de Claude Code (solo lectura; apagado sin "claudeCode" en config.json) ----------
//   "claudeCode": true                                  usa la carpeta normal de Claude Code (~\.claude)
//   "claudeCode": { "carpetas": ["~\\.claude", "…"] }   una o varias carpetas de configuración
// "~" es la carpeta del usuario de Windows. Sin la clave no se lee nada de Claude Code, no se
// escribe .secreto-hook, no existen la pestaña Claude ni sus widgets ni las rutas /api/permiso.
const expandirRuta = (r) => path.resolve(String(r).replace(/^~(?=$|[\\/])/, os.homedir()));
const CLAUDE = (() => {
  const c = config.claudeCode;
  if (c == null || c === false) return null;
  const mal = (m) => { throw new Error(`config.json, "claudeCode": ${m}`); };
  if (c === true) return { carpetas: [expandirRuta('~/.claude')] };
  if (typeof c !== 'object' || Array.isArray(c)) mal('debe ser true o { "carpetas": ["~\\\\.claude"] }');
  for (const k of Object.keys(c)) if (k !== 'carpetas') mal(`clave desconocida "${k}" (usa carpetas)`);
  const lista = c.carpetas == null ? ['~/.claude'] : c.carpetas;
  if (!Array.isArray(lista) || !lista.length || lista.length > 8 || lista.some((r) => typeof r !== 'string' || !r.trim())) mal('"carpetas" debe ser una lista de 1 a 8 rutas');
  return { carpetas: lista.map(expandirRuta) };
})();
const DIRS_CLAUDE = CLAUDE ? [...new Set([process.env.CLAUDE_CONFIG_DIR, ...CLAUDE.carpetas].filter(Boolean))] : [];

function vivo(pid) {
  try { process.kill(pid, 0); return true; } catch (e) { return e.code === 'EPERM'; }
}
const recortar = (s, n) => (s && s.length > n ? s.slice(0, n - 1).trimEnd() + '…' : s || null);

const rutasLog = new Map();
const analisisCache = new Map(); // archivo -> { mtime, datos }: no relee si no cambió
function buscarLog(dir, id) {
  if (rutasLog.has(id)) return rutasLog.get(id);
  try {
    for (const p of fs.readdirSync(path.join(dir, 'projects'))) {
      const f = path.join(dir, 'projects', p, id + '.jsonl');
      if (fs.existsSync(f)) { rutasLog.set(id, f); return f; }
    }
  } catch { /* sin carpeta */ }
  return null;
}

const rutaLog = (dir, id, ruta) => (ruta && fs.existsSync(ruta) ? ruta : buscarLog(dir, id));

// ---------- Subagentes de cada sesión ----------
// Claude Code guarda cada subagente en <historial sin .jsonl>/subagents/agent-*.jsonl, con un
// .meta.json al lado (descripción, tipo, modelo). Mientras trabaja, el meta no tiene "finished".
// Solo se lee el meta y se cuentan los pasos (herramientas usadas), nunca se manda la conversación.
const AGENTE_RECIENTE_MS = 10 * 60e3; // los terminados se siguen mostrando 10 min
const AGENTE_MUDO_MS = 30 * 60e3;     // sin escribir en 30 min y sin terminar: se colgó o se cerró
const pasosCache = new Map(); // archivo -> { pos, pasos, herramienta, detalle }

function detalleHerramienta(nombre, input) {
  if (!input || typeof input !== 'object') return null;
  const archivo = input.file_path || input.path || input.notebook_path;
  const d = input.description || (archivo && path.basename(String(archivo))) || input.pattern || input.query || input.url;
  return d ? recortar(String(d).replace(/\s+/g, ' '), 60) : null;
}

// Lee solo lo nuevo desde la última vez y cuenta las herramientas que usó el subagente.
function contarPasos(f) {
  const c = pasosCache.get(f) || { pos: 0, pasos: 0, herramienta: null, detalle: null };
  try {
    const tam = fs.statSync(f).size;
    if (tam < c.pos) Object.assign(c, { pos: 0, pasos: 0 });
    if (tam > c.pos) {
      const fd = fs.openSync(f, 'r');
      const b = Buffer.alloc(tam - c.pos);
      fs.readSync(fd, b, 0, b.length, c.pos);
      fs.closeSync(fd);
      const texto = b.toString('utf8');
      const fin = texto.lastIndexOf('\n');
      if (fin >= 0) {
        c.pos += Buffer.byteLength(texto.slice(0, fin + 1));
        for (const l of texto.slice(0, fin).split('\n')) {
          if (!l.includes('"tool_use"')) continue;
          let o; try { o = JSON.parse(l); } catch { continue; }
          if (o.type !== 'assistant' || !Array.isArray(o.message?.content)) continue;
          for (const x of o.message.content) {
            if (x.type !== 'tool_use') continue;
            c.pasos++;
            c.herramienta = x.name;
            c.detalle = detalleHerramienta(x.name, x.input);
          }
        }
      }
    }
  } catch { /* archivo a medio escribir */ }
  pasosCache.set(f, c);
  return c;
}

function leerAgentes(log) {
  if (!log) return [];
  const carpeta = path.join(log.replace(/\.jsonl$/i, ''), 'subagents');
  let archivos;
  try { archivos = fs.readdirSync(carpeta); } catch { return []; }
  const ahora = Date.now();
  const lista = [];
  for (const a of archivos) {
    if (!a.endsWith('.meta.json')) continue;
    try {
      const f = path.join(carpeta, a.replace(/\.meta\.json$/, '.jsonl'));
      const st = fs.statSync(f);
      const listo = ahora - st.mtimeMs > AGENTE_RECIENTE_MS;
      if (listo && ahora - st.mtimeMs > AGENTE_MUDO_MS) continue; // viejo: ni lo abre
      const m = JSON.parse(fs.readFileSync(path.join(carpeta, a), 'utf8'));
      const terminado = Boolean(m.finished);
      if (terminado && listo) continue;
      const p = contarPasos(f);
      lista.push({
        descripcion: recortar(m.description || m.agentType || 'Subagente', 80),
        tipo: m.agentType || null,
        modelo: m.model || null,
        fondo: m.requestShape === 'background',
        estado: terminado ? 'listo' : 'trabajando',
        inicio: st.birthtimeMs || null,
        fin: terminado ? st.mtimeMs : null,
        ultimo: st.mtimeMs,
        pasos: p.pasos,
        herramienta: terminado ? null : p.herramienta,
        detalle: terminado ? null : p.detalle,
      });
    } catch { /* meta a medio escribir */ }
  }
  // Los que trabajan primero, y dentro de cada grupo el más antiguo arriba.
  return lista.sort((x, y) => (x.estado === 'listo') - (y.estado === 'listo') || (x.inicio || 0) - (y.inicio || 0));
}

// Lee solo el final del historial para saber qué hizo la sesión por última vez.
function ultimaActividad(dir, id, ruta) {
  const f = rutaLog(dir, id, ruta);
  if (!f) return {};
  try {
    const st = fs.statSync(f);
    const previo = analisisCache.get(f);
    if (previo && previo.mtime === st.mtimeMs) return previo.datos;
    // Empieza leyendo poco; si no encuentra todo (p. ej. hay imágenes grandes), lee más.
    let r = {};
    for (const kb of [256, 2048, 8192]) {
      r = analizarFinal(f, kb * 1024);
      if (r.completo) break;
    }
    const datos = { texto: r.texto, herramienta: r.herramienta, pedido: r.pedido, actividad: st.mtimeMs };
    analisisCache.set(f, { mtime: st.mtimeMs, datos });
    return datos;
  } catch { return {}; }
}

function analizarFinal(f, maxBytes) {
  {
    const fd = fs.openSync(f, 'r');
    const tam = fs.fstatSync(fd).size;
    const n = Math.min(tam, maxBytes);
    const b = Buffer.alloc(n);
    fs.readSync(fd, b, 0, n, tam - n);
    fs.closeSync(fd);
    const lineas = b.toString('utf8').split('\n');
    let texto = null, herramienta = null, pedido = null;
    for (let i = lineas.length - 1; i >= 0 && !(texto && herramienta && pedido); i--) {
      let o; try { o = JSON.parse(lineas[i]); } catch { continue; }
      if (o.isSidechain) continue;
      const c = o.message?.content;
      if (o.type === 'assistant' && Array.isArray(c)) {
        for (let j = c.length - 1; j >= 0; j--) {
          if (!texto && c[j].type === 'text' && c[j].text?.trim()) texto = c[j].text.trim();
          if (!herramienta && c[j].type === 'tool_use') herramienta = c[j].name;
        }
      } else if (o.type === 'user' && !pedido && !o.isMeta) { // isMeta: texto que inyecta Claude Code, no tuyo
        const t = typeof c === 'string' ? c
          : Array.isArray(c) && !c.some((x) => x.type === 'tool_result') ? c.filter((x) => x.type === 'text').map((x) => x.text).join(' ') : '';
        // Quita bloques internos (<system-reminder>…</system-reminder>, comandos, etc.).
        const limpio = (t || '').replace(/<([a-z][\w-]*)[^>]*>[\s\S]*?<\/\1>/gi, '').trim();
        if (limpio && !limpio.startsWith('<') && !/^(\[Request interrupted|Base directory for this skill)/.test(limpio)) pedido = limpio;
      }
    }
    return {
      texto: recortar(texto?.replace(/\s+/g, ' '), 240),
      herramienta,
      pedido: recortar(pedido?.replace(/\s+/g, ' '), 140),
      completo: Boolean(texto && herramienta && pedido) || n === tam,
    };
  }
}

// ---------- Eventos de los hooks (hook.mjs escribe en eventos.jsonl) ----------
// Con esto aparecen TODAS las sesiones (de cualquier carpeta de Claude Code que tenga los hooks
// puestos) y llegan los avisos.
const EVENTOS = path.join(RAIZ, 'eventos.jsonl');
// "ignorarCarpetas": trozos de ruta; las sesiones cuya carpeta contenga alguno no se muestran.
function validarIgnorar(lista) {
  if (lista == null) return [];
  if (!Array.isArray(lista) || lista.length > 30 || lista.some((s) => typeof s !== 'string' || !s.trim() || s.length > 120)) throw new Error('"ignorarCarpetas" debe ser una lista de hasta 30 textos (de 1 a 120 caracteres)');
  return lista.map((s) => s.trim().toLowerCase());
}
let IGNORAR = validarIgnorar(config.ignorarCarpetas);
const HORAS_VIGENCIA = 12; // una sesión sin eventos en este tiempo se da por cerrada
const porHook = new Map(); // id -> { cwd, transcript, estado, desde, mensaje }
let posEventos = 0;

function ignorada(cwd) {
  const c = (cwd || '').toLowerCase();
  return IGNORAR.some((s) => c.includes(s));
}

function aplicarEvento(e, enVivo) {
  if (!e.sesion || ignorada(e.cwd)) return;
  if (e.evento === 'SessionEnd') { porHook.delete(e.sesion); return; }
  const s = porHook.get(e.sesion) || { cwd: e.cwd, transcript: e.transcript, estado: 'idle', desde: e.t };
  if (e.cwd) s.cwd = e.cwd;
  if (e.transcript) s.transcript = e.transcript;
  s.desde = e.t;
  s.mensaje = null;
  if (e.evento === 'UserPromptSubmit') s.estado = 'busy';
  else if (e.evento === 'Stop' || e.evento === 'SessionStart') s.estado = 'idle';
  else if (e.evento === 'Notification') {
    s.estado = e.tipo === 'idle_prompt' ? 'idle' : 'waiting';
    s.mensaje = e.mensaje || null;
  }
  porHook.set(e.sesion, s);
  if (enVivo && (e.evento === 'Stop' || e.evento === 'Notification')) avisar(e);
}

function avisar(e) {
  const aviso = {
    tipo: e.evento === 'Stop' ? 'termino' : (e.tipo === 'idle_prompt' ? 'espera' : 'necesita'),
    carpeta: e.cwd ? path.basename(e.cwd) : 'Claude Code',
    mensaje: e.mensaje || null,
    sesion: e.sesion,
    t: e.t,
  };
  log(`Aviso: ${aviso.tipo} — ${aviso.carpeta}`);
  for (const res of clientes) enviar(res, 'aviso', aviso);
  despertarEquipos();
  setTimeout(() => difundir('sesiones', leerSesiones(), true), 50);
}

function leerEventos(enVivo) {
  let tam;
  try { tam = fs.statSync(EVENTOS).size; } catch { return; }
  if (tam < posEventos) posEventos = 0; // el archivo se recortó
  if (tam === posEventos) return;
  const fd = fs.openSync(EVENTOS, 'r');
  const b = Buffer.alloc(tam - posEventos);
  fs.readSync(fd, b, 0, b.length, posEventos);
  fs.closeSync(fd);
  const texto = b.toString('utf8');
  const fin = texto.lastIndexOf('\n'); // solo líneas completas
  if (fin < 0) return;
  posEventos += Buffer.byteLength(texto.slice(0, fin + 1));
  for (const l of texto.slice(0, fin).split('\n')) {
    try { aplicarEvento(JSON.parse(l), enVivo); } catch { /* línea rota */ }
  }
}

// Al arrancar: carga el historial reciente sin avisar, y recorta el archivo si creció mucho.
if (CLAUDE) {
  (function cargarEventos() {
    try {
      const limite = Date.now() - HORAS_VIGENCIA * 3600e3;
      const lineas = fs.readFileSync(EVENTOS, 'utf8').split('\n').filter(Boolean);
      const recientes = lineas.filter((l) => { try { return JSON.parse(l).t >= limite; } catch { return false; } });
      if (recientes.length < lineas.length) fs.writeFileSync(EVENTOS, recientes.map((l) => l + '\n').join(''));
    } catch { /* aún no hay eventos */ }
    leerEventos(false);
  })();
  setInterval(() => leerEventos(true), 700);
}

function leerSesiones() {
  const lista = [];
  const vistos = new Set();
  for (const dir of DIRS_CLAUDE) {
    let archivos;
    try { archivos = fs.readdirSync(path.join(dir, 'sessions')); } catch { continue; }
    for (const a of archivos) {
      if (!/^\d+\.json$/.test(a)) continue; // ignora los .key: no los leemos nunca
      try {
        const s = JSON.parse(fs.readFileSync(path.join(dir, 'sessions', a), 'utf8'));
        if (!s.pid || !vivo(s.pid) || ignorada(s.cwd)) continue;
        vistos.add(s.sessionId);
        const h = porHook.get(s.sessionId);
        // El hook sabe si te está esperando; si su dato es más nuevo, manda él.
        const usarHook = h && h.desde >= (s.statusUpdatedAt || 0);
        lista.push({
          id: s.sessionId,
          nombre: s.name || null,
          carpeta: s.cwd ? path.basename(s.cwd) : null,
          estado: usarHook ? h.estado : (s.status || null),
          mensaje: usarHook ? h.mensaje : null,
          desde: s.statusUpdatedAt || s.updatedAt || s.startedAt || null,
          inicio: s.startedAt || null,
          ...ultimaActividad(dir, s.sessionId, h?.transcript),
          agentes: leerAgentes(rutaLog(dir, s.sessionId, h?.transcript)),
        });
        const ult = lista[lista.length - 1];
        ult.desde = Math.max(ult.desde || 0, ult.actividad || 0, h?.desde || 0) || null;
        delete ult.actividad;
      } catch { /* archivo a medio escribir */ }
    }
  }
  // Sesiones que solo conocemos por los hooks (p. ej. las de ~/.claude).
  const limite = Date.now() - HORAS_VIGENCIA * 3600e3;
  for (const [id, h] of porHook) {
    if (vistos.has(id)) continue;
    if (h.desde < limite) { porHook.delete(id); continue; }
    const act = ultimaActividad(null, id, h.transcript);
    lista.push({
      id,
      nombre: null,
      carpeta: h.cwd ? path.basename(h.cwd) : null,
      estado: h.estado,
      mensaje: h.mensaje,
      desde: Math.max(h.desde, act.actividad || 0),
      texto: act.texto, herramienta: act.herramienta, pedido: act.pedido,
      agentes: leerAgentes(rutaLog(null, id, h.transcript)),
    });
  }
  // Primero las que te necesitan; luego por actividad más reciente.
  const prioridad = (s) => (s.estado === 'waiting' ? 0 : 1);
  return lista.sort((a, b) => prioridad(a) - prioridad(b) || (b.desde || 0) - (a.desde || 0));
}

// ---------- Difusión a los celulares conectados (Server-Sent Events) ----------
const clientes = new Set();
const ultimo = { sistema: null, sesiones: null, musica: null, espejo: null };
// Lo único que se manda a un panel que entró por la red local (solo lectura): nada de permisos
// de Claude Code, cámara, video flotante ni Discord (quién está en tu llamada).
const EVENTOS_RED = new Set(['config', 'preferencias', 'sistema', 'sesiones', 'musica', 'letra', 'procesos', 'clima', 'aviso', 'recargar']);
// Paneles que sí pueden responder (los que llegan por 127.0.0.1, es decir por adb reverse).
// También cuentan los que van por Wi-Fi: llegan con su equipo emparejado y tienen control.
const hayPanelConControl = () => [...clientes].some((c) => !c.red);
// La batería que va en "sistema" es la del equipo de CADA panel, no la misma para todos. El
// servidor sabe de qué equipo es un panel cuando llega por la red (su IP) o por el túnel del
// cable (cada equipo tiene su propio puerto, ver puertoDeCable): a ese se le manda solo la suya
// en bateriaCel (null si adb no la lee) y "equipo" con su serie. A un panel de 127.0.0.1 que no
// se sabe de quién es (el navegador de la PC) le va lo de siempre: la principal y la lista.
function sistemaPara(res, datos) {
  if (res.equipo === undefined) return datos;
  const { baterias, ...resto } = datos;
  return { ...resto, equipo: res.equipo, bateriaCel: (res.equipo && baterias && baterias[res.equipo]) || null };
}
function enviar(res, evento, datos) {
  if (res.red && !EVENTOS_RED.has(evento)) return;
  if (evento === 'sistema' && datos) datos = sistemaPara(res, datos);
  res.write(`event: ${evento}\ndata: ${JSON.stringify(datos)}\n\n`);
}
// Los paneles con perfil ligero (equipos débiles, ver "Equipos") piden el stream con "lento=1":
// reciben el sistema cada 3 s y los procesos cada 6 s en vez de cada 1 s y 3 s.
const CADA_LENTO = { sistema: 3, procesos: 2 };
const cuentaLento = {};
function difundir(evento, datos, soloSiCambia = false) {
  if (soloSiCambia && JSON.stringify(ultimo[evento]) === JSON.stringify(datos)) return;
  ultimo[evento] = datos;
  const cada = CADA_LENTO[evento];
  const saltar = Boolean(cada) && (cuentaLento[evento] = (cuentaLento[evento] || 0) + 1) % cada !== 0;
  for (const res of clientes) if (!(saltar && res.lento)) enviar(res, evento, datos);
}

// ---------- Discord (llamada de voz actual; ver discord.js) ----------
// El evento "discord" lleva el estado, el canal y quién está en él. No está en EVENTOS_RED, así
// que enviar() nunca lo manda a un panel de la red de casa (solo lectura); sí va por el cable y
// por Wi-Fi. Sin "discord" en config.json no se crea nada ni se emite el evento.
const crearDiscord = () => DISCORD_CFG && discordRPC.crear({ cfg: DISCORD_CFG, raiz: RAIZ, log, alCambiar: (estado) => difundir('discord', estado, true) });
let discord = crearDiscord();
// Rutas /api/discord/*. Llegan aquí solo por el cable o por Wi-Fi (atender corta antes las
// de la red de casa) y todas piden el token de su vía. El celular manda, como mucho, true/false.
function atenderDiscord(req, res, url, token) {
  const responder = (codigo, datos) => { res.writeHead(codigo, { 'Content-Type': 'application/json', 'Cache-Control': 'no-store' }); res.end(JSON.stringify(datos)); };
  const fallo = (e) => {
    if (!e.codigo) log('Discord:', e.message);
    responder(e.codigo || 502, { ok: false, error: e.message });
  };
  const avatar = /^\/api\/discord\/avatar\/(\d{5,25})$/.exec(url.pathname);
  if (req.method === 'GET' && avatar) {
    if (url.searchParams.get('t') !== token) { res.writeHead(403); return res.end(); }
    if (!discord) { res.writeHead(404); return res.end(); }
    discord.avatar(avatar[1]).then((buf) => {
      if (!buf) { res.writeHead(404, { 'Cache-Control': 'no-store' }); return res.end(); }
      // La dirección del panel lleva el hash del avatar (?h=): si cambia de foto, cambia la dirección.
      res.writeHead(200, { 'Content-Type': 'image/png', 'Content-Length': buf.length, 'Cache-Control': 'private, max-age=86400', 'X-Content-Type-Options': 'nosniff' });
      res.end(buf);
    }, () => { res.writeHead(404); res.end(); });
    return;
  }
  if (req.method !== 'POST') { res.writeHead(404); return res.end(); }
  if (req.headers['x-panel-token'] !== token) { res.writeHead(403); return res.end(); }
  if (!discord) { req.resume(); return responder(404, { ok: false, error: 'Discord no está configurado en config.json' }); }
  if (url.pathname === '/api/discord/conectar') {
    req.resume();
    try { discord.conectar(); } catch (e) { return fallo(e); }
    return responder(200, { ok: true });
  }
  if (url.pathname === '/api/discord/silenciar' || url.pathname === '/api/discord/ensordecer') {
    leerCuerpo(req, 256).then((buf) => {
      let activo;
      try { activo = JSON.parse(buf.toString()).activo; } catch { return responder(400, { ok: false, error: 'Petición inválida' }); }
      if (typeof activo !== 'boolean') return responder(400, { ok: false, error: 'Petición inválida' });
      (url.pathname.endsWith('/silenciar') ? discord.silenciar(activo) : discord.ensordecer(activo))
        .then(() => responder(200, { ok: true }), fallo);
    }, () => responder(413, { ok: false, error: 'Demasiado grande' }));
    return;
  }
  req.resume();
  res.writeHead(404); res.end();
}

// ---------- Portada de lo que suena ----------
// Se pide al auxiliar solo cuando cambia la canción, y se repite 2 veces más (cada 2 s): algunas
// apps (Spotify) actualizan la portada un momento después que el título. El celular la pide a
// /api/musica/portada con el id en la URL, así que cada portada se descarga una sola vez.
const portada = { clave: null, id: null, buf: null, tipo: null, intentos: 0 };
function tipoImagen(b) {
  if (b.length > 8 && b[0] === 0x89 && b[1] === 0x50 && b[2] === 0x4e && b[3] === 0x47) return 'image/png';
  if (b.length > 3 && b[0] === 0xff && b[1] === 0xd8 && b[2] === 0xff) return 'image/jpeg';
  if (b.length > 12 && b.toString('latin1', 0, 4) === 'RIFF' && b.toString('latin1', 8, 12) === 'WEBP') return 'image/webp';
  if (b.length > 6 && b.toString('latin1', 0, 4) === 'GIF8') return 'image/gif';
  return null;
}
async function leerPortada(m) {
  const clave = m ? [m.app, m.titulo, m.artista, m.album].join('|') : null;
  // Canción nueva: se olvida la portada anterior (si la lectura falla, mejor ninguna que otra).
  if (clave !== portada.clave) { Object.assign(portada, { clave, intentos: 3, id: null, buf: null, tipo: null }); }
  if (!clave) { portada.id = portada.buf = portada.tipo = null; return; }
  if (portada.intentos <= 0) return;
  portada.intentos--;
  try {
    const r = await auxiliar.pedir('portada');
    const buf = r.ok && typeof r.datos === 'string' ? Buffer.from(r.datos, 'base64') : null;
    const tipo = buf && tipoImagen(buf);
    if (!tipo) { portada.id = portada.buf = portada.tipo = null; return; }
    const id = crypto.createHash('sha1').update(buf).digest('hex').slice(0, 16);
    if (id !== portada.id) Object.assign(portada, { id, buf, tipo });
  } catch { /* sin portada: se reintenta en el siguiente ciclo si quedan intentos */ }
}

const recientesMusica = [];
function guardarReciente(m) {
  if (!m?.titulo || !m.idSesion) return;
  let pista = recientesMusica.find(p => p.id === m.idSesion);
  if (!pista) {
    if (m.estado !== 'Playing') return;
    pista = { id: m.idSesion, titulo: m.titulo, artista: m.artista };
    recientesMusica.unshift(pista);
    if (recientesMusica.length > 20) recientesMusica.pop();
  }
  if (m.portada && portada.buf) {
    pista.portada = { id: m.portada, buf: portada.buf, tipo: portada.tipo };
    let bytes = 0;
    for (const reciente of recientesMusica) {
      const tam = reciente.portada?.buf.length || 0;
      if (bytes + tam > 12 * 1024 * 1024) delete reciente.portada;
      else bytes += tam;
    }
  }
}
let ultimoMusicaComparable;
async function actualizarMusica() {
  try {
    const r = await auxiliar.pedir('musica');
    const m = r.ok ? r.musica : null;
    await leerPortada(m);
    if (m) m.portada = portada.id;
    guardarReciente(m);
    if (m) {
      // Sin línea de tiempo (algunas apps no la dan) no hay posición; si la hay, se manda su
      // antigüedad en ms para que el celular calcule sin depender de que su reloj coincida.
      if (!(m.medido > 1e12) || !(m.duracion > 0)) { m.posicion = null; m.duracion = 0; m.edad = 0; }
      else m.edad = Date.now() - m.medido;
      delete m.medido;
    }
    // La "edad" cambia en cada lectura: se compara sin ella para no reenviar lo mismo.
    const comparable = m && { ...m, edad: undefined };
    if (JSON.stringify(comparable) !== JSON.stringify(ultimoMusicaComparable) || m?.estado === 'Playing') {
      ultimoMusicaComparable = comparable;
      difundir('musica', m);
    }
    actualizarLetra(m);
  } catch { /* se reintenta en el siguiente ciclo */ }
}

// ---------- Brillo HDR (brillo del contenido SDR de los monitores con HDR activo) ----------
// worker.ps1 lee/cambia el mismo control que Windows tiene en Configuración > Pantalla > HDR.
// Escala de Windows: 0 % = 80 nits, 100 % = 480 nits; el nivel interno es nits * 12.5.
// El evento "hdr" no está en EVENTOS_RED: no llega a la red de casa (solo lectura).
const hdrPct = (nivel) => Math.max(0, Math.min(100, Math.round((nivel * 0.08 - 80) / 4)));
async function leerHdr(nivel) {
  const r = await auxiliar.pedir(nivel ? `hdr ${nivel}` : 'hdr');
  const monitores = !r.ok ? [] : String(r.monitores || '').split(';').filter(Boolean).map((f) => {
    const i = f.lastIndexOf('|'), n = Number(f.slice(i + 1));
    return { nombre: f.slice(0, i), pct: hdrPct(n), nits: Math.round(n * 0.08) };
  });
  difundir('hdr', { monitores }, true);
  return monitores;
}
setInterval(() => leerHdr().catch(() => {}), 10000);
setTimeout(() => leerHdr().catch(() => {}), 1500);

leerGpu();
setInterval(leerGpu, 2000);
setInterval(() => difundir('sistema', leerSistema()), 1000);
setInterval(actualizarMusica, 2000);
if (CLAUDE) {
  setInterval(() => difundir('sesiones', leerSesiones(), true), 3000);
  difundir('sesiones', leerSesiones());
}

// ---------- Videos de carpetas de la PC ----------
const TIPOS_VIDEO = { '.mp4': 'video/mp4', '.m4v': 'video/mp4', '.webm': 'video/webm', '.mov': 'video/quicktime', '.mkv': 'video/x-matroska' };
const CARPETAS_VIDEO = (config.carpetasVideo || []).map((c) => path.resolve(c));
for (const c of CARPETAS_VIDEO) { try { fs.mkdirSync(c, { recursive: true }); } catch { /* sin permiso */ } }

const idVideo = (i, rel) => Buffer.from(`${i}|${rel}`).toString('base64url');
function listarVideos() {
  const lista = [];
  CARPETAS_VIDEO.forEach((raiz, i) => {
    const recorrer = (dir, nivel) => {
      let entradas;
      try { entradas = fs.readdirSync(dir, { withFileTypes: true }); } catch { return; }
      for (const e of entradas) {
        if (lista.length >= 1000) return;
        const p = path.join(dir, e.name);
        if (e.isDirectory()) {
          if (nivel < 3 && !e.name.startsWith('.') && e.name !== 'node_modules') recorrer(p, nivel + 1);
        } else if (TIPOS_VIDEO[path.extname(e.name).toLowerCase()]) {
          try {
            const st = fs.statSync(p);
            const rel = path.relative(raiz, p);
            const sub = path.dirname(rel);
            lista.push({
              id: idVideo(i, rel),
              nombre: e.name.replace(/\.[^.]+$/, ''),
              carpeta: path.basename(raiz) + (sub !== '.' ? ' / ' + sub.replace(/\\/g, ' / ') : ''),
              tam: st.size,
              fecha: st.mtimeMs,
              formato: path.extname(e.name).slice(1).toLowerCase(),
            });
          } catch { /* archivo en uso */ }
        }
      }
    };
    recorrer(raiz, 0);
  });
  return lista.sort((a, b) => b.fecha - a.fecha);
}

// Convierte un id en ruta y comprueba que siga dentro de una carpeta permitida.
function resolverEn(carpetas, tipos, id) {
  let texto;
  try { texto = Buffer.from(id, 'base64url').toString('utf8'); } catch { return null; }
  const corte = texto.indexOf('|');
  const raiz = carpetas[Number(texto.slice(0, corte))];
  if (!raiz || corte < 0) return null;
  const p = path.resolve(raiz, texto.slice(corte + 1));
  const rel = path.relative(raiz, p);
  if (!rel || rel.startsWith('..') || path.isAbsolute(rel)) return null;
  return tipos[path.extname(p).toLowerCase()] ? p : null;
}
const rutaVideo = (id) => resolverEn(CARPETAS_VIDEO, TIPOS_VIDEO, id);

// ---------- Fotos para el modo descanso ----------
const TIPOS_FOTO = { '.jpg': 'image/jpeg', '.jpeg': 'image/jpeg', '.png': 'image/png', '.webp': 'image/webp' };
const CARPETAS_FOTO = (config.carpetasFotos || []).map((c) => path.resolve(c));
function listarFotos() {
  const lista = [];
  CARPETAS_FOTO.forEach((raiz, i) => {
    const recorrer = (dir, nivel) => {
      let entradas;
      try { entradas = fs.readdirSync(dir, { withFileTypes: true }); } catch { return; }
      for (const e of entradas) {
        if (lista.length >= 3000) return;
        const p = path.join(dir, e.name);
        if (e.isDirectory()) { if (nivel < 3 && !e.name.startsWith('.')) recorrer(p, nivel + 1); }
        else if (TIPOS_FOTO[path.extname(e.name).toLowerCase()]) lista.push(idVideo(i, path.relative(raiz, p)));
      }
    };
    recorrer(raiz, 0);
  });
  return lista;
}
function servirArchivo(res, archivo, tipo) {
  fs.stat(archivo, (err, st) => {
    if (err) { res.writeHead(404); return res.end(); }
    res.writeHead(200, { 'Content-Type': tipo, 'Content-Length': st.size, 'Cache-Control': 'private, max-age=3600' });
    const f = fs.createReadStream(archivo);
    f.on('error', () => res.destroy());
    f.pipe(res);
  });
}

// ---------- Procesos (los que más consumen; cerrar con confirmación en el celular) ----------
// Nunca se ofrecen para cerrar: piezas de Windows y las del propio panel o de Claude Code.
const PROTEGIDOS = new Set(['system', 'idle', 'registry', 'smss', 'csrss', 'wininit', 'winlogon', 'services', 'lsass',
  'lsaiso', 'svchost', 'dwm', 'explorer', 'fontdrvhost', 'memory compression', 'secure system', 'spoolsv', 'audiodg',
  'sihost', 'ctfmon', 'conhost', 'node', 'powershell', 'adb', 'gnirehtet', 'claude', 'searchhost', 'startmenuexperiencehost',
  'shellexperiencehost', 'textinputhost', 'runtimebroker', 'taskhostw', 'msmpeng', 'securityhealthservice']);
async function actualizarProcesos() {
  if (!clientes.size) return;
  try {
    const r = await auxiliar.pedir('procesos');
    if (!r.ok) return;
    const lista = (Array.isArray(r.procesos) ? r.procesos : [r.procesos]).filter(Boolean)
      .map((p) => ({ ...p, protegido: PROTEGIDOS.has(p.nombre.toLowerCase()) }));
    const top = (k) => [...lista].sort((a, b) => b[k] - a[k]).slice(0, 10);
    difundir('procesos', { cpu: top('cpu'), ram: top('ram') });
  } catch { /* siguiente ciclo */ }
}
async function cerrarProceso(nombre) {
  if (typeof nombre !== 'string' || !/^[\w .+-]{1,80}$/.test(nombre)) throw new Error('Nombre inválido');
  if (PROTEGIDOS.has(nombre.toLowerCase())) throw new Error('Ese proceso está protegido');
  const r = await auxiliar.pedir('cerrar ' + nombre);
  if (!r.ok) throw new Error({ no_abierto: 'Ya no está abierto', sin_permiso: 'Windows no dejó cerrarlo' }[r.error] || r.error);
  log(`Proceso cerrado desde el celular: ${nombre} (${r.cerrados})`);
  setTimeout(actualizarProcesos, 500);
  return r.cerrados;
}

// ---------- Letras sincronizadas (LRCLIB; solo se envía título, artista, álbum y duración) ----------
const letras = new Map(); // clave -> { sincronizada, plana } | null
let letraActual = null;
const limpiarTitulo = (t) => String(t || '')
  .replace(/\s*[([][^)\]]*(official|oficial|video|audio|lyric|letra|visualizer|hd|4k|remaster)[^)\]]*[)\]]/gi, '')
  .replace(/\s*\|.*$/, '').replace(/\s+(ft\.?|feat\.?)\s.*$/i, '').trim();
function parsearLRC(lrc) {
  const lineas = [];
  for (const l of String(lrc || '').split('\n')) {
    const marcas = [...l.matchAll(/\[(\d+):(\d+(?:\.\d+)?)\]/g)];
    const texto = l.replace(/\[[^\]]*\]/g, '').trim();
    for (const m of marcas) lineas.push({ t: Number(m[1]) * 60 + Number(m[2]), texto });
  }
  return lineas.sort((a, b) => a.t - b.t);
}
async function buscarLetra(m) {
  let titulo = limpiarTitulo(m.titulo), artista = String(m.artista || '').trim();
  // En YouTube el título suele ser "Artista - Canción" y el "artista" es el canal.
  const guion = titulo.split(/\s[-–—]\s/);
  const intentos = [{ track_name: titulo, artist_name: artista }];
  if (guion.length === 2) intentos.push({ track_name: guion[1].trim(), artist_name: guion[0].trim() });
  intentos.push({ q: guion.length === 2 ? `${guion[0]} ${guion[1]}` : `${artista} ${titulo}` });
  for (const q of intentos) {
    if (!Object.values(q).every((v) => v)) continue;
    const url = 'https://lrclib.net/api/search?' + new URLSearchParams(q);
    const r = await fetch(url, { headers: { 'User-Agent': 'panel-celular (uso personal)' }, signal: AbortSignal.timeout(8000) });
    if (!r.ok) continue;
    const res = (await r.json()).filter((x) => x.syncedLyrics || x.plainLyrics);
    if (!res.length) continue;
    const dur = m.duracion > 0 ? m.duracion : null;
    res.sort((a, b) => (Boolean(b.syncedLyrics) - Boolean(a.syncedLyrics))
      || (dur ? Math.abs(a.duration - dur) - Math.abs(b.duration - dur) : 0));
    const x = res[0];
    if (dur && Math.abs(x.duration - dur) > 8 && !x.syncedLyrics) continue;
    return { sincronizada: x.syncedLyrics ? parsearLRC(x.syncedLyrics) : null, plana: x.plainLyrics || null,
      cancion: x.trackName, artista: x.artistName };
  }
  return null;
}
async function actualizarLetra(m) {
  if (!config.letras || !m?.titulo) { if (letraActual) { letraActual = null; difundir('letra', null); } return; }
  const clave = `${m.artista}|${m.titulo}`;
  if (letraActual?.clave === clave) return;
  letraActual = { clave, cargando: true };
  difundir('letra', letraActual);
  if (!letras.has(clave)) {
    try { letras.set(clave, await buscarLetra(m)); } catch { letras.set(clave, null); }
    if (letras.size > 200) letras.delete(letras.keys().next().value);
  }
  if (letraActual?.clave !== clave) return; // cambió de canción mientras buscaba
  letraActual = { clave, ...(letras.get(clave) || { ninguna: true }) };
  difundir('letra', letraActual);
}

// ---------- Clima (Open-Meteo, sin cuenta ni clave) ----------
let ubicacion = null;
async function actualizarClima() {
  const c = config.clima || {};
  if (!c.ciudad && !(c.lat && c.lon)) return;
  try {
    if (!ubicacion) {
      if (c.lat && c.lon) ubicacion = { lat: c.lat, lon: c.lon, nombre: c.ciudad || '' };
      else {
        const g = await (await fetch('https://geocoding-api.open-meteo.com/v1/search?' +
          new URLSearchParams({ name: c.ciudad, count: '1', language: 'es' }), { signal: AbortSignal.timeout(8000) })).json();
        const r = g.results?.[0];
        if (!r) { log(`Clima: no encontré la ciudad "${c.ciudad}"`); return; }
        ubicacion = { lat: r.latitude, lon: r.longitude, nombre: r.name };
        log(`Clima: ${r.name}, ${r.admin1 || ''} ${r.country || ''}`.trim());
      }
    }
    const u = ubicacion; // si la ciudad cambia (ventanita) mientras se espera la respuesta, esta se descarta
    const q = new URLSearchParams({
      latitude: u.lat, longitude: u.lon, timezone: 'auto', forecast_days: '4',
      current: 'temperature_2m,apparent_temperature,relative_humidity_2m,weather_code,is_day',
      daily: 'weather_code,temperature_2m_max,temperature_2m_min,precipitation_probability_max',
    });
    const d = await (await fetch('https://api.open-meteo.com/v1/forecast?' + q, { signal: AbortSignal.timeout(8000) })).json();
    if (ubicacion !== u) return;
    difundir('clima', {
      lugar: u.nombre,
      temp: Math.round(d.current.temperature_2m), sensacion: Math.round(d.current.apparent_temperature),
      humedad: d.current.relative_humidity_2m, codigo: d.current.weather_code, dia: d.current.is_day === 1,
      dias: d.daily.time.map((f, i) => ({ fecha: f, codigo: d.daily.weather_code[i],
        max: Math.round(d.daily.temperature_2m_max[i]), min: Math.round(d.daily.temperature_2m_min[i]),
        lluvia: d.daily.precipitation_probability_max[i] })),
    });
  } catch (e) { log('Clima: sin datos por ahora'); }
}

// ---------- Permisos de Claude Code respondidos desde el celular ----------
// permiso.mjs (hook PermissionRequest) pregunta aquí y espera. Si nadie responde a tiempo,
// o el panel no está abierto, Claude Code muestra su diálogo normal en la PC.
const SECRETO_HOOK = crypto.randomBytes(24).toString('hex');
if (CLAUDE) { try { fs.writeFileSync(path.join(RAIZ, '.secreto-hook'), SECRETO_HOOK); } catch { /* sin permisos de escritura */ } }
const permisos = new Map(); // id -> { res, timer, datos }
function resumirEntrada(herramienta, e = {}) {
  const t = e.command || e.file_path || e.url || e.pattern || e.path || e.prompt || e.description;
  return String(t ?? JSON.stringify(e)).slice(0, 400);
}
function terminarPermiso(id, decision) {
  const p = permisos.get(id);
  if (!p) return false;
  permisos.delete(id);
  clearTimeout(p.timer);
  p.res.writeHead(200, { 'Content-Type': 'application/json' });
  p.res.end(JSON.stringify({ decision }));
  for (const res of clientes) enviar(res, 'permiso-fin', { id, decision });
  log(`Permiso ${p.datos.herramienta} (${p.datos.carpeta}): ${decision || 'se responde en la PC'}`);
  return true;
}

// Sirve el archivo con soporte de rangos (necesario para adelantar el video).
function servirVideo(req, res, archivo, tipoForzado) {
  let st;
  try { st = fs.statSync(archivo); } catch { res.writeHead(404); return res.end(); }
  const tipo = tipoForzado || TIPOS_VIDEO[path.extname(archivo).toLowerCase()];
  const m = /^bytes=(\d*)-(\d*)$/.exec(req.headers.range || '');
  let inicio = 0, fin = st.size - 1, codigo = 200;
  if (m && (m[1] || m[2])) {
    if (m[1]) { inicio = Number(m[1]); if (m[2]) fin = Math.min(Number(m[2]), st.size - 1); }
    else inicio = Math.max(0, st.size - Number(m[2]));
    if (inicio >= st.size || fin < inicio) {
      res.writeHead(416, { 'Content-Range': `bytes */${st.size}` });
      return res.end();
    }
    codigo = 206;
  }
  const cab = { 'Content-Type': tipo, 'Content-Length': fin - inicio + 1, 'Accept-Ranges': 'bytes', 'Cache-Control': 'no-store' };
  if (codigo === 206) cab['Content-Range'] = `bytes ${inicio}-${fin}/${st.size}`;
  res.writeHead(codigo, cab);
  if (req.method === 'HEAD') return res.end();
  const flujo = fs.createReadStream(archivo, { start: inicio, end: fin });
  flujo.on('error', () => res.destroy());
  res.on('close', () => flujo.destroy());
  flujo.pipe(res);
}

// ---------- Cámara del celular como webcam (MJPEG) ----------
const camara = { frame: null, t: 0, visores: new Set() };
function avisarVisores() { difundir('camara', { visores: camara.visores.size }); }
function repartirFrame(buf) {
  camara.frame = buf; camara.t = Date.now();
  const cab = `--frame\r\nContent-Type: image/jpeg\r\nContent-Length: ${buf.length}\r\n\r\n`;
  for (const res of camara.visores) {
    if (res.writableLength > 4 * 1024 * 1024) continue; // visor lento: se salta este cuadro
    res.write(cab); res.write(buf); res.write('\r\n');
  }
}
function leerCuerpo(req, max) {
  return new Promise((ok, err) => {
    const partes = []; let n = 0;
    req.on('data', (d) => { n += d.length; if (n > max) { err(new Error('demasiado grande')); req.destroy(); } else partes.push(d); });
    req.on('end', () => ok(Buffer.concat(partes)));
    req.on('error', err);
  });
}

// ---------- Espejo del video flotante (picture-in-picture) de la PC ----------
// Si Chrome o Edge tienen abierta una ventana flotante de video, el celular puede verla: ffmpeg
// captura SOLO esa ventana (Windows Graphics Capture, por su handle) y la manda como MJPEG.
//  - Qué ventana se captura lo decide worker.ps1 con reglas fijas (ver PanelVentanas.Pip); el
//    celular no elige ventana ni manda argumentos. Nunca se captura la pantalla completa.
//  - ffmpeg solo corre mientras hay alguien viendo el stream; sin visores o sin PiP se mata.
//  - El sonido no se transmite: sigue saliendo por la PC.
// Busca un programa instalado con winget (por usuario): %LOCALAPPDATA%\Microsoft\WinGet\Packages\
// <paquete>_…\. "encontrar" recibe la carpeta del paquete y devuelve la ruta del .exe o null.
function buscarEnWinget(prefijo, encontrar) {
  const paquetes = path.join(process.env.LOCALAPPDATA || '', 'Microsoft', 'WinGet', 'Packages');
  try {
    for (const p of fs.readdirSync(paquetes).sort().reverse()) {
      if (!p.startsWith(prefijo)) continue;
      const exe = encontrar(path.join(paquetes, p));
      if (exe) return exe;
    }
  } catch { /* no hay paquetes de winget */ }
  return null;
}
// ffmpeg (opcional): la clave "ffmpeg" de config.json, el de winget (Gyan.FFmpeg) o el del PATH.
const FFMPEG = (() => {
  if (typeof config.ffmpeg === 'string' && config.ffmpeg) return config.ffmpeg;
  return buscarEnWinget('Gyan.FFmpeg', (base) => {
    for (const d of fs.readdirSync(base).sort().reverse()) {
      const exe = path.join(base, d, 'bin', 'ffmpeg.exe');
      if (fs.existsSync(exe)) return exe;
    }
    return null;
  }) || 'ffmpeg';
})();
const ESPEJO_FPS = 30, ESPEJO_MAX_ANCHO = 1280, ESPEJO_MAX_ALTO = 720, ESPEJO_MAX_VISORES = 4;
const espejo = {
  ventana: null,      // { h, ancho, alto } de la PiP reconocida, o null
  visores: new Set(), // respuestas HTTP abiertas (los <img> del celular)
  ff: null,           // proceso de ffmpeg en curso
  frame: null,        // último cuadro, para que un visor nuevo no espere
  fallos: 0,          // arranques seguidos de ffmpeg sin un solo cuadro
  descartada: null,   // "handle:ancho:alto" de una ventana que ffmpeg no pudo capturar
  apagado: null,      // temporizador para matar ffmpeg cuando se va el último visor
  revisando: false,
  // Esconder la ventana en la PC mientras el celular la muestra (ver ajustarEscondite):
  escondida: null,    // handle de la ventana que el panel tiene fuera de la pantalla, o null
  gracia: null,       // temporizador: al irse el último visor se espera un momento antes de regresarla
  enPC: false,        // el celular pidió "Mostrar en la PC": no se esconde hasta que se reabra la vista
  respetar: false,    // la movieron en la PC estando escondida: no se vuelve a esconder hasta que se reabra la vista
  perdida: false,     // hay una PiP fuera de todos los monitores que el panel no escondió
  ajustando: false, reajustar: false,
};
const estadoEspejo = () => ({
  disponible: Boolean(espejo.ventana), transmitiendo: Boolean(espejo.ff && espejo.visores.size),
  ancho: espejo.ventana?.ancho || 0, alto: espejo.ventana?.alto || 0,
  // 'vlc' si es la ventana de VLC (lleva recorte), 'pip' si es un video flotante de navegador.
  origen: espejo.ventana ? (espejo.ventana.x >= 0 ? 'vlc' : 'pip') : null,
  escondida: Boolean(espejo.ventana && espejo.escondida === espejo.ventana.h),
});
const avisarEspejo = () => difundir('espejo', estadoEspejo(), true);

// El separador va al FINAL de cada cuadro (y uno suelto al abrir el stream), para que el
// navegador sepa que el cuadro ya llegó completo sin esperar al siguiente.
function escribirJpeg(res, buf) {
  res.write(`Content-Type: image/jpeg\r\nContent-Length: ${buf.length}\r\n\r\n`); res.write(buf); res.write('\r\n--frame\r\n');
}
// Un cuadro suelto (la foto fija, o el último cuadro para un visor nuevo) se manda dos veces:
// Chrome no muestra la primera imagen de un stream hasta que empieza a llegar la siguiente.
function escribirFijo(res, buf) { escribirJpeg(res, buf); escribirJpeg(res, buf); }

function pararFfmpeg() {
  clearTimeout(espejo.apagado); espejo.apagado = null;
  const p = espejo.ff;
  if (!p) return;
  espejo.ff = null; espejo.frame = null;
  try { p.kill(); } catch { /* ya había terminado */ }
  log('Espejo: captura detenida');
}
function cerrarVisoresEspejo() {
  for (const res of espejo.visores) res.end();
  espejo.visores.clear();
  finDeVistaEspejo(); // ya nadie la ve: si estaba escondida en la PC, vuelve a su lugar
}
function iniciarFfmpeg() {
  const v = espejo.ventana;
  if (espejo.ff || !v || !espejo.visores.size) return;
  // Si la ventana es más grande que el límite se reduce en la GPU, conservando la proporción.
  const f = Math.min(1, ESPEJO_MAX_ANCHO / v.ancho, ESPEJO_MAX_ALTO / v.alto);
  const par = (n) => Math.max(2, Math.round(n / 2) * 2);
  // VLC: se captura el área interna de su ventana y se recorta solo el video (sin menú ni
  // controles); la reducción, si hace falta, va después del recorte.
  const recorte = v.x >= 0 && v.y >= 0;
  const fuente = `gfxcapture=hwnd=${v.h}:capture_cursor=0:display_border=0:max_framerate=${ESPEJO_FPS}` +
    (f < 1 && !recorte ? `:width=${par(v.ancho * f)}:height=${par(v.alto * f)}:resize_mode=scale` : '');
  const filtro = recorte
    ? `hwdownload,format=bgra,crop=${v.ancho}:${v.alto}:${v.x}:${v.y}${f < 1 ? `,scale=${par(v.ancho * f)}:${par(v.alto * f)}` : ''},format=yuvj420p`
    : 'hwdownload,format=bgra,format=yuvj420p';
  const p = spawn(FFMPEG, ['-hide_banner', '-loglevel', 'error', '-nostdin', '-fflags', 'nobuffer',
    '-f', 'lavfi', '-i', fuente, '-vf', filtro,
    '-fps_mode', 'passthrough', '-c:v', 'mjpeg', '-q:v', '5', '-flush_packets', '1', '-f', 'image2pipe', '-'],
  { windowsHide: true, stdio: ['ignore', 'pipe', 'pipe'] });
  espejo.ff = p;
  let cuadros = 0, error = '';
  let partes = [], cola = 0; // trozos del cuadro que se está armando y último byte del trozo anterior
  const repartir = (buf) => {
    if (buf[0] !== 0xff || buf[1] !== 0xd8) return; // no empieza como JPEG: se descarta
    if (!cuadros++) { espejo.fallos = 0; avisarEspejo(); }
    espejo.frame = buf;
    for (const res of espejo.visores) {
      if (res.writableLength > 1024 * 1024) continue; // visor atrasado: se salta el cuadro (menos retraso)
      escribirJpeg(res, buf);
    }
  };
  // ffmpeg manda los JPEG uno tras otro; cada uno termina en FF D9 (dentro del JPEG no se repite).
  p.stdout.on('data', (d) => {
    if (p !== espejo.ff) return;
    let desde = 0;
    for (;;) {
      let fin = -1;
      if (desde === 0 && cola === 0xff && d[0] === 0xd9) fin = 1;
      else { const i = d.indexOf('ffd9', desde, 'hex'); if (i >= 0) fin = i + 2; }
      if (fin < 0) break;
      partes.push(d.subarray(desde, fin));
      repartir(partes.length === 1 ? partes[0] : Buffer.concat(partes));
      partes = []; cola = 0; desde = fin;
    }
    if (desde < d.length) { partes.push(d.subarray(desde)); cola = d[d.length - 1]; }
  });
  // La captura en vivo solo entrega cuadros cuando la imagen cambia: con el video en pausa no
  // llega ninguno. Si pasa un momento sin cuadros, se manda una foto fija de la misma ventana.
  setTimeout(async () => {
    if (p !== espejo.ff || cuadros) return;
    try {
      const r = await auxiliar.pedir(`foto ${v.h}`);
      const buf = r.ok && r.jpeg ? Buffer.from(r.jpeg, 'base64') : null;
      if (!buf || buf[0] !== 0xff || buf[1] !== 0xd8 || p !== espejo.ff || cuadros) return;
      espejo.frame = buf;
      for (const res of espejo.visores) escribirFijo(res, buf);
    } catch { /* sin foto: se verá en cuanto el video avance */ }
  }, 900);
  p.stderr.on('data', (d) => { error = (error + d).slice(-300); });
  let terminado = false;
  const alTerminar = () => {
    if (terminado) return;
    terminado = true;
    if (p !== espejo.ff) return; // lo paramos nosotros
    espejo.ff = null; espejo.frame = null;
    // Terminó solo: casi siempre porque la ventana se cerró o cambió. Se reintenta unas veces.
    if (!cuadros) espejo.fallos++;
    if (espejo.fallos >= 4 && espejo.ventana) {
      log(`Espejo: ffmpeg no pudo capturar la ventana (${error.trim().split('\n').pop() || 'sin detalle'})`);
      espejo.descartada = `${espejo.ventana.h}:${espejo.ventana.ancho}:${espejo.ventana.alto}`;
      espejo.ventana = null; espejo.fallos = 0;
      cerrarVisoresEspejo();
    } else setTimeout(iniciarFfmpeg, 700);
    avisarEspejo();
  };
  p.on('error', (e) => { error = `no se pudo ejecutar ffmpeg (${e.code || e.message}); revisa la clave "ffmpeg" de config.json`; alTerminar(); });
  p.on('close', alTerminar);
  log(`Espejo: capturando la ventana flotante (${v.ancho}×${v.alto})`);
}

// ---- Esconder la ventana flotante en la PC mientras el celular la muestra ----
// Con la preferencia "espejoEsconder", mientras hay al menos un visor del stream (la vista a
// pantalla completa o un widget transmitiendo) la ventana se saca de la pantalla de la PC; la
// captura sigue igual. Al irse el último visor se espera ESPEJO_GRACIA (para no moverla dos veces
// al pasar del widget a pantalla completa) y se regresa a donde estaba.
//  - Se decide por visores y no por "hay un panel abierto": un panel abierto en otra pestaña o
//    en modo descanso no está mostrando el video, y entonces la ventana debe verse en la PC.
//  - Mover la ventana es cosa de worker.ps1: aquí solo se le dice "esconder <handle>" (de la
//    ventana que él mismo reconoció) o "regresar"; nunca coordenadas. Él guarda la posición
//    original y, si este proceso muere, la regresa solo al cerrarse su stdin.
//  - "enPC" (botón "Mostrar en la PC") y "respetar" (alguien la movió en la PC mientras estaba
//    escondida) la dejan a la vista hasta que el celular reabre la vista o termina de verla.
const ESPEJO_GRACIA = 2500;
const quiereEsconder = () => Boolean(preferencias.espejoEsconder && espejo.ventana && !espejo.enPC && !espejo.respetar
  && (espejo.visores.size || espejo.gracia));
async function ajustarEscondite() {
  if (espejo.ajustando) { espejo.reajustar = true; return; }
  espejo.ajustando = true;
  try {
    do {
      espejo.reajustar = false;
      const v = espejo.ventana;
      if (quiereEsconder()) {
        if (espejo.escondida === v.h) continue;
        if (espejo.escondida) { espejo.escondida = null; await auxiliar.pedir('regresar'); } // había otra ventana escondida
        const r = await auxiliar.pedir(`esconder ${v.h}`);
        if (r.ok) { espejo.escondida = v.h; log('Espejo: ventana flotante escondida en la PC'); }
        else if (r.error !== 'no_es_pip') { espejo.respetar = true; log('Espejo: no se pudo esconder la ventana flotante; se deja a la vista'); }
      } else if (espejo.escondida || espejo.perdida) {
        const habia = espejo.escondida;
        espejo.escondida = null; espejo.perdida = false;
        const r = await auxiliar.pedir('regresar');
        if (habia) log('Espejo: ventana flotante de vuelta en su lugar');
        else if (r.movidas) log('Espejo: había una ventana flotante fuera de la pantalla; se trajo a la esquina del monitor principal');
      }
    } while (espejo.reajustar);
  } catch { /* el auxiliar se reinició: al arrancar regresa él solo lo que quedó escondido */ }
  finally { espejo.ajustando = false; }
  avisarEspejo();
}
// Termina una "sesión" de ver el video: lo que se pidió solo para esa vez deja de valer.
function finDeVistaEspejo() {
  clearTimeout(espejo.gracia); espejo.gracia = null;
  espejo.enPC = false; espejo.respetar = false;
  ajustarEscondite();
}
auxiliar.alMorir = () => { espejo.escondida = null; avisarEspejo(); };

// Sondeo barato (una llamada a EnumWindows): solo mientras hay un panel abierto o alguien viendo.
async function revisarPip() {
  if (espejo.revisando) return;
  if (!clientes.size && !espejo.visores.size) {
    // Nadie mirando: no se sondea, y lo último que se supo deja de valer.
    if (espejo.ventana) { espejo.ventana = null; pararFfmpeg(); ultimo.espejo = estadoEspejo(); }
    return;
  }
  espejo.revisando = true;
  try {
    const r = await auxiliar.pedir('pip');
    if (!r.ok) return;
    // Cada fila: handle, ancho, alto y estado (0 a la vista, 1 escondida por el panel, 2 perdida).
    // En VLC además: x,y donde empieza el video dentro de la ventana (-1 = la ventana entera).
    const todas = String(r.pip || '').split(';').filter(Boolean).map((f) => {
      const [h, ancho, alto, e, x = -1, y = -1] = f.split(',').map(Number);
      return { h, ancho, alto, e, x, y };
    });
    const lista = todas.filter((v) => Number.isSafeInteger(v.h) && v.h > 0 && v.ancho >= 32 && v.alto >= 32 && v.ancho <= 16384 && v.alto <= 16384
      && Number.isInteger(v.x) && Number.isInteger(v.y) && v.x >= -1 && v.y >= -1 && v.x <= 16384 && v.y <= 16384
      && `${v.h}:${v.ancho}:${v.alto}` !== espejo.descartada);
    if (!lista.length && !String(r.pip || '')) espejo.descartada = null;
    // La ventana que el panel escondió ya no figura como escondida: la cerraron, o alguien la
    // movió a la vista en la PC; en ese caso no se pelea: se queda donde la pusieron.
    if (espejo.escondida && !espejo.ajustando && !todas.some((v) => v.h === espejo.escondida && v.e === 1)) {
      if (todas.some((v) => v.h === espejo.escondida)) {
        espejo.respetar = true;
        log('Espejo: la ventana flotante se movió en la PC; no se vuelve a esconder hasta reabrir la vista');
      }
      espejo.escondida = null;
    }
    espejo.perdida = todas.some((v) => v.e === 2);
    // Si hay varias (p. ej. una de Chrome y otra de Edge) se queda con la que ya se estaba viendo.
    const nueva = lista.find((v) => v.h === espejo.ventana?.h) || lista[0] || null;
    const antes = espejo.ventana;
    if (nueva?.h === antes?.h && nueva?.ancho === antes?.ancho && nueva?.alto === antes?.alto
      && nueva?.x === antes?.x && nueva?.y === antes?.y) { ajustarEscondite(); return; }
    if (nueva?.h !== antes?.h) { espejo.enPC = false; espejo.respetar = false; } // otra ventana: borrón y cuenta nueva
    espejo.ventana = nueva;
    espejo.fallos = 0;
    if (!nueva) { log('Espejo: se cerró la ventana flotante'); pararFfmpeg(); cerrarVisoresEspejo(); }
    else {
      if (!antes) log(`Espejo: ventana flotante detectada (${nueva.ancho}×${nueva.alto})`);
      // Otra ventana u otro tamaño: ffmpeg se reinicia con el nuevo; los visores siguen conectados.
      if (espejo.ff) { pararFfmpeg(); iniciarFfmpeg(); }
    }
    ajustarEscondite();
    avisarEspejo();
  } catch { /* se reintenta en el siguiente ciclo */ }
  finally { espejo.revisando = false; }
}
setInterval(revisarPip, 1000);

// ---------- Pasar al celular el video que tiene abierto VLC ----------
// En vez de capturar la ventana, el celular reproduce el MISMO ARCHIVO por el cable: calidad
// original, la PC casi no trabaja y VLC puede quedar minimizado. El sonido sale del celular.
//  - Qué archivo es lo decide la PC: el título de la ventana de VLC (que worker.ps1 reconoce
//    con su regla fija) debe coincidir con el nombre del archivo más reciente de VLC
//    (vlc-qt-interface.ini, [RecentsMRL]). El celular no manda rutas: solo pide "pásalo".
//  - Cada pase recibe un id al azar; /api/vlc/video solo sirve ese archivo con ese id.
//  - Formatos: mp4/webm que Chrome del celular reproduce → directo (con adelantar normal);
//    si el video se puede copiar pero el contenedor o el audio no → ffmpeg lo reempaqueta al
//    vuelo (casi sin CPU); si no → la NVIDIA lo convierte a H.264. En esos dos casos se
//    adelanta pidiendo el stream desde otro segundo (?desde=).
const FFPROBE = FFMPEG === 'ffmpeg' ? 'ffprobe' : path.join(path.dirname(FFMPEG), 'ffprobe.exe');
const VLC_INI = path.join(process.env.APPDATA || '', 'vlc', 'vlc-qt-interface.ini');
const EXT_VLC = new Set(['.mp4', '.m4v', '.mov', '.webm', '.mkv', '.avi', '.wmv', '.flv', '.mpg', '.mpeg', '.ts', '.m2ts', '.3gp', '.ogv']);
let pase = null; // { id, ruta, nombre, modo, duracion, vCopia, aCopia, hayAudio }
let ffPase = null;

function archivoDeVlc(titulo) {
  const nombre = titulo.replace(/ - (Reproductor multimedia VLC|VLC media player)$/, '');
  let ini;
  try { ini = fs.readFileSync(VLC_INI, 'utf8'); } catch { return null; }
  const m = /^\[RecentsMRL\][^[]*?^list=(.*)$/m.exec(ini);
  if (!m) return null;
  for (const mrl of m[1].split(', ').slice(0, 30)) {
    if (!mrl.startsWith('file:///')) continue;
    let ruta;
    try { ruta = require('url').fileURLToPath(mrl.trim()); } catch { continue; }
    const base = path.basename(ruta);
    if (base !== nombre && path.parse(base).name !== nombre) continue;
    if (!EXT_VLC.has(path.extname(ruta).toLowerCase())) return null;
    try { if (fs.statSync(ruta).isFile()) return ruta; } catch { /* ya no existe */ }
    return null;
  }
  return null;
}
function analizar(ruta) {
  return new Promise((ok) => {
    execFile(FFPROBE, ['-v', 'error', '-show_entries', 'stream=codec_type,codec_name,pix_fmt:format=format_name,duration', '-of', 'json', ruta],
      { windowsHide: true, timeout: 15000, maxBuffer: 1 << 20 }, (err, salida) => {
        if (err) return ok(null);
        try { ok(JSON.parse(salida)); } catch { ok(null); }
      });
  });
}
function decidirModo(ruta, info) {
  const v = info.streams.find((s) => s.codec_type === 'video');
  const a = info.streams.find((s) => s.codec_type === 'audio');
  const ext = path.extname(ruta).toLowerCase();
  // Lo que Chrome de Android reproduce seguro. H.264 solo de 8 bits (yuv420p).
  const vMp4 = v && ((v.codec_name === 'h264' && /^yuvj?420p$/.test(v.pix_fmt || '')) || v.codec_name === 'av1');
  const vWebm = v && ['vp8', 'vp9', 'av1'].includes(v.codec_name);
  const aMp4 = !a || ['aac', 'mp3', 'opus', 'flac'].includes(a.codec_name);
  const aWebm = !a || ['opus', 'vorbis'].includes(a.codec_name);
  let modo;
  if (['.mp4', '.m4v', '.mov'].includes(ext) && vMp4 && aMp4) modo = 'directo';
  else if (ext === '.webm' && vWebm && aWebm) modo = 'directo';
  else if (vMp4 || (v && v.codec_name === 'vp9')) modo = 'reempaquetar';
  else modo = 'convertir';
  return { modo, vCopia: modo !== 'convertir', aCopia: !a || ['aac', 'mp3'].includes(a.codec_name), hayAudio: Boolean(a),
    duracion: Number(info.format?.duration) || 0, tipo: ext === '.webm' ? 'video/webm' : 'video/mp4' };
}
async function pasarVlcAlCelular() {
  const v = espejo.ventana;
  if (!v || !(v.x >= 0)) return { ok: false, error: 'VLC no tiene un video en pantalla' };
  const t = await auxiliar.pedir(`vlctitulo ${v.h}`);
  if (!t.ok) return { ok: false, error: 'VLC no tiene un video en pantalla' };
  const ruta = archivoDeVlc(t.titulo);
  if (!ruta) return { ok: false, error: 'No encontré el archivo que tiene abierto VLC (¿está desactivado el historial de recientes de VLC?)' };
  const info = await analizar(ruta);
  if (!info?.streams?.some((s) => s.codec_type === 'video')) return { ok: false, error: 'No pude leer ese video' };
  const d = decidirModo(ruta, info);
  pase = { id: crypto.randomBytes(12).toString('hex'), ruta, nombre: path.basename(ruta), ...d };
  // VLC vuelve a su lugar antes de minimizarlo (si se minimiza fuera de la pantalla, al
  // restaurarlo aparecería fuera). "enPC" evita que se vuelva a esconder mientras tanto.
  espejo.enPC = true;
  if (espejo.escondida) { espejo.escondida = null; await auxiliar.pedir('regresar').catch(() => {}); }
  await auxiliar.pedir(`vlcpausa ${v.h} min`).catch(() => {});
  log(`VLC → celular: ${pase.nombre} (${pase.modo})`);
  return { ok: true, id: pase.id, nombre: pase.nombre, modo: pase.modo, duracion: pase.duracion };
}
function servirPase(req, res, desde) {
  if (pase.modo === 'directo') return servirVideo(req, res, pase.ruta, pase.tipo);
  // Reempaquetar o convertir al vuelo a MP4 fragmentado. Un solo stream a la vez.
  try { ffPase?.kill(); } catch { /* ya no está */ }
  const args = ['-hide_banner', '-loglevel', 'error', '-nostdin'];
  if (desde > 0) args.push('-ss', String(desde));
  args.push('-i', pase.ruta, '-map', '0:v:0', '-map', '0:a:0?', '-sn', '-dn');
  if (pase.vCopia) args.push('-c:v', 'copy');
  else args.push('-vf', "scale='min(1920,iw)':-2,format=yuv420p", '-c:v', 'h264_nvenc', '-preset', 'p4', '-cq', '23', '-g', '60');
  if (pase.hayAudio) args.push(...(pase.aCopia ? ['-c:a', 'copy'] : ['-c:a', 'aac', '-b:a', '192k', '-ac', '2']));
  args.push('-movflags', 'frag_keyframe+empty_moov+default_base_moof', '-f', 'mp4', 'pipe:1');
  const p = spawn(FFMPEG, args, { windowsHide: true, stdio: ['ignore', 'pipe', 'pipe'] });
  ffPase = p;
  let error = '';
  p.stderr.on('data', (d) => { error = (error + d).slice(-300); });
  p.on('error', () => { if (!res.headersSent) { res.writeHead(500); res.end(); } });
  p.on('close', (c) => { if (ffPase === p) ffPase = null; if (c && error) log('VLC → celular: ffmpeg', error.trim().split('\n').pop()); });
  res.writeHead(200, { 'Content-Type': 'video/mp4', 'Cache-Control': 'no-store' });
  p.stdout.pipe(res);
  res.on('close', () => { try { p.kill(); } catch { /* ya terminó */ } });
}
process.on('exit', () => { try { ffPase?.kill(); } catch { /* ya no está */ } });
process.on('exit', () => { try { espejo.ff?.kill(); } catch { /* ya no está */ } });

// ---------- Preferencias del celular (tema, tamaño, pestañas y Escritorio) ----------
// Se cambian desde el celular y se guardan en preferencias.json. Es lo ÚNICO que el celular
// puede escribir en la PC, y solo son datos de apariencia: config.json (qué hace cada botón)
// sigue siendo exclusivo de la PC. Todo lo que llega se valida contra listas cerradas.
const PREFERENCIAS = path.join(RAIZ, 'preferencias.json');
const TEMAS = ['amoled', 'midnight', 'calido', 'claro', 'grafito', 'instrumento', 'terminal', 'neumorfismo'];
const TAMANOS = ['compacto', 'normal', 'grande'];
// Color de acento ('tema' = el del tema elegido) y redondeo de las tarjetas. Los colores de
// cada acento están en el CSS de index.html (bloque "Acento elegido"); aquí solo los nombres.
const ACENTOS = ['tema', 'azul', 'cian', 'turquesa', 'verde', 'lima', 'ambar', 'naranja', 'rosa', 'violeta'];
const RADIOS = ['poco', 'normal', 'mucho'];
// Tipo de letra, superficie de las tarjetas, barras de uso y medidores (número con barra o
// anillo). El primero de cada lista es el predeterminado: el aspecto de siempre.
const FUENTES = ['original', 'redondeada', 'condensada', 'mono', 'jetbrains', 'vt323', 'sharetech'];
const SUPERFICIES = ['normal', 'plana', 'sinborde', 'vidrio'];
const BARRAS = ['tema', 'lisas', 'segmentos'];
const MEDIDORES = ['barra', 'anillo'];
// Botones de atajos: color (el del tema, o el "color" de cada botón de config.json), si llevan
// su texto debajo del icono, y qué se hace con un "icono" que es un emoji (pasarlo al icono de
// línea equivalente, o dejarlo tal cual).
const BOTONES_COLOR = ['tema', 'propios'];
const BOTONES_TEXTO = ['visible', 'oculto'];
const BOTONES_ICONO = ['tema', 'emoji'];
// ---------- Avatar (personaje 3D del proyecto avatar-harness; apagado sin "avatar" en config.json) ----------
//   "avatar": { "carpeta": "..\\avatar-harness" }   (o true: esa misma carpeta, junto a la del panel)
// El widget "avatar" se dibuja en el celular con el mismo código de la app de escritorio: aquí
// solo se sirven, de solo lectura, estos archivos exactos de avatar-harness. La ruta pedida se
// busca tal cual en esta lista; nunca se arma una ruta de disco con algo que venga de la URL.
// Los .min de three pesan la mitad (three.module.min.js importa ./three.core.min.js).
const AVATAR_DIR = (() => {
  const a = config.avatar;
  if (a == null || a === false) return null;
  const mal = (m) => { throw new Error(`config.json, "avatar": ${m}`); };
  if (a !== true && (typeof a !== 'object' || Array.isArray(a))) mal('debe ser true o { "carpeta": "..\\\\avatar-harness" }');
  if (a !== true) for (const k of Object.keys(a)) if (k !== 'carpeta') mal(`clave desconocida "${k}" (usa carpeta)`);
  const carpeta = a === true || a.carpeta == null ? path.join('..', 'avatar-harness') : a.carpeta;
  if (typeof carpeta !== 'string' || !carpeta.trim()) mal('"carpeta" debe ser la ruta del proyecto avatar-harness');
  return path.resolve(RAIZ, carpeta.replace(/^~(?=$|[\\/])/, os.homedir())); // relativa a la carpeta del panel
})();
const AVATAR_ARCHIVOS = new Map(!AVATAR_DIR ? [] : [
  ['/avatar/character.js', path.join(AVATAR_DIR, 'renderer', 'character.js')],
  ['/avatar/wardrobe.js', path.join(AVATAR_DIR, 'renderer', 'wardrobe.js')],
  ['/avatar/three.module.min.js', path.join(AVATAR_DIR, 'node_modules', 'three', 'build', 'three.module.min.js')],
  ['/avatar/three.core.min.js', path.join(AVATAR_DIR, 'node_modules', 'three', 'build', 'three.core.min.js')],
]);
const avatarDisponible = () => Boolean(AVATAR_DIR) && [...AVATAR_ARCHIVOS.values()].every((f) => fs.existsSync(f));

// Pestañas y widgets que dependen de un extra: solo existen si config.json lo enciende. Al leer
// preferencias.json se pasan por alto (sin dar error) los que queden de cuando estaba encendido.
const PESTANAS_EXTRA = { claude: Boolean(CLAUDE) };
const WIDGETS_EXTRA = { claude: Boolean(CLAUDE), agentes: Boolean(CLAUDE), avatar: Boolean(AVATAR_DIR) };
const PESTANAS = ['escritorio', 'escritorio2', 'sistema', 'procesos', 'claude', 'musica', 'control', 'enfoque', 'calma', 'camara', 'videos']
  .filter((id) => PESTANAS_EXTRA[id] !== false);
const COLUMNAS = 12, MAX_FILAS = 24, MAX_WIDGETS = 40, MAX_PREFERENCIAS = 64 * 1024;
// Tipos de widget permitidos y su tamaño mínimo [columnas, filas].
const WIDGETS = {
  reloj: [2, 2], cpu: [2, 2], ram: [2, 2], gpu: [2, 2], disco: [2, 2], musica: [3, 2], letra: [3, 2],
  claude: [3, 2], agentes: [3, 2], procesos: [3, 2], 'procesos-ram': [3, 2], clima: [2, 2], pomodoro: [2, 2], botones: [2, 2], bateria: [2, 2], espejo: [3, 2],
  avatar: [3, 3], discord: [3, 3], hdr: [3, 2], pantallas: [2, 2],
  // Conexión con la PC, batería y vía: lo que muestra la barra de arriba, para la pantalla limpia.
  estado: [2, 1],
};
for (const [tipo, hay] of Object.entries(WIDGETS_EXTRA)) if (!hay) delete WIDGETS[tipo];
const GRUPOS_BOTONES = new Set((config.botones || []).map((b) => b.grupo).filter((g) => typeof g === 'string' && g));

const MAX_NOMBRE_OUTFIT = 40, MAX_OUTFITS = 40;
// Nombres reales de OUTFITS en wardrobe.js: contra esta lista se valida el outfit que elige el
// celular. Se vuelve a leer cuando el archivo cambia (se revisa cada vez que el panel lo pide),
// así un outfit nuevo vale sin reiniciar. null = todavía no se ha leído.
let outfitsAvatar = null, outfitsMtime = -1, outfitsCargando = null;
function cargarOutfits() {
  if (!AVATAR_DIR) { outfitsAvatar = []; return Promise.resolve(); }
  if (outfitsCargando) return outfitsCargando;
  const archivo = AVATAR_ARCHIVOS.get('/avatar/wardrobe.js');
  outfitsCargando = (async () => {
    try {
      const { mtimeMs } = await fs.promises.stat(archivo);
      if (mtimeMs === outfitsMtime) return;
      // Se importa el texto como módulo (data:) para no depender del "type" de su package.json
      // y para poder releerlo cuando cambie; wardrobe.js no importa nada.
      const texto = await fs.promises.readFile(archivo);
      const { OUTFITS } = await import('data:text/javascript;base64,' + texto.toString('base64'));
      if (!Array.isArray(OUTFITS)) throw new Error('wardrobe.js no exporta la lista OUTFITS');
      outfitsAvatar = OUTFITS.map((o) => o?.name)
        .filter((n) => typeof n === 'string' && n && n.length <= MAX_NOMBRE_OUTFIT).slice(0, MAX_OUTFITS);
      outfitsMtime = mtimeMs;
      log(`Avatar: ${outfitsAvatar.length} outfits (${outfitsAvatar.join(', ')})`);
    } catch (e) {
      if (outfitsAvatar === null || outfitsAvatar.length) log(`Avatar: no pude leer los outfits de ${archivo} (${e.code || e.message})`);
      outfitsAvatar = []; outfitsMtime = -1;
    }
    // Si el outfit guardado ya no existe, se vuelve al predeterminado ('' = el primero de la lista).
    if (preferencias.avatar.outfit && !outfitsAvatar.includes(preferencias.avatar.outfit)) {
      preferencias = { ...preferencias, avatar: { ...preferencias.avatar, outfit: '' } };
      for (const c of clientes) enviar(c, 'preferencias', preferencias);
    }
  })().finally(() => { outfitsCargando = null; });
  return outfitsCargando;
}
function servirAvatar(req, res, archivo, tipo = 'text/javascript; charset=utf-8') {
  fs.stat(archivo, (e, st) => {
    if (e || !st.isFile()) { res.writeHead(404); return res.end(); }
    const etiqueta = `"${st.size.toString(36)}-${Math.round(st.mtimeMs).toString(36)}"`;
    const cabeceras = { 'Content-Type': tipo, 'X-Content-Type-Options': 'nosniff', 'Cache-Control': 'no-cache', ETag: etiqueta };
    // "no-cache" + ETag: el celular guarda el archivo pero pregunta si cambió antes de usarlo.
    if (req.headers['if-none-match'] === etiqueta) { res.writeHead(304, cabeceras); return res.end(); }
    res.writeHead(200, { ...cabeceras, 'Content-Length': st.size });
    if (req.method === 'HEAD') return res.end();
    fs.createReadStream(archivo).on('error', () => res.destroy()).pipe(res);
  });
}

function escritorioInicial() {
  const lista = [
    { tipo: 'reloj', x: 0, y: 0, w: 4, h: 2 },
    { tipo: 'musica', x: 0, y: 2, w: 4, h: 4 },
    { tipo: 'cpu', x: 4, y: 0, w: 2, h: 3 },
    { tipo: 'ram', x: 6, y: 0, w: 2, h: 3 },
    { tipo: 'gpu', x: 4, y: 3, w: 2, h: 3 },
    { tipo: 'disco', x: 6, y: 3, w: 2, h: 3 },
  ];
  const grupo = GRUPOS_BOTONES.has('Volumen') ? 'Volumen' : [...GRUPOS_BOTONES][0];
  // Columna derecha: las sesiones de Claude Code si están encendidas; si no, Discord si está
  // configurado; si no, clima, batería del celular y pomodoro.
  if (CLAUDE) {
    lista.push({ tipo: 'claude', x: 8, y: 0, w: 4, h: 4 });
    lista.push(grupo ? { tipo: 'botones', x: 8, y: 4, w: 4, h: 2, grupo } : { tipo: 'clima', x: 8, y: 4, w: 4, h: 2 });
    return lista;
  }
  if (DISCORD_CFG) lista.push({ tipo: 'discord', x: 8, y: 0, w: 4, h: 4 });
  else lista.push({ tipo: 'clima', x: 8, y: 0, w: 4, h: 2 }, { tipo: 'bateria', x: 8, y: 2, w: 2, h: 2 }, { tipo: 'pomodoro', x: 10, y: 2, w: 2, h: 2 });
  lista.push(grupo ? { tipo: 'botones', x: 8, y: 4, w: 4, h: 2, grupo } : { tipo: 'letra', x: 8, y: 4, w: 4, h: 2 });
  return lista;
}
const preferenciasIniciales = () => ({
  version: 1, tema: 'amoled', tamano: 'normal', acento: 'tema', radio: 'normal',
  fuente: FUENTES[0], superficie: SUPERFICIES[0], barras: BARRAS[0], medidor: MEDIDORES[0],
  botonesColor: BOTONES_COLOR[0], botonesTexto: BOTONES_TEXTO[0], botonesIcono: BOTONES_ICONO[0],
  // Pantalla limpia: sin la barra de arriba ni las pestañas; solo el Escritorio y sus widgets.
  soloWidgets: false,
  // App Android: las pestañas se esconden solas y Escritorio/Música van sin la barra de arriba.
  pestanasAuto: false,
  // Video flotante de la PC: true = se abre solo a pantalla completa; false = solo avisa.
  espejoAuto: true,
  // true = mientras el celular muestra el video, la ventana flotante se esconde en la PC.
  espejoEsconder: true,
  // Vestuario del widget Avatar: outfit '' = el primero de wardrobe.js.
  avatar: { outfit: '', gorro: false, capa: false },
  pestanas: PESTANAS.map((id) => ({ id, visible: true })),
  escritorio: escritorioInicial(),
  // Segundo escritorio: empieza vacío y se arma desde el celular igual que el primero.
  escritorio2: [],
});

// Devuelve una copia limpia (solo lo permitido) o lanza un Error con el motivo.
// alCargar: al leer el archivo se toleran claves que falten (se completan con lo predeterminado)
// y grupos de botones que ya no existan en config.json; desde el celular no se tolera nada.
function validarPreferencias(o, alCargar = false) {
  const mal = (m) => { throw new Error(m); };
  const esObjeto = (x) => x !== null && typeof x === 'object' && !Array.isArray(x);
  const soloClaves = (x, permitidas, donde) => {
    for (const k of Object.keys(x)) if (!permitidas.includes(k)) mal(`Clave desconocida en ${donde}: "${k.slice(0, 40)}"`);
  };
  const entero = (v, min, max, nombre) => {
    if (!Number.isInteger(v) || v < min || v > max) mal(`${nombre} debe ser un entero de ${min} a ${max}`);
    return v;
  };
  if (!esObjeto(o)) mal('Se esperaba un objeto');
  soloClaves(o, ['version', 'tema', 'tamano', 'acento', 'radio', 'fuente', 'superficie', 'barras', 'medidor', 'botonesColor', 'botonesTexto', 'botonesIcono', 'soloWidgets', 'pestanasAuto', 'espejoAuto', 'espejoEsconder', 'avatar', 'pestanas', 'escritorio', 'escritorio2'], 'preferencias');
  if (alCargar) o = { ...preferenciasIniciales(), ...o };
  if (o.version !== 1) mal('Versión de preferencias desconocida');
  if (!TEMAS.includes(o.tema)) mal(`Tema desconocido (usa ${TEMAS.join(', ')})`);
  if (!TAMANOS.includes(o.tamano)) mal(`Tamaño desconocido (usa ${TAMANOS.join(', ')})`);
  // Una página abierta desde antes de que existieran estas dos puede mandarlas vacías.
  const acento = o.acento ?? 'tema', radio = o.radio ?? 'normal';
  if (!ACENTOS.includes(acento)) mal(`Acento desconocido (usa ${ACENTOS.join(', ')})`);
  if (!RADIOS.includes(radio)) mal(`Redondeo desconocido (usa ${RADIOS.join(', ')})`);
  // Lo mismo con estas cuatro: si faltan, vale la primera de su lista (el aspecto de siempre).
  const fuente = o.fuente ?? FUENTES[0], superficie = o.superficie ?? SUPERFICIES[0], barras = o.barras ?? BARRAS[0], medidor = o.medidor ?? MEDIDORES[0];
  if (!FUENTES.includes(fuente)) mal(`Tipo de letra desconocido (usa ${FUENTES.join(', ')})`);
  if (!SUPERFICIES.includes(superficie)) mal(`Superficie desconocida (usa ${SUPERFICIES.join(', ')})`);
  if (!BARRAS.includes(barras)) mal(`Tipo de barras desconocido (usa ${BARRAS.join(', ')})`);
  if (!MEDIDORES.includes(medidor)) mal(`Medidor desconocido (usa ${MEDIDORES.join(', ')})`);
  // Y con estas (2026-12-09): una página abierta desde antes no las manda.
  const botonesColor = o.botonesColor ?? BOTONES_COLOR[0], botonesTexto = o.botonesTexto ?? BOTONES_TEXTO[0], botonesIcono = o.botonesIcono ?? BOTONES_ICONO[0];
  if (!BOTONES_COLOR.includes(botonesColor)) mal(`Color de botones desconocido (usa ${BOTONES_COLOR.join(', ')})`);
  if (!BOTONES_TEXTO.includes(botonesTexto)) mal(`Texto de botones desconocido (usa ${BOTONES_TEXTO.join(', ')})`);
  if (!BOTONES_ICONO.includes(botonesIcono)) mal(`Iconos de botones desconocidos (usa ${BOTONES_ICONO.join(', ')})`);
  const soloWidgets = o.soloWidgets ?? false;
  if (typeof soloWidgets !== 'boolean') mal('"soloWidgets" debe ser true o false');
  const pestanasAuto = o.pestanasAuto ?? false;
  if (typeof pestanasAuto !== 'boolean') mal('"pestanasAuto" debe ser true o false');
  if (typeof o.espejoAuto !== 'boolean') mal('"espejoAuto" debe ser true o false');
  if (typeof o.espejoEsconder !== 'boolean') mal('"espejoEsconder" debe ser true o false');

  // Vestuario del avatar: el outfit debe ser '' (el predeterminado) o un nombre real de wardrobe.js.
  if (!esObjeto(o.avatar)) mal('"avatar" inválido');
  soloClaves(o.avatar, ['outfit', 'gorro', 'capa'], 'avatar');
  const avatar = { ...preferenciasIniciales().avatar, ...o.avatar };
  if (typeof avatar.outfit !== 'string' || avatar.outfit.length > MAX_NOMBRE_OUTFIT) mal('Outfit del avatar inválido');
  if (typeof avatar.gorro !== 'boolean' || typeof avatar.capa !== 'boolean') mal('"gorro" y "capa" deben ser true o false');
  if (!alCargar) {
    if (Object.keys(o.avatar).length !== 3) mal('A "avatar" le faltan claves (outfit, gorro, capa)');
    if (avatar.outfit && !(outfitsAvatar || []).includes(avatar.outfit)) mal(AVATAR_DIR ? 'Ese outfit no existe en wardrobe.js de avatar-harness' : 'El avatar no está disponible');
  } else if (!AVATAR_DIR) avatar.outfit = '';
  // (con avatar) al cargar el archivo todavía no se ha leído wardrobe.js: cargarOutfits() lo revisa después

  if (!Array.isArray(o.pestanas) || o.pestanas.length > PESTANAS.length + (alCargar ? Object.keys(PESTANAS_EXTRA).length : 0)) mal('Lista de pestañas inválida');
  const pestanas = [], vistas = new Set();
  for (const p of o.pestanas) {
    if (!esObjeto(p)) mal('Pestaña inválida');
    if (alCargar && PESTANAS_EXTRA[p.id] === false) continue; // de un extra que ahora está apagado
    soloClaves(p, ['id', 'visible'], 'una pestaña');
    if (typeof p.id !== 'string' || !PESTANAS.includes(p.id)) mal('Pestaña desconocida');
    if (vistas.has(p.id)) mal(`Pestaña repetida: ${p.id}`);
    if (typeof p.visible !== 'boolean') mal('"visible" debe ser true o false');
    vistas.add(p.id);
    pestanas.push({ id: p.id, visible: p.visible });
  }
  if (pestanas.length !== PESTANAS.length) {
    if (!alCargar) mal('Faltan pestañas en la lista');
    // Una pestaña nueva entra junto a su vecina de la lista base (Escritorio 2 tras Escritorio).
    for (const id of PESTANAS) if (!vistas.has(id)) {
      const antes = PESTANAS[PESTANAS.indexOf(id) - 1], j = pestanas.findIndex((p) => p.id === antes);
      pestanas.splice(j < 0 ? pestanas.length : j + 1, 0, { id, visible: true });
    }
  }
  if (!pestanas.some((p) => p.visible)) mal('Debe quedar al menos una pestaña visible');

  const escritorio = validarEscritorio(o.escritorio, 'El escritorio', alCargar, mal, esObjeto, soloClaves, entero);
  const escritorio2 = validarEscritorio(o.escritorio2, 'El escritorio 2', alCargar, mal, esObjeto, soloClaves, entero);
  return {
    version: 1, tema: o.tema, tamano: o.tamano, acento, radio, fuente, superficie, barras, medidor, botonesColor, botonesTexto, botonesIcono, soloWidgets, pestanasAuto, espejoAuto: o.espejoAuto, espejoEsconder: o.espejoEsconder,
    avatar: { outfit: avatar.outfit, gorro: avatar.gorro, capa: avatar.capa }, pestanas, escritorio, escritorio2,
  };
}

// Valida la lista de widgets de un escritorio (los dos usan las mismas reglas).
function validarEscritorio(lista, nombre, alCargar, mal, esObjeto, soloClaves, entero) {
  if (!Array.isArray(lista) || lista.length > MAX_WIDGETS) mal(`${nombre} admite hasta ${MAX_WIDGETS} widgets`);
  const escritorio = [];
  for (const w of lista) {
    if (!esObjeto(w)) mal('Widget inválido');
    soloClaves(w, ['tipo', 'x', 'y', 'w', 'h', 'grupo'], 'un widget');
    if (alCargar && WIDGETS_EXTRA[w.tipo] === false) continue; // de un extra que ahora está apagado
    if (typeof w.tipo !== 'string' || !Object.hasOwn(WIDGETS, w.tipo)) mal('Tipo de widget desconocido');
    const [minW, minH] = WIDGETS[w.tipo];
    const limpio = {
      tipo: w.tipo,
      x: entero(w.x, 0, COLUMNAS - 1, 'x'), y: entero(w.y, 0, MAX_FILAS - 1, 'y'),
      w: entero(w.w, minW, COLUMNAS, 'El ancho'), h: entero(w.h, minH, MAX_FILAS, 'El alto'),
    };
    if (limpio.x + limpio.w > COLUMNAS || limpio.y + limpio.h > MAX_FILAS) mal('Un widget se sale de la cuadrícula');
    if (w.tipo === 'botones') {
      let grupo = w.grupo ?? '';
      if (typeof grupo !== 'string') mal('Grupo de botones inválido');
      if (grupo && !GRUPOS_BOTONES.has(grupo)) { if (alCargar) grupo = ''; else mal('Ese grupo de botones no existe en config.json'); }
      limpio.grupo = grupo;
    } else if (w.grupo !== undefined) mal('Solo el widget de botones lleva "grupo"');
    for (const otro of escritorio) {
      if (limpio.x < otro.x + otro.w && otro.x < limpio.x + limpio.w && limpio.y < otro.y + otro.h && otro.y < limpio.y + limpio.h) mal('Hay widgets encimados');
    }
    escritorio.push(limpio);
  }
  return escritorio;
}

let preferencias = preferenciasIniciales();
try {
  preferencias = validarPreferencias(JSON.parse(fs.readFileSync(PREFERENCIAS, 'utf8')), true);
} catch (e) {
  // Si el archivo falta se usan los valores predeterminados; si está dañado, además se aparta
  // una copia para no perderlo cuando el celular guarde encima.
  if (e.code !== 'ENOENT') {
    log(`preferencias.json no se pudo usar (${e.message}); se usan los valores predeterminados`);
    try { fs.copyFileSync(PREFERENCIAS, PREFERENCIAS + '.corrupto'); } catch { /* sin copia */ }
  }
}
// Escritura atómica: primero un archivo temporal y luego se renombra encima del bueno.
function guardarPreferencias(nuevas) {
  const temporal = `${PREFERENCIAS}.${process.pid}.tmp`;
  try {
    fs.writeFileSync(temporal, JSON.stringify(nuevas, null, 2) + '\n');
    fs.renameSync(temporal, PREFERENCIAS);
  } catch (e) {
    try { fs.unlinkSync(temporal); } catch { /* no se llegó a crear */ }
    throw e;
  }
  preferencias = nuevas;
}

// ---------- Servidor HTTP ----------
// Los iconos de línea (iconos.js) van incrustados: la página no carga ningún script externo.
const PAGINA_BASE = fs.readFileSync(path.join(RAIZ, 'public', 'index.html'), 'utf8').replace('{{ICONOS}}', () => iconos.paraPagina());
const PAGINA = PAGINA_BASE.replace('{{TOKEN}}', TOKEN);
const PAGINA_RED = PAGINA_BASE.replace('{{TOKEN}}', TOKEN_RED);
// La página lleva incrustadas las preferencias para pintarse ya con su tema y sus pestañas.
// "red" (ver atender) = la pidió un equipo de la red local: va en solo lectura y con su token.
function paginaConPreferencias(url, red, vias) {
  const inicio = JSON.stringify({
    prefs: preferencias, escritorioInicial: escritorioInicial(), minimos: WIDGETS,
    columnas: COLUMNAS, maxFilas: MAX_FILAS, maxWidgets: MAX_WIDGETS, avatar: avatarDisponible(),
    equipo: equipoDePagina(url, red), soloLectura: Boolean(red && !red.wifi), via: vias.via, vias: vias.vias,
    // Dónde se cambia la configuración (solo abre en la PC: la ventanita o /configurar).
    configurar: `localhost:${PUERTO}/pc`,
  }).replace(/</g, '\\u003c');
  // Por Wi-Fi la página lleva el token de sesión de SU equipo emparejado (nunca TOKEN).
  const base = !red ? PAGINA : red.wifi ? PAGINA_BASE.replace('{{TOKEN}}', red.token) : PAGINA_RED;
  return base.replace('{{TEMA}}', preferencias.tema).replace('{{TAM}}', preferencias.tamano)
    .replace('{{ACENTO}}', preferencias.acento).replace('{{RADIO}}', preferencias.radio)
    .replace('{{FUENTE}}', preferencias.fuente).replace('{{SUPERFICIE}}', preferencias.superficie)
    .replace('{{BARRAS}}', preferencias.barras).replace('{{MEDIDOR}}', preferencias.medidor).replace('{{INICIO}}', () => inicio);
}
const PAGINA_CAMARA = fs.readFileSync(path.join(RAIZ, 'public', 'camara.html'), 'utf8').replace('{{TOKEN}}', TOKEN);
// Al celular solo va lo necesario para pintar: nunca las teclas, textos ni rutas. "auto" es el
// icono de línea que le toca a un botón sin "icono" (iconos.js lo deduce de lo que hace).
const aPublicos = (lista) => (lista || []).map((b) => {
  const { id, texto, icono, color, grupo, confirmar, tipo } = b;
  return { id, texto, icono, auto: iconos.iconoAutomatico(b), color, grupo, confirmar: !!confirmar, macro: tipo === 'macro' };
});
let botonesPublicos = aPublicos(config.botones);

// Tipos de letra incluidos (public/fuentes, licencia SIL OFL; ver los OFL-*.txt de esa carpeta).
// Igual que el avatar: lista fija de archivos exactos, de solo lectura y sin secretos; la ruta
// pedida se busca tal cual aquí y nunca se arma una ruta de disco con algo que venga de la URL.
// Son lo único estático que también puede pedir un equipo de la red local (RUTAS_RED).
const FUENTES_ARCHIVOS = new Map(['JetBrainsMono.ttf', 'VT323-Regular.ttf', 'ShareTechMono-Regular.ttf', 'VarelaRound-Regular.ttf']
  .map((f) => ['/fuentes/' + f, path.join(RAIZ, 'public', 'fuentes', f)]));
// Rutas que puede pedir un equipo que entra por la red local. Todo lo demás (cualquier POST,
// cámara, video flotante, VLC, videos, fotos, avatar, preferencias…) se contesta con 403 aquí
// mismo, antes de llegar a su ruta. Para permitir algo más hay que agregarlo a esta lista.
const RUTAS_RED = new Set(['/', '/favicon.ico', '/api/stream', ...FUENTES_ARCHIVOS.keys()]);
const MAX_PANELES_RED = 4;
// Rutas que solo existen por 127.0.0.1, ni siquiera para un equipo emparejado por Wi-Fi: la
// página de la cámara para la PC (lleva el token de localhost), el hook de permisos (lo llama
// permiso.mjs en la PC) y el aviso de la app de cuál es su emparejamiento (solo por su cable).
// Emparejar y quitar equipos se hace en la ventanita (/api/pc/wifi/*, ver pc.js).
const RUTAS_SOLO_LOCAL = new Set(['/camara', '/api/permiso', '/api/wifi/vincular']);

// Lo que va en el evento "config" de cada página (también cuando cambian las carpetas de fotos).
const eventoConfig = (lectura) => ({ botones: botonesPublicos, descansoMinutos: config.descansoMinutos ?? 3, fotos: !lectura && CARPETAS_FOTO.length > 0, spotify: !lectura && MUSICA_CFG.botonSpotify });
// La ventanita de la PC (/pc) y los tiempos de apagado de pantalla: todo está en pc.js. Aquí
// solo se le presta lo que necesita ver (equipos, Discord, carpetas) y cómo avisar a las páginas.
const pc = ventanaPC.crear({
  raiz: RAIZ, puerto: PUERTO, log, difundir, abrir,
  preferencias: () => preferencias,
  // Equipos conocidos (config.json) y vistos por adb. Cuenta como conectado el que tiene túnel
  // o una página abierta (la tablet por la red no pasa por adb).
  // La vía: USB (o adb por Wi-Fi) si adb lo ve; Wi-Fi si entra emparejado por HTTPS; red si es
  // la página de solo lectura. Un equipo emparejado del que aún no se sabe la serie (nunca ha
  // ido por cable con la app nueva) sale en su propia fila mientras esté conectado.
  equipos: () => [
    ...[...new Set([...EQUIPOS_CONFIG.keys(), ...equipos.keys()])].map((serie) => {
      const eq = equipos.get(serie), conPagina = [...clientes].some((c) => c.equipo === serie);
      const porAdb = Boolean(eq && eq.transporte);
      const porWifi = emparejados.some((e) => e.serie === serie && wifiAbierto(e.id));
      return {
        nombre: configEquipo(serie).nombre, conectado: porAdb || porWifi || conPagina,
        via: porAdb ? (eq.porWifi ? 'adb por Wi-Fi' : 'USB') : porWifi ? 'Wi-Fi' : conPagina ? 'red' : '',
        bateria: eq && eq.bateria ? { nivel: eq.bateria.nivel, cargando: Boolean(eq.bateria.cargando) } : null,
      };
    }),
    ...emparejados.filter((e) => !e.serie && wifiAbierto(e.id)).map((e) => ({ nombre: e.nombre, conectado: true, via: 'Wi-Fi', bateria: null })),
  ],
  // Wi-Fi con emparejamiento: lo que muestra la pestaña Equipos y sus tres acciones.
  wifi: () => estadoWifi(),
  emparejarWifi: () => nuevoCodigo(),
  cancelarWifi: () => { codigoEmparejar = null; },
  quitarWifi: (id) => revocarEmparejado(id),
  adb: () => estadoAdb || 'esperando',
  discord: () => (discord ? { estado: (ultimo.discord && ultimo.discord.estado) || 'cerrado', canal: (ultimo.discord && ultimo.discord.canal && ultimo.discord.canal.nombre) || null } : { estado: 'apagado' }),
  carpetas: { fotos: CARPETAS_FOTO, video: CARPETAS_VIDEO },
  // Cambiaron las carpetas: cada página sabe otra vez si hay fotos y vuelve a pedir las listas.
  alCambiarCarpetas: (tipo) => { for (const c of clientes) { enviar(c, 'config', eventoConfig(c.red)); enviar(c, 'carpetas', { tipo }); } },
  apagarPantallas: () => accionSistema('apagarPantalla'),
  configurar: true, lanzador: process.env.PANEL_LANZADOR === '1',
  salir: (codigo) => process.exit(codigo),
  // Configuración desde la ventanita (ver "Configuración en caliente", más abajo).
  ajustes: () => ajustesParaPC(),
  cambiarAjuste: (clave, valor) => cambiarAjuste(clave, valor),
});

// Página de configuración (/configurar): solo desde el navegador de la PC. El token es propio
// (distinto del de la página del panel) y el Client Secret nunca vuelve al navegador. Es la del
// primer arranque; después casi todo se cambia desde la ventanita (/pc), sin reiniciar.
const CTX_CONFIGURAR = {
  raiz: RAIZ, token: crypto.randomBytes(16).toString('hex'), primerArranque: false,
  reinicioSolo: process.env.PANEL_LANZADOR === '1',
  alGuardar: () => {
    // iniciar.cmd vuelve a lanzar el panel cuando sale con el código 75.
    if (process.env.PANEL_LANZADOR === '1') { log('Configuración guardada: reiniciando el panel…'); setTimeout(() => process.exit(75), 400); }
    else log('Configuración guardada: cierra el panel y vuelve a abrirlo para que tome los cambios');
  },
};

// red = null si la petición llegó por 127.0.0.1 (adb reverse). Si llegó por la red de casa,
// { ip, equipo, hosts } del equipo permitido (solo lectura; ver "Acceso por la red local"). Si
// llegó por Wi-Fi (HTTPS) y ya pasó el emparejamiento (ver atenderWifi),
// { wifi: true, ip, equipo, nombre, hosts, token, emparejado }: control con SU token (sin cámara).
function atender(req, res, red) {
  // Rechaza cualquier Host que no sea el esperado (protege contra DNS rebinding).
  if (!(red ? red.hosts : HOSTS).has(req.headers.host)) { res.writeHead(421); return res.end(); }
  const url = new URL(req.url, 'http://localhost');
  const wifi = Boolean(red && red.wifi);
  const lectura = Boolean(red) && !wifi; // red de casa: solo lectura
  const token = wifi ? red.token : red ? TOKEN_RED : TOKEN;
  if (lectura && !(req.method === 'GET' && RUTAS_RED.has(url.pathname))) {
    res.writeHead(403, { Connection: 'close' });
    return res.end();
  }
  // Por Wi-Fi no hay cámara (la webcam para la PC va solo por cable) ni lo que es solo de la PC.
  if (wifi && (RUTAS_SOLO_LOCAL.has(url.pathname) || url.pathname.startsWith('/api/camara/'))) { req.resume(); res.writeHead(403, { Connection: 'close' }); return res.end(); }
  // Página de configuración: solo el navegador de la PC (ni la red ni el túnel de un equipo).
  if (url.pathname === '/configurar' || url.pathname.startsWith('/configurar/')) {
    if (red || req.equipoCable) { req.resume(); res.writeHead(403, { Connection: 'close' }); return res.end(); }
    return configurar.atender(req, res, url, CTX_CONFIGURAR);
  }
  // La ventanita de la PC: solo el navegador de la PC. Ni por la red (de casa o por Wi-Fi) ni por
  // el túnel del cable de un equipo (req.equipoCable, ver puertoDeCable).
  if (url.pathname === '/pc' || url.pathname.startsWith('/api/pc/')) {
    if (red || req.equipoCable) { req.resume(); res.writeHead(403, { Connection: 'close' }); return res.end(); }
    return pc.atender(req, res, url);
  }

  if (req.method === 'GET' && url.pathname === '/') {
    // Solo para un equipo que tiene las dos vías (cable y red): a dónde se cambia la página al
    // tocar el indicador de arriba. connect-src se abre únicamente al origen de esa otra vía,
    // para que la página pueda comprobar que responde antes de irse.
    // Por el túnel del cable el equipo es el dueño del túnel, diga lo que diga (o no diga) la URL.
    if (!red && req.equipoCable) url.searchParams.set('equipo', req.equipoCable);
    const vias = viasDePagina(url, red);
    res.writeHead(200, {
      'Content-Type': 'text/html; charset=utf-8',
      'Cache-Control': 'no-store',
      // script-src lleva 'self' solo por los módulos del avatar (/avatar/*.js, lista fija de abajo).
      'Content-Security-Policy': `default-src 'self'; script-src 'unsafe-inline'${AVATAR_DIR ? " 'self'" : ''}; style-src 'unsafe-inline'; img-src 'self' data: blob:; media-src 'self' blob:`
        + (vias.vias.length ? `; connect-src 'self' ${[...new Set(vias.vias.map((v) => new URL(v.url).origin))].join(' ')}` : ''),
      'X-Content-Type-Options': 'nosniff',
    });
    return res.end(paginaConPreferencias(url, red, vias));
  }

  // Avatar: solo los archivos exactos de AVATAR_ARCHIVOS (código sin secretos, de solo lectura).
  if ((req.method === 'GET' || req.method === 'HEAD') && AVATAR_ARCHIVOS.has(url.pathname)) {
    if (url.pathname === '/avatar/wardrobe.js') cargarOutfits(); // por si cambió la lista de outfits
    return servirAvatar(req, res, AVATAR_ARCHIVOS.get(url.pathname));
  }

  if ((req.method === 'GET' || req.method === 'HEAD') && FUENTES_ARCHIVOS.has(url.pathname)) {
    return servirAvatar(req, res, FUENTES_ARCHIVOS.get(url.pathname), 'font/ttf');
  }

  // Sin ícono: se contesta vacío para que Chrome no deje un error 404 en la consola.
  if (req.method === 'GET' && url.pathname === '/favicon.ico') { res.writeHead(204, { 'Cache-Control': 'max-age=86400' }); return res.end(); }

  if (req.method === 'GET' && url.pathname === '/camara') {
    res.writeHead(200, {
      'Content-Type': 'text/html; charset=utf-8',
      'Cache-Control': 'no-store',
      'Content-Security-Policy': "default-src 'self'; script-src 'unsafe-inline'; style-src 'unsafe-inline'; img-src 'self'",
    });
    return res.end(PAGINA_CAMARA);
  }

  if (req.method === 'GET' && url.pathname === '/api/camara/mjpeg') {
    if (url.searchParams.get('t') !== token) { res.writeHead(403); return res.end(); }
    res.writeHead(200, { 'Content-Type': 'multipart/x-mixed-replace; boundary=frame', 'Cache-Control': 'no-store', Connection: 'close' });
    camara.visores.add(res);
    if (camara.frame && Date.now() - camara.t < 3000) repartirFrame(camara.frame);
    log(`Cámara: ${camara.visores.size} viendo`);
    avisarVisores();
    req.on('close', () => { camara.visores.delete(res); avisarVisores(); log(`Cámara: ${camara.visores.size} viendo`); });
    return;
  }

  // Espejo del video flotante: el mismo formato que la cámara (un <img> lo muestra tal cual).
  // No acepta parámetros: qué ventana se captura lo decide el servidor.
  if (req.method === 'GET' && url.pathname === '/api/espejo/mjpeg') {
    if (url.searchParams.get('t') !== token) { res.writeHead(403); return res.end(); }
    if (!espejo.ventana || espejo.visores.size >= ESPEJO_MAX_VISORES) { res.writeHead(503, { 'Cache-Control': 'no-store' }); return res.end(); }
    res.writeHead(200, { 'Content-Type': 'multipart/x-mixed-replace; boundary=frame', 'Cache-Control': 'no-store', Connection: 'close' });
    espejo.visores.add(res);
    clearTimeout(espejo.apagado); espejo.apagado = null;
    clearTimeout(espejo.gracia); espejo.gracia = null;
    res.write('--frame\r\n');
    if (espejo.frame) escribirFijo(res, espejo.frame);
    iniciarFfmpeg();
    ajustarEscondite();
    log(`Espejo: ${espejo.visores.size} viendo`);
    req.on('close', () => {
      if (!espejo.visores.delete(res)) return; // ya lo había cerrado el servidor
      log(`Espejo: ${espejo.visores.size} viendo`);
      if (espejo.visores.size) return;
      // Sin visores (se cerró la vista, entró el modo descanso, se desconectó el celular…): tras
      // la gracia, la ventana vuelve a su lugar en la PC.
      clearTimeout(espejo.gracia);
      espejo.gracia = setTimeout(finDeVistaEspejo, ESPEJO_GRACIA);
      // Un momento de gracia: al pasar del widget a pantalla completa no vale la pena reiniciar.
      espejo.apagado = setTimeout(() => { if (!espejo.visores.size) { pararFfmpeg(); avisarEspejo(); } }, 1500);
    });
    return;
  }

  // Acciones fijas, sin parámetros: "mostrar" deja la ventana flotante a la vista en la PC
  // aunque el celular la esté mostrando; "esconder" vuelve a lo normal (el celular lo manda al
  // abrir la vista). Sobre qué ventana y a dónde se mueve decide el servidor, no el celular.
  if (req.method === 'POST' && (url.pathname === '/api/espejo/mostrar' || url.pathname === '/api/espejo/esconder')) {
    if (req.headers['x-panel-token'] !== token) { res.writeHead(403); return res.end(); }
    req.resume();
    espejo.enPC = url.pathname.endsWith('/mostrar');
    espejo.respetar = false;
    ajustarEscondite();
    res.writeHead(200, { 'Content-Type': 'application/json' });
    return res.end(JSON.stringify({ ok: true }));
  }

  if (req.method === 'GET' && url.pathname === '/api/camara/estado') {
    if (req.headers['x-panel-token'] !== token) { res.writeHead(403); return res.end(); }
    res.writeHead(200, { 'Content-Type': 'application/json', 'Cache-Control': 'no-store' });
    return res.end(JSON.stringify({ t: camara.t }));
  }

  if (req.method === 'POST' && url.pathname === '/api/camara/frame') {
    if (req.headers['x-panel-token'] !== token) { res.writeHead(403); return res.end(); }
    leerCuerpo(req, 6 * 1024 * 1024).then((buf) => {
      if (buf.length > 3 && buf[0] === 0xff && buf[1] === 0xd8) repartirFrame(buf); // solo JPEG
      res.writeHead(204, { 'X-Visores': String(camara.visores.size) }); res.end();
    }, () => { res.writeHead(413); res.end(); });
    return;
  }

  if (req.method === 'POST' && url.pathname === '/api/proceso/cerrar') {
    if (req.headers['x-panel-token'] !== token) { res.writeHead(403); return res.end(); }
    leerCuerpo(req, 1024).then(async (buf) => {
      try {
        const n = await cerrarProceso(JSON.parse(buf.toString()).nombre);
        res.writeHead(200, { 'Content-Type': 'application/json' }); res.end(JSON.stringify({ ok: true, cerrados: n }));
      } catch (e) {
        res.writeHead(400, { 'Content-Type': 'application/json' }); res.end(JSON.stringify({ ok: false, error: e.message }));
      }
    }, () => { res.writeHead(413); res.end(); });
    return;
  }

  // Portada de lo que suena (la URL lleva su id: "v"; si ya cambió de canción, 404).
  if (req.method === 'GET' && url.pathname === '/api/musica/recientes') {
    if (req.headers['x-panel-token'] !== token) { res.writeHead(403); return res.end(); }
    res.writeHead(200, { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store' });
    return res.end(JSON.stringify(recientesMusica.map(p => ({ titulo: p.titulo, artista: p.artista, portada: p.portada?.id }))));
  }
  if (req.method === 'GET' && url.pathname === '/api/musica/portada') {
    if (url.searchParams.get('t') !== token) { res.writeHead(403); return res.end(); }
    const id = url.searchParams.get('v');
    const imagen = portada.buf && id === portada.id ? portada : recientesMusica.find(p => p.portada?.id === id)?.portada;
    if (!imagen) { res.writeHead(404, { 'Cache-Control': 'no-store' }); return res.end(); }
    res.writeHead(200, { 'Content-Type': imagen.tipo, 'Content-Length': imagen.buf.length, 'Cache-Control': 'private, max-age=86400', 'X-Content-Type-Options': 'nosniff' });
    return res.end(imagen.buf);
  }

  if (req.method === 'GET' && url.pathname === '/api/fotos') {
    if (req.headers['x-panel-token'] !== token) { res.writeHead(403); return res.end(); }
    res.writeHead(200, { 'Content-Type': 'application/json', 'Cache-Control': 'no-store' });
    return res.end(JSON.stringify(listarFotos()));
  }

  if (req.method === 'GET' && url.pathname.startsWith('/api/foto/')) {
    if (url.searchParams.get('t') !== token) { res.writeHead(403); return res.end(); }
    const archivo = resolverEn(CARPETAS_FOTO, TIPOS_FOTO, decodeURIComponent(url.pathname.slice('/api/foto/'.length)));
    if (!archivo) { res.writeHead(404); return res.end(); }
    return servirArchivo(res, archivo, TIPOS_FOTO[path.extname(archivo).toLowerCase()]);
  }

  // Lo llama permiso.mjs; queda esperando hasta que el celular responda o se acabe el tiempo.
  if (!CLAUDE && (url.pathname === '/api/permiso' || url.pathname === '/api/permiso/responder')) { req.resume(); res.writeHead(404); return res.end(); }
  if (req.method === 'POST' && url.pathname === '/api/permiso') {
    if (req.headers['x-hook-secret'] !== SECRETO_HOOK) { res.writeHead(403); return res.end(); }
    leerCuerpo(req, 64 * 1024).then((buf) => {
      let e;
      try { e = JSON.parse(buf.toString()); } catch { res.writeHead(400); return res.end(); }
      // Solo cuentan los paneles que pueden responder: uno de la red local (solo lectura) no.
      if (!config.permisosDesdeCelular || !hayPanelConControl() || ignorada(e.cwd)) {
        res.writeHead(200, { 'Content-Type': 'application/json' }); return res.end(JSON.stringify({ decision: null }));
      }
      const id = crypto.randomBytes(8).toString('hex');
      const segundos = config.permisosSegundos || 45;
      const datos = {
        id, carpeta: e.cwd ? path.basename(e.cwd) : 'Claude Code', herramienta: String(e.tool_name || '?'),
        detalle: resumirEntrada(e.tool_name, e.tool_input), vence: Date.now() + segundos * 1000,
      };
      permisos.set(id, { res, datos, timer: setTimeout(() => terminarPermiso(id, null), segundos * 1000) });
      req.on('close', () => { if (permisos.has(id) && res.writableEnded === false && req.destroyed) terminarPermiso(id, null); });
      for (const c of clientes) enviar(c, 'permiso', datos);
      log(`Permiso pedido: ${datos.herramienta} en ${datos.carpeta}`);
      despertarEquipos();
    }, () => { res.writeHead(413); res.end(); });
    return;
  }

  if (req.method === 'POST' && url.pathname === '/api/permiso/responder') {
    if (req.headers['x-panel-token'] !== token) { res.writeHead(403); return res.end(); }
    leerCuerpo(req, 1024).then((buf) => {
      let r;
      try { r = JSON.parse(buf.toString()); } catch { res.writeHead(400); return res.end(); }
      const decision = { permitir: 'allow', denegar: 'deny', pc: null }[r.respuesta];
      if (decision === undefined) { res.writeHead(400); return res.end(); }
      const ok = terminarPermiso(String(r.id), decision);
      res.writeHead(ok ? 200 : 410, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify({ ok }));
    }, () => { res.writeHead(413); res.end(); });
    return;
  }

  if (req.method === 'GET' && url.pathname === '/api/videos') {
    if (req.headers['x-panel-token'] !== token) { res.writeHead(403); return res.end(); }
    res.writeHead(200, { 'Content-Type': 'application/json', 'Cache-Control': 'no-store' });
    return res.end(JSON.stringify({ carpetas: CARPETAS_VIDEO, videos: listarVideos() }));
  }

  if ((req.method === 'GET' || req.method === 'HEAD') && url.pathname.startsWith('/api/video/')) {
    if (url.searchParams.get('t') !== token) { res.writeHead(403); return res.end(); }
    const archivo = rutaVideo(decodeURIComponent(url.pathname.slice('/api/video/'.length)));
    if (!archivo) { res.writeHead(404); return res.end(); }
    return servirVideo(req, res, archivo);
  }

  // Pasar al celular el video que tiene VLC (sin parámetros: la PC decide qué archivo).
  if (req.method === 'POST' && url.pathname === '/api/vlc/pasar') {
    if (req.headers['x-panel-token'] !== token) { res.writeHead(403); return res.end(); }
    const responder = (codigo, datos) => { res.writeHead(codigo, { 'Content-Type': 'application/json', 'Cache-Control': 'no-store' }); res.end(JSON.stringify(datos)); };
    pasarVlcAlCelular().then((r) => responder(r.ok ? 200 : 409, r), (e) => responder(500, { ok: false, error: e.message }));
    return;
  }
  if ((req.method === 'GET' || req.method === 'HEAD') && url.pathname === '/api/vlc/video') {
    if (url.searchParams.get('t') !== token) { res.writeHead(403); return res.end(); }
    if (!pase || url.searchParams.get('id') !== pase.id) { res.writeHead(404); return res.end(); }
    const desde = Number(url.searchParams.get('desde') || 0);
    if (!Number.isFinite(desde) || desde < 0 || desde > 24 * 3600) { res.writeHead(400); return res.end(); }
    if (req.method === 'HEAD' && pase.modo !== 'directo') { res.writeHead(200, { 'Content-Type': 'video/mp4' }); return res.end(); }
    return servirPase(req, res, Math.floor(desde));
  }

  if (req.method === 'GET' && url.pathname === '/api/stream') {
    if (url.searchParams.get('t') !== token) { res.writeHead(403); return res.end(); }
    if (lectura && [...clientes].filter((c) => c.red).length >= MAX_PANELES_RED) { res.writeHead(503, { 'Cache-Control': 'no-store' }); return res.end(); }
    if (wifi && [...clientes].filter((c) => c.wifi).length >= MAX_PANELES_RED) { res.writeHead(503, { 'Cache-Control': 'no-store' }); return res.end(); }
    res.writeHead(200, { 'Content-Type': 'text/event-stream', 'Cache-Control': 'no-store', Connection: 'keep-alive' });
    res.red = lectura; // enviar() le filtra los eventos que no son de lectura
    res.wifi = wifi;
    if (wifi) res.wifiId = red.emparejado.id;
    res.equipo = red ? red.equipo || '' : req.equipoCable; // de qué equipo es este panel (ver sistemaPara)
    res.write('retry: 2000\n\n');
    enviar(res, 'config', eventoConfig(lectura));
    enviar(res, 'preferencias', preferencias);
    if (letraActual) enviar(res, 'letra', letraActual);
    for (const [ev, d] of Object.entries(ultimo)) if (d !== null || ev === 'musica') enviar(res, ev, d);
    enviar(res, 'camara', { visores: camara.visores.size });
    for (const p of permisos.values()) enviar(res, 'permiso', p.datos);
    res.lento = url.searchParams.get('lento') === '1'; // panel con perfil ligero (ver difundir)
    clientes.add(res);
    revisarPip(); // para saber ya si hay un video flotante, sin esperar al siguiente sondeo
    log(`Panel abierto${wifi ? ` por Wi-Fi desde ${red.ip} (${red.emparejado.nombre}, emparejado)` : red ? ` por la red desde ${red.ip} (solo lectura)` : ''} (${clientes.size} conectado${clientes.size > 1 ? 's' : ''})`);
    req.on('close', () => { clientes.delete(res); log(`Panel cerrado${red ? ` (${red.ip})` : ''}`); });
    return;
  }

  // La app, por su cable, dice cuál es su emparejamiento de Wi-Fi (ver vincularEmparejado). Solo
  // por el túnel de un equipo: así la serie no la dice la petición, la pone el servidor.
  if (req.method === 'POST' && url.pathname === '/api/wifi/vincular') {
    if (red || !req.equipoCable || !/^application\/json\b/i.test(req.headers['content-type'] || '')) { req.resume(); res.writeHead(403, { Connection: 'close' }); return res.end(); }
    leerCuerpo(req, 512).then((buf) => {
      let d;
      try { d = JSON.parse(buf.toString()); } catch { res.writeHead(400); return res.end(); }
      const ok = Boolean(d) && vincularEmparejado(String(d.id), String(d.token), req.equipoCable);
      res.writeHead(ok ? 200 : 403, { 'Content-Type': 'application/json', 'Cache-Control': 'no-store' });
      res.end(JSON.stringify({ ok }));
    }, () => { res.writeHead(413); res.end(); });
    return;
  }

  if (req.method === 'GET' && url.pathname === '/api/preferencias') {
    if (req.headers['x-panel-token'] !== token) { res.writeHead(403); return res.end(); }
    res.writeHead(200, { 'Content-Type': 'application/json', 'Cache-Control': 'no-store' });
    return res.end(JSON.stringify(preferencias));
  }

  // El celular manda las preferencias completas; solo se guardan si pasan toda la validación.
  if (req.method === 'POST' && url.pathname === '/api/preferencias') {
    if (req.headers['x-panel-token'] !== token) { res.writeHead(403); return res.end(); }
    const responder = (codigo, datos) => { res.writeHead(codigo, { 'Content-Type': 'application/json' }); res.end(JSON.stringify(datos)); };
    leerCuerpo(req, MAX_PREFERENCIAS).then((buf) => {
      let nuevas;
      try { nuevas = validarPreferencias(JSON.parse(buf.toString('utf8'))); }
      catch (e) { return responder(400, { ok: false, error: e instanceof SyntaxError ? 'JSON inválido' : e.message }); }
      try { guardarPreferencias(nuevas); }
      catch (e) { log('No se pudo guardar preferencias.json:', e.message); return responder(500, { ok: false, error: 'La PC no pudo guardar el archivo' }); }
      for (const c of clientes) enviar(c, 'preferencias', preferencias);
      ajustarEscondite(); // por si cambió "espejoEsconder"
      responder(200, { ok: true });
    }, () => responder(413, { ok: false, error: 'Demasiado grande' }));
    return;
  }

  // Discord: avatares de quien está en tu llamada y los botones del widget. Nunca por la red de
  // casa (ya la cortó RUTAS_RED arriba; se repite aquí por si algún día cambia esa lista).
  if (url.pathname.startsWith('/api/discord/')) {
    if (lectura) { res.writeHead(403, { Connection: 'close' }); return res.end(); }
    return atenderDiscord(req, res, url, token);
  }

  // Tiempos de apagado de pantalla y de suspensión de la PC, y «apagar pantallas ya» (pc.js).
  // Nunca por la red de casa.
  if (url.pathname === '/api/energia' || url.pathname === '/api/energia/apagar') {
    if (lectura) { res.writeHead(403, { Connection: 'close' }); return res.end(); }
    return pc.atenderEnergia(req, res, url, token);
  }

  // Brillo HDR: el celular solo manda un porcentaje entero 0-100; aquí se convierte al nivel de
  // Windows. Nunca por la red de casa.
  if (url.pathname === '/api/hdr') {
    if (lectura) { res.writeHead(403, { Connection: 'close' }); return res.end(); }
    if (req.method !== 'POST') { res.writeHead(404); return res.end(); }
    if (req.headers['x-panel-token'] !== token) { res.writeHead(403); return res.end(); }
    const responder = (codigo, datos) => { res.writeHead(codigo, { 'Content-Type': 'application/json', 'Cache-Control': 'no-store' }); res.end(JSON.stringify(datos)); };
    leerCuerpo(req, 128).then((buf) => {
      let pct;
      try { pct = JSON.parse(buf.toString()).pct; } catch { return responder(400, { ok: false, error: 'Petición inválida' }); }
      if (!Number.isInteger(pct) || pct < 0 || pct > 100) return responder(400, { ok: false, error: 'pct va de 0 a 100' });
      leerHdr(Math.round((80 + 4 * pct) * 12.5)).then((m) => {
        if (!m.length) return responder(409, { ok: false, error: 'Ningún monitor tiene HDR activo' });
        responder(200, { ok: true });
      }, (e) => responder(502, { ok: false, error: e.message }));
    }, () => responder(413, { ok: false, error: 'Demasiado grande' }));
    return;
  }

  if (req.method === 'POST' && url.pathname === '/api/musica/posicion') {
    const origen = (wifi ? 'https://' : 'http://') + req.headers.host;
    if (req.headers['x-panel-token'] !== token || (req.headers.origin && req.headers.origin !== origen)) {
      req.resume(); res.writeHead(403); return res.end();
    }
    const responder = (codigo, datos) => {
      res.writeHead(codigo, { 'Content-Type': 'application/json', 'Cache-Control': 'no-store' });
      res.end(JSON.stringify(datos));
    };
    leerCuerpo(req, 256).then(async (cuerpo) => {
      const { id, segundos } = JSON.parse(cuerpo) || {};
      const sesion = ultimo.musica;
      if (typeof id !== 'string' || !/^[a-f0-9]{32}$/.test(id) || !Number.isFinite(segundos) || segundos < 0) {
        return responder(400, { ok: false });
      }
      if (!sesion?.permitePosicion || id !== sesion.idSesion || segundos > sesion.duracion) {
        return responder(409, { ok: false });
      }
      const r = await auxiliar.pedir('musica-posicion ' + id + ' ' + Math.round(segundos * 1000));
      if (!r.ok) return responder(409, { ok: false });
      responder(200, { ok: true });
      actualizarMusica();
    }).catch(() => { if (!res.destroyed) responder(400, { ok: false }); });
    return;
  }

  // «Abrir Spotify» en la PC: mismas reglas que /api/boton (token de la página; nunca por la red
  // de casa, que ya cortó RUTAS_RED). No lee nada de la petición: lo que se lanza es fijo.
  if (req.method === 'POST' && url.pathname === '/api/spotify/abrir') {
    if (req.headers['x-panel-token'] !== token) { res.writeHead(403); return res.end(); }
    req.resume();
    const responder = (codigo, datos) => { res.writeHead(codigo, { 'Content-Type': 'application/json', 'Cache-Control': 'no-store' }); res.end(JSON.stringify(datos)); };
    if (!MUSICA_CFG.botonSpotify) return responder(404, { ok: false, error: 'El botón de Spotify está apagado en la PC' });
    abrirSpotify().then((r) => responder(200, { ok: true, ...r }), (e) => { log('Abrir Spotify falló:', e.message); responder(500, { ok: false, error: 'La PC no pudo abrir Spotify' }); });
    return;
  }

  if (req.method === 'POST' && url.pathname === '/api/boton') {
    if (req.headers['x-panel-token'] !== token) { res.writeHead(403); return res.end(); }
    let cuerpo = '';
    req.on('data', (d) => { cuerpo += d; if (cuerpo.length > 1024) req.destroy(); });
    req.on('end', async () => {
      const responder = (codigo, datos) => { res.writeHead(codigo, { 'Content-Type': 'application/json' }); res.end(JSON.stringify(datos)); };
      try {
        const { id } = JSON.parse(cuerpo);
        const b = BOTONES.get(id);
        if (!b) return responder(404, { ok: false, error: 'Botón desconocido' });
        await ejecutar({ id, ...b });
        responder(200, { ok: true });
      } catch (e) {
        if (e.codigo !== 409) log('Error en botón:', e.message);
        responder(e.codigo || 500, { ok: false, error: e.message });
      }
    });
    return;
  }

  res.writeHead(404); res.end();
}
const servidor = http.createServer((req, res) => atender(req, res, null));

// Un puerto propio por equipo para el túnel del cable. Antes todos los `adb reverse` llegaban al
// mismo puerto y el servidor no podía saber de qué equipo era una página de localhost: dependía
// de que la URL trajera ?equipo=<serie>, y una página abierta como http://localhost:8765/ a secas
// (un segundo equipo) mostraba la batería del primer equipo. Ahora el localhost:PUERTO de cada
// equipo se reenvía a un puerto distinto de 127.0.0.1 (lo elige el sistema), con las mismas
// reglas que el principal (Host, token); lo único que agrega es req.equipoCable = su serie.
const puertosCable = new Map(); // serie -> Promise<puerto | null>
function puertoDeCable(serie) {
  if (!puertosCable.has(serie)) {
    puertosCable.set(serie, new Promise((ok) => {
      const s = http.createServer((req, res) => { req.equipoCable = serie; atender(req, res, null); });
      s.on('error', (e) => { log(`No pude abrir el puerto del túnel de ${configEquipo(serie).nombre} (${e.message}); uso el general`); puertosCable.delete(serie); ok(null); });
      s.listen(0, '127.0.0.1', () => ok(s.address().port));
    }));
  }
  return puertosCable.get(serie);
}

setInterval(() => { for (const res of clientes) res.write(': latido\n\n'); }, 15000);

// ---------- Equipos por adb (USB y, como respaldo, adb por Wi-Fi) ----------
// El panel atiende a todos los equipos Android que adb vea: a cada uno le hace `adb reverse`
// (su localhost:PUERTO llega a este servidor, que sigue escuchando solo en 127.0.0.1) y le abre
// Chrome. Todos los comandos llevan `-s <transporte>` para no confundir equipos.
// En config.json, "equipos" (opcional) da un perfil por número de serie:
//   "equipos": { "<serie>": { "nombre": "Tablet", "perfil": "ligero", "internetPorCable": false, "wifi": true } }
//   - perfil: "completo" | "ligero" (sin avatar 3D ni video que se abra solo). Sin perfil, la
//     página decide sola según el equipo (memoria, núcleos, WebGL, versión de Android).
//   - internetPorCable: si se le comparte el internet de la PC con gnirehtet (por defecto, lo
//     que diga "internetPorCable" de arriba).
//   - wifi: usar adb por Wi-Fi como respaldo del cable (ver "Respaldo por Wi-Fi" más abajo).
// adb: la clave "adb" de config.json, el de winget (Google.PlatformTools) o el del PATH.
function buscarAdb() {
  if (config.adb) return config.adb;
  return buscarEnWinget('Google.PlatformTools', (base) => {
    const exe = path.join(base, 'platform-tools', 'adb.exe');
    return fs.existsSync(exe) ? exe : null;
  }) || 'adb';
}
const ADB = buscarAdb();
// Modo de prueba (PANEL_SIN_ADB=1): adb no se ejecuta nunca.
const adb = (args, ms = 8000) => new Promise((ok) => (SIN_ADB ? ok(null)
  : execFile(ADB, args, { windowsHide: true, timeout: ms }, (err, out) => ok(err ? null : out))));

const PERFILES = new Set(['completo', 'ligero']);
const SERIE = /^[A-Za-z0-9._:-]{1,64}$/;
// Valida "equipos" y devuelve el mapa serie -> perfil (al arrancar y al cambiarlo en la ventanita).
function validarEquipos(lista) {
  const mapa = new Map();
  if (lista == null) return mapa;
  if (typeof lista !== 'object' || Array.isArray(lista)) throw new Error('config.json: "equipos" debe ser un objeto { "<serie>": { ... } }');
  for (const [serie, e] of Object.entries(lista)) {
    const mal = (m) => { throw new Error(`config.json, equipo "${serie}": ${m}`); };
    if (!SERIE.test(serie)) mal('la clave debe ser el número de serie que muestra "adb devices"');
    if (!e || typeof e !== 'object' || Array.isArray(e)) mal('debe ser un objeto');
    for (const k of Object.keys(e)) if (!['nombre', 'perfil', 'internetPorCable', 'wifi'].includes(k)) mal(`clave desconocida "${k}" (usa nombre, perfil, internetPorCable, wifi)`);
    if (e.nombre != null && (typeof e.nombre !== 'string' || !e.nombre.trim() || e.nombre.length > 40)) mal('"nombre" debe ser un texto de 1 a 40 caracteres');
    if (e.perfil != null && !PERFILES.has(e.perfil)) mal('"perfil" debe ser "completo" o "ligero"');
    for (const k of ['internetPorCable', 'wifi']) if (e[k] != null && typeof e[k] !== 'boolean') mal(`"${k}" debe ser true o false`);
    mapa.set(serie, e);
  }
  return mapa;
}
const EQUIPOS_CONFIG = validarEquipos(config.equipos);

// ---------- Acceso por la red local (opcional, cerrado por defecto) ----------
// Para un equipo que no puede usar el cable (la tablet, con el puerto USB dañado; `adb reverse`
// no sirve con ella por Wi-Fi). Sin "red" en config.json, o con la lista vacía, no se abre
// nada: el panel sigue solo en 127.0.0.1.
//   "red": { "permitir": [ { "ip": "<IP del equipo>", "equipo": "<serie>" } ], "puerto": 8765 }
//   - permitir: las únicas IP que pueden entrar. "equipo" (opcional) es una serie de "equipos":
//     de ahí salen el nombre y el perfil de la página; además, ese equipo deja de gestionarse
//     por adb (ni túnel, ni abrir Chrome, ni batería, ni Wi-Fi de adb).
//   - puerto: opcional; por defecto el mismo del panel.
// Con la lista puesta se abre otro listener, solo en la IP que tiene esta PC en la misma subred
// que la IP permitida (nunca 0.0.0.0). Ahí se corta cualquier conexión que venga de otra IP y
// todo se atiende en solo lectura (ver RUTAS_RED y EVENTOS_RED): es HTTP sin cifrar y una IP
// se puede suplantar, así que por la red nunca se puede actuar sobre la PC.
let RED = null; // { puerto, permitidos: Map(ip -> { ip, equipo }), series: Set }
if (config.red != null) {
  const mal = (m) => { throw new Error(`config.json, "red": ${m}`); };
  const r = config.red;
  if (!r || typeof r !== 'object' || Array.isArray(r)) mal('debe ser un objeto { "permitir": [ { "ip": "…", "equipo": "<serie>" } ] }');
  for (const k of Object.keys(r)) if (!['permitir', 'puerto'].includes(k)) mal(`clave desconocida "${k}" (usa permitir, puerto)`);
  if (r.puerto != null && !(Number.isInteger(r.puerto) && r.puerto >= 1024 && r.puerto <= 65535)) mal('"puerto" debe ser un número entre 1024 y 65535');
  if (r.permitir != null && (!Array.isArray(r.permitir) || r.permitir.length > 16)) mal('"permitir" debe ser una lista (máximo 16)');
  const permitidos = new Map();
  for (const p of r.permitir || []) {
    if (!p || typeof p !== 'object' || Array.isArray(p)) mal('cada elemento de "permitir" debe ser { "ip": "…", "equipo": "<serie>" }');
    for (const k of Object.keys(p)) if (!['ip', 'equipo'].includes(k)) mal(`clave desconocida "${k}" en "permitir" (usa ip, equipo)`);
    if (typeof p.ip !== 'string' || !net.isIPv4(p.ip) || /^(127|0)\./.test(p.ip)) mal(`"${p.ip}" no es una IPv4 de la red local`);
    if (permitidos.has(p.ip)) mal(`la IP ${p.ip} está repetida`);
    if (p.equipo != null && !EQUIPOS_CONFIG.has(p.equipo)) mal(`el equipo "${p.equipo}" de ${p.ip} no está en "equipos"`);
    permitidos.set(p.ip, { ip: p.ip, equipo: p.equipo || null });
  }
  if (permitidos.size) {
    RED = { puerto: r.puerto || PUERTO, permitidos, series: new Set([...permitidos.values()].map((p) => p.equipo).filter(Boolean)) };
  }
}
// ¿Este transporte de adb (serie por USB o "ip:puerto" por Wi-Fi) es de un equipo que entra por
// la red? Con esos el panel no hace nada por adb.
const SERIES_RED = new Set(RED ? RED.series : []);
const esDeRed = (id) => SERIES_RED.has(id) || (Boolean(RED) && RED.permitidos.has(String(id).replace(/:\d+$/, '')));

const aNumero = (ip) => ip.split('.').reduce((n, p) => n * 256 + Number(p), 0);
// IP de esta PC en cada red donde vive alguna IP permitida (misma subred según la máscara).
function ipsDeEstaPC() {
  const ips = new Map(); // IP de la PC -> Set de las IP permitidas que están en su misma red
  for (const lista of Object.values(os.networkInterfaces())) {
    for (const i of lista || []) {
      if (i.family !== 'IPv4' || i.internal || !net.isIPv4(i.netmask || '')) continue;
      const mascara = aNumero(i.netmask);
      if (!mascara) continue;
      for (const ip of RED.permitidos.keys()) {
        if (ip !== i.address && ((aNumero(ip) & mascara) >>> 0) === ((aNumero(i.address) & mascara) >>> 0)) {
          if (!ips.has(i.address)) ips.set(i.address, new Set());
          ips.get(i.address).add(ip);
        }
      }
    }
  }
  return ips;
}
const ipRemota = (socket) => String(socket.remoteAddress || '').replace(/^::ffff:/, '');
const escuchasRed = new Map(); // IP de la PC -> servidor
let redesPC = new Map();       // IP de la PC -> Set de IP permitidas en esa red (última revisión)
let avisoRed = '';
function avisarRed(texto) { if (texto !== avisoRed) { avisoRed = texto; if (texto) log(texto); } }
function abrirEscuchaRed(ipPC) {
  const hosts = new Set([`${ipPC}:${RED.puerto}`]);
  const s = http.createServer((req, res) => {
    const quien = RED.permitidos.get(ipRemota(req.socket));
    if (!quien) return req.socket.destroy();
    atender(req, res, { ip: quien.ip, equipo: quien.equipo, hosts });
  });
  // Antes que nada: una conexión que no viene de una IP de la lista se corta sin leerle nada.
  s.on('connection', (socket) => { if (!RED.permitidos.has(ipRemota(socket))) socket.destroy(); });
  s.maxConnections = 32;
  s.on('error', (e) => {
    if (escuchasRed.get(ipPC) === s) escuchasRed.delete(ipPC);
    try { s.close(); s.closeAllConnections(); } catch { /* no llegó a abrir */ }
    avisarRed(`Red local: no pude escuchar en ${ipPC}:${RED.puerto} (${e.code || e.message}); lo reintento`);
  });
  s.listen(RED.puerto, ipPC, () => {
    avisoRed = '';
    for (const p of RED.permitidos.values()) {
      const nombre = p.equipo ? configEquipo(p.equipo).nombre : 'El equipo';
      log(`Red local: ${nombre} (${p.ip}) abre el panel en  http://${ipPC}:${RED.puerto}/  (solo lectura)`);
    }
  });
  escuchasRed.set(ipPC, s);
}
// Se repite cada 15 s: la red puede no estar lista al arrancar, o la PC cambiar de IP.
function revisarRed() {
  if (!RED) return;
  const quiero = redesPC = ipsDeEstaPC();
  for (const [ip, s] of escuchasRed) {
    if (quiero.has(ip)) continue;
    escuchasRed.delete(ip);
    s.close(); s.closeAllConnections();
    log(`Red local: esta PC ya no tiene la IP ${ip}; dejo de escuchar ahí`);
  }
  for (const ip of quiero.keys()) if (!escuchasRed.has(ip)) abrirEscuchaRed(ip);
  if (!quiero.size && !escuchasRed.size) avisarRed(`Red local: esta PC no está en la red de ${[...RED.permitidos.keys()].join(', ')}; el panel sigue solo local (lo reviso cada 15 s)`);
}

// ---------- Wi-Fi con emparejamiento (HTTPS en la red de casa; apagado por defecto) ----------
// Para usar el panel sin cable desde la app Android (android/). Solo existe si config.json trae
//   "wifi": { "puerto": 8766 }
// (se enciende y se apaga desde la ventanita de la PC, pestaña Equipos; sin reiniciar).
//   - Un servidor HTTPS en cada IP privada que tenga esta PC (nunca 0.0.0.0), con un certificado
//     autofirmado propio (certificado.js; certificado-wifi.pem, que git ignora). Solo se aceptan
//     conexiones de la misma subred.
//   - Emparejar: en la ventanita, «Emparejar celular por Wi-Fi» muestra un QR con las IP de la
//     PC, el puerto, una clave de un solo uso y la huella SHA-256 del certificado; debajo, un
//     código de 6 dígitos y la IP para escribirlos a mano. Valen 3 minutos, un uso y 5 intentos.
//     La app comprueba la huella ANTES de mandar nada (con el código a mano la muestra y la
//     persona la compara con la de la ventanita) y a cambio de la clave recibe un token de
//     equipo de 256 bits. Aquí se guarda solo su SHA-256 (equipos-emparejados.json).
//   - Cada petición lleva ese token en la cookie panel_equipo. Sin él, por aquí solo existen
//     /favicon.ico (para saber si la vía responde) y POST /api/emparejar; lo demás da 401.
//   - Un equipo emparejado tiene las mismas funciones que por cable, salvo la cámara (solo por
//     cable) y lo que es solo de la PC (RUTAS_SOLO_LOCAL, /pc, /configurar).
//   - «Quitar» en la ventanita lo revoca al instante: se borra y se le cortan las conexiones.
const PUERTO_WIFI = 8766;
function validarWifi(w) {
  if (w == null || w === false) return null;
  const mal = (m) => { throw new Error(`config.json, "wifi": ${m}`); };
  if (typeof w !== 'object' || Array.isArray(w)) mal('debe ser un objeto { "puerto": 8766 } (o quítalo para apagar el Wi-Fi)');
  for (const k of Object.keys(w)) if (k !== 'puerto') mal(`clave desconocida "${k}" (usa puerto)`);
  const puerto = w.puerto == null ? PUERTO_WIFI : w.puerto;
  if (!(Number.isInteger(puerto) && puerto >= 1024 && puerto <= 65535)) mal('"puerto" debe ser un número entre 1024 y 65535');
  if (puerto === PUERTO || (RED && puerto === RED.puerto)) mal(`el puerto ${puerto} ya lo usa el panel; elige otro (p. ej. ${PUERTO_WIFI})`);
  return { puerto };
}
let WIFI = validarWifi(config.wifi); // { puerto } | null
const puertoWifi = WIFI ? WIFI.puerto : PUERTO_WIFI; // al apagarlo y volver a encenderlo desde la ventanita se conserva
if (config.redDirecta != null) log('config.json: "redDirecta" (la zona Wi-Fi de la PC) ya no existe y se ignora; puedes borrarla. Su reemplazo es el Wi-Fi con emparejamiento (ventanita → Equipos).');
const ARCHIVO_CERTIFICADO = path.join(RAIZ, 'certificado-wifi.pem');
let certWifi = null; // { clave, cert, huella (Buffer) }: se crea la primera vez que se enciende el Wi-Fi
function certificadoWifi() {
  if (!certWifi) {
    certWifi = certificado.cargar(ARCHIVO_CERTIFICADO);
    if (certWifi.nuevo) log('Wi-Fi: certificado nuevo creado (certificado-wifi.pem). Los equipos emparejados con otro certificado tienen que emparejarse otra vez.');
  }
  return certWifi;
}
// La huella entera va en el QR; esta forma corta (48 bits) es la que se compara a ojo al
// emparejar escribiendo el código: «A1B2-C3D4-E5F6».
const huellaCorta = () => certificadoWifi().huella.toString('hex').slice(0, 12).toUpperCase().replace(/(.{4})(?=.)/g, '$1-');

// ---- Equipos emparejados ----
const ARCHIVO_EMPAREJADOS = path.join(RAIZ, 'equipos-emparejados.json');
const MAX_EMPAREJADOS = 8, CODIGO_MS = 3 * 60e3, CODIGO_INTENTOS = 5;
let emparejados = []; // { id, nombre, hash (SHA-256 del token, hex), creado, ip, visto, serie }
try {
  const o = JSON.parse(fs.readFileSync(ARCHIVO_EMPAREJADOS, 'utf8'));
  emparejados = (Array.isArray(o.equipos) ? o.equipos : []).filter((e) => e && /^[0-9a-f]{12}$/.test(e.id) && /^[0-9a-f]{64}$/.test(e.hash))
    .slice(0, MAX_EMPAREJADOS)
    .map((e) => ({ id: e.id, nombre: String(e.nombre || 'Equipo').slice(0, 60), hash: e.hash, creado: Number(e.creado) || 0, ip: String(e.ip || ''), visto: Number(e.visto) || 0,
      serie: typeof e.serie === 'string' && SERIE.test(e.serie) ? e.serie : '' }));
} catch (e) { if (e.code !== 'ENOENT') log('equipos-emparejados.json no se pudo leer (se toma como vacío):', e.message); }
let emparejadosSucio = false;
function guardarEmparejados() {
  emparejadosSucio = false;
  const tmp = ARCHIVO_EMPAREJADOS + '.tmp';
  try { fs.writeFileSync(tmp, JSON.stringify({ equipos: emparejados }, null, 2)); fs.renameSync(tmp, ARCHIVO_EMPAREJADOS); }
  catch (e) { log('No se pudo guardar equipos-emparejados.json:', e.message); }
}
// "visto" (último uso) se anota en memoria y se escribe como mucho cada 10 minutos.
setInterval(() => { if (emparejadosSucio) guardarEmparejados(); }, 10 * 60e3);

// El token de equipo no se puede volver a servir (solo se guarda su hash), así que la página
// que va por Wi-Fi usa un token de sesión derivado del equipo, nuevo en cada arranque. Solo vale
// junto con la cookie del equipo (ver atenderWifi): solo, no abre nada.
const SECRETO_SESION = crypto.randomBytes(32);
const tokenSesion = (id) => crypto.createHmac('sha256', SECRETO_SESION).update(id).digest('hex').slice(0, 32);
const socketsEmparejados = new Map(); // id -> Set de sockets abiertos (para cortarlos al revocar)
const wifiAbierto = (id) => (socketsEmparejados.get(id) || { size: 0 }).size > 0;

// ---- Emparejar ----
let codigoEmparejar = null; // { numero (6 dígitos), clave (la del QR), vence, fallos, qr }
const codigoVigente = () => {
  if (codigoEmparejar && Date.now() > codigoEmparejar.vence) codigoEmparejar = null;
  return codigoEmparejar;
};
const ipsWifi = () => [...escuchasWifi].filter(([ip, e]) => e.s.listening && ip !== '127.0.0.1').map(([ip]) => ip);
// Lo que ve la ventanita de la PC (nunca sale por la red ni por el cable de un equipo).
function estadoWifi() {
  const c = WIFI ? codigoVigente() : null;
  return {
    activo: Boolean(WIFI), puerto: WIFI ? WIFI.puerto : PUERTO_WIFI, ips: WIFI ? ipsWifi() : [],
    huella: WIFI ? huellaCorta() : '', max: MAX_EMPAREJADOS,
    codigo: c ? { numero: c.numero, vence: c.vence, fallos: c.fallos, intentos: CODIGO_INTENTOS, qr: c.qr } : null,
    equipos: emparejados.map((e) => ({
      id: e.id, nombre: e.serie ? configEquipo(e.serie).nombre : e.nombre, modelo: e.nombre, serie: e.serie,
      creado: e.creado, ip: e.ip, visto: e.visto, conectado: wifiAbierto(e.id),
    })),
  };
}
function nuevoCodigo() {
  if (!WIFI) throw errorAjuste('El acceso por Wi-Fi está apagado', { codigo: 409 });
  const ips = ipsWifi();
  if (!ips.length) throw errorAjuste('Esta PC no está en una red local (¿sin Wi-Fi ni cable de red?)', { codigo: 409 });
  if (emparejados.length >= MAX_EMPAREJADOS) throw errorAjuste(`Ya hay ${MAX_EMPAREJADOS} equipos emparejados: quita alguno primero`, { codigo: 409 });
  const numero = String(crypto.randomInt(0, 1e6)).padStart(6, '0');
  const clave = crypto.randomBytes(16).toString('base64url');
  // Lo que lee la app al escanear: IP(s) de la PC, puerto, clave de un solo uso y huella del certificado.
  const texto = `panelcelular:1?h=${ips.join(',')}&p=${WIFI.puerto}&c=${clave}&f=${certificadoWifi().huella.toString('base64url')}`;
  const { n, filas } = qr.generar(texto);
  codigoEmparejar = { numero, clave, vence: Date.now() + CODIGO_MS, fallos: 0, qr: { n, filas } };
  log('Wi-Fi: código de emparejamiento creado (vale 3 minutos, un solo uso); está en la ventanita de la PC');
}
// Devuelve { ok: true, id, token, nombre } o { ok: false, codigo (HTTP), error }.
function intentarEmparejar(valor, ip, modelo) {
  const c = codigoVigente();
  if (!c) return { ok: false, codigo: 410, error: 'No hay un código vigente. Pide uno nuevo en la PC (ventanita → Equipos → Emparejar celular por Wi-Fi).' };
  const igual = (a, b) => { const x = Buffer.from(String(a)), y = Buffer.from(b); return x.length === y.length && crypto.timingSafeEqual(x, y); };
  if (!igual(valor, c.numero) && !igual(valor, c.clave)) {
    c.fallos++;
    const quedan = CODIGO_INTENTOS - c.fallos;
    if (quedan <= 0) {
      codigoEmparejar = null;
      log(`Wi-Fi: ${CODIGO_INTENTOS} códigos incorrectos (el último desde ${ip}); el código quedó anulado`);
      return { ok: false, codigo: 403, anulado: true, error: 'Demasiados intentos: el código se anuló. Pide uno nuevo en la PC.' };
    }
    return { ok: false, codigo: 403, error: `Código incorrecto. Queda${quedan === 1 ? '' : 'n'} ${quedan} intento${quedan === 1 ? '' : 's'}.` };
  }
  codigoEmparejar = null; // un solo uso
  if (emparejados.length >= MAX_EMPAREJADOS) return { ok: false, codigo: 409, error: `Ya hay ${MAX_EMPAREJADOS} equipos emparejados. Quita alguno en la PC.` };
  const id = crypto.randomBytes(6).toString('hex');
  const secreto = crypto.randomBytes(32).toString('hex'); // el token del equipo: 256 bits
  // El nombre lo manda el equipo (su modelo): solo letras, números y poco más, y corto.
  const nombre = String(modelo || '').replace(/[^\p{L}\p{N} ._()+-]/gu, '').replace(/\s+/g, ' ').trim().slice(0, 40) || 'Celular';
  emparejados.push({ id, nombre, hash: crypto.createHash('sha256').update(secreto).digest('hex'), creado: Date.now(), ip, visto: Date.now(), serie: '' });
  guardarEmparejados();
  log(`Wi-Fi: ${nombre} (${ip}) quedó emparejado`);
  return { ok: true, id, token: secreto, nombre };
}
// El equipo emparejado que manda esta cookie (o que viene en id/secreto), o null.
function equipoDeSecreto(id, secreto) {
  if (!/^[0-9a-f]{12}$/.test(id || '') || !/^[0-9a-f]{64}$/.test(secreto || '')) return null;
  const e = emparejados.find((x) => x.id === id);
  if (!e) return null;
  const h = crypto.createHash('sha256').update(secreto).digest();
  return crypto.timingSafeEqual(h, Buffer.from(e.hash, 'hex')) ? e : null;
}
function equipoDeCookie(req) {
  const m = /(?:^|;\s*)panel_equipo=([0-9a-f]{12})\.([0-9a-f]{64})(?:;|$)/.exec(req.headers.cookie || '');
  return m ? equipoDeSecreto(m[1], m[2]) : null;
}
function revocarEmparejado(id) {
  const i = emparejados.findIndex((e) => e.id === id);
  if (i < 0) return false;
  const [e] = emparejados.splice(i, 1);
  guardarEmparejados();
  // Lo que tenga abierto (el flujo en vivo, un video…) se corta ya, sin esperar a su siguiente petición.
  for (const s of socketsEmparejados.get(id) || []) s.destroy();
  socketsEmparejados.delete(id);
  log(`Wi-Fi: ${e.nombre} quitado; ya no puede entrar por Wi-Fi`);
  return true;
}
// La app, cuando va por cable, dice cuál es su emparejamiento: así el servidor sabe que ese
// equipo de Wi-Fi es el mismo que adb ve con esta serie (su nombre, su perfil y una sola fila
// en la ventanita). Solo llega por el túnel del cable de un equipo (ver atender).
function vincularEmparejado(id, secreto, serie) {
  const e = equipoDeSecreto(id, secreto);
  if (!e) return false;
  if (e.serie !== serie) {
    for (const otro of emparejados) if (otro.serie === serie) otro.serie = '';
    e.serie = serie;
    guardarEmparejados();
    log(`Wi-Fi: ${e.nombre} es ${configEquipo(serie).nombre} (${serie})`);
  }
  return true;
}

// Toda petición que llega por Wi-Fi pasa por aquí antes que por atender().
function atenderWifi(req, res, hosts) {
  if (!hosts.has(req.headers.host)) { res.writeHead(421); return res.end(); }
  // Otra página abierta en el equipo no puede hablarle al panel: solo su propio origen.
  if (req.headers.origin && req.headers.origin !== `https://${req.headers.host}`) { req.resume(); res.writeHead(403, { Connection: 'close' }); return res.end(); }
  const url = new URL(req.url, 'http://localhost');
  const ip = ipRemota(req.socket);
  // Sin secretos y sin cookie: es lo que pide la app para saber si esta vía responde.
  if (req.method === 'GET' && url.pathname === '/favicon.ico') { res.writeHead(204, { 'Cache-Control': 'no-store' }); return res.end(); }
  const responder = (codigo, datos) => { res.writeHead(codigo, { 'Content-Type': 'application/json', 'Cache-Control': 'no-store', Connection: 'close' }); res.end(JSON.stringify(datos)); };
  if (req.method === 'POST' && url.pathname === '/api/emparejar') {
    // Exigir JSON obliga al navegador a un preflight (que aquí nadie contesta) si otra página intenta este POST.
    if (!/^application\/json\b/i.test(req.headers['content-type'] || '')) { req.resume(); return responder(415, { ok: false, error: 'Petición inválida' }); }
    leerCuerpo(req, 512).then((buf) => {
      let d;
      try { d = JSON.parse(buf.toString()); } catch { return responder(400, { ok: false, error: 'Petición inválida' }); }
      if (!d || typeof d.codigo !== 'string' || !/^(\d{6}|[A-Za-z0-9_-]{22})$/.test(d.codigo)) return responder(400, { ok: false, error: 'El código son 6 dígitos.' });
      const r = intentarEmparejar(d.codigo, ip, typeof d.nombre === 'string' ? d.nombre : '');
      if (r.ok) return responder(200, r);
      responder(r.codigo, { ok: false, error: r.error, anulado: r.anulado === true });
    }, () => responder(413, { ok: false, error: 'Demasiado grande' }));
    return;
  }
  const eq = equipoDeCookie(req);
  if (!eq) { req.resume(); return responder(401, { ok: false, error: 'Este equipo no está emparejado' }); }
  if (Date.now() - eq.visto > 60e3) { eq.visto = Date.now(); eq.ip = ip; emparejadosSucio = true; }
  let abiertos = socketsEmparejados.get(eq.id);
  if (!abiertos) socketsEmparejados.set(eq.id, abiertos = new Set());
  if (!abiertos.has(req.socket)) {
    const s = req.socket;
    abiertos.add(s);
    s.once('close', () => abiertos.delete(s));
  }
  atender(req, res, { wifi: true, ip, equipo: eq.serie || null, nombre: eq.nombre, hosts, token: tokenSesion(eq.id), emparejado: eq });
}

// ---- Escucha: una por cada IP privada de esta PC ----
const escuchasWifi = new Map(); // IP de la PC -> { s (servidor HTTPS), mascara }
let avisoWifi = '';
function avisarWifi(texto) { if (texto !== avisoWifi) { avisoWifi = texto; if (texto) log(texto); } }
const esPrivada = (ip) => /^(10\.|192\.168\.|172\.(1[6-9]|2\d|3[01])\.)/.test(ip);
function redesPrivadasPC() {
  const redes = new Map(); // IP de la PC -> máscara (número)
  for (const lista of Object.values(os.networkInterfaces())) {
    for (const i of lista || []) {
      if (i.family !== 'IPv4' || i.internal || !esPrivada(i.address) || !net.isIPv4(i.netmask || '')) continue;
      const mascara = aNumero(i.netmask);
      if (mascara) redes.set(i.address, mascara);
    }
  }
  return redes;
}
function abrirEscuchaWifi(ipPC, mascara) {
  const hosts = new Set([`${ipPC}:${WIFI.puerto}`]);
  const deLaRed = (socket) => {
    const ip = ipRemota(socket);
    return net.isIPv4(ip) && ((aNumero(ip) & mascara) >>> 0) === ((aNumero(ipPC) & mascara) >>> 0);
  };
  const { clave, cert } = certificadoWifi();
  const s = https.createServer({ key: clave, cert, minVersion: 'TLSv1.2' }, (req, res) => {
    if (!deLaRed(req.socket)) return req.socket.destroy();
    atenderWifi(req, res, hosts);
  });
  // Antes que nada (antes incluso del saludo TLS): una conexión de fuera de esa red se corta.
  s.on('connection', (socket) => { if (!deLaRed(socket)) socket.destroy(); });
  s.on('tlsClientError', () => { /* un saludo que no es TLS, o alguien que no acepta el certificado */ });
  s.maxConnections = 64;
  s.on('error', (e) => {
    if ((escuchasWifi.get(ipPC) || {}).s === s) escuchasWifi.delete(ipPC);
    try { s.close(); s.closeAllConnections(); } catch { /* no llegó a abrir */ }
    avisarWifi(`Wi-Fi: no pude escuchar en ${ipPC}:${WIFI ? WIFI.puerto : ''} (${e.code || e.message}); lo reintento`);
  });
  s.listen(WIFI.puerto, ipPC, () => {
    avisoWifi = '';
    log(`Wi-Fi: escuchando en https://${ipPC}:${WIFI.puerto}/ (solo equipos emparejados; ${emparejados.length} emparejado${emparejados.length === 1 ? '' : 's'})`);
  });
  escuchasWifi.set(ipPC, { s, mascara });
}
function cerrarEscuchaWifi(ipPC) {
  const e = escuchasWifi.get(ipPC);
  if (!e) return;
  escuchasWifi.delete(ipPC);
  e.s.close(); e.s.closeAllConnections();
}
// Se repite cada 15 s (la PC puede cambiar de IP o de red) y al encender o apagar el Wi-Fi.
function revisarWifi() {
  const quiero = WIFI ? redesPrivadasPC() : new Map();
  if (WIFI && WIFI_LOCAL) quiero.set('127.0.0.1', aNumero('255.0.0.0'));
  for (const [ip, e] of [...escuchasWifi]) {
    if (quiero.get(ip) === e.mascara) continue;
    cerrarEscuchaWifi(ip);
    if (WIFI) log(`Wi-Fi: esta PC ya no tiene la IP ${ip}; dejo de escuchar ahí`);
  }
  if (!WIFI) return;
  for (const [ip, mascara] of quiero) if (!escuchasWifi.has(ip)) abrirEscuchaWifi(ip, mascara);
  if (!quiero.size) avisarWifi('Wi-Fi: esta PC no tiene una IP de red local; el acceso por Wi-Fi espera (lo reviso cada 15 s)');
}
// Encender o apagar desde la ventanita (cambiarAjuste). Apagarlo no desempareja a nadie.
function ponerWifi(nuevo) {
  WIFI = nuevo;
  codigoEmparejar = null;
  if (WIFI) certificadoWifi();
  revisarWifi();
}

function configEquipo(serie) {
  const c = EQUIPOS_CONFIG.get(serie) || {};
  return {
    nombre: c.nombre || (EQUIPOS_CONFIG.size ? `Equipo ${serie}` : 'Celular'),
    perfil: c.perfil || null,
    internet: c.internetPorCable ?? Boolean(config.internetPorCable),
    wifi: c.wifi === true,
  };
}
// Lo que la página necesita saber de su equipo. La serie llega en la URL (?equipo=…) y solo se
// acepta si es de un equipo conocido; "?perfil=ligero|completo" fuerza un perfil (para probar).
// A un equipo que entra por la red no se le cree nada de la URL: su perfil es el del "equipo"
// que config.json asocia a su IP.
function equipoDePagina(url, red) {
  if (red) {
    const c = red.equipo ? configEquipo(red.equipo) : null;
    return { serie: red.equipo || '', nombre: c ? c.nombre : red.nombre || '', perfil: (c && c.perfil) || 'auto' };
  }
  const serie = url.searchParams.get('equipo') || '';
  const pedido = url.searchParams.get('perfil');
  const conocido = EQUIPOS_CONFIG.has(serie) || equipos.has(serie);
  const c = conocido ? configEquipo(serie) : null;
  return { serie: conocido ? serie : '', nombre: c ? c.nombre : '', perfil: PERFILES.has(pedido) ? pedido : (c && c.perfil) || 'auto' };
}

// ---- Equipos con las dos vías: red local (solo lectura) y cable (control completo) ----
// Un equipo de "red.permitir" con "equipo" (la tablet) también puede ir por cable: si adb lo ve
// por USB, el panel le mantiene el `adb reverse` (ver revisarEquiposAhora), pero NO le abre
// Chrome ni le cambia la página: la persona decide tocando el indicador de arriba.
//   - Página por red: «Solo lectura» → prueba http://localhost:PUERTO/ (el túnel) y, si
//     responde, se va a http://localhost:PUERTO/?equipo=<serie>.
//   - Página por cable: «Por cable» → vuelve a http://<IP de la PC>:<puerto de red>/; también
//     vuelve sola si pierde al servidor unos segundos (cable flojo).
// Lo que recibe cada página es solo la URL de la otra vía; el token de control sigue saliendo
// únicamente en la página servida por 127.0.0.1 (el túnel del cable), nunca por la red.
function urlRedDe(serie) {
  if (!RED || !RED.series.has(serie)) return null;
  for (const p of RED.permitidos.values()) {
    if (p.equipo !== serie) continue;
    for (const [ipPC, ips] of redesPC) {
      const s = escuchasRed.get(ipPC);
      if (s && s.listening && ips.has(p.ip)) return `http://${ipPC}:${RED.puerto}/`;
    }
  }
  return null;
}
// Por dónde llegó esta página ("wifi", "red" o "cable") y las OTRAS vías que tiene su equipo:
// red de casa (solo lectura) y cable (control). La página las ofrece en el indicador de arriba.
// Entre el cable y el Wi-Fi no cambia la página: lo hace la app (prefiere el cable). Con el
// Wi-Fi encendido, la página por cable también dice por dónde va. Un equipo sin más vías
// (lo normal) recibe { via: null, vias: [] } y no cambia nada.
function viasDePagina(url, red) {
  const actual = red ? (red.wifi ? 'wifi' : 'red') : 'cable';
  const serie = red ? red.equipo || '' : url.searchParams.get('equipo') || '';
  const vias = [];
  if (serie && SERIE.test(serie) && SERIES_RED.has(serie)) {
    const r = urlRedDe(serie);
    if (r && actual !== 'red') vias.push({ id: 'red', url: r, prueba: r + 'favicon.ico', control: false });
    if (actual !== 'cable') vias.push({ id: 'cable', url: `http://localhost:${PUERTO}/?equipo=${serie}`, prueba: `http://localhost:${PUERTO}/favicon.ico`, control: true });
  }
  return { via: red || vias.length || WIFI ? actual : null, vias };
}

// serie -> { serie, cfg, transporte (lo que va en -s: la serie por USB o "ip:5555" por Wi-Fi),
//            porWifi, abierto, bateria, … }. transporte null = desconectado.
const equipos = new Map();
const seriesTcp = new Map(); // "ip:5555" -> serie real (ro.serialno), para no contar dos veces un equipo
let estadoAdb;               // último estado avisado en la consola (para no repetirlo)
const esTcp = (id) => /^\d{1,3}(?:\.\d{1,3}){3}:\d+$/.test(id);
const conectados = () => [...equipos.values()].filter((e) => e.transporte);
const adbEquipo = (eq, args, ms) => adb(['-s', eq.transporte, ...args], ms);

function despertarEquipos() {
  // A un equipo que también entra por la red (deRed) no se le enciende la pantalla por adb.
  for (const eq of conectados()) if (!eq.deRed) adbEquipo(eq, ['shell', 'input', 'keyevent', 'KEYCODE_WAKEUP']);
}

// Batería de cada equipo (nivel, si carga y temperatura), leída por adb cada 30 s.
async function leerBateria(eq) {
  if (!eq.transporte) { eq.bateria = null; return; }
  // Además de dumpsys se lee lo que dice el kernel (/sys/…/battery), que es lo que manda cuando
  // se puede leer: la tablet (Android 5.1, MediaTek) imprime en dumpsys cada dato DOS veces
  // ("level: 26" y "level: 50", "status: 2" y "status: 4") y el bueno es el primero, el que
  // coincide con el kernel. Donde el shell no puede leer /sys queda solo dumpsys.
  // El "; true" es para que un cat sin permiso no haga fallar todo el comando.
  const out = await adbEquipo(eq, ['shell', 'dumpsys battery; echo __SYS__; cat /sys/class/power_supply/battery/capacity /sys/class/power_supply/battery/status 2>/dev/null; true']);
  if (!out || !eq.transporte) return;
  const [dumpsys, sys = ''] = out.split('__SYS__');
  // Siempre la PRIMERA aparición de cada clave (ver arriba).
  const dato = (k) => { const m = new RegExp(`^\\s*${k}:\\s*(.+)$`, 'm').exec(dumpsys); return m ? m[1].trim() : null; };
  const lineasSys = sys.split(/\r?\n/).map((l) => l.trim()).filter(Boolean);
  const nivelSys = /^\d{1,3}$/.test(lineasSys[0] || '') && Number(lineasSys[0]) <= 100 ? Number(lineasSys[0]) : null;
  const estadoSys = { Charging: 2, Discharging: 3, 'Not charging': 4, Full: 5 }[lineasSys[1]] ?? null;
  const estado = estadoSys ?? Number(dato('status')); // 2 = cargando, 5 = llena
  const nivel = nivelSys ?? Number(dato('level'));
  if (!Number.isFinite(nivel)) return; // salida incompleta (cable cortado a media lectura): se conserva la anterior
  eq.bateria = {
    nivel,
    temp: Number(dato('temperature')) / 10,
    cargando: estado === 2,
    llena: estado === 5,
    conectado: dato('USB powered') === 'true' || dato('AC powered') === 'true',
  };
}
setInterval(() => { for (const eq of equipos.values()) leerBateria(eq); }, 30000);
function bateriaPrincipal() {
  const eq = conectados().find((e) => e.bateria && !e.deRed) || conectados().find((e) => e.bateria);
  return eq ? eq.bateria : null;
}
function bateriasEquipos() {
  const todas = {};
  for (const eq of conectados()) if (eq.bateria) todas[eq.serie] = eq.bateria;
  return todas;
}

// Abre el panel en el equipo: en la app «Panel» (android/, paquete net.panelcelular.app) si está
// instalada y, si no, en Chrome como siempre. La URL lleva la serie para que la página sepa su
// perfil. La app se abre por su entrada «AbrirDesdePc», que solo acepta al shell de adb, y
// recibe la misma URL (así sabe el puerto); es un WebView a pantalla completa que carga esa
// página, de modo que perfiles, recargas y túnel funcionan igual que en Chrome. En un equipo
// con un WebView demasiado viejo (la tablet con Android 5.1) la propia app abre Chrome.
const urlPanel = (eq) => `http://localhost:${PUERTO}/` + (SERIE.test(eq.serie) ? `?equipo=${eq.serie}` : '');
const APP_PAQUETE = 'net.panelcelular.app';
async function abrirEnApp(eq) {
  const hay = await adbEquipo(eq, ['shell', 'pm', 'path', APP_PAQUETE]);
  if (!hay || !/^package:/m.test(hay) || !eq.transporte) return false;
  await adbEquipo(eq, ['shell', 'input', 'keyevent', 'KEYCODE_WAKEUP']);
  // La URL va entre comillas simples: `adb shell` la pasa por el intérprete del equipo.
  const out = await adbEquipo(eq, ['shell', 'am', 'start', '-n', `${APP_PAQUETE}/.AbrirDesdePc`,
    '-a', 'android.intent.action.VIEW', '-d', `'${urlPanel(eq)}'`]);
  const bien = out !== null && !/Error|Exception/i.test(out);
  if (bien !== eq.conApp) log(bien ? `${eq.cfg.nombre}: panel abierto en la app` : `${eq.cfg.nombre}: no pude abrir la app; uso Chrome`);
  eq.conApp = bien;
  return bien;
}
async function abrirPanel(eq) {
  const ahora = Date.now();
  if (eq.sinChrome && ahora < (eq.proximoAbrir || 0)) return;
  if (await abrirEnApp(eq)) { eq.abierto = true; eq.sinChrome = false; return; }
  if (eq.sinChrome) {
    // Ya falló una vez: sin encender la pantalla, espera a que Chrome (o la app) esté instalado.
    eq.proximoAbrir = ahora + 15000;
    const hay = await adbEquipo(eq, ['shell', 'pm', 'path', 'com.android.chrome']);
    if (!hay || !/^package:/m.test(hay)) return;
  }
  if (!eq.transporte) return;
  await adbEquipo(eq, ['shell', 'input', 'keyevent', 'KEYCODE_WAKEUP']);
  // La URL va entre comillas simples: `adb shell` la pasa por el intérprete del equipo.
  const out = await adbEquipo(eq, ['shell', 'am', 'start', '-a', 'android.intent.action.VIEW',
    '-d', `'${urlPanel(eq)}'`, '-p', 'com.android.chrome',
    // Con el mismo application_id, Chrome reutiliza la pestaña en vez de abrir otra.
    '--es', 'com.android.browser.application_id', 'panel-celular']);
  if (out !== null && !/Error|Exception/i.test(out)) {
    eq.abierto = true;
    if (eq.sinChrome) log(`${eq.cfg.nombre}: Chrome ya está; panel abierto`);
    eq.sinChrome = false;
  } else if (!eq.sinChrome) {
    eq.sinChrome = true;
    eq.proximoAbrir = ahora + 15000;
    log(`${eq.cfg.nombre}: no pude abrir Chrome (¿está instalado?); lo vuelvo a intentar cuando aparezca`);
  }
}

// ---- Respaldo por Wi-Fi (equipos con "wifi": true) ----
// Con el cable puesto, el panel pasa adbd a modo red (`adb tcpip 5555`), lee la IP de wlan0 y
// hace `adb connect <ip>:5555`. Si después el cable falla, el mismo equipo sigue a la vista
// por Wi-Fi y `adb reverse` funciona igual sobre esa conexión: el panel NO se abre a la red,
// lo que viaja por Wi-Fi es adb (con las llaves que el equipo ya autorizó para esta PC).
// La última IP se guarda en equipos-wifi.json para reconectar al arrancar. El modo red se
// pierde cuando el equipo se reinicia: hace falta un instante de cable para volver a activarlo.
const PUERTO_ADB_WIFI = 5555;
const ARCHIVO_WIFI = path.join(RAIZ, 'equipos-wifi.json');
let wifiGuardado = {}; // serie -> { ip, visto }
try {
  const g = JSON.parse(fs.readFileSync(ARCHIVO_WIFI, 'utf8'));
  for (const [serie, v] of Object.entries(g || {})) if (SERIE.test(serie) && v && net.isIPv4(v.ip)) wifiGuardado[serie] = { ip: v.ip, visto: Number(v.visto) || 0 };
} catch { /* aún no hay ninguna IP guardada */ }
function guardarIpWifi(serie, ip) {
  if (wifiGuardado[serie] && wifiGuardado[serie].ip === ip) return;
  wifiGuardado[serie] = { ip, visto: Date.now() };
  try { fs.writeFileSync(ARCHIVO_WIFI, JSON.stringify(wifiGuardado, null, 2) + '\n'); } catch (e) { log('No pude guardar equipos-wifi.json:', e.message); }
}
async function ipWlan(transporte) {
  const out = await adb(['-s', transporte, 'shell', 'ip', '-f', 'inet', 'addr', 'show', 'wlan0']);
  const m = out && /inet (\d{1,3}(?:\.\d{1,3}){3})\//.exec(out);
  return m && net.isIPv4(m[1]) ? m[1] : null;
}
const intentosWifi = new Map(); // serie -> { ocupado, proximo, avisado }
async function conectarWifi(serie, ip) {
  let st = intentosWifi.get(serie);
  if (!st) intentosWifi.set(serie, st = { ocupado: false, proximo: 0, avisado: false });
  if (st.ocupado || Date.now() < st.proximo) return;
  st.ocupado = true;
  try {
    const id = `${ip}:${PUERTO_ADB_WIFI}`;
    const out = await adb(['connect', id], 10000);
    if (!out || !/connected to/i.test(out)) {
      st.proximo = Date.now() + 15000;
      if (!st.avisado && !(equipos.get(serie) || {}).transporte) {
        st.avisado = true;
        log(`${configEquipo(serie).nombre}: no contesta por Wi-Fi en ${id}; sigo intentando (si se reinició, conéctalo un instante por USB)`);
      }
      return;
    }
    // Que sea el mismo equipo: la IP pudo cambiar de dueño en la red.
    const real = ((await adb(['-s', id, 'shell', 'getprop', 'ro.serialno'])) || '').trim();
    if (real !== serie) {
      await adb(['disconnect', id]);
      st.proximo = Date.now() + 60000;
      if (real) log(`En ${id} contesta otro equipo (${real}), no ${configEquipo(serie).nombre}: lo desconecto`);
      return;
    }
    seriesTcp.set(id, serie);
    st.avisado = false;
  } finally { st.ocupado = false; }
}
// Para un equipo que está a la vista: deja listo el respaldo (modo red activo, IP guardada y
// conexión por Wi-Fi abierta además de la del cable).
async function respaldoWifi(eq, vias) {
  if (eq.wifiOcupado) return;
  eq.wifiOcupado = true;
  try {
    const ahora = Date.now();
    const via = vias.usb || vias.tcp;
    if (ahora - (eq.ipLeida || 0) > 30000) {
      eq.ipLeida = ahora;
      const ip = await ipWlan(via);
      if (ip) guardarIpWifi(eq.serie, ip);
      else if (!eq.sinWifiAvisado) { eq.sinWifiAvisado = true; log(`${eq.cfg.nombre}: no tiene IP en wlan0 (¿Wi-Fi apagado?); sin respaldo por Wi-Fi`); }
      if (ip) eq.sinWifiAvisado = false;
    }
    if (vias.tcp || !vias.usb) return; // ya está conectado por Wi-Fi
    const guardada = wifiGuardado[eq.serie];
    if (!guardada) return;
    const puerto = ((await adb(['-s', vias.usb, 'shell', 'getprop', 'service.adb.tcp.port'])) || '').trim();
    if (puerto !== String(PUERTO_ADB_WIFI)) {
      if (ahora - (eq.tcpipPedido || 0) < 60000) return;
      eq.tcpipPedido = ahora;
      eq.gracia = ahora + 20000; // adbd se reinicia: unos segundos sin verse no es una desconexión
      log(`${eq.cfg.nombre}: activando adb por Wi-Fi (tcpip ${PUERTO_ADB_WIFI}) en ${guardada.ip}`);
      await adb(['-s', vias.usb, 'tcpip', String(PUERTO_ADB_WIFI)]);
      return; // se conecta en la siguiente revisión, cuando adbd ya reinició
    }
    await conectarWifi(eq.serie, guardada.ip);
  } finally { eq.wifiOcupado = false; }
}

let revisando = false;
async function revisarEquipos() {
  if (revisando) return; // una revisión lenta (adb atorado) no se encima con la siguiente
  revisando = true;
  try { await revisarEquiposAhora(); } catch (e) { log('Error al revisar los equipos:', e.message); } finally { revisando = false; }
}
async function revisarEquiposAhora() {
  const lista = await adb(['devices']);
  if (lista === null) {
    if (estadoAdb !== 'sin-adb') log('No encuentro adb: ejecuta instalar.cmd (o: winget install Google.PlatformTools --source winget)');
    estadoAdb = 'sin-adb';
    for (const eq of equipos.values()) { eq.transporte = null; eq.abierto = false; eq.bateria = null; }
    return;
  }
  // 1) Qué transportes hay y de qué equipo es cada uno. Un equipo puede verse dos veces (por
  //    USB con su serie y por Wi-Fi como ip:5555): se juntan por su serie real (ro.serialno).
  const vivos = new Map(); // serie -> { usb, tcp }
  const ids = new Set();
  const tcpDeRed = []; // conexiones de adb por TCP a equipos que entran por la red
  let sinPermiso = false;
  for (const linea of lista.split(/\r?\n/).slice(1)) {
    const m = /^(\S+)\t(\w+)/.exec(linea);
    if (!m) continue;
    const [, id, estado] = m;
    if (esDeRed(id)) {
      // Entra por la red local. Por adb solo se le atiende el cable (USB) y solo si config.json
      // dice qué equipo es; nunca por TCP (con esta tablet el reverse por TCP no funciona).
      if (esTcp(id)) { tcpDeRed.push({ id, serie: (RED.permitidos.get(id.replace(/:\d+$/, '')) || {}).equipo }); continue; }
      if (!SERIES_RED.has(id)) continue;
    }
    if (estado === 'unauthorized') sinPermiso = true;
    if (estado !== 'device') {
      // Una conexión Wi-Fi muerta se queda como "offline": se suelta para poder reconectar.
      if (esTcp(id) && estado === 'offline') { seriesTcp.delete(id); adb(['disconnect', id]); }
      continue;
    }
    let serie = id;
    if (esTcp(id)) {
      serie = seriesTcp.get(id);
      if (!serie) {
        serie = ((await adb(['-s', id, 'shell', 'getprop', 'ro.serialno'])) || '').trim();
        if (!SERIE.test(serie)) continue;
        seriesTcp.set(id, serie);
      }
      // Lo mismo si la IP no estaba en la lista pero la serie es de un equipo de red (p. ej. la
      // tablet con otra IP, tras un "adb connect" hecho a mano): no se gestiona.
      if (SERIES_RED.has(serie)) { ids.add(id); tcpDeRed.push({ id, serie }); continue; }
    }
    ids.add(id);
    const v = vivos.get(serie) || {};
    v[esTcp(id) ? 'tcp' : 'usb'] = id;
    vivos.set(serie, v);
  }
  for (const id of [...seriesTcp.keys()]) if (!ids.has(id)) seriesTcp.delete(id);
  // Un equipo de red visto a la vez por USB y por TCP: se suelta el TCP, porque con las dos
  // conexiones su `adb reverse` falla ("more than one device").
  for (const { id, serie } of tcpDeRed) {
    if (!serie || !(vivos.get(serie) || {}).usb) continue;
    log(`${configEquipo(serie).nombre}: está por USB; cierro su conexión de adb por TCP (${id}) para que funcione el túnel`);
    await adb(['disconnect', id]);
  }

  // 2) Túnel, internet y Chrome en cada equipo.
  for (const [serie, vias] of vivos) {
    let eq = equipos.get(serie);
    if (!eq) equipos.set(serie, eq = { serie, cfg: configEquipo(serie), transporte: null, porWifi: false, abierto: false, bateria: null, deRed: esDeRed(serie) });
    // Se sigue por donde ya iba mientras siga vivo; si no, primero el cable y luego el Wi-Fi.
    const candidatos = [...new Set([eq.transporte, vias.usb, vias.tcp].filter((t) => t && (t === vias.usb || t === vias.tcp)))];
    let elegido = null;
    // El localhost:PUERTO del equipo llega a SU puerto de esta PC (así se sabe de quién es cada página).
    const destino = (SERIE.test(serie) && await puertoDeCable(serie)) || PUERTO;
    for (const t of candidatos) {
      // Se repite en cada revisión: si adb se reinicia, el túnel vuelve solo.
      if (await adb(['-s', t, 'reverse', `tcp:${PUERTO}`, `tcp:${destino}`]) !== null) { elegido = t; break; }
    }
    if (!elegido) continue;
    const nuevo = !eq.transporte, cambio = eq.transporte !== elegido;
    eq.transporte = elegido;
    eq.porWifi = elegido === vias.tcp;
    eq.ausente = 0;
    const via = eq.porWifi ? `Wi-Fi (${elegido})` : 'USB';
    if (nuevo) {
      // El cable de un equipo de red suele ser el que falla (por eso tiene red): para no llenar
      // la ventana con cada corte, su conexión se anuncia como mucho una vez cada 5 minutos.
      if (!eq.deRed) log(`${eq.cfg.nombre} conectado por ${via}; túnel listo`);
      else if (Date.now() - (eq.anunciado || 0) > 5 * 60000) {
        eq.anunciado = Date.now();
        log(`${eq.cfg.nombre} conectado por USB; túnel listo (sigue por la red hasta que elijan «Cable» en el indicador de su pantalla; si el cable se corta y vuelve, no lo repito en 5 min)`);
      }
      leerBateria(eq);
      eq.internetListo = false; eq.vpnRevisada = false;
    } else if (cambio) {
      log(`${eq.cfg.nombre}: ahora por ${via}`);
      eq.internetListo = false;
    }
    // Equipo que también entra por la red: solo el túnel (y la batería). Ni gnirehtet, ni abrir
    // Chrome, ni adb por Wi-Fi: el cambio a «Por cable» lo hace la persona en su pantalla.
    if (eq.deRed) continue;
    // Se reintenta en cada revisión hasta que salga bien (un cable que parpadea puede cortar el primer intento).
    if (eq.cfg.internet) { if (!eq.internetListo) internetEquipo(eq); } else if (!eq.vpnRevisada) pararInternet(eq);
    if (eq.cfg.internet && relay) adb(['-s', elegido, 'reverse', 'localabstract:gnirehtet', `tcp:${PUERTO_RELAY}`]);
    if (!eq.abierto && config.abrirAlConectar !== false) await abrirPanel(eq);
    if (eq.cfg.wifi) respaldoWifi(eq, vias);
  }

  // 3) Los que ya no están.
  const ahora = Date.now();
  for (const eq of equipos.values()) {
    if (!eq.transporte || vivos.has(eq.serie)) continue;
    if (ahora < (eq.gracia || 0)) continue; // adbd reiniciándose por el cambio a modo red
    // Se espera una revisión más (dos con respaldo por Wi-Fi) antes de darlo por desconectado,
    // para que un parpadeo del cable no vuelva a abrir (y recargar) el panel.
    if ((eq.ausente = (eq.ausente || 0) + 1) < (eq.cfg.wifi ? 3 : 2)) continue;
    if (!eq.deRed) log(`${eq.cfg.nombre} desconectado`);
    eq.transporte = null; eq.porWifi = false; eq.abierto = false; eq.bateria = null; eq.ausente = 0;
  }
  // 4) Equipos con respaldo por Wi-Fi que no se ven: se intenta su última IP conocida.
  for (const [serie, c] of EQUIPOS_CONFIG) {
    if (c.wifi === true && !esDeRed(serie) && !vivos.has(serie) && wifiGuardado[serie]) conectarWifi(serie, wifiGuardado[serie].ip);
  }

  // Un equipo de red que va y viene por su cable no cuenta aquí (repetiría "Esperando…" en cada corte).
  const estado = [...vivos.keys()].some((s) => !esDeRed(s)) ? 'ok' : sinPermiso ? 'sin-permiso' : 'esperando';
  if (estado !== estadoAdb && estado !== 'ok') {
    log(estado === 'sin-permiso' ? 'Un equipo pide permiso: acepta "Permitir depuración USB" en su pantalla' : 'Esperando un equipo por USB…');
  }
  estadoAdb = estado;
}

// ---------- Internet por cable (gnirehtet: comparte el internet de la PC por USB) ----------
// Para un celular sin Wi-Fi ni datos: gnirehtet crea una "VPN" local que sale por la PC. Aquí
// corre solo el servidor de relevo ("relay"); el cliente se arranca equipo por equipo
// (`gnirehtet start <serie>`) y solo en los que lo necesitan: un equipo con su propio Wi-Fi
// lleva "internetPorCable": false en su perfil y no se le toca la red.
const GNIREHTET = path.join(RAIZ, 'gnirehtet', 'gnirehtet.exe');
const PUERTO_RELAY = 31416;
const PAQUETE_GNIREHTET = 'com.genymobile.gnirehtet';
const ENV_GNIREHTET = { ...process.env, ADB: ADB === 'adb' ? 'adb' : ADB };
const gnirehtet = (args) => new Promise((ok) =>
  execFile(GNIREHTET, args, { cwd: path.dirname(GNIREHTET), windowsHide: true, timeout: 60000, env: ENV_GNIREHTET },
    (err, out, errTxt) => ok({ ok: !err, texto: `${out || ''}${errTxt || ''}` })));
let relay = null;
const hayInternetPorCable = () => fs.existsSync(GNIREHTET)
  && (Boolean(config.internetPorCable) || [...EQUIPOS_CONFIG.values()].some((e) => e.internetPorCable === true));
function iniciarGnirehtet() {
  if (!hayInternetPorCable()) return;
  // Si quedó uno de una ejecución anterior, ocupa el puerto: se cierra primero.
  execFile('taskkill', ['/IM', 'gnirehtet.exe', '/F'], { windowsHide: true }, () => {
    const p = spawn(GNIREHTET, ['relay'], { cwd: path.dirname(GNIREHTET), windowsHide: true, env: ENV_GNIREHTET });
    relay = p;
    let buf = '';
    const leer = (d) => {
      buf += d;
      let i;
      while ((i = buf.indexOf('\n')) >= 0) {
        const l = buf.slice(0, i).trim(); buf = buf.slice(i + 1);
        // Los WARN de gnirehtet son normales (paquetes descartados); solo se muestran errores.
        if (/ERROR/.test(l)) log('[internet]', l.replace(/^\S+ \S+ /, ''));
        else if (/Relay server started/i.test(l)) log('[internet]', l.replace(/^\S+ \S+ \w+ /, ''));
      }
    };
    p.stdout.setEncoding('utf8'); p.stderr.setEncoding('utf8');
    p.stdout.on('data', leer); p.stderr.on('data', leer);
    p.on('exit', (c) => { if (relay === p) relay = null; log('[internet] gnirehtet terminó', c, '— reiniciando'); setTimeout(iniciarGnirehtet, 5000); });
    const cerrar = () => { try { p.kill(); } catch {} };
    process.once('exit', cerrar);
    log('Internet por cable activado (gnirehtet)');
    // Los equipos que ya estaban conectados vuelven a arrancar su cliente contra el relevo nuevo.
    for (const eq of conectados()) eq.internetListo = false;
  });
}
// Arranca el cliente de gnirehtet en un equipo (lo instala si falta) y deja listo su túnel.
async function internetEquipo(eq) {
  if (!relay || !eq.transporte || eq.internetOcupado || Date.now() < (eq.proximoInternet || 0)) return;
  eq.internetOcupado = true;
  try {
    const r = await gnirehtet(['start', eq.transporte]);
    if (r.ok) { eq.internetListo = true; eq.internetFallo = false; log(`[internet] ${eq.cfg.nombre}: internet por cable listo`); }
    else {
      eq.proximoInternet = Date.now() + 15000;
      if (!eq.internetFallo) log(`[internet] ${eq.cfg.nombre}: no pude arrancar gnirehtet (lo reintento):`, (r.texto.trim().split('\n').pop() || '').replace(/^\S+ \S+ /, ''));
      eq.internetFallo = true;
    }
  } finally { eq.internetOcupado = false; }
}
// Un equipo que NO usa el internet de la PC pero tiene el cliente (p. ej. de antes de tener su
// perfil): se le detiene la VPN para que vuelva a salir por su propio Wi-Fi. No se desinstala nada.
async function pararInternet(eq) {
  if (!fs.existsSync(GNIREHTET) || !eq.transporte || eq.internetOcupado) return;
  eq.internetOcupado = true;
  try {
    const hay = await adbEquipo(eq, ['shell', 'pm', 'list', 'packages', PAQUETE_GNIREHTET]);
    const enlaces = hay === null ? null : await adbEquipo(eq, ['shell', 'ip', 'link', 'show']); // ¿hay una VPN activa?
    if (enlaces === null || !eq.transporte) return; // adb no contestó: se reintenta en la siguiente revisión
    eq.vpnRevisada = true;
    if (!hay.includes(PAQUETE_GNIREHTET) || !/\btun0:/.test(enlaces)) return;
    const r = await gnirehtet(['stop', eq.transporte]);
    if (!r.ok) { eq.vpnRevisada = false; return; }
    log(`[internet] ${eq.cfg.nombre}: usa su propia red; VPN de gnirehtet detenida`);
  } finally { eq.internetOcupado = false; }
}
// ---------- Configuración en caliente (la ventanita de la PC; rutas en pc.js) ----------
// Lo que se puede cambiar desde http://localhost:<puerto>/pc: botones, nombre y perfil de los
// equipos, clima, disco, descanso, abrir al conectar, letras, Discord y, con Claude Code
// encendido, los permisos y las carpetas ignoradas. Cada cambio se valida con las mismas reglas
// que al arrancar, se escribe en config.json tocando solo su clave (pc.js, guardarClaves) y se
// aplica ya, sin reiniciar. El Wi-Fi con emparejamiento también se enciende aquí. Puerto, red e internetPorCable NO se cambian aquí:
// se editan a mano en config.json y piden reiniciar. Nada de esto existe para el celular.
const errorAjuste = (mensaje, extra) => Object.assign(new Error(mensaje), { codigo: 400 }, extra);
function guardarConfig(cambios) {
  ventanaPC.guardarClaves(ARCHIVO_CONFIG, cambios);
  for (const [k, v] of Object.entries(cambios)) { if (v === undefined) delete config[k]; else config[k] = v; }
}
const avisarConfig = () => { for (const c of clientes) enviar(c, 'config', eventoConfig(c.red)); };
const DESCANSOS = [1, 3, 5, 10, 0]; // minutos; 0 = nunca

// Unidades de disco de la PC (para elegir cuál se muestra en Sistema). Se buscan en segundo
// plano, como mucho cada 30 s: una unidad de red caída puede tardar en contestar.
const unidades = { t: 0, lista: [], buscando: false };
function unidadesPC() {
  if (!unidades.buscando && Date.now() - unidades.t > 30000) {
    unidades.buscando = true;
    const letras = Array.from({ length: 24 }, (_, i) => String.fromCharCode(67 + i) + ':\\');
    Promise.all(letras.map((u) => fs.promises.statfs(u).then((s) => (s.blocks > 0 ? u : null), () => null)))
      .then((r) => { unidades.lista = r.filter(Boolean); unidades.t = Date.now(); unidades.buscando = false; });
  }
  const actual = config.disco || 'C:\\';
  return unidades.lista.includes(actual) ? unidades.lista : [actual, ...unidades.lista];
}

function ajustesParaPC() {
  const clima = config.clima && typeof config.clima === 'object' ? config.clima : {};
  return {
    botones: Array.isArray(config.botones) ? config.botones : [],
    // El icono que le toca a cada botón que no dice ninguno (mismo orden que "botones").
    iconosAuto: (Array.isArray(config.botones) ? config.botones : []).map((b) => iconos.iconoAutomatico(b)),
    teclas: Object.keys(VK), acciones: ACCIONES_SISTEMA, maxPasos: MAX_PASOS, maxEspera: MAX_ESPERA,
    equipos: [...new Set([...EQUIPOS_CONFIG.keys(), ...equipos.keys()])].map((serie) => {
      const c = EQUIPOS_CONFIG.get(serie) || {}, eq = equipos.get(serie);
      return {
        serie, nombre: c.nombre || '', muestra: configEquipo(serie).nombre, perfil: c.perfil || '', guardado: EQUIPOS_CONFIG.has(serie),
        conectado: Boolean(eq && eq.transporte) || [...clientes].some((x) => x.equipo === serie), enRed: SERIES_RED.has(serie),
      };
    }),
    clima: { ciudad: typeof clima.ciudad === 'string' ? clima.ciudad : '', lat: typeof clima.lat === 'number' ? clima.lat : null, lon: typeof clima.lon === 'number' ? clima.lon : null },
    disco: config.disco || 'C:\\', unidades: unidadesPC(),
    descansoMinutos: config.descansoMinutos ?? 3, descansos: DESCANSOS,
    abrirAlConectar: config.abrirAlConectar !== false,
    letras: Boolean(config.letras),
    botonSpotify: MUSICA_CFG.botonSpotify,
    discord: { clientId: DISCORD_CFG ? DISCORD_CFG.clientId : '', haySecreto: fs.existsSync(path.join(RAIZ, 'discord-secreto.json')) },
    // null = Claude Code apagado en esta PC: la ventanita no muestra esa sección.
    claude: CLAUDE ? {
      permisosDesdeCelular: Boolean(config.permisosDesdeCelular), permisosSegundos: config.permisosSegundos || 45,
      ignorarCarpetas: Array.isArray(config.ignorarCarpetas) ? config.ignorarCarpetas : [],
    } : null,
  };
}

async function cambiarAjuste(clave, valor) {
  const esObjeto = (x) => x !== null && typeof x === 'object' && !Array.isArray(x);
  const booleano = () => { if (typeof valor !== 'boolean') throw errorAjuste('Se esperaba sí o no'); return valor; };
  const primerError = (errores) => { const campo = Object.keys(errores)[0]; throw errorAjuste(errores[campo], { campo, errores }); };
  switch (clave) {
    case 'botones': {
      if (!Array.isArray(valor)) throw errorAjuste('Petición inválida');
      let mapa;
      try { mapa = mapaDeBotones(valor); } catch (e) { throw errorAjuste(e.message, { campo: e.campo, indice: e.indice, paso: e.paso }); }
      guardarConfig({ botones: valor });
      BOTONES.clear();
      for (const [id, b] of mapa) BOTONES.set(id, b);
      botonesPublicos = aPublicos(valor);
      GRUPOS_BOTONES.clear();
      for (const b of valor) if (typeof b.grupo === 'string' && b.grupo) GRUPOS_BOTONES.add(b.grupo);
      // Un widget de botones cuyo grupo ya no existe vuelve a «todos» (igual que al leer
      // preferencias.json); queda en memoria y se guarda cuando el celular cambie algo.
      let cambio = false;
      const arreglar = (lista) => lista.map((w) => (w.tipo === 'botones' && w.grupo && !GRUPOS_BOTONES.has(w.grupo) ? (cambio = true, { ...w, grupo: '' }) : w));
      const e1 = arreglar(preferencias.escritorio), e2 = arreglar(preferencias.escritorio2);
      if (cambio) { preferencias = { ...preferencias, escritorio: e1, escritorio2: e2 }; for (const c of clientes) enviar(c, 'preferencias', preferencias); }
      avisarConfig();
      log(`Ventanita: botones guardados (${valor.length})`);
      return;
    }
    case 'equipo': {
      if (!esObjeto(valor) || typeof valor.serie !== 'string' || !SERIE.test(valor.serie)) throw errorAjuste('Equipo inválido');
      const serie = valor.serie, todos = { ...(esObjeto(config.equipos) ? config.equipos : {}) };
      if (valor.olvidar === true) {
        if (SERIES_RED.has(serie)) throw errorAjuste('Ese equipo se usa en "red" de config.json: quítalo de ahí primero', { codigo: 409 });
        delete todos[serie];
      } else {
        const nombre = typeof valor.nombre === 'string' ? valor.nombre.trim() : '', perfil = valor.perfil == null ? '' : valor.perfil;
        if (nombre.length > 40) throw errorAjuste('El nombre admite hasta 40 caracteres', { campo: 'nombre' });
        if (perfil !== '' && !PERFILES.has(perfil)) throw errorAjuste('El perfil es completo, ligero o automático', { campo: 'perfil' });
        const e = { ...(esObjeto(todos[serie]) ? todos[serie] : {}) };
        if (nombre) e.nombre = nombre; else delete e.nombre;
        if (perfil) e.perfil = perfil; else delete e.perfil;
        todos[serie] = e;
      }
      let mapa;
      try { mapa = validarEquipos(todos); } catch (e) { throw errorAjuste(e.message); }
      guardarConfig({ equipos: Object.keys(todos).length ? todos : undefined });
      EQUIPOS_CONFIG.clear();
      for (const [s, e] of mapa) EQUIPOS_CONFIG.set(s, e);
      for (const eq of equipos.values()) eq.cfg = configEquipo(eq.serie);
      const eq = equipos.get(serie);
      if (valor.olvidar === true && eq && !eq.transporte) equipos.delete(serie);
      // La página de ese equipo lee su nombre y su perfil al cargar: se le pide que recargue.
      for (const c of clientes) if (c.equipo === serie) enviar(c, 'recargar', {});
      log(`Ventanita: equipo ${serie} ${valor.olvidar === true ? 'olvidado' : `→ ${configEquipo(serie).nombre}, perfil ${configEquipo(serie).perfil || 'automático'}`}`);
      return;
    }
    case 'clima': {
      const errores = {}, avisos = [];
      const previo = configurar.validarClima(esObjeto(valor) ? valor : {}, errores);
      if (Object.keys(errores).length) primerError(errores);
      const r = await configurar.resolverClima(previo, errores, avisos);
      if (Object.keys(errores).length) primerError(errores);
      guardarConfig({ clima: r.clima || undefined });
      ubicacion = null;
      if (r.clima) actualizarClima(); else difundir('clima', null);
      log(`Ventanita: clima → ${r.lugar || 'sin ciudad'}`);
      return { lugar: r.lugar, aviso: avisos[0] };
    }
    case 'disco': {
      if (typeof valor !== 'string' || !/^[A-Za-z]:\\$/.test(valor) || !unidadesPC().includes(valor)) throw errorAjuste('Esa unidad no existe en esta PC');
      guardarConfig({ disco: valor });
      difundir('sistema', leerSistema());
      log(`Ventanita: disco mostrado → ${valor}`);
      return;
    }
    case 'wifi': {
      // Encender abre el servidor HTTPS en la red de casa; apagar lo cierra (y corta a quien esté).
      const nuevo = booleano() ? { puerto: puertoWifi } : null;
      let validado;
      try { validado = validarWifi(nuevo); if (validado) certificadoWifi(); } catch (e) { throw errorAjuste(e.message); }
      guardarConfig({ wifi: nuevo || undefined });
      ponerWifi(validado);
      // Las páginas por cable muestran (o dejan de mostrar) por dónde van: que se recarguen.
      for (const c of clientes) if (!c.red && !c.wifi) enviar(c, 'recargar', {});
      log(`Ventanita: acceso por Wi-Fi → ${valor ? `encendido (puerto ${validado.puerto})` : 'apagado'}`);
      return;
    }
    case 'descansoMinutos':
      if (!DESCANSOS.includes(valor)) throw errorAjuste('El descanso es de 1, 3, 5 o 10 minutos, o nunca');
      guardarConfig({ descansoMinutos: valor });
      avisarConfig();
      log(`Ventanita: modo descanso → ${valor ? valor + ' min' : 'nunca'}`);
      return;
    case 'abrirAlConectar':
      guardarConfig({ abrirAlConectar: booleano() });
      log(`Ventanita: abrir el panel al conectar → ${valor ? 'sí' : 'no'}`);
      return;
    case 'letras':
      guardarConfig({ letras: booleano() });
      if (!valor) actualizarLetra(null); // quita la letra que hubiera; al encender, vuelve con el siguiente sondeo de la música
      log(`Ventanita: letras de canciones → ${valor ? 'sí' : 'no'}`);
      return;
    case 'botonSpotify': {
      const nueva = { ...(esObjeto(config.musica) ? config.musica : {}), botonSpotify: booleano() };
      guardarConfig({ musica: nueva });
      MUSICA_CFG = validarMusica(nueva);
      avisarConfig();
      log(`Ventanita: botón «Abrir Spotify» → ${valor ? 'sí' : 'no'}`);
      return;
    }
    case 'discord': {
      // El Client Secret solo se escribe en discord-secreto.json: no se devuelve ni se anota.
      const errores = {};
      const v = configurar.validarDiscord(esObjeto(valor) ? valor : {}, fs.existsSync(path.join(RAIZ, 'discord-secreto.json')), errores);
      if (Object.keys(errores).length) primerError(errores);
      const antes = (esObjeto(config.discord) && config.discord.clientId) || '';
      const nueva = v.conDiscord ? { clientId: v.clientId, redirectUri: (esObjeto(config.discord) && config.discord.redirectUri) || 'http://localhost' } : undefined;
      let cfg;
      try { cfg = discordRPC.validarConfig(nueva); } catch (e) { throw errorAjuste(e.message, { campo: 'clientId' }); }
      try { configurar.escribirDiscord(RAIZ, v, antes); } catch (e) { throw errorAjuste(`No pude guardar el Client Secret (${e.code || e.message})`, { codigo: 500 }); }
      guardarConfig({ discord: nueva });
      if (discord) discord.cerrar();
      DISCORD_CFG = cfg;
      discord = crearDiscord();
      if (!discord) { ultimo.discord = null; for (const c of clientes) enviar(c, 'discord', null); }
      log(`Ventanita: Discord ${v.conDiscord ? 'configurado' : 'apagado'}`);
      return;
    }
    case 'permisosDesdeCelular':
      if (!CLAUDE) break;
      guardarConfig({ permisosDesdeCelular: booleano() });
      log(`Ventanita: permisos de Claude Code desde el celular → ${valor ? 'sí' : 'no'}`);
      return;
    case 'permisosSegundos':
      if (!CLAUDE) break;
      if (!Number.isInteger(valor) || valor < 10 || valor > 300) throw errorAjuste('El tiempo para responder va de 10 a 300 segundos');
      guardarConfig({ permisosSegundos: valor });
      log(`Ventanita: tiempo para responder permisos → ${valor} s`);
      return;
    case 'ignorarCarpetas': {
      if (!CLAUDE) break;
      let nuevas;
      try { nuevas = validarIgnorar(valor); } catch (e) { throw errorAjuste(e.message); }
      const limpias = [...new Set(valor.map((s) => s.trim()))];
      guardarConfig({ ignorarCarpetas: limpias });
      IGNORAR = nuevas;
      for (const [id, h] of porHook) if (ignorada(h.cwd)) porHook.delete(id);
      difundir('sesiones', leerSesiones(), true);
      log(`Ventanita: carpetas ignoradas → ${limpias.join(', ') || 'ninguna'}`);
      return;
    }
    default:
  }
  throw errorAjuste('Ese ajuste no existe en este panel', { codigo: 404 });
}

process.on('SIGINT', () => process.exit(0));
process.on('SIGTERM', () => process.exit(0));
// Al cerrar la ventana de iniciar.cmd, Windows manda SIGHUP: se sale ordenadamente (y con eso
// se cierran ffmpeg y gnirehtet) en vez de esperar a que Windows mate el proceso.
process.on('SIGHUP', () => process.exit(0));
// Lanzado por «Panel del celular.exe» (lanzador/Panel.cs, el icono junto al reloj): ahí no hay
// consola que cerrar, así que el lanzador pide cerrar o reiniciar escribiendo una línea en la
// entrada del proceso, que solo él tiene. Si el lanzador desaparece (se cerró su entrada), el
// panel también se cierra para no quedar suelto ocupando el puerto.
if (process.env.PANEL_LANZADOR_ENTRADA === '1') {
  let pendiente = '';
  process.stdin.setEncoding('utf8');
  process.stdin.on('data', (d) => {
    pendiente += d;
    let i;
    while ((i = pendiente.indexOf('\n')) >= 0) {
      const orden = pendiente.slice(0, i).trim();
      pendiente = pendiente.slice(i + 1);
      if (orden === 'cerrar') { log('Lanzador: cerrar el panel'); process.exit(ventanaPC.SALIDA_CERRAR); }
      if (orden === 'reiniciar') { log('Lanzador: reiniciar el panel'); process.exit(ventanaPC.SALIDA_REINICIAR); }
    }
  });
  process.stdin.on('end', () => process.exit(0));
}
process.on('SIGBREAK', () => process.exit(0));

servidor.on('error', (e) => {
  if (e.code === 'EADDRINUSE') {
    log(`El puerto ${PUERTO} ya está en uso: ¿el panel ya está abierto en otra ventana?`);
    // Abierto otra vez con iniciar.cmd: si lo que hay es el panel, se vuelve a mostrar su ventanita.
    if (process.env.PANEL_VENTANA === '1') return ventanaPC.mostrarSiYaEstaAbierto(RAIZ, PUERTO, (esPanel) => process.exit(esPanel ? ventanaPC.SALIDA_YA_ABIERTO : 1));
  } else log('Error del servidor:', e.message);
  process.exit(1);
});
servidor.listen(PUERTO, '127.0.0.1', () => {
  log(`Panel listo en http://localhost:${PUERTO} (${RED || WIFI ? 'local; además por la red, ver abajo' : 'solo local'})`);
  revisarRed();
  if (RED) setInterval(revisarRed, 15000);
  try { if (WIFI) certificadoWifi(); } catch (e) { log(`Wi-Fi: no pude preparar el certificado (${e.message}); el acceso por Wi-Fi queda apagado`); WIFI = null; }
  revisarWifi();
  setInterval(revisarWifi, 15000);
  if (CLAUDE) log(`Sesiones de Claude Code: ${DIRS_CLAUDE.join(', ')}`);
  cargarOutfits();
  pc.iniciar();
  if (SIN_LANZAR) log('MODO DE PRUEBA: «Abrir Spotify» no lanza nada');
  if (SIN_AUXILIAR) log('MODO DE PRUEBA: sin worker.ps1 (teclas, música, procesos y video flotante apagados)');
  if (SIN_ADB) log('MODO DE PRUEBA: sin adb; ningún celular se conecta');
  else { revisarEquipos(); setInterval(revisarEquipos, 5000); iniciarGnirehtet(); }
  setInterval(actualizarProcesos, 3000);
  actualizarClima();
  setInterval(actualizarClima, 15 * 60 * 1000);
});
