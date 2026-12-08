'use strict';
// Discord de escritorio: quién está en tu llamada de voz, quién habla y silenciar / ensordecer.
//
// Se habla con la app de Discord de ESTA PC por su RPC local oficial (la tubería con nombre
// \\?\pipe\discord-ipc-0 … -9). No hay bot ni "self-bot": Discord le pide permiso al usuario con
// un aviso en su propia app (una sola vez) y a partir de ahí este archivo solo puede lo que dan
// los permisos pedidos (leer el canal de voz actual y cambiar tu micrófono / audífonos).
//
// Protocolo de la tubería: cabecera de 8 bytes (opcode int32 LE + longitud int32 LE) y luego
// JSON en UTF-8. Opcodes: 0 HANDSHAKE, 1 FRAME, 2 CLOSE, 3 PING, 4 PONG.
//
// Secretos: el "client secret" vive en discord-secreto.json y los tokens en discord-token.json.
// Ninguno de los dos sale de este archivo: ni al log, ni a los eventos, ni a las respuestas HTTP.

const net = require('net');
const fs = require('fs');
const path = require('path');
const https = require('https');
const tls = require('tls');
const crypto = require('crypto');

const OP = { HANDSHAKE: 0, FRAME: 1, CLOSE: 2, PING: 3, PONG: 4 };
const PERMISOS = ['rpc', 'rpc.voice.read', 'rpc.voice.write', 'identify'];
const EVENTOS_CANAL = ['VOICE_STATE_CREATE', 'VOICE_STATE_UPDATE', 'VOICE_STATE_DELETE', 'SPEAKING_START', 'SPEAKING_STOP'];
const TUBERIAS = Array.from({ length: 10 }, (_, i) => `\\\\?\\pipe\\discord-ipc-${i}`);
const MAX_TRAMA = 4 * 1024 * 1024;   // una trama más grande que esto no es de Discord: se corta
const REINTENTO_MS = 15e3;           // Discord cerrado: se vuelve a buscar cada 15 s, en silencio
const ESPERA_READY_MS = 5e3;
const ESPERA_CMD_MS = 10e3;
const ESPERA_AVISO_MS = 3 * 60e3;    // lo que tiene el usuario para aceptar el aviso en Discord
const RENOVAR_ANTES_MS = 12 * 3600e3; // el token dura ~7 días; se renueva cuando le quedan 12 h
const MAX_GENTE = 50, MAX_AVATARES = 100, MAX_AVATAR_BYTES = 256 * 1024;
const ID = /^\d{5,25}$/;
// Forma del Client ID (Application ID) y del Client Secret; también los usa configurar.js.
const CLIENT_ID = /^\d{15,25}$/;
const SECRETO = /^[\w.-]{16,128}$/;
const HASH_AVATAR = /^(?:a_)?[0-9a-f]{32}$/;

// Valida la clave "discord" de config.json. Devuelve null si no está (función apagada) o lanza
// un Error que dice qué está mal (el servidor no arranca con un config.json a medias).
function validarConfig(d) {
  if (d == null) return null;
  const mal = (m) => { throw new Error(`config.json, "discord": ${m}`); };
  if (typeof d !== 'object' || Array.isArray(d)) mal('debe ser un objeto { "clientId": "…", "redirectUri": "http://localhost" }');
  for (const k of Object.keys(d)) {
    if (/secret|token/i.test(k)) mal(`"${k}" no va aquí: el client secret va en discord-secreto.json`);
    if (!['clientId', 'redirectUri'].includes(k)) mal(`clave desconocida "${k}" (usa clientId, redirectUri)`);
  }
  if (typeof d.clientId !== 'string' || !CLIENT_ID.test(d.clientId)) mal('"clientId" debe ser el Application ID de tu aplicación, entre comillas (solo dígitos)');
  const redirectUri = d.redirectUri == null ? 'http://localhost' : d.redirectUri;
  let u = null;
  try { u = new URL(redirectUri); } catch { /* se informa abajo */ }
  if (typeof redirectUri !== 'string' || !u || !['http:', 'https:'].includes(u.protocol)) mal('"redirectUri" debe ser una URL http(s), la misma que registraste en OAuth2 → Redirects');
  return { clientId: d.clientId, redirectUri };
}

