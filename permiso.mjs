// Hook PermissionRequest de Claude Code: manda la pregunta de permiso al panel del celular
// y espera la respuesta. Si el panel no está abierto, si nadie contesta a tiempo o si eliges
// "Responder en la PC", termina sin decidir y Claude Code muestra su diálogo normal.
// Solo habla con 127.0.0.1 (el propio panel); nunca sale a internet.
import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const RAIZ = dirname(fileURLToPath(import.meta.url));

async function main() {
  let raw = '';
  for await (const parte of process.stdin) raw += parte;
  const e = JSON.parse(raw || '{}');

  let secreto, config;
  try {
    secreto = readFileSync(join(RAIZ, '.secreto-hook'), 'utf8').trim();
    config = JSON.parse(readFileSync(join(RAIZ, 'config.json'), 'utf8'));
  } catch { return; } // panel nunca iniciado
  if (!config.permisosDesdeCelular) return;

  const espera = ((config.permisosSegundos || 45) + 5) * 1000;
  let r;
  try {
    r = await fetch(`http://127.0.0.1:${config.puerto || 8765}/api/permiso`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'X-Hook-Secret': secreto },
      body: JSON.stringify({ cwd: e.cwd, session_id: e.session_id, tool_name: e.tool_name, tool_input: e.tool_input }),
      signal: AbortSignal.timeout(espera),
    });
  } catch { return; } // panel cerrado: diálogo normal
  if (!r.ok) return;
  const { decision } = await r.json();

  if (decision === 'allow') {
    process.stdout.write(JSON.stringify({
      hookSpecificOutput: { hookEventName: 'PermissionRequest', decision: { behavior: 'allow' } },
    }));
  } else if (decision === 'deny') {
    process.stdout.write(JSON.stringify({
      hookSpecificOutput: {
        hookEventName: 'PermissionRequest',
        decision: { behavior: 'deny', message: 'El usuario lo denegó desde el panel del celular.' },
      },
    }));
  }
}

main().catch(() => {}); // cualquier fallo: sin decisión, diálogo normal en la PC
