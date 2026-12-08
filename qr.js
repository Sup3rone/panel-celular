'use strict';
// Generador de códigos QR propio, sin dependencias (ISO/IEC 18004): modo byte, corrección de
// errores nivel M, versiones 1 a 15 (hasta 412 bytes). Lo usa la ventanita de la PC para el QR
// de «Emparejar celular por Wi-Fi»: el servidor calcula los módulos y la página solo los dibuja.
//
//   generar('texto') -> { n, filas }   n = módulos por lado; filas = n cadenas de '0'/'1'
//                                       ('1' = módulo oscuro). No incluye el margen blanco.

// Nivel M, por versión: [códigos de corrección por bloque, bloques del grupo 1, datos por bloque
// del grupo 1, bloques del grupo 2 (cada uno con un dato más)].
const BLOQUES_M = [null,
  [10, 1, 16, 0], [16, 1, 28, 0], [26, 1, 44, 0], [18, 2, 32, 0], [24, 2, 43, 0],
  [16, 4, 27, 0], [18, 4, 31, 0], [22, 2, 38, 2], [22, 3, 36, 2], [26, 4, 43, 1],
  [30, 1, 50, 4], [22, 6, 36, 2], [22, 8, 37, 1], [24, 4, 40, 5], [24, 5, 41, 5]];
const VERSION_MAX = BLOQUES_M.length - 1;

// ---- Reed-Solomon sobre GF(256), polinomio 0x11D ----
const EXP = new Uint8Array(512), LOG = new Uint8Array(256);
for (let i = 0, x = 1; i < 255; i++) { EXP[i] = x; LOG[x] = i; x <<= 1; if (x & 0x100) x ^= 0x11d; }
for (let i = 255; i < 512; i++) EXP[i] = EXP[i - 255];
const mul = (a, b) => (a && b ? EXP[LOG[a] + LOG[b]] : 0);
function divisor(grado) {
  let g = [1];
  for (let i = 0; i < grado; i++) {
    const s = new Array(g.length + 1).fill(0);
    for (let j = 0; j < g.length; j++) { s[j] ^= g[j]; s[j + 1] ^= mul(g[j], EXP[i]); }
    g = s;
  }
  return g.slice(1); // sin el coeficiente principal (siempre 1)
}
function correccion(datos, grado) {
  const g = divisor(grado), r = new Array(grado).fill(0);
  for (const d of datos) {
    const f = d ^ r.shift();
    r.push(0);
    for (let i = 0; i < grado; i++) r[i] ^= mul(g[i], f);
  }
  return r;
}

const capacidad = (v) => { const [, b1, d1, b2] = BLOQUES_M[v]; return b1 * d1 + b2 * (d1 + 1); };
function centrosAlineacion(v) {
  if (v === 1) return [];
  const n = Math.floor(v / 7) + 2, lado = v * 4 + 17;
  const paso = Math.ceil((v * 4 + 4) / (n * 2 - 2)) * 2;
  const c = [6];
  for (let p = lado - 7; c.length < n; p -= paso) c.splice(1, 0, p);
  return c;
}