function trama(op, objeto) {
  const json = Buffer.from(JSON.stringify(objeto), 'utf8');
  const cabecera = Buffer.alloc(8);
  cabecera.writeInt32LE(op, 0);
  cabecera.writeInt32LE(json.length, 4);
  return Buffer.concat([cabecera, json]);
}

// Peticiones a discord.com y a su CDN. Se usan los certificados de Node MÁS los de Windows: el
// antivirus de esta PC inspecciona el HTTPS con su propia autoridad (instalada en Windows), y
// con solo los de Node la conexión se rechaza. La verificación nunca se desactiva.
let autoridades = null;
function pedirHttps({ host, ruta, metodo = 'GET', cabeceras = {}, cuerpo = null, max = 1024 * 1024 }) {
  return new Promise((ok, err) => {
    if (!autoridades) autoridades = [...tls.getCACertificates('default'), ...tls.getCACertificates('system')];
    const req = https.request({
      host, path: ruta, method: metodo, ca: autoridades, timeout: 10e3,
      headers: { 'User-Agent': 'panel-local/1.0', ...cabeceras },
    }, (res) => {
      const partes = [];
      let n = 0;
      res.on('data', (d) => {
        n += d.length;
        if (n > max) return req.destroy(new Error('respuesta demasiado grande'));
        partes.push(d);
      });
      res.on('end', () => ok({ estado: res.statusCode, tipo: String(res.headers['content-type'] || ''), cuerpo: Buffer.concat(partes) }));
      res.on('error', err);
    });
    req.on('timeout', () => req.destroy(new Error('sin respuesta')));
    req.on('error', err);
    req.end(cuerpo);
  });
}

const conCodigo = (codigo, mensaje) => Object.assign(new Error(mensaje), { codigo });

