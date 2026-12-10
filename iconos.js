'use strict';
// Iconos de línea del panel: la ÚNICA copia. server.js los incrusta en public/index.html (el
// panel del celular) y pc.js en public/pc.html (la ventanita), en el marcador {{ICONOS}}; aquí
// también se decide qué icono lleva un botón de config.json que no dice ninguno.
//
// Dibujo propio (no vienen de ninguna biblioteca): lienzo de 24 × 24, solo trazo (el color es
// `currentColor`, así toman el del tema), grosor y puntas iguales en todos. Cada icono es el
// interior de un <svg viewBox="0 0 24 24">; quien lo pinta pone fill="none" y el trazo.
// El nombre es lo que se escribe en "icono" de config.json (máximo 16 caracteres).
const BOCINA = '<path d="M4 9.5v5h3.5l4.5 4v-13l-4.5 4z"/>';
const MONITOR = '<rect x="3" y="4" width="18" height="12.5" rx="2.5"/><path d="M12 16.5v4M8 20.5h8"/>';
const ICONOS = {
  // Sonido y reproducción
  'volumen-mas': { n: 'Subir volumen', d: BOCINA + '<path d="M15.5 12h5.5M18.25 9.25v5.5"/>' },
  'volumen-menos': { n: 'Bajar volumen', d: BOCINA + '<path d="M15.5 12h5.5"/>' },
  silencio: { n: 'Silencio', d: BOCINA + '<path d="M16 9.5l5 5M21 9.5l-5 5"/>' },
  volumen: { n: 'Volumen', d: BOCINA + '<path d="M15.5 9.2a4 4 0 0 1 0 5.6M18 6.7a7.6 7.6 0 0 1 0 10.6"/>' },
  play: { n: 'Reproducir', d: '<path d="M8 5.5v13l10.5-6.5z"/>' },
  pausa: { n: 'Pausa', d: '<path d="M8.5 5.5v13M15.5 5.5v13"/>' },
  'play-pausa': { n: 'Reproducir o pausar', d: '<path d="M3.5 6.5v11l8.5-5.5zM16 6.5v11M20 6.5v11"/>' },
  siguiente: { n: 'Siguiente', d: '<path d="M6 5.5v13l9.5-6.5zM18.5 5.5v13"/>' },
  anterior: { n: 'Anterior', d: '<path d="M18 5.5v13L8.5 12zM5.5 5.5v13"/>' },
  musica: { n: 'Música', d: '<path d="M9 17.5v-12l10-2v12"/><circle cx="6.5" cy="17.5" r="2.5"/><circle cx="16.5" cy="15.5" r="2.5"/>' },
  audifonos: { n: 'Audífonos', d: '<path d="M4.5 14v-2a7.5 7.5 0 0 1 15 0v2"/><rect x="3.5" y="13.5" width="4" height="6.5" rx="1.5"/><rect x="16.5" y="13.5" width="4" height="6.5" rx="1.5"/>' },
  microfono: { n: 'Micrófono', d: '<rect x="9" y="3" width="6" height="11" rx="3"/><path d="M5.5 11.5a6.5 6.5 0 0 0 13 0M12 18v3M8.5 21h7"/>' },
  spotify: { n: 'Spotify', d: '<circle cx="12" cy="12" r="9"/><path d="M7.4 9.5c3.3-1 6.8-.7 9.6 1M8 12.7c2.7-.8 5.4-.5 7.7.9M8.7 15.7c2-.5 3.9-.3 5.6.7"/>' },
  // Pantalla e imagen
  camara: { n: 'Cámara', d: '<path d="M3.5 8.5a2 2 0 0 1 2-2h2l1.5-2.5h6l1.5 2.5h2a2 2 0 0 1 2 2v8.5a2 2 0 0 1-2 2h-13a2 2 0 0 1-2-2z"/><circle cx="12" cy="12.5" r="3.5"/>' },
  captura: { n: 'Captura de pantalla', d: '<path d="M4 8.5v-2.5a2 2 0 0 1 2-2h2.5M15.5 4h2.5a2 2 0 0 1 2 2v2.5M20 15.5v2.5a2 2 0 0 1-2 2h-2.5M8.5 20h-2.5a2 2 0 0 1-2-2v-2.5"/><circle cx="12" cy="12" r="3"/>' },
  tijeras: { n: 'Recorte', d: '<circle cx="6.5" cy="6.5" r="2.5"/><circle cx="6.5" cy="17.5" r="2.5"/><path d="M8.5 8.2l11.5 9.8M8.5 15.8l11.5-9.8"/>' },
  foto: { n: 'Foto', d: '<rect x="3" y="4.5" width="18" height="15" rx="2.5"/><circle cx="8.5" cy="9.5" r="1.5"/><path d="M4 17l5-4.5 3.5 3 3-2.5 5 4"/>' },
  video: { n: 'Video', d: '<rect x="3" y="6" width="12.5" height="12" rx="2.5"/><path d="M15.5 10.5l5.5-3v9l-5.5-3"/>' },
  escritorio: { n: 'Escritorio', d: MONITOR },
  'pantalla-apagada': { n: 'Apagar pantalla', d: MONITOR + '<path d="M8.5 7.5l7 5.5"/>' },
  ventanas: { n: 'Ventanas', d: '<rect x="3" y="3.5" width="13" height="11" rx="2"/><path d="M16 9.5h3a2 2 0 0 1 2 2v7a2 2 0 0 1-2 2h-9a2 2 0 0 1-2-2v-4"/>' },
  brillo: { n: 'Brillo', d: '<circle cx="12" cy="12" r="4"/><path d="M12 2.5v2.5M12 19v2.5M2.5 12h2.5M19 12h2.5M5.3 5.3l1.8 1.8M16.9 16.9l1.8 1.8M5.3 18.7l1.8-1.8M16.9 7.1l1.8-1.8"/>' },
  // Energía y sistema
  candado: { n: 'Bloquear', d: '<rect x="5" y="10.5" width="14" height="10" rx="2"/><path d="M8 10.5v-3a4 4 0 0 1 8 0v3M12 14.5v2.5"/>' },
  apagar: { n: 'Apagar', d: '<path d="M12 3.5v8M7 6.3a7.5 7.5 0 1 0 10 0"/>' },
  reiniciar: { n: 'Reiniciar', d: '<path d="M19.5 12a7.5 7.5 0 1 1-2.2-5.3l2.7 2.7"/><path d="M20 4.4v5h-5"/>' },
  suspender: { n: 'Suspender', d: '<path d="M20 14.5a8.5 8.5 0 1 1-10.5-10.5 8 8 0 0 0 10.5 10.5z"/>' },
  ajustes: { n: 'Ajustes', d: '<path d="M4 7h8.5M17.5 7h2.5M4 17h2.5M11.5 17h8.5"/><circle cx="15" cy="7" r="2.5"/><circle cx="9" cy="17" r="2.5"/>' },
  engranaje: { n: 'Configuración', d: '<circle cx="12" cy="12" r="2.5"/><circle cx="12" cy="12" r="6.5"/><path d="M12 2.5v3M12 18.5v3M2.5 12h3M18.5 12h3M5.3 5.3l2.1 2.1M16.6 16.6l2.1 2.1M5.3 18.7l2.1-2.1M16.6 7.4l2.1-2.1"/>' },
  grafica: { n: 'Gráfica', d: '<path d="M4 4v16h16"/><path d="M8.5 16v-4M12.5 16v-8M16.5 16v-6"/>' },
  reloj: { n: 'Reloj', d: '<circle cx="12" cy="12" r="8.5"/><path d="M12 7v5l3.5 2"/>' },
  // Programas y lugares
  carpeta: { n: 'Carpeta', d: '<path d="M3.5 7a2 2 0 0 1 2-2h4l2 2.5h7a2 2 0 0 1 2 2v7.5a2 2 0 0 1-2 2h-13a2 2 0 0 1-2-2z"/>' },
  archivo: { n: 'Archivo', d: '<path d="M6.5 3h7l5 5v11a2 2 0 0 1-2 2h-10a2 2 0 0 1-2-2v-14a2 2 0 0 1 2-2z"/><path d="M13.5 3v5h5"/>' },
  web: { n: 'Navegador', d: '<circle cx="12" cy="12" r="8.5"/><path d="M3.5 12h17M12 3.5c2.5 2.4 3.6 5.2 3.6 8.5s-1.1 6.1-3.6 8.5c-2.5-2.4-3.6-5.2-3.6-8.5s1.1-6.1 3.6-8.5z"/>' },
  buscar: { n: 'Buscar', d: '<circle cx="10.5" cy="10.5" r="6"/><path d="M15 15l5.5 5.5"/>' },
  terminal: { n: 'Terminal', d: '<rect x="3" y="4.5" width="18" height="15" rx="2.5"/><path d="M7 9.5l3 2.5-3 2.5M12.5 15h4.5"/>' },
  codigo: { n: 'Código', d: '<path d="M8 7.5l-4.5 4.5 4.5 4.5M16 7.5l4.5 4.5-4.5 4.5M13.5 5l-3 14"/>' },
  discord: { n: 'Discord', d: '<path d="M7 5h10a3.5 3.5 0 0 1 3.5 3.5v5.5a3.5 3.5 0 0 1-3.5 3.5h-1l1.5 3-5.5-3h-5a3.5 3.5 0 0 1-3.5-3.5v-5.5a3.5 3.5 0 0 1 3.5-3.5z"/><path d="M9.3 10.5v1.5M14.7 10.5v1.5"/>' },
  mando: { n: 'Juego', d: '<path d="M7.5 7.5h9a5 5 0 0 1 5 5a4.5 4.5 0 0 1-8 2.8h-3a4.5 4.5 0 0 1-8-2.8a5 5 0 0 1 5-5z"/><path d="M7.5 10.5v3M6 12h3M15.5 10.8h.01M17.8 13h.01"/>' },
  chat: { n: 'Chat', d: '<path d="M5.5 4.5h13a2.5 2.5 0 0 1 2.5 2.5v8a2.5 2.5 0 0 1-2.5 2.5h-7.5l-5 3.5v-3.5h-.5a2.5 2.5 0 0 1-2.5-2.5v-8a2.5 2.5 0 0 1 2.5-2.5z"/>' },
  correo: { n: 'Correo', d: '<rect x="3" y="5" width="18" height="14" rx="2.5"/><path d="M3.5 7.5l8.5 6 8.5-6"/>' },
  calculadora: { n: 'Calculadora', d: '<rect x="5" y="3" width="14" height="18" rx="2.5"/><path d="M8.5 7.5h7M8.5 12h.01M12 12h.01M15.5 12h.01M8.5 16.5h.01M12 16.5h.01M15.5 16.5h.01"/>' },
  casa: { n: 'Casa', d: '<path d="M3.5 11l8.5-7 8.5 7"/><path d="M5.5 9.5v9.5a1.5 1.5 0 0 0 1.5 1.5h10a1.5 1.5 0 0 0 1.5-1.5v-9.5M10 20.5v-6h4v6"/>' },
  // Teclado y edición
  teclado: { n: 'Teclado', d: '<rect x="2.5" y="6" width="19" height="12" rx="2.5"/><path d="M6.5 10h.01M10.2 10h.01M13.8 10h.01M17.5 10h.01M8 14.5h8"/>' },
  copiar: { n: 'Copiar', d: '<rect x="8.5" y="8.5" width="12" height="12" rx="2.5"/><path d="M15.5 8.5v-2.5a2.5 2.5 0 0 0-2.5-2.5h-7a2.5 2.5 0 0 0-2.5 2.5v7a2.5 2.5 0 0 0 2.5 2.5h2.5"/>' },
  pegar: { n: 'Pegar', d: '<path d="M8.5 5h-1.5a2 2 0 0 0-2 2v12a2 2 0 0 0 2 2h10a2 2 0 0 0 2-2v-12a2 2 0 0 0-2-2h-1.5"/><rect x="8.5" y="3" width="7" height="4" rx="1.5"/><path d="M9 12.5h6M9 16.5h4"/>' },
  deshacer: { n: 'Deshacer', d: '<path d="M9 5.5l-4 4 4 4"/><path d="M5 9.5h9.5a5 5 0 0 1 0 10h-3.5"/>' },
  editar: { n: 'Editar', d: '<path d="M4 20l1-4.5 11.5-11.5a2.1 2.1 0 0 1 3 3l-11.5 11.5z"/>' },
  cerrar: { n: 'Cerrar', d: '<path d="M6 6l12 12M18 6l-12 12"/>' },
  // Varios
  rayo: { n: 'Rayo (macro)', d: '<path d="M13.5 2.5l-8.5 11h6l-1 8 8.5-11h-6z"/>' },
  estrella: { n: 'Estrella', d: '<path d="M12 3.5l2.6 5.4 5.9.8-4.3 4.1 1 5.9-5.2-2.8-5.2 2.8 1-5.9-4.3-4.1 5.9-.8z"/>' },
  generico: { n: 'Genérico', d: '<rect x="4" y="4" width="16" height="16" rx="4"/><circle cx="12" cy="12" r="2.5"/>' },
};

