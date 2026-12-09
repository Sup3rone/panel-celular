'use strict';
// Actualizar el panel desde los Releases de GitHub (botón «Buscar actualización» de la ventanita).
//
// - La versión instalada sale del archivo VERSION que el Release mete en el zip. Sin VERSION
//   (una copia de git, la de quien lo programa) no se actualiza desde aquí: se usa git.
// - Solo se descarga de GitHub (HTTPS) el archivo panel-pc-<versión>.zip del último Release.
// - Antes de copiar se guarda en respaldos\ todo lo que se va a reemplazar.
// - Solo se copia código: los datos de cada quien (config.json, preferencias, Discord,
//   equipos emparejados, certificado…) nunca vienen en el zip y, por si acaso, se saltan.
// - Al terminar, la ventanita reinicia el panel (iniciar.cmd lo vuelve a lanzar).

const fs = require('fs');
const os = require('os');
const path = require('path');
const crypto = require('crypto');
const { execFile } = require('child_process');

const REPO = 'Sup3rone/panel-celular';
const API = `https://api.github.com/repos/${REPO}/releases/latest`;
const MAX_ZIP = 60 * 1024 * 1024;
const NOMBRE_ZIP = /^panel-pc-(\d+\.\d+\.\d+)\.zip$/;
// Nunca se reemplazan (aunque un zip los trajera): son datos de esta instalación.
const PROTEGIDOS = new Set(['config.json', 'preferencias.json', '.secreto-hook', 'discord-secreto.json', 'discord-token.json',
  'equipos-emparejados.json', 'equipos-wifi.json', 'certificado-wifi.pem', 'eventos.jsonl', 'zona-wifi.json']);
const CARPETAS_PROTEGIDAS = new Set(['respaldos', '.ventana-pc', 'gnirehtet', 'node_modules', '.git', 'capturas']);
// Hosts de los que puede venir la descarga (GitHub redirige los archivos a su CDN).
const HOST_BUENO = (h) => h === 'github.com' || h === 'api.github.com' || h.endsWith('.githubusercontent.com');

const comparar = (a, b) => {
  const x = a.split('.').map(Number), y = b.split('.').map(Number);
  for (let i = 0; i < 3; i++) if ((x[i] || 0) !== (y[i] || 0)) return (x[i] || 0) - (y[i] || 0);
  return 0;
};