// cfg: lo que devolvió validarConfig. alCambiar(estadoPublico) se llama cada vez que cambia algo
// que el panel muestra. "pruebas" permite cambiar las tuberías y las peticiones HTTPS (solo lo
// usan las pruebas; el servidor no lo pasa).
function crear({ cfg, raiz, log, alCambiar, pruebas = {} }) {
  const ARCHIVO_SECRETO = path.join(raiz, 'discord-secreto.json');
  const ARCHIVO_TOKEN = path.join(raiz, 'discord-token.json');
  const tuberias = pruebas.tuberias || TUBERIAS;
  const pedir = pruebas.pedir || pedirHttps;
  const reintentoMs = pruebas.reintentoMs || REINTENTO_MS;

  let cerrado = false;
  let conexion = null;       // el socket de la tubería en uso
  let generacion = 0;        // cambia con cada conexión: lo que quedó a medias de otra se descarta
  let entrada = Buffer.alloc(0);
  let listo = false;         // ya llegó READY
  let autenticado = false;
  let autorizando = false;
  let cierre = null;         // { code, message } si Discord mandó CLOSE antes de colgar
  let reconectarYa = false;
  const pendientes = new Map(); // nonce -> { ok, err, timer }
  let estado = 'cerrado';    // cerrado | sin-autorizar | autorizando | conectado | error
  let errorTexto = '';
  let token = null;          // { access_token, refresh_token, expira }
  let yo = null;             // { id, nombre }
  let voz = { mute: false, deaf: false };
  let canal = null;          // { id, nombre, gente: Map(id -> persona) }
  let colaCanal = Promise.resolve();
  let renovando = null;
  let temporizador = null, avisoPendiente = null, ultimoLog = '';
  const avatares = new Map(); // "id/hash" -> { buf } | { fallo: momento } | { promesa }

  // Al log solo van los cambios (no un renglón cada 15 s mientras Discord está cerrado).
  const anotar = (texto) => { if (texto !== ultimoLog) { ultimoLog = texto; log(`Discord: ${texto}`); } };

  // ---- Lo que ve el panel (sin ids de canal, sin tokens) ----
  function publico() {
    const base = { estado, error: errorTexto };
    if (estado !== 'conectado') return base;
    return {
      ...base, yo: yo ? yo.id : '', mute: voz.mute, deaf: voz.deaf,
      canal: canal && {
        nombre: canal.nombre,
        gente: [...canal.gente.values()].slice(0, MAX_GENTE)
          .map((p) => ({ id: p.id, nombre: p.nombre, av: p.av, mute: p.mute, deaf: p.deaf, suprimido: p.suprimido, hablando: p.hablando })),
        total: canal.gente.size,
      },
    };
  }
  // Varios cambios seguidos (alguien empieza y deja de hablar) salen en un solo aviso.
  function avisar() {
    if (avisoPendiente || cerrado) return;
    avisoPendiente = setTimeout(() => { avisoPendiente = null; if (!cerrado) alCambiar(publico()); }, 60);
  }
  function ponerEstado(nuevo, error = '') {
    estado = nuevo;
    errorTexto = String(error || '').slice(0, 200);
    avisar();
  }

  // ---- Archivos de secretos ----
  // El secreto se lee cada vez que hace falta: se puede crear el archivo sin reiniciar el panel.
  function leerSecreto() {
    let texto;
    try { texto = fs.readFileSync(ARCHIVO_SECRETO, 'utf8'); }
    catch { throw conCodigo(409, 'Falta el Client Secret: en la PC, en la ventanita del panel, abre la pestaña Discord y pégalo ahí'); }
    let s = null;
    try { s = JSON.parse(texto.replace(/^\uFEFF/, '')); } catch { /* se informa abajo */ }
    if (!s || typeof s.clientSecret !== 'string' || !SECRETO.test(s.clientSecret)) {
      throw conCodigo(409, 'discord-secreto.json debe ser { "clientSecret": "…" } con el Client Secret de tu aplicación');
    }
    return s.clientSecret;
  }
  function cargarToken() {
    try {
      const t = JSON.parse(fs.readFileSync(ARCHIVO_TOKEN, 'utf8'));
      if (typeof t.access_token === 'string' && t.access_token && typeof t.refresh_token === 'string' && Number.isFinite(t.expira)) {
        token = { access_token: t.access_token, refresh_token: t.refresh_token, expira: t.expira };
      }
    } catch { /* no hay token guardado (o está dañado): habrá que autorizar */ }
  }
  function guardarToken() {
    const temporal = `${ARCHIVO_TOKEN}.${process.pid}.tmp`;
    try {
      fs.writeFileSync(temporal, JSON.stringify(token, null, 2) + '\n', { mode: 0o600 });
      fs.renameSync(temporal, ARCHIVO_TOKEN);
    } catch (e) {
      try { fs.unlinkSync(temporal); } catch { /* no se llegó a crear */ }
      anotar(`no se pudo guardar discord-token.json (${e.code || 'error'}); habrá que autorizar otra vez al reiniciar`);
    }
  }
  function olvidarToken() {
    token = null;
    try { fs.unlinkSync(ARCHIVO_TOKEN); } catch { /* no existía */ }
  }

  // ---- OAuth2: canjear el código o renovar el token ----
  // Los errores de aquí nunca llevan el cuerpo de la respuesta (podría traer un token): solo el
  // código HTTP y el nombre corto del error que da Discord (invalid_grant, invalid_client…).
  async function pedirToken(parametros) {
    const secreto = leerSecreto();
    const cuerpo = new URLSearchParams({ client_id: cfg.clientId, client_secret: secreto, ...parametros }).toString();
    let r;
    try {
      r = await pedir({
        host: 'discord.com', ruta: '/api/oauth2/token', metodo: 'POST', cuerpo,
        cabeceras: { 'Content-Type': 'application/x-www-form-urlencoded', 'Content-Length': Buffer.byteLength(cuerpo), Accept: 'application/json' },
      });
    } catch (e) {
      throw new Error(`No se pudo hablar con discord.com (${e.code || e.message}): ¿hay internet?`);
    }
    let datos = null;
    try { datos = JSON.parse(r.cuerpo.toString('utf8')); } catch { /* respuesta que no es JSON */ }
    if (r.estado !== 200 || !datos || typeof datos.access_token !== 'string' || !datos.access_token) {
      const motivo = datos && typeof datos.error === 'string' && /^[a-z_]{1,40}$/.test(datos.error) ? `, ${datos.error}` : '';
      const pista = motivo === ', invalid_client' ? ': revisa el Client ID y el Client Secret en la ventanita del panel (en la PC), pestaña Discord'
        : motivo === ', invalid_grant' && parametros.code ? ': revisa que "redirectUri" sea igual al Redirect registrado en la aplicación' : '';
      const e = new Error(`Discord no dio el token (HTTP ${r.estado}${motivo})${pista}`);
      // 4xx (menos 429): repetir lo mismo no lo arregla.
      e.definitivo = r.estado >= 400 && r.estado < 500 && r.estado !== 429;
      throw e;
    }
    const dura = Number.isFinite(datos.expires_in) && datos.expires_in > 0 ? datos.expires_in : 3600;
    token = {
      access_token: datos.access_token,
      refresh_token: typeof datos.refresh_token === 'string' ? datos.refresh_token : (token ? token.refresh_token : ''),
      expira: Date.now() + dura * 1000,
    };
    guardarToken();
  }
  function renovar() {
    if (renovando) return renovando;
    if (!token || !token.refresh_token) return Promise.reject(Object.assign(new Error('No hay con qué renovar la autorización'), { definitivo: true }));
    renovando = pedirToken({ grant_type: 'refresh_token', refresh_token: token.refresh_token })
      .catch((e) => { if (e.definitivo) olvidarToken(); throw e; })
      .finally(() => { renovando = null; });
    return renovando;
  }

  // ---- Tubería ----
  function programarBusqueda(ms) {
    clearTimeout(temporizador);
    if (cerrado) return;
    temporizador = setTimeout(() => buscar(0), ms);
    temporizador.unref();
  }
  // Prueba las tuberías en orden (discord-ipc-0 … 9) y se queda con la primera que conteste.
  function buscar(i) {
    if (cerrado || conexion) return;
    if (i >= tuberias.length) {
      if (estado !== 'error') ponerEstado('cerrado');
      anotar(estado === 'error' ? errorTexto : 'la app no está abierta en la PC (se reintenta sola)');
      return programarBusqueda(reintentoMs);
    }
    const s = net.connect(tuberias[i]);
    let abierta = false;
    s.on('error', () => { if (!abierta) buscar(i + 1); });
    s.once('connect', () => { abierta = true; adoptar(s, i); });
  }
  function adoptar(s, i) {
    if (cerrado || conexion) return s.destroy();
    conexion = s;
    const g = ++generacion;
    entrada = Buffer.alloc(0);
    listo = false; autenticado = false; cierre = null;
    let siguiente = false; // la tubería existe pero ahí no contesta Discord: se prueba la que sigue
    const espera = setTimeout(() => { if (!listo) { siguiente = true; s.destroy(); } }, ESPERA_READY_MS);
    s.on('data', (d) => {
      if (g !== generacion) return;
      entrada = entrada.length ? Buffer.concat([entrada, d]) : d;
      while (entrada.length >= 8) {
        const op = entrada.readInt32LE(0), largo = entrada.readInt32LE(4);
        if (largo < 0 || largo > MAX_TRAMA) return s.destroy();
        if (entrada.length < 8 + largo) break;
        const cuerpo = entrada.subarray(8, 8 + largo);
        entrada = entrada.subarray(8 + largo);
        let m = null;
        try { m = JSON.parse(cuerpo.toString('utf8')); } catch { /* trama rota: se ignora */ }
        if (op === OP.PING) s.write(trama(OP.PONG, m || {}));
        else if (op === OP.CLOSE) { cierre = m || {}; s.end(); }
        else if (op === OP.FRAME && m) recibir(m, g);
      }
    });
    s.on('close', () => {
      clearTimeout(espera);
      if (conexion !== s) return;
      conexion = null;
      generacion++;
      const estabaListo = listo;
      listo = false; autenticado = false; autorizando = false; canal = null; yo = null;
      for (const p of pendientes.values()) { clearTimeout(p.timer); p.err(new Error('Discord se cerró')); }
      pendientes.clear();
      if (cerrado) return;
      if (siguiente) return buscar(i + 1);
      if (cierre && cierre.code === 4000) {
        // Discord no conoce esa aplicación: no hay nada que reintentar hasta que se corrija.
        ponerEstado('error', 'Discord no reconoce el Client ID: revísalo en la ventanita del panel (en la PC), pestaña Discord');
        anotar(errorTexto);
      } else {
        ponerEstado('cerrado');
        if (estabaListo) anotar('se cerró la app o la conexión (se reintenta sola)');
      }
      const ya = reconectarYa;
      reconectarYa = false;
      programarBusqueda(ya ? 200 : reintentoMs);
    });
    s.write(trama(OP.HANDSHAKE, { v: 1, client_id: cfg.clientId }));
  }

  function recibir(m, g) {
    if (m.cmd === 'DISPATCH' && m.evt === 'READY') {
      if (listo) return;
      listo = true;
      entrar(g).catch((e) => { if (g === generacion) sinAutorizar(e); });
      return;
    }
    if (m.nonce && pendientes.has(m.nonce)) {
      const p = pendientes.get(m.nonce);
      pendientes.delete(m.nonce);
      clearTimeout(p.timer);
      if (m.evt === 'ERROR') {
        const d = m.data || {};
        p.err(Object.assign(new Error(`Discord: ${String(d.message || 'error').slice(0, 160)}`), { rpc: d.code }));
      } else p.ok(m.data);
      return;
    }
    if (m.cmd !== 'DISPATCH' || !autenticado) return;
    const d = m.data || {};
    if (m.evt === 'VOICE_SETTINGS_UPDATE') return ponerVoz(d);
    if (m.evt === 'VOICE_CHANNEL_SELECT') return void leerCanal().catch(() => { /* la conexión se cerró a medias */ });
    if (!canal) return;
    if (m.evt === 'VOICE_STATE_CREATE' || m.evt === 'VOICE_STATE_UPDATE') { ponerPersona(d); avisar(); }
    else if (m.evt === 'VOICE_STATE_DELETE') { if (d.user && canal.gente.delete(String(d.user.id))) avisar(); }
    else if (m.evt === 'SPEAKING_START' || m.evt === 'SPEAKING_STOP') {
      if (d.channel_id && String(d.channel_id) !== canal.id) return;
      const p = canal.gente.get(String(d.user_id));
      const habla = m.evt === 'SPEAKING_START';
      if (p && p.hablando !== habla) { p.hablando = habla; avisar(); }
    }
  }

  function cmd(nombre, args, evt, espera = ESPERA_CMD_MS) {
    return new Promise((ok, err) => {
      if (!conexion || !listo) return err(conCodigo(409, 'Abre Discord en la PC'));
      const nonce = crypto.randomUUID();
      const timer = setTimeout(() => { pendientes.delete(nonce); err(new Error('Discord no contestó')); }, espera);
      pendientes.set(nonce, { ok, err, timer });
      const m = { cmd: nombre, nonce, args: args || {} };
      if (evt) m.evt = evt;
      conexion.write(trama(OP.FRAME, m));
    });
  }

  // ---- Después de READY: token → AUTHENTICATE → suscripciones ----
  function sinAutorizar(e) {
    ponerEstado('sin-autorizar', e && e.message);
    anotar(`sin autorizar${e && e.message ? ` (${e.message})` : ''}: toca «Conectar Discord» en el panel`);
  }
  async function entrar(g) {
    if (!token) cargarToken();
    if (!token) { ponerEstado('sin-autorizar'); anotar('falta autorizar: toca «Conectar Discord» en el panel'); return; }
    let renovado = false;
    if (token.expira - Date.now() < RENOVAR_ANTES_MS) {
      try { await renovar(); renovado = true; }
      catch (e) {
        if (g !== generacion) return;
        if (!token || token.expira <= Date.now()) {
          sinAutorizar(e);
          // Sin internet (no un rechazo): se vuelve a intentar sola en un minuto. Un rechazo de
          // Discord no se reintenta: toca al usuario pulsar «Conectar Discord».
          if (!e.definitivo) setTimeout(() => { if (g === generacion && estado === 'sin-autorizar' && !autorizando) entrar(g).catch(() => {}); }, 60e3).unref();
          return;
        }
      }
    }
    if (g !== generacion) return;
    try { await autenticar(); }
    catch (e) {
      if (g !== generacion) return;
      if (renovado) return sinAutorizar(e);
      // El token guardado ya no le sirve a Discord: una renovación y un intento más, no un bucle.
      try { await renovar(); if (g !== generacion) return; await autenticar(); }
      catch (e2) { if (g === generacion) sinAutorizar(e2); return; }
    }
    if (g !== generacion) return;
    await suscribir(g);
  }
  async function autenticar() {
    const r = await cmd('AUTHENTICATE', { access_token: token.access_token });
    const u = (r && r.user) || {};
    yo = { id: String(u.id || ''), nombre: String(u.global_name || u.username || '') };
    autenticado = true;
  }
  async function suscribir(g) {
    ponerVoz(await cmd('GET_VOICE_SETTINGS'));
    await cmd('SUBSCRIBE', {}, 'VOICE_SETTINGS_UPDATE');
    await cmd('SUBSCRIBE', {}, 'VOICE_CHANNEL_SELECT');
    await leerCanal();
    if (g !== generacion) return;
    ponerEstado('conectado');
    anotar(`conectado${yo && yo.nombre ? ` como ${yo.nombre}` : ''}`);
  }

  function ponerVoz(d) {
    if (!d) return;
    const nueva = { mute: typeof d.mute === 'boolean' ? d.mute : voz.mute, deaf: typeof d.deaf === 'boolean' ? d.deaf : voz.deaf };
    if (nueva.mute === voz.mute && nueva.deaf === voz.deaf) return;
    voz = nueva;
    avisar();
  }
  function ponerPersona(d, anterior) {
    const u = d && d.user;
    if (!u || !ID.test(String(u.id))) return;
    const id = String(u.id), vs = d.voice_state || {};
    const previa = (anterior || canal.gente).get(id);
    canal.gente.set(id, {
      id,
      nombre: String(d.nick || u.global_name || u.username || 'Alguien').slice(0, 64),
      av: typeof u.avatar === 'string' && HASH_AVATAR.test(u.avatar) ? u.avatar : '',
      mute: Boolean(vs.mute || vs.self_mute),
      deaf: Boolean(vs.deaf || vs.self_deaf),
      suprimido: Boolean(vs.suppress),
      hablando: Boolean(previa && previa.hablando),
    });
  }
  // Las lecturas del canal van en fila: dos cambios de canal seguidos no se pisan.
  function leerCanal() {
    const paso = colaCanal.catch(() => {}).then(async () => {
      const g = generacion;
      const c = await cmd('GET_SELECTED_VOICE_CHANNEL');
      if (g !== generacion) return;
      const id = c && ID.test(String(c.id)) ? String(c.id) : null;
      if (canal && canal.id !== id) {
        for (const evt of EVENTOS_CANAL) cmd('UNSUBSCRIBE', { channel_id: canal.id }, evt).catch(() => {});
      }
      if (!id) { canal = null; return avisar(); }
      const mismo = Boolean(canal && canal.id === id);
      if (!mismo) for (const evt of EVENTOS_CANAL) await cmd('SUBSCRIBE', { channel_id: id }, evt);
      if (g !== generacion) return;
      const anterior = mismo ? canal.gente : new Map();
      // Las llamadas directas no tienen nombre de canal.
      canal = { id, nombre: String(c.name || (c.type === 3 ? 'Llamada de grupo' : c.type === 1 ? 'Llamada' : 'Canal de voz')).slice(0, 80), gente: new Map() };
      for (const vs of Array.isArray(c.voice_states) ? c.voice_states : []) ponerPersona(vs, anterior);
      avisar();
    });
    colaCanal = paso;
    return paso;
  }

  // ---- Lo que puede pedir el panel ----
  // «Conectar Discord»: abre en la app de Discord el aviso de autorización. Lo que se pueda saber
  // de inmediato sale como Error con "codigo" (HTTP); lo demás se ve en el estado.
  function conectar() {
    if (!conexion || !listo) throw conCodigo(409, 'Abre Discord en la PC');
    if (estado === 'conectado') return;
    if (autorizando) throw conCodigo(409, 'Ya hay un aviso abierto en Discord: acéptalo ahí');
    leerSecreto(); // si falta, se dice antes de abrir el aviso
    const g = generacion;
    autorizando = true;
    ponerEstado('autorizando');
    anotar('esperando a que aceptes el aviso de autorización en la app de Discord');
    (async () => {
      const r = await cmd('AUTHORIZE', { client_id: cfg.clientId, scopes: PERMISOS }, undefined, ESPERA_AVISO_MS);
      if (!r || typeof r.code !== 'string') throw new Error('Discord no dio el código de autorización');
      await pedirToken({ grant_type: 'authorization_code', code: r.code, redirect_uri: cfg.redirectUri });
      if (g !== generacion) return;
      await autenticar();
      await suscribir(g);
    })().catch((e) => {
      if (g !== generacion) return;
      const rechazo = e.rpc === 5000 || /access_denied/i.test(e.message);
      sinAutorizar(rechazo ? new Error('Cancelaste el aviso de Discord') : e);
    }).finally(() => { if (g === generacion) autorizando = false; });
  }
  async function ajustarVoz(clave, valor) {
    if (typeof valor !== 'boolean') throw conCodigo(400, 'Se esperaba true o false');
    if (estado !== 'conectado') throw conCodigo(409, 'Discord no está conectado');
    ponerVoz(await cmd('SET_VOICE_SETTINGS', { [clave]: valor }));
  }

  // Avatar de alguien que está AHORA en tu canal (no es un proxy abierto: el id se busca en la
  // lista del canal y la dirección se arma aquí con el id y el hash que dio Discord).
  // Devuelve un Buffer con el PNG, o null si no hay (el panel pinta las iniciales).
  async function avatar(id) {
    const p = estado === 'conectado' && canal ? canal.gente.get(String(id)) : null;
    if (!p || !p.av) return null;
    const clave = `${p.id}/${p.av}`;
    const hay = avatares.get(clave);
    if (hay) {
      if (hay.buf) return hay.buf;
      if (hay.promesa) return hay.promesa;
      if (Date.now() - hay.fallo < 5 * 60e3) return null; // falló hace poco: no se insiste
      avatares.delete(clave);
    }
    const promesa = pedir({ host: 'cdn.discordapp.com', ruta: `/avatars/${p.id}/${p.av}.png?size=64`, max: MAX_AVATAR_BYTES })
      .then((r) => (r.estado === 200 && /^image\/png\b/i.test(r.tipo) && r.cuerpo.length > 8 && r.cuerpo.readUInt32BE(0) === 0x89504e47 ? r.cuerpo : null), () => null)
      .then((buf) => {
        avatares.set(clave, buf ? { buf } : { fallo: Date.now() });
        return buf;
      });
    while (avatares.size >= MAX_AVATARES) avatares.delete(avatares.keys().next().value); // el más viejo
    avatares.set(clave, { promesa });
    return promesa;
  }

  // El token se renueva antes de caducar; después se reconecta para entrar con el nuevo.
  const vigilante = setInterval(() => {
    if (!autenticado || !token || token.expira - Date.now() > RENOVAR_ANTES_MS) return;
    renovar().then(() => { if (conexion) { reconectarYa = true; conexion.destroy(); } }, () => { /* se reintenta en la siguiente vuelta */ });
  }, 30 * 60e3);
  vigilante.unref();

  function cerrar() {
    cerrado = true;
    clearInterval(vigilante); clearTimeout(temporizador); clearTimeout(avisoPendiente);
    if (conexion) conexion.destroy();
  }

  cargarToken();
  buscar(0);
  return { estado: publico, conectar, silenciar: (v) => ajustarVoz('mute', v), ensordecer: (v) => ajustarVoz('deaf', v), avatar, cerrar };
}

module.exports = { validarConfig, crear, CLIENT_ID, SECRETO };
