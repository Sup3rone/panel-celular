'use strict';
// Página de configuración del panel (http://localhost:<puerto>/configurar).
//
// Se abre sola en el navegador de la PC la primera vez (cuando todavía no existe config.json) y
// después se puede volver a abrir para cambiar los datos. Escribe dos archivos junto a server.js:
//   - config.json           Client ID de Discord, clima, carpetas de fotos y de video (y conserva
//                           todo lo demás que ya tuviera: botones, puerto…).
//   - discord-secreto.json  el Client Secret de Discord. Solo se escribe: nunca se lee para
//                           mostrarlo, no vuelve al navegador y no sale en el log.
// Solo se atiende por 127.0.0.1 y cada guardado pide un token que va incrustado en la página
// (otra página web abierta en la PC no puede leerlo, así que no puede guardar por ti).

const http = require('http');
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const { spawn } = require('child_process');
const { CLIENT_ID, SECRETO } = require('./discord');

const MAX_CARPETAS = 10, MAX_CUERPO = 32 * 1024;
const log = (...a) => console.log(new Date().toLocaleTimeString('es-MX', { hourCycle: 'h23' }), ...a);
const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));

// Lo mínimo para arrancar si faltara config.ejemplo.json.
const CONFIG_MINIMA = { puerto: 8765, disco: 'C:\\', abrirAlConectar: true, descansoMinutos: 3, letras: true, botones: [] };

function leerJson(archivo) {
  try { return JSON.parse(fs.readFileSync(archivo, 'utf8').replace(/^\uFEFF/, '')); } catch { return null; }
}
const esObjeto = (x) => x !== null && typeof x === 'object' && !Array.isArray(x);

// Lo que la página muestra ya escrito. Del secreto solo se dice si existe el archivo.
function valoresActuales(raiz) {
  const c = leerJson(path.join(raiz, 'config.json'));
  const cfg = esObjeto(c) ? c : {};
  const clima = esObjeto(cfg.clima) ? cfg.clima : {};
  const lista = (v) => (Array.isArray(v) ? v.filter((x) => typeof x === 'string') : []);
  return {
    clientId: esObjeto(cfg.discord) && typeof cfg.discord.clientId === 'string' ? cfg.discord.clientId : '',
    haySecreto: fs.existsSync(path.join(raiz, 'discord-secreto.json')),
    ciudad: typeof clima.ciudad === 'string' ? clima.ciudad : '',
    lat: typeof clima.lat === 'number' ? String(clima.lat) : '',
    lon: typeof clima.lon === 'number' ? String(clima.lon) : '',
    carpetasFotos: lista(cfg.carpetasFotos),
    carpetasVideo: lista(cfg.carpetasVideo),
  };
}

// Escritura atómica: primero un archivo temporal y luego se renombra encima del bueno.
function escribir(archivo, objeto) {
  const temporal = `${archivo}.${process.pid}.tmp`;
  try {
    fs.writeFileSync(temporal, JSON.stringify(objeto, null, 2) + '\n');
    fs.renameSync(temporal, archivo);
  } catch (e) {
    try { fs.unlinkSync(temporal); } catch { /* no se llegó a crear */ }
    throw e;
  }
}

