// Cliente HTTP de SmartPSE (https://panel.smartpse.pe).
// Flujo: token JWT (dura 10 min) → /cpe/generar (firma el XML) → /cpe/enviar (SUNAT → CDR).
const { smartpse } = require("../config/emisor");
const { unzipPrimerArchivo } = require("../utils/zip");

const TTL_TOKEN_MS = 9 * 60 * 1000; // 1 min de margen sobre los 10 que da el PSE
let tokenCache = { valor: null, expira: 0 };

class ErrorPSE extends Error {
  constructor(mensaje, { status, respuesta } = {}) {
    super(mensaje);
    this.name = "ErrorPSE";
    this.status = status;
    this.respuesta = respuesta;
  }
}

async function llamar(ruta, { method = "POST", body, token } = {}) {
  let res;
  try {
    res = await fetch(`${smartpse.url}${ruta}`, {
      method,
      headers: {
        "Content-Type": "application/json",
        Accept: "application/json",
        ...(token && { Authorization: `Bearer ${token}` }),
      },
      body: body ? JSON.stringify(body) : undefined,
      signal: AbortSignal.timeout(60000),
    });
  } catch (e) {
    throw new ErrorPSE(`No se pudo conectar con el PSE: ${e.message}`);
  }

  const texto = await res.text();
  let json;
  try { json = JSON.parse(texto); } catch { json = { mensaje: texto }; }

  if (!res.ok) {
    throw new ErrorPSE(json.mensaje || json.message || `PSE respondió HTTP ${res.status}`, { status: res.status, respuesta: json });
  }
  return json;
}

async function obtenerToken({ forzar = false } = {}) {
  if (!forzar && tokenCache.valor && Date.now() < tokenCache.expira) return tokenCache.valor;
  const r = await llamar("/api/auth/cpe/token", {
    body: { usuario: smartpse.usuario, password: smartpse.password },
  });
  if (!r.token_acceso) throw new ErrorPSE(r.mensaje || "El PSE no devolvió token", { respuesta: r });
  tokenCache = { valor: r.token_acceso, expira: Date.now() + TTL_TOKEN_MS };
  return r.token_acceso;
}

// Reintenta una vez con token nuevo si el PSE responde 401 (token vencido/revocado).
async function conToken(ruta, body) {
  try {
    return await llamar(ruta, { body, token: await obtenerToken() });
  } catch (e) {
    if (e.status !== 401) throw e;
    return llamar(ruta, { body, token: await obtenerToken({ forzar: true }) });
  }
}

const sufijo = () => (smartpse.modo === "demo" ? "-demo" : "");

// Devuelve { xmlFirmado (string), hash }
async function firmar(nombreArchivo, xml) {
  const r = await conToken(`/api/cpe/generar${sufijo()}`, {
    tipo_integracion: 0,
    nombre_archivo: nombreArchivo,
    contenido_archivo: Buffer.from(xml, "utf8").toString("base64"),
  });
  if (!r.xml) throw new ErrorPSE(r.mensaje || "El PSE no devolvió el XML firmado", { respuesta: r });

  // El PSE devuelve el XML firmado dentro de un ZIP; si algún día lo manda
  // plano también se acepta.
  const buf = Buffer.from(r.xml, "base64");
  const contenido = buf.subarray(0, 2).toString() === "PK" ? unzipPrimerArchivo(buf).contenido : buf;
  return { xmlFirmado: contenido.toString("utf8"), hash: r.codigo_hash || null };
}

// CDR (constancia de SUNAT) en texto; el PSE lo manda plano o dentro de un ZIP.
function leerCdr(base64) {
  if (!base64) return null;
  const buf = Buffer.from(base64, "base64");
  return (buf.subarray(0, 2).toString() === "PK" ? unzipPrimerArchivo(buf).contenido : buf).toString("utf8");
}

// Interpreta la respuesta de /cpe/enviar. Si hay CDR manda su código:
// 0 aceptado · 4000 o más aceptado con observaciones · 2000-3999 rechazado ·
// 0100-1999 excepción (SUNAT no registró el comprobante, se puede reintentar).
// Sin CDR, el código se busca en el mensaje sin confundirlo con el año de una fecha.
function interpretarEnvio(r) {
  const cdrXml = leerCdr(r.cdr);
  const codigoCdr = cdrXml?.match(/<(?:\w+:)?ResponseCode[^>]*>\s*([^<\s]+)\s*</)?.[1];
  const codigoMsg = String(r.mensaje || "").match(/(?<![\d/.-])(\d{4})(?![\d/.-])/)?.[1]
    ?? String(r.mensaje || "").match(/^\s*(\d{4})\b/)?.[1];
  const n = codigoCdr === undefined ? null : Number(codigoCdr);
  const sinCodigo = n === null || Number.isNaN(n);
  const cdrAcepta = sinCodigo || n === 0 || n >= 4000;
  const cdrRechaza = !sinCodigo && n >= 2000 && n < 4000;
  const observaciones = cdrXml ? [...cdrXml.matchAll(/<cbc:Note[^>]*>([^<]+)</g)].map((m) => m[1].trim()).filter((t) => /^4\d{3}/.test(t)) : [];
  return {
    aceptado: r.rechazado === false && !!cdrXml && cdrAcepta,
    rechazado: r.rechazado === true || cdrRechaza,
    mensaje: [r.mensaje, ...observaciones].filter(Boolean).join(" · ") || null,
    codigo: codigoCdr ?? codigoMsg ?? null,
    cdrXml,
    ticket: r.ticket || null,
  };
}

// Devuelve { aceptado, rechazado, mensaje, codigo, cdrXml, ticket }
async function enviar(nombreArchivo, xmlFirmado) {
  const r = await conToken(`/api/cpe/enviar${sufijo()}`, {
    nombre_xml_firmado: nombreArchivo,
    contenido_xml_firmado: Buffer.from(xmlFirmado, "utf8").toString("base64"),
  });
  return interpretarEnvio(r);
}

module.exports = { firmar, enviar, obtenerToken, interpretarEnvio, ErrorPSE };