// Emojis que config.json traía de fábrica (y los más comunes) → su icono de línea. Solo se usa
// si en Ajustes del celular está «Iconos del tema»; con «Emojis» cada botón se ve como se escribió.
// Las claves van sin el selector de variación (U+FE0F), que se quita antes de buscar.
const EMOJI_A_ICONO = {
  '🔊': 'volumen-mas', '🔉': 'volumen-menos', '🔈': 'volumen', '🔇': 'silencio', '▶': 'play', '⏸': 'pausa', '⏯': 'play-pausa',
  '⏭': 'siguiente', '⏮': 'anterior', '🎵': 'musica', '🎶': 'musica', '🎧': 'audifonos', '🎤': 'microfono', '🎙': 'microfono',
  '📷': 'camara', '📸': 'captura', '✂': 'tijeras', '🖼': 'foto', '🎬': 'video', '📺': 'video', '🖥': 'escritorio', '💻': 'escritorio',
  '🪟': 'ventanas', '☀': 'brillo', '🔆': 'brillo', '🔒': 'candado', '🔐': 'candado', '⏻': 'apagar', '🔌': 'apagar', '🔄': 'reiniciar',
  '🌙': 'suspender', '💤': 'suspender', '⚙': 'engranaje', '🛠': 'ajustes', '📊': 'grafica', '📈': 'grafica', '🕒': 'reloj', '⏰': 'reloj',
  '📁': 'carpeta', '📂': 'carpeta', '📄': 'archivo', '🌐': 'web', '🔍': 'buscar', '🔎': 'buscar', '⌨': 'teclado', '💬': 'chat',
  '✉': 'correo', '📧': 'correo', '🧮': 'calculadora', '🏠': 'casa', '📋': 'pegar', '↩': 'deshacer', '✏': 'editar', '✎': 'editar',
  '✖': 'cerrar', '❌': 'cerrar', '⚡': 'rayo', '⭐': 'estrella', '🌟': 'estrella', '🎮': 'mando', '🕹': 'mando',
};