function generar(texto) {
  const bytes = Buffer.from(String(texto), 'utf8');
  let v = 1;
  // 4 bits de modo + 8 o 16 de longitud + los datos.
  while (v <= VERSION_MAX && Math.ceil((4 + (v < 10 ? 8 : 16) + bytes.length * 8) / 8) > capacidad(v)) v++;
  if (v > VERSION_MAX) throw new Error('El texto no cabe en el código QR');

  // ---- Datos ----
  const total = capacidad(v), bits = [];
  const poner = (valor, n) => { for (let i = n - 1; i >= 0; i--) bits.push((valor >>> i) & 1); };
  poner(4, 4); poner(bytes.length, v < 10 ? 8 : 16);
  for (const b of bytes) poner(b, 8);
  poner(0, Math.min(4, total * 8 - bits.length));
  while (bits.length % 8) bits.push(0);
  const datos = [];
  for (let i = 0; i < bits.length; i += 8) datos.push(parseInt(bits.slice(i, i + 8).join(''), 2));
  for (let relleno = 0xec; datos.length < total; relleno ^= 0xec ^ 0x11) datos.push(relleno);

  // ---- Bloques con su corrección, entrelazados ----
  const [ec, b1, d1, b2] = BLOQUES_M[v];
  const bloques = [];
  for (let i = 0, pos = 0; i < b1 + b2; i++) {
    const largo = d1 + (i < b1 ? 0 : 1), d = datos.slice(pos, pos + largo);
    pos += largo;
    bloques.push({ d, e: correccion(d, ec) });
  }
  const palabras = [];
  for (let i = 0; i <= d1; i++) for (const b of bloques) if (i < b.d.length) palabras.push(b.d[i]);
  for (let i = 0; i < ec; i++) for (const b of bloques) palabras.push(b.e[i]);

  // ---- Matriz: patrones fijos ----
  const n = v * 4 + 17;
  const m = Array.from({ length: n }, () => new Array(n).fill(false));
  const fijo = Array.from({ length: n }, () => new Array(n).fill(false));
  const pon = (x, y, oscuro) => { m[y][x] = Boolean(oscuro); fijo[y][x] = true; };
  for (let i = 0; i < n; i++) { pon(6, i, i % 2 === 0); pon(i, 6, i % 2 === 0); } // sincronía
  const buscador = (cx, cy) => {
    for (let dy = -4; dy <= 4; dy++) for (let dx = -4; dx <= 4; dx++) {
      const x = cx + dx, y = cy + dy, d = Math.max(Math.abs(dx), Math.abs(dy));
      if (x >= 0 && x < n && y >= 0 && y < n) pon(x, y, d !== 2 && d !== 4);
    }
  };
  buscador(3, 3); buscador(n - 4, 3); buscador(3, n - 4);
  const centros = centrosAlineacion(v);
  for (const cy of centros) for (const cx of centros) {
    if ((cx === 6 && cy === 6) || (cx === 6 && cy === n - 7) || (cx === n - 7 && cy === 6)) continue;
    for (let dy = -2; dy <= 2; dy++) for (let dx = -2; dx <= 2; dx++) pon(cx + dx, cy + dy, Math.max(Math.abs(dx), Math.abs(dy)) !== 1);
  }
  // Información de formato (nivel M = 00, máscara) con su BCH; se reescribe al elegir la máscara.
  const formato = (mascara) => {
    const d = (0 << 3) | mascara;
    let r = d;
    for (let i = 0; i < 10; i++) r = (r << 1) ^ ((r >>> 9) * 0x537);
    const f = ((d << 10) | r) ^ 0x5412;
    const bit = (i) => ((f >>> i) & 1) !== 0;
    for (let i = 0; i <= 5; i++) pon(8, i, bit(i));
    pon(8, 7, bit(6)); pon(8, 8, bit(7)); pon(7, 8, bit(8));
    for (let i = 9; i < 15; i++) pon(14 - i, 8, bit(i));
    for (let i = 0; i < 8; i++) pon(n - 1 - i, 8, bit(i));
    for (let i = 8; i < 15; i++) pon(8, n - 15 + i, bit(i));
    pon(8, n - 8, true); // módulo oscuro fijo
  };
  formato(0);
  if (v >= 7) { // información de versión
    let r = v;
    for (let i = 0; i < 12; i++) r = (r << 1) ^ ((r >>> 11) * 0x1f25);
    const f = (v << 12) | r;
    for (let i = 0; i < 18; i++) {
      const b = ((f >>> i) & 1) !== 0, a = n - 11 + (i % 3), c = Math.floor(i / 3);
      pon(a, c, b); pon(c, a, b);
    }
  }

  // ---- Datos en zigzag, de abajo a la derecha hacia arriba ----
  let i = 0;
  for (let der = n - 1; der >= 1; der -= 2) {
    if (der === 6) der = 5;
    for (let k = 0; k < n; k++) for (let j = 0; j < 2; j++) {
      const x = der - j, sube = ((der + 1) & 2) === 0, y = sube ? n - 1 - k : k;
      if (fijo[y][x]) continue;
      if (i < palabras.length * 8) m[y][x] = ((palabras[i >>> 3] >>> (7 - (i & 7))) & 1) !== 0;
      i++;
    }
  }

  // ---- Máscara: se prueba cada una y se queda la de menor penalización ----
  const MASCARAS = [
    (x, y) => (x + y) % 2 === 0, (x, y) => y % 2 === 0, (x, y) => x % 3 === 0, (x, y) => (x + y) % 3 === 0,
    (x, y) => (Math.floor(x / 3) + Math.floor(y / 2)) % 2 === 0, (x, y) => ((x * y) % 2) + ((x * y) % 3) === 0,
    (x, y) => (((x * y) % 2) + ((x * y) % 3)) % 2 === 0, (x, y) => (((x + y) % 2) + ((x * y) % 3)) % 2 === 0];
  const aplicar = (k) => { for (let y = 0; y < n; y++) for (let x = 0; x < n; x++) if (!fijo[y][x] && MASCARAS[k](x, y)) m[y][x] = !m[y][x]; };
  const penalizacion = () => {
    let p = 0, oscuros = 0;
    const linea = (leer) => {
      for (let a = 0; a < n; a++) {
        let igual = 1, historia = 0;
        for (let b = 0; b < n; b++) {
          const c = leer(a, b);
          if (b > 0) { if (c === leer(a, b - 1)) { igual++; if (igual === 5) p += 3; else if (igual > 5) p++; } else igual = 1; }
          // Patrón 1:1:3:1:1 con cuatro claros a un lado (parecido a un buscador).
          historia = ((historia << 1) | (c ? 1 : 0)) & 0x7ff;
          if (b >= 10 && (historia === 0x05d || historia === 0x5d0)) p += 40;
        }
      }
    };
    linea((y, x) => m[y][x]); linea((x, y) => m[y][x]);
    for (let y = 0; y < n; y++) for (let x = 0; x < n; x++) {
      if (m[y][x]) oscuros++;
      if (x < n - 1 && y < n - 1 && m[y][x] === m[y][x + 1] && m[y][x] === m[y + 1][x] && m[y][x] === m[y + 1][x + 1]) p += 3;
    }
    return p + Math.floor(Math.abs(oscuros * 20 - n * n * 10) / (n * n)) * 10;
  };
  let mejor = 0, minimo = Infinity;
  for (let k = 0; k < 8; k++) {
    aplicar(k); formato(k);
    const p = penalizacion();
    if (p < minimo) { minimo = p; mejor = k; }
    aplicar(k); // la máscara es un XOR: aplicarla otra vez la quita
  }
  aplicar(mejor); formato(mejor);
  return { n, version: v, mascara: mejor, filas: m.map((f) => f.map((c) => (c ? '1' : '0')).join('')) };
}

module.exports = { generar };
