'use strict';
// Certificado TLS propio del panel (para el acceso por Wi-Fi, ver "Wi-Fi con emparejamiento" en
// server.js). Autofirmado, hecho solo con el módulo crypto de Node: Node no trae cómo emitir un
// X.509, así que aquí se arma el DER a mano (clave ECDSA P-256, firma ecdsa-with-SHA256).
//
// Nadie confía en este certificado por su firma: la app lo acepta porque su huella SHA-256 es la
// que recibió al emparejar (en el QR). Por eso no lleva la IP de la PC ni caduca pronto.
// Se guarda (clave privada + certificado, PEM) en certificado-wifi.pem, junto a server.js; git
// lo ignora. Borrarlo = certificado nuevo en el siguiente arranque = hay que volver a emparejar.

const crypto = require('crypto');
const fs = require('fs');

// ---- DER mínimo ----
function der(etiqueta, ...partes) {
  const cuerpo = Buffer.concat(partes);
  const n = cuerpo.length;
  const largo = n < 0x80 ? [n] : n < 0x100 ? [0x81, n] : [0x82, n >> 8, n & 0xff];
  return Buffer.concat([Buffer.from([etiqueta, ...largo]), cuerpo]);
}
const SEQ = (...p) => der(0x30, ...p);
const OID = (hex) => der(0x06, Buffer.from(hex, 'hex'));
const entero = (buf) => der(0x02, buf[0] & 0x80 ? Buffer.concat([Buffer.from([0]), buf]) : buf);
// UTCTime hasta 2049; de 2050 en adelante, GeneralizedTime (RFC 5280).
function fecha(d) {
  const s = d.toISOString().replace(/[-:T]/g, '').slice(0, 14) + 'Z'; // AAAAMMDDhhmmssZ
  return d.getUTCFullYear() < 2050 ? der(0x17, Buffer.from(s.slice(2))) : der(0x18, Buffer.from(s));
}
const OID_ECDSA_SHA256 = '2a8648ce3d040302', OID_CN = '550403', OID_SAN = '551d11', OID_BASICAS = '551d13';

function crear() {
  const { publicKey, privateKey } = crypto.generateKeyPairSync('ec', { namedCurve: 'prime256v1' });
  const nombre = SEQ(der(0x31, SEQ(OID(OID_CN), der(0x0c, Buffer.from('Panel del celular')))));
  const serie = crypto.randomBytes(16); serie[0] = (serie[0] & 0x7f) | 0x40; // positivo y sin ceros al inicio
  const desde = new Date(Date.now() - 86400e3), hasta = new Date(desde); hasta.setUTCFullYear(desde.getUTCFullYear() + 20);
  const algoritmo = SEQ(OID(OID_ECDSA_SHA256));
  const extensiones = der(0xa3, SEQ(
    // basicConstraints (crítica): no es una autoridad.
    SEQ(OID(OID_BASICAS), der(0x01, Buffer.from([0xff])), der(0x04, SEQ())),
    // subjectAltName: un nombre fijo (la IP de la PC cambia; la app compara la huella, no el nombre).
    SEQ(OID(OID_SAN), der(0x04, SEQ(der(0x82, Buffer.from('panel-celular.local'))))),
  ));
  const tbs = SEQ(
    der(0xa0, der(0x02, Buffer.from([2]))), // v3
    entero(serie), algoritmo, nombre, SEQ(fecha(desde), fecha(hasta)), nombre,
    publicKey.export({ type: 'spki', format: 'der' }),
    extensiones,
  );
  const firma = crypto.sign('sha256', tbs, privateKey); // ECDSA, ya en DER
  const cert = SEQ(tbs, algoritmo, der(0x03, Buffer.from([0]), firma));
  const x509 = new crypto.X509Certificate(cert);
  if (!x509.verify(publicKey)) throw new Error('el certificado generado no pasa su propia verificación');
  return { clave: privateKey.export({ type: 'pkcs8', format: 'pem' }), cert: x509.toString() };
}

// Lee el certificado guardado o, si no hay (o no sirve), crea uno y lo guarda.
// Devuelve { clave, cert (PEM), huella (SHA-256 del DER, Buffer de 32 bytes), nuevo }.
function cargar(archivo) {
  let par = null, nuevo = false;
  try {
    const texto = fs.readFileSync(archivo, 'utf8');
    const clave = /-----BEGIN PRIVATE KEY-----[\s\S]+?-----END PRIVATE KEY-----/.exec(texto);
    const cert = /-----BEGIN CERTIFICATE-----[\s\S]+?-----END CERTIFICATE-----/.exec(texto);
    if (clave && cert) {
      const x = new crypto.X509Certificate(cert[0]);
      if (x.checkPrivateKey(crypto.createPrivateKey(clave[0])) && new Date(x.validTo) > new Date()) par = { clave: clave[0], cert: cert[0] };
    }
  } catch (e) { if (e.code !== 'ENOENT') par = null; }
  if (!par) {
    par = crear(); nuevo = true;
    const tmp = archivo + '.tmp';
    fs.writeFileSync(tmp, par.clave.trim() + '\n' + par.cert.trim() + '\n', { mode: 0o600 });
    fs.renameSync(tmp, archivo);
  }
  const huella = crypto.createHash('sha256').update(new crypto.X509Certificate(par.cert).raw).digest();
  return { ...par, huella, nuevo };
}

module.exports = { cargar, crear };