// Icono para un botón de config.json que no trae "icono" (o lo trae vacío): se deduce de lo que
// hace. Es lo único que el celular llega a saber de la acción: una categoría, nunca las teclas
// ni la ruta.
const POR_TECLAS = [
  [/(^|\+)volume_up$/, 'volumen-mas'], [/(^|\+)volume_down$/, 'volumen-menos'], [/(^|\+)volume_mute$/, 'silencio'],
  [/(^|\+)play_pause$/, 'play-pausa'], [/(^|\+)next$/, 'siguiente'], [/(^|\+)prev$/, 'anterior'], [/(^|\+)stop$/, 'pausa'],
  [/^win\+shift\+s$/, 'tijeras'], [/printscreen$/, 'captura'], [/^win\+d$/, 'escritorio'], [/^win\+l$/, 'candado'],
  [/^(alt|win)\+tab$/, 'ventanas'], [/^alt\+f4$/, 'cerrar'], [/^ctrl\+shift\+esc$/, 'grafica'], [/^win\+e$/, 'carpeta'],
  [/^win\+i$/, 'engranaje'], [/^win\+(s|q)$/, 'buscar'], [/^ctrl\+c$/, 'copiar'], [/^ctrl\+(shift\+)?v$/, 'pegar'], [/^win\+v$/, 'pegar'],
  [/^ctrl\+z$/, 'deshacer'], [/^ctrl\+shift\+m$/, 'microfono'],
];
const POR_DESTINO = [
  [/spotify/, 'spotify'], [/discord/, 'discord'], [/youtu\.?be|netflix|twitch|vlc|\.(mp4|mkv|avi|mov|webm)$/, 'video'],
  [/whatsapp|telegram|messenger|slack|teams/, 'chat'], [/mail|outlook|correo/, 'correo'],
  [/steam|epicgames|riot|battle\.net|xbox|game|juego/, 'mando'], [/calc/, 'calculadora'],
  [/(^|[\\/])(code|cursor|devenv|idea64|sublime_text|notepad\+\+)(\.exe)?$|vscode/, 'codigo'],
  [/(^|[\\/])(cmd|powershell|pwsh|wt|windowsterminal)(\.exe)?$/, 'terminal'],
  [/\.(mp3|flac|wav|ogg|m4a)$/, 'musica'], [/\.(png|jpe?g|gif|webp|bmp)$/, 'foto'],
];
function iconoAutomatico(b) {
  if (!b || typeof b !== 'object') return 'generico';
  if (b.tipo === 'macro') return 'rayo';
  if (b.tipo === 'sistema') return b.accion === 'apagarPantalla' ? 'pantalla-apagada' : b.accion === 'hibernar' ? 'suspender' : 'apagar';
  if (b.tipo === 'teclas') {
    const t = String(b.teclas || '').toLowerCase().replace(/\s+/g, '');
    for (const [patron, icono] of POR_TECLAS) if (patron.test(t)) return icono;
    return 'teclado';
  }
  if (b.tipo === 'abrir') {
    const d = String(b.destino || '').toLowerCase().trim();
    for (const [patron, icono] of POR_DESTINO) if (patron.test(d)) return icono;
    if (/^[a-z][a-z0-9+.-]*:\/\//.test(d) || /^www\./.test(d)) return 'web';
    if (/\.(exe|lnk|bat|cmd|msi)$/.test(d)) return 'generico';
    if (/\.[a-z0-9]{1,5}$/.test(d)) return 'archivo';
    return 'carpeta';
  }
  return 'generico';
}

// Lo que se incrusta en las dos páginas (un JSON dentro de <script type="application/json">).
const paraPagina = () => JSON.stringify({ iconos: ICONOS, emoji: EMOJI_A_ICONO }).replace(/</g, '\\u003c');

module.exports = { ICONOS, EMOJI_A_ICONO, iconoAutomatico, paraPagina };