function crear({ raiz, log }) {
  const desarrollo = fs.existsSync(path.join(raiz, '.git'));
  let version = null;
  try { version = fs.readFileSync(path.join(raiz, 'VERSION'), 'utf8').trim(); } catch { /* copia sin VERSION */ }
  if (version && !/^\d+\.\d+\.\d+$/.test(version)) version = null;

  // Lo que ve la ventanita (va dentro del estado que pide cada 2 s).
  const est = { version, desarrollo, buscando: false, revisado: 0, ultima: null, notas: '', hay: false, error: '', instalando: false, paso: '' };
  let info = null; // { version, url, tamano } del último Release revisado

  async function pedirJson(url) {
    const r = await fetch(url, { headers: { Accept: 'application/vnd.github+json', 'User-Agent': 'panel-celular' }, signal: AbortSignal.timeout(15000) });
    if (r.status === 404) throw new Error('No encontré versiones publicadas (¿el repositorio es privado o no tiene Releases?)');
    if (r.status === 403 || r.status === 429) throw new Error('GitHub pidió esperar un rato (límite de consultas). Prueba más tarde.');
    if (!r.ok) throw new Error(`GitHub respondió ${r.status}`);
    return r.json();
  }

  async function buscar() {
    if (est.buscando || est.instalando) return;
    est.buscando = true; est.error = '';
    try {
      const rel = await pedirJson(API);
      const v = String(rel.tag_name || '').replace(/^v/, '');
      if (!/^\d+\.\d+\.\d+$/.test(v)) throw new Error(`El último Release (${rel.tag_name}) no tiene una versión válida`);
      const zip = (rel.assets || []).find((a) => NOMBRE_ZIP.test(a.name) && NOMBRE_ZIP.exec(a.name)[1] === v);
      if (!zip) throw new Error(`El Release v${v} no trae el zip de la PC`);
      info = { version: v, url: zip.browser_download_url, tamano: zip.size };
      est.ultima = v;
      est.notas = String(rel.body || '').slice(0, 1500);
      est.hay = !version || comparar(v, version) > 0;
      est.revisado = Date.now();
    } catch (e) {
      est.error = e.name === 'TimeoutError' ? 'GitHub no contestó (¿hay internet?)' : e.message;
    } finally { est.buscando = false; }
  }

  async function descargar(url, destino) {
    let actual = url;
    // Se siguen las redirecciones a mano para comprobar a qué host va cada una.
    for (let i = 0; i < 5; i++) {
      const u = new URL(actual);
      if (u.protocol !== 'https:' || !HOST_BUENO(u.hostname)) throw new Error(`Descarga desde un sitio no esperado (${u.hostname})`);
      const r = await fetch(actual, { redirect: 'manual', headers: { 'User-Agent': 'panel-celular', Accept: 'application/octet-stream' }, signal: AbortSignal.timeout(120000) });
      if (r.status >= 300 && r.status < 400 && r.headers.get('location')) { actual = new URL(r.headers.get('location'), actual).href; continue; }
      if (!r.ok) throw new Error(`La descarga falló (${r.status})`);
      const buf = Buffer.from(await r.arrayBuffer());
      if (buf.length > MAX_ZIP) throw new Error('El zip es demasiado grande');
      if (buf.length < 4 || buf.readUInt32LE(0) !== 0x04034b50) throw new Error('Lo descargado no es un zip');
      fs.writeFileSync(destino, buf);
      return buf.length;
    }
    throw new Error('Demasiadas redirecciones');
  }

  const descomprimir = (zip, carpeta) => new Promise((ok, mal) => {
    // Expand-Archive (PowerShell) ya rechaza rutas que se salen de la carpeta; igual se revisa después.
    const ps = `$ErrorActionPreference='Stop'; Expand-Archive -LiteralPath $env:PANEL_ZIP -DestinationPath $env:PANEL_DESTINO -Force`;
    execFile('powershell.exe', ['-NoProfile', '-NonInteractive', '-ExecutionPolicy', 'Bypass', '-Command', ps],
      { env: { ...process.env, PANEL_ZIP: zip, PANEL_DESTINO: carpeta }, windowsHide: true, timeout: 120000 },
      (err, _so, se) => (err ? mal(new Error(`No se pudo descomprimir: ${(se || err.message).trim().split('\n')[0]}`)) : ok()));
  });

  // Lista los archivos (rutas relativas con "/") de una carpeta, sin seguir enlaces.
  function listar(base) {
    const salida = [];
    const pila = [''];
    while (pila.length) {
      const rel = pila.pop();
      for (const e of fs.readdirSync(path.join(base, rel), { withFileTypes: true })) {
        const r = rel ? `${rel}/${e.name}` : e.name;
        if (e.isSymbolicLink()) throw new Error(`El zip trae un enlace (${r})`);
        if (e.isDirectory()) pila.push(r); else if (e.isFile()) salida.push(r);
      }
    }
    return salida;
  }

  async function instalar() {
    if (desarrollo) throw Object.assign(new Error('Esta copia es de git: actualízala con «git pull», no desde aquí.'), { codigo: 409 });
    if (!info || !est.hay) throw Object.assign(new Error('No hay una versión nueva que instalar'), { codigo: 409 });
    if (est.instalando) throw Object.assign(new Error('Ya se está actualizando'), { codigo: 409 });
    est.instalando = true; est.error = '';
    const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'panel-actualizacion-'));
    try {
      est.paso = `Descargando la versión ${info.version}…`;
      const zip = path.join(tmp, 'panel.zip');
      await descargar(info.url, zip);
      est.paso = 'Descomprimiendo…';
      const dentro = path.join(tmp, 'x');
      await descomprimir(zip, dentro);
      const nueva = path.join(dentro, 'panel-celular');
      const v = (() => { try { return fs.readFileSync(path.join(nueva, 'VERSION'), 'utf8').trim(); } catch { return ''; } })();
      if (v !== info.version) throw new Error('El zip no es el esperado (no trae la versión correcta)');
      for (const f of ['server.js', 'worker.ps1', 'iniciar.cmd', 'public/index.html']) {
        if (!fs.existsSync(path.join(nueva, f))) throw new Error(`Al zip le falta ${f}`);
      }
      const archivos = listar(nueva).filter((r) => {
        const partes = r.split('/');
        return !partes.includes('..') && !PROTEGIDOS.has(r) && !CARPETAS_PROTEGIDAS.has(partes[0]);
      });

      est.paso = 'Guardando una copia de la versión actual…';
      const respaldo = path.join(raiz, 'respaldos', `antes-de-${info.version}-${new Date().toISOString().slice(0, 10)}-${crypto.randomBytes(2).toString('hex')}`);
      for (const r of archivos) {
        const actual = path.join(raiz, r);
        if (!fs.existsSync(actual)) continue;
        fs.mkdirSync(path.dirname(path.join(respaldo, r)), { recursive: true });
        fs.copyFileSync(actual, path.join(respaldo, r));
      }

      est.paso = 'Copiando la versión nueva…';
      const raizReal = fs.realpathSync(raiz);
      for (const r of archivos) {
        const destino = path.join(raizReal, r);
        if (!destino.startsWith(raizReal + path.sep)) throw new Error(`Ruta no permitida en el zip: ${r}`);
        fs.mkdirSync(path.dirname(destino), { recursive: true });
        fs.copyFileSync(path.join(nueva, r), destino);
      }
      log(`Actualización: ${version || 'sin versión'} → ${info.version} (${archivos.length} archivos; copia de antes en ${path.relative(raiz, respaldo)})`);
      version = info.version; est.version = version; est.hay = false;
      est.paso = 'Listo. Reiniciando el panel…';
      return { version };
    } catch (e) {
      est.paso = ''; est.error = e.message;
      throw e;
    } finally {
      est.instalando = false;
      fs.rm(tmp, { recursive: true, force: true }, () => {});
    }
  }

  return { estado: () => ({ ...est }), buscar, instalar };
}

module.exports = { crear, comparar };
