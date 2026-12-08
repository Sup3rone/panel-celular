// Hook de Claude Code para el panel del celular.
// Anota en eventos.jsonl (junto a este archivo) cuándo una sesión empieza, recibe un pedido,
// termina de responder, necesita algo o se cierra. No usa la red y no guarda el contenido
// de la conversación: solo el evento, la carpeta y el aviso genérico de Claude Code.
import { appendFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const ARCHIVO = join(dirname(fileURLToPath(import.meta.url)), 'eventos.jsonl');

try {
  let raw = '';
  for await (const parte of process.stdin) raw += parte;
  const e = JSON.parse(raw || '{}');
  if (e.session_id && e.hook_event_name) {
    const linea = {
      t: Date.now(),
      evento: e.hook_event_name,
      sesion: e.session_id,
      cwd: e.cwd || null,
      transcript: e.transcript_path || null,
      mensaje: e.hook_event_name === 'Notification' ? String(e.message || '').slice(0, 200) : undefined,
      tipo: e.notification_type || e.source || e.reason || undefined,
    };
    appendFileSync(ARCHIVO, JSON.stringify(linea) + '\n');
  }
} catch {
  // Un hook del panel nunca debe molestar a Claude Code.
}