// Una carpeta por línea. Devuelve la lista limpia o anota el error en "errores[clave]".
function leerCarpetas(texto, clave, errores, debeExistir, avisos) {
  const lista = [];
  for (let l of String(texto ?? '').split(/\r?\n/)) {
    l = l.trim().replace(/^"(.*)"$/, '$1').trim();
    if (!l) continue;
    if (l.length > 240 || !path.win32.isAbsolute(l) || /[<>"|?*\u0000-\u001f]/.test(l.replace(/^[A-Za-z]:/, ''))) {
      errores[clave] = `«${l.slice(0, 60)}» no es una ruta completa (ejemplo: D:\\Fotos\\Vacaciones)`; return [];
    }
    const ruta = path.win32.normalize(l);
    let esCarpeta = false, existe = true;
    try { esCarpeta = fs.statSync(ruta).isDirectory(); } catch { existe = false; }
    if (existe && !esCarpeta) { errores[clave] = `«${ruta}» es un archivo, no una carpeta`; return []; }
    if (!existe && debeExistir) { errores[clave] = `No encuentro la carpeta «${ruta}»`; return []; }
    if (!existe) avisos.push(`La carpeta «${ruta}» no existe todavía: el panel la crea al arrancar.`);
    if (!lista.some((x) => x.toLowerCase() === ruta.toLowerCase())) lista.push(ruta);
  }
  if (lista.length > MAX_CARPETAS) { errores[clave] = `Máximo ${MAX_CARPETAS} carpetas`; return []; }
  return lista;
}

// Busca la ciudad en el geocodificador de Open-Meteo (el mismo servicio del clima; gratis, sin
// cuenta). Devuelve { nombre, lat, lon, detalle }, null si no existe, o lanza si no hay internet.
async function buscarCiudad(ciudad) {
  // Solo para probar sin salir a internet: PANEL_PRUEBA_CIUDAD="Nombre|lat|lon" hace de respuesta
  // del geocodificador (y «noexiste» como ciudad da «no encontrada»).
  if (process.env.PANEL_PRUEBA_CIUDAD) {
    const [nombre, lat, lon] = process.env.PANEL_PRUEBA_CIUDAD.split('|');
    return /noexiste/i.test(ciudad) ? null : { nombre, lat: Number(lat), lon: Number(lon), detalle: `${nombre}, (prueba)` };
  }
  const r = await fetch('https://geocoding-api.open-meteo.com/v1/search?' +
    new URLSearchParams({ name: ciudad, count: '1', language: 'es' }), { signal: AbortSignal.timeout(8000) });
  if (!r.ok) throw new Error(`HTTP ${r.status}`);
  const x = (await r.json()).results?.[0];
  if (!x || typeof x.latitude !== 'number' || typeof x.longitude !== 'number') return null;
  return { nombre: String(x.name || ciudad), lat: x.latitude, lon: x.longitude, detalle: [x.name, x.admin1, x.country].filter(Boolean).join(', ') };
}

// ----- Piezas que también usa la ventanita de la PC (pc.js / server.js) -----
const textoDe = (v, max) => (typeof v === 'string' ? v.trim().slice(0, max) : '');
// Discord (opcional: con los dos campos vacíos queda apagado). Anota en "errores" lo que esté mal.
function validarDiscord(d, haySecreto, errores) {
  const clientId = textoDe(d.clientId, 40), secreto = textoDe(d.clientSecret, 200);
  const conDiscord = Boolean(clientId || secreto);
  if (conDiscord) {
    if (!clientId) errores.clientId = 'Falta el Client ID (o deja los dos campos vacíos para no usar Discord)';
    else if (!CLIENT_ID.test(clientId)) errores.clientId = 'El Client ID son solo números (de 15 a 25 dígitos). Cópialo de OAuth2 → Client ID';
    if (secreto) {
      if (!SECRETO.test(secreto)) errores.clientSecret = 'Ese no parece un Client Secret (letras, números, guiones y puntos; de 16 a 128 caracteres). Cópialo otra vez con «Reset Secret»';
    } else if (!haySecreto) errores.clientSecret = 'Falta el Client Secret (OAuth2 → Reset Secret → Copy)';
  }
  return { conDiscord, clientId, secreto };
}
// Escribe (o borra) los archivos del secreto y del permiso. El secreto solo se escribe: nunca se
// lee para mostrarlo, no vuelve al navegador y no sale en el log.
function escribirDiscord(raiz, { conDiscord, clientId, secreto }, clientIdAntes) {
  if (conDiscord && secreto) escribir(path.join(raiz, 'discord-secreto.json'), { clientSecret: secreto });
  // Discord apagado: no se deja el secreto guardado sin uso.
  if (!conDiscord) { try { fs.unlinkSync(path.join(raiz, 'discord-secreto.json')); } catch { /* no había */ } }
  // Otra aplicación u otro secreto: el permiso guardado ya no vale; se vuelve a autorizar.
  if (!conDiscord || secreto || clientId !== clientIdAntes) { try { fs.unlinkSync(path.join(raiz, 'discord-token.json')); } catch { /* no había */ } }
}
// Clima: ciudad y/o coordenadas tal como se escribieron. Devuelve { ciudad, clima } (clima = null
// si no hay coordenadas) y anota el error de las coordenadas en errores.lat.
function validarClima(d, errores) {
  const ciudad = textoDe(d.ciudad, 80);
  const latTxt = textoDe(d.lat, 20).replace(',', '.'), lonTxt = textoDe(d.lon, 20).replace(',', '.');
  let clima = null;
  if (latTxt || lonTxt) {
    const lat = Number(latTxt), lon = Number(lonTxt);
    if (!latTxt || !lonTxt || !Number.isFinite(lat) || !Number.isFinite(lon) || Math.abs(lat) > 90 || Math.abs(lon) > 180) {
      errores.lat = 'Latitud (de -90 a 90) y longitud (de -180 a 180) van las dos, en números; o deja las dos vacías';
    } else clima = ciudad ? { ciudad, lat, lon } : { lat, lon };
  }
  return { ciudad, clima };
}
// La ciudad se resuelve a coordenadas ahora, para avisar si está mal escrita. Sin internet se
// guarda solo el nombre y el panel la busca él mismo cuando haya conexión. Devuelve
// { clima (lo que va en config.json, o null), lugar (texto para mostrar) }.
async function resolverClima({ ciudad, clima }, errores, avisos) {
  let lugar = clima ? (ciudad || `${clima.lat}, ${clima.lon}`) : '';
  if (!clima && ciudad) {
    try {
      const r = await buscarCiudad(ciudad);
      if (!r) { errores.ciudad = `No encontré «${ciudad}». Prueba con otro nombre (por ejemplo «Guadalajara») o escribe la latitud y la longitud`; return { clima: null, lugar: '' }; }
      clima = { ciudad: r.nombre, lat: r.lat, lon: r.lon };
      lugar = r.detalle;
    } catch {
      clima = { ciudad };
      lugar = ciudad;
      avisos.push('No pude comprobar la ciudad (¿sin internet?). Se guardó el nombre tal cual; el panel la buscará cuando haya conexión.');
    }
  }
  return { clima, lugar };
}

// Valida lo que mandó la página y escribe los archivos. Devuelve { ok: true, … } o
// { ok: false, errores: { campo: 'qué está mal' } }. Nunca devuelve el secreto.
async function guardar(raiz, d) {
  if (!esObjeto(d)) return { ok: false, errores: { general: 'Petición inválida' } };
  const errores = {}, avisos = [];
  const antes = valoresActuales(raiz);

  const { conDiscord, clientId, secreto } = validarDiscord(d, antes.haySecreto, errores);
  const previoClima = validarClima(d, errores);

  // --- Carpetas ---
  const carpetasFotos = leerCarpetas(d.carpetasFotos, 'carpetasFotos', errores, true, avisos);
  const carpetasVideo = leerCarpetas(d.carpetasVideo, 'carpetasVideo', errores, false, avisos);

  if (Object.keys(errores).length) return { ok: false, errores };

  const { clima, lugar } = await resolverClima(previoClima, errores, avisos);
  if (Object.keys(errores).length) return { ok: false, errores };

  // --- Escribir ---
  const archivoConfig = path.join(raiz, 'config.json');
  const previo = leerJson(archivoConfig);
  const base = leerJson(path.join(raiz, 'config.ejemplo.json'));
  const config = esObjeto(previo) ? previo : esObjeto(base) ? base : { ...CONFIG_MINIMA };
  for (const k of Object.keys(config)) if (k.startsWith('//')) delete config[k]; // comentarios del ejemplo
  if (conDiscord) config.discord = { clientId, redirectUri: 'http://localhost' };
  else delete config.discord;
  if (clima) config.clima = clima; else delete config.clima;
  config.carpetasFotos = carpetasFotos;
  config.carpetasVideo = carpetasVideo;
  try {
    escribirDiscord(raiz, { conDiscord, clientId, secreto }, antes.clientId);
    escribir(archivoConfig, config);
  } catch (e) {
    return { ok: false, errores: { general: `No pude escribir los archivos en la carpeta del panel (${e.code || e.message})` } };
  }
  return { ok: true, discord: conDiscord, lugar, avisos };
}

function pagina(ctx) {
  const v = valoresActuales(ctx.raiz);
  const datos = JSON.stringify({ token: ctx.token, primer: ctx.primerArranque, reinicioSolo: ctx.reinicioSolo }).replace(/</g, '\\u003c');
  return `<!doctype html>
<html lang="es">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>Configurar el panel del celular</title>
<style>
  * { box-sizing: border-box; }
  body { margin: 0; background: #0b0d10; color: #e8eaed; font: 16px/1.5 system-ui, "Segoe UI", sans-serif; }
  main { max-width: 760px; margin: 0 auto; padding: 28px 18px 60px; }
  h1 { font-size: 26px; margin: 0 0 4px; }
  h2 { font-size: 19px; margin: 0 0 10px; }
  p { margin: 8px 0; }
  .tenue { color: #9aa3ad; }
  .tarjeta { background: #14181d; border: 1px solid #262c34; border-radius: 16px; padding: 18px 20px; margin-top: 18px; }
  ol { padding-left: 22px; margin: 8px 0; }
  li { margin: 6px 0; }
  a { color: #8ab4f8; }
  code { background: #0b0d10; border: 1px solid #262c34; border-radius: 6px; padding: 1px 6px; font: 14px ui-monospace, Consolas, monospace; }
  label { display: block; margin-top: 14px; font-weight: 600; }
  label small { font-weight: 400; color: #9aa3ad; }
  input, textarea { width: 100%; margin-top: 6px; padding: 10px 12px; border-radius: 10px; border: 1px solid #323a44; background: #0b0d10; color: inherit; font: 15px ui-monospace, Consolas, monospace; }
  textarea { min-height: 76px; resize: vertical; }
  input:focus, textarea:focus { outline: 2px solid #8ab4f8; outline-offset: 1px; }
  .mal input, .mal textarea { border-color: #e5534b; }
  .error { color: #ff938a; font-size: 14px; margin-top: 4px; min-height: 0; }
  .dos { display: grid; grid-template-columns: 1fr 1fr; gap: 12px; }
  button { margin-top: 22px; width: 100%; height: 54px; border-radius: 12px; border: 1px solid #3d6fd9; background: #2456c7; color: #fff; font: 600 17px system-ui, "Segoe UI", sans-serif; cursor: pointer; }
  button:disabled { opacity: .6; cursor: default; }
  #estado { margin-top: 16px; padding: 14px 16px; border-radius: 12px; display: none; }
  #estado.ok { display: block; background: #12261a; border: 1px solid #2c6e45; }
  #estado.fallo { display: block; background: #2b1614; border: 1px solid #8a3a33; }
  details { margin-top: 12px; }
  summary { cursor: pointer; color: #9aa3ad; }
</style>
</head>
<body>
<main>
  <h1>Configurar el panel del celular</h1>
  <p class="tenue">${ctx.primerArranque
    ? 'Es la primera vez que abres el panel. Llena lo que quieras usar y pulsa <b>Guardar</b>: todo es opcional y se puede cambiar después.'
    : 'Cambia lo que necesites y pulsa <b>Guardar</b>. Esta página solo abre en esta PC.'}</p>

  <form id="f" autocomplete="off">
    <div class="tarjeta">
      <h2>1. Discord <span class="tenue">(opcional)</span></h2>
      <p>Sirve para ver en el celular quién está en tu llamada de voz y silenciarte desde ahí. Discord pide que
        cada persona cree su propia «aplicación» (es gratis y se hace una sola vez):</p>
      <ol>
        <li>Entra a <a href="https://discord.com/developers/applications" target="_blank" rel="noopener noreferrer">discord.com/developers/applications</a>
          con <b>la misma cuenta</b> que usas en el Discord de esta PC.</li>
        <li>Pulsa <b>New Application</b>, ponle un nombre (por ejemplo «Panel») y créala.</li>
        <li>En el menú de la izquierda abre <b>OAuth2</b>. Ahí están los dos datos:
          <b>Client ID</b> (botón <i>Copy</i>) y <b>Client Secret</b> (pulsa <b>Reset Secret</b> y luego <i>Copy</i>;
          solo se muestra una vez).</li>
        <li>En esa misma página, en <b>Redirects</b>, pulsa <b>Add Redirect</b>, escribe exactamente
          <code>http://localhost</code> y pulsa <b>Save Changes</b>.</li>
        <li>Pega aquí abajo el Client ID y el Client Secret y guarda.</li>
      </ol>
      <div id="c-clientId">
        <label for="clientId">Client ID <small>(solo números)</small></label>
        <input id="clientId" name="clientId" inputmode="numeric" spellcheck="false" placeholder="123456789012345678" value="${esc(v.clientId)}">
        <div class="error"></div>
      </div>
      <div id="c-clientSecret">
        <label for="clientSecret">Client Secret <small>${v.haySecreto ? '(ya hay uno guardado: déjalo vacío para conservarlo)' : '(se guarda solo en esta PC)'}</small></label>
        <input id="clientSecret" name="clientSecret" type="password" spellcheck="false" autocomplete="new-password" placeholder="${v.haySecreto ? '•••••••• guardado' : 'pega aquí el Client Secret'}">
        <div class="error"></div>
      </div>
      <p class="tenue">Después de guardar: abre Discord en la PC, y en el celular toca <b>Conectar Discord</b> en el widget
        «Discord (llamada de voz)» del Escritorio (si no lo ves: Escritorio → ✎ → Agregar widget). En Discord saldrá un
        aviso: pulsa <b>Autorizar</b>. Solo se pide una vez.</p>
      <p class="tenue">Para no usar Discord, deja los dos campos vacíos.</p>
    </div>

    <div class="tarjeta">
      <h2>2. Clima <span class="tenue">(opcional)</span></h2>
      <div id="c-ciudad">
        <label for="ciudad">Ciudad</label>
        <input id="ciudad" name="ciudad" style="font-family: inherit" placeholder="Por ejemplo: Guadalajara" value="${esc(v.ciudad)}">
        <div class="error"></div>
      </div>
      <details${v.lat && !v.ciudad ? ' open' : ''}>
        <summary>Mi ciudad no aparece: escribir las coordenadas</summary>
        <div id="c-lat">
          <div class="dos">
            <div><label for="lat">Latitud</label><input id="lat" name="lat" inputmode="decimal" placeholder="20.67" value="${esc(v.ciudad ? '' : v.lat)}"></div>
            <div><label for="lon">Longitud</label><input id="lon" name="lon" inputmode="decimal" placeholder="-103.35" value="${esc(v.ciudad ? '' : v.lon)}"></div>
          </div>
          <div class="error"></div>
        </div>
      </details>
    </div>

    <div class="tarjeta">
      <h2>3. Carpetas <span class="tenue">(opcional)</span></h2>
      <div id="c-carpetasFotos">
        <label for="carpetasFotos">Carpetas de fotos <small>(una por línea; salen en el modo descanso del celular)</small></label>
        <textarea id="carpetasFotos" name="carpetasFotos" spellcheck="false" placeholder="D:\\Fotos">${esc(v.carpetasFotos.join('\n'))}</textarea>
        <div class="error"></div>
      </div>
      <div id="c-carpetasVideo">
        <label for="carpetasVideo">Carpetas de video <small>(una por línea; se ven en la pestaña Videos)</small></label>
        <textarea id="carpetasVideo" name="carpetasVideo" spellcheck="false" placeholder="D:\\Videos">${esc(v.carpetasVideo.join('\n'))}</textarea>
        <div class="error"></div>
      </div>
      <p class="tenue">Copia la ruta desde el Explorador de archivos: clic en la barra de dirección de la carpeta y Ctrl+C.</p>
    </div>

    <button id="guardar" type="submit">Guardar</button>
    <div id="estado" role="status"></div>
  </form>
</main>
<script type="application/json" id="datos">${datos}</script>
<script>
'use strict';
const DATOS = JSON.parse(document.getElementById('datos').textContent);
const f = document.getElementById('f'), boton = document.getElementById('guardar'), estado = document.getElementById('estado');
const CAMPOS = ['clientId', 'clientSecret', 'ciudad', 'lat', 'carpetasFotos', 'carpetasVideo'];
function decir(clase, lineas) {
  estado.className = clase;
  estado.textContent = '';
  for (const l of lineas) { const p = document.createElement('p'); p.textContent = l; estado.append(p); }
}
function marcar(errores) {
  for (const c of CAMPOS) {
    const caja = document.getElementById('c-' + c);
    caja.classList.toggle('mal', Boolean(errores[c]));
    caja.querySelector('.error').textContent = errores[c] || '';
  }
}
const dormir = (ms) => new Promise((ok) => setTimeout(ok, ms));
// Espera a que el panel vuelva a contestar (se reinicia solo al guardar).
async function esperarPanel() {
  await dormir(1500);
  for (let i = 0; i < 40; i++) {
    try { const r = await fetch('/favicon.ico', { cache: 'no-store' }); if (r.status === 204) return true; } catch (e) { /* todavía no */ }
    await dormir(750);
  }
  return false;
}
f.addEventListener('submit', async (e) => {
  e.preventDefault();
  boton.disabled = true;
  marcar({});
  decir('ok', ['Guardando…']);
  const cuerpo = {};
  for (const el of f.querySelectorAll('input, textarea')) cuerpo[el.name] = el.value;
  let r;
  try {
    const resp = await fetch('/configurar/guardar', { method: 'POST', headers: { 'Content-Type': 'application/json', 'X-Configurar-Token': DATOS.token }, body: JSON.stringify(cuerpo) });
    r = await resp.json();
  } catch (err) {
    boton.disabled = false;
    return decir('fallo', ['No pude hablar con el panel. ¿Sigue abierta su ventana? Si la cerraste, vuelve a abrir iniciar.cmd y recarga esta página.']);
  }
  if (!r.ok) {
    boton.disabled = false;
    marcar(r.errores || {});
    const primero = CAMPOS.find((c) => r.errores && r.errores[c]);
    if (primero) document.getElementById('c-' + primero).scrollIntoView({ behavior: 'smooth', block: 'center' });
    return decir('fallo', [(r.errores && r.errores.general) || 'Revisa lo marcado en rojo y vuelve a guardar.']);
  }
  document.getElementById('clientSecret').value = '';
  const hecho = ['Guardado.'];
  if (r.lugar) hecho.push('Clima: ' + r.lugar + '.');
  hecho.push(r.discord ? 'Discord: configurado. Falta tocar «Conectar Discord» en el celular y autorizar en Discord de la PC.' : 'Discord: apagado.');
  for (const a of r.avisos || []) hecho.push(a);
  if (!DATOS.primer && !DATOS.reinicioSolo) {
    boton.disabled = false;
    hecho.push('Para que el panel tome los cambios, cierra su ventana y vuelve a abrir iniciar.cmd.');
    return decir('ok', hecho);
  }
  decir('ok', hecho.concat(DATOS.primer ? 'Arrancando el panel…' : 'Reiniciando el panel…'));
  const listo = await esperarPanel();
  boton.disabled = false;
  decir(listo ? 'ok' : 'fallo', hecho.concat(listo
    ? 'El panel ya está funcionando. Conecta el celular por USB: se abre solo en su Chrome. Ya puedes cerrar esta pestaña.'
    : 'El panel no contestó. Mira su ventana negra: ahí dice qué pasó.'));
});
</script>
</body>
</html>
`;
}

function leerCuerpo(req, max) {
  return new Promise((ok, err) => {
    const partes = []; let n = 0;
    req.on('data', (d) => { n += d.length; if (n > max) { err(new Error('demasiado grande')); req.destroy(); } else partes.push(d); });
    req.on('end', () => ok(Buffer.concat(partes)));
    req.on('error', err);
  });
}

// Atiende /configurar y /configurar/guardar. Quien llama ya comprobó el Host y que la petición
// viene de la PC. ctx: { raiz, token, primerArranque, reinicioSolo, alGuardar() }.
function atender(req, res, url, ctx) {
  const json = (codigo, datos) => { res.writeHead(codigo, { 'Content-Type': 'application/json', 'Cache-Control': 'no-store' }); res.end(JSON.stringify(datos)); };
  if (req.method === 'GET' && url.pathname === '/configurar') {
    res.writeHead(200, {
      'Content-Type': 'text/html; charset=utf-8', 'Cache-Control': 'no-store',
      'Content-Security-Policy': "default-src 'none'; script-src 'unsafe-inline'; style-src 'unsafe-inline'; connect-src 'self'; form-action 'none'; frame-ancestors 'none'",
      'X-Content-Type-Options': 'nosniff', 'Referrer-Policy': 'no-referrer',
    });
    return res.end(pagina(ctx));
  }
  if (req.method === 'POST' && url.pathname === '/configurar/guardar') {
    // Token de la página + JSON obligatorio: otra web abierta en la PC no puede hacer este POST.
    const dado = Buffer.from(String(req.headers['x-configurar-token'] || '')), bueno = Buffer.from(ctx.token);
    if (dado.length !== bueno.length || !crypto.timingSafeEqual(dado, bueno)) { req.resume(); return json(403, { ok: false, errores: { general: 'La página caducó: recárgala (F5) y vuelve a guardar' } }); }
    if (!/^application\/json\b/i.test(req.headers['content-type'] || '')) { req.resume(); return json(415, { ok: false, errores: { general: 'Petición inválida' } }); }
    leerCuerpo(req, MAX_CUERPO).then(async (buf) => {
      let d;
      try { d = JSON.parse(buf.toString('utf8')); } catch { return json(400, { ok: false, errores: { general: 'Petición inválida' } }); }
      const r = await guardar(ctx.raiz, d);
      if (r.ok) {
        log(`Configuración guardada (Discord: ${r.discord ? 'sí' : 'no'}; clima: ${r.lugar || 'sin ciudad'})`);
        res.once('finish', () => ctx.alGuardar());
      }
      json(r.ok ? 200 : 400, r);
    }).catch((e) => json(e.message === 'demasiado grande' ? 413 : 500, { ok: false, errores: { general: 'No se pudo guardar' } }));
    return;
  }
  req.resume();
  res.writeHead(404); res.end();
}

// Primer arranque (no hay config.json): un servidor mínimo, solo en 127.0.0.1, que no hace más
// que servir esta página. Al guardar se cierra y llama a alGuardar(), que arranca el panel.
function primerArranque({ raiz, puerto, abrirNavegador, alGuardar }) {
  const hosts = new Set([`localhost:${puerto}`, `127.0.0.1:${puerto}`]);
  const direccion = `http://localhost:${puerto}/configurar`;
  const ctx = {
    raiz, token: crypto.randomBytes(16).toString('hex'), primerArranque: true, reinicioSolo: true,
    alGuardar: () => {
      log('Arrancando el panel…');
      servidor.close(() => alGuardar());
      servidor.closeAllConnections();
    },
  };
  const servidor = http.createServer((req, res) => {
    if (!hosts.has(req.headers.host)) { res.writeHead(421); return res.end(); } // contra DNS rebinding
    const url = new URL(req.url, 'http://localhost');
    if (req.method === 'GET' && url.pathname === '/') { res.writeHead(302, { Location: '/configurar', 'Cache-Control': 'no-store' }); return res.end(); }
    // 404 (y no 204): así la página distingue este servidor del panel ya arrancado.
    if (url.pathname === '/favicon.ico') { res.writeHead(404, { 'Cache-Control': 'no-store' }); return res.end(); }
    atender(req, res, url, ctx);
  });
  servidor.on('error', (e) => {
    if (e.code === 'EADDRINUSE') log(`El puerto ${puerto} ya está en uso: ¿el panel ya está abierto en otra ventana?`);
    else log('Error del servidor:', e.message);
    process.exit(1);
  });
  servidor.listen(puerto, '127.0.0.1', () => {
    log('Primer arranque: falta configurar el panel.');
    log(`Abre en el navegador de esta PC:  ${direccion}`);
    if (abrirNavegador) {
      // explorer.exe abre la dirección con el navegador predeterminado.
      try { spawn('explorer.exe', [direccion], { detached: true, stdio: 'ignore' }).unref(); } catch { /* se abre a mano */ }
    }
  });
}

module.exports = { atender, primerArranque, guardar, valoresActuales, validarDiscord, escribirDiscord, validarClima, resolverClima };
