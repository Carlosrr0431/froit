import crypto from "node:crypto";
import { sql, sqlBatch } from "@/lib/tareas/store";
import { DEFAULT_CLIENTES, DEFAULT_CUIT, DEFAULT_EMISOR, cleanDigits } from "@/lib/arca/constants";
import { ARCA_URLS, inspectCert, loginWsaa, validateCertKeyPair } from "@/lib/arca/ws";

let tablesReadyPromise = null;
const wsaaMemory = new Map();
const wsaaInFlight = new Map();

const parseJson = (v, fallback) => {
  if (v == null || v === "") return fallback;
  if (typeof v !== "string") return v;
  try {
    return JSON.parse(v);
  } catch {
    return fallback;
  }
};

function envPem(names) {
  for (const name of names) {
    const raw = String(process.env[name] || "").trim();
    if (raw) return raw.includes("\\n") ? raw.replaceAll("\\n", "\n") : raw;
  }
  return "";
}

export async function ensureArcaTables() {
  if (!tablesReadyPromise) {
    const apass = DEFAULT_CLIENTES[0];
    tablesReadyPromise = sqlBatch([
      {
        sql: `CREATE TABLE IF NOT EXISTS froit_arca_config (
          id INTEGER PRIMARY KEY CHECK (id = 1),
          cuit TEXT NOT NULL DEFAULT '${DEFAULT_CUIT}',
          razon_social TEXT NOT NULL DEFAULT '',
          domicilio TEXT NOT NULL DEFAULT '',
          condicion_iva TEXT NOT NULL DEFAULT 'Monotributo',
          ingresos_brutos TEXT NOT NULL DEFAULT '',
          inicio_actividades TEXT NOT NULL DEFAULT '',
          punto_venta INTEGER NOT NULL DEFAULT 2,
          tipo_comprobante INTEGER NOT NULL DEFAULT 11,
          concepto_default INTEGER NOT NULL DEFAULT 2,
          alicuota_iva REAL NOT NULL DEFAULT 21,
          produccion INTEGER NOT NULL DEFAULT 1,
          cert_pem TEXT NOT NULL DEFAULT '',
          key_pem TEXT NOT NULL DEFAULT '',
          wsaa_cache TEXT NOT NULL DEFAULT '{}',
          updated_at TEXT
        )`,
      },
      {
        sql: `CREATE TABLE IF NOT EXISTS froit_arca_facturas (
          id TEXT PRIMARY KEY,
          created_at TEXT NOT NULL,
          entorno TEXT NOT NULL DEFAULT 'prod',
          cuit_emisor TEXT NOT NULL,
          punto_venta INTEGER NOT NULL,
          cbte_tipo INTEGER NOT NULL,
          cbte_nro INTEGER NOT NULL,
          fecha TEXT NOT NULL,
          concepto INTEGER NOT NULL DEFAULT 2,
          fch_serv_desde TEXT,
          fch_serv_hasta TEXT,
          fch_vto_pago TEXT,
          cliente_nombre TEXT NOT NULL DEFAULT '',
          cliente_doc_tipo INTEGER NOT NULL DEFAULT 99,
          cliente_doc_nro TEXT NOT NULL DEFAULT '0',
          cliente_condicion_iva INTEGER NOT NULL DEFAULT 5,
          cliente_domicilio TEXT NOT NULL DEFAULT '',
          cliente_email TEXT NOT NULL DEFAULT '',
          condicion_venta TEXT NOT NULL DEFAULT 'Contado',
          proyecto_id TEXT,
          proyecto_nombre TEXT,
          items_json TEXT NOT NULL DEFAULT '[]',
          imp_neto REAL NOT NULL DEFAULT 0,
          imp_iva REAL NOT NULL DEFAULT 0,
          imp_total REAL NOT NULL DEFAULT 0,
          alicuota_iva REAL NOT NULL DEFAULT 0,
          cae TEXT NOT NULL,
          cae_vto TEXT NOT NULL,
          qr_url TEXT NOT NULL,
          observaciones TEXT NOT NULL DEFAULT '',
          asociado_json TEXT,
          anulada_por_id TEXT,
          emisor_snapshot_json TEXT NOT NULL DEFAULT '{}'
        )`,
      },
      {
        sql: `CREATE TABLE IF NOT EXISTS froit_arca_clientes (
          id TEXT PRIMARY KEY,
          alias TEXT NOT NULL,
          nombre TEXT NOT NULL,
          doc_tipo INTEGER NOT NULL DEFAULT 80,
          doc_nro TEXT NOT NULL DEFAULT '',
          condicion_iva INTEGER NOT NULL DEFAULT 5,
          domicilio TEXT NOT NULL DEFAULT '',
          email TEXT NOT NULL DEFAULT '',
          condicion_venta TEXT NOT NULL DEFAULT 'Contado',
          concepto_default TEXT NOT NULL DEFAULT '',
          created_at TEXT NOT NULL
        )`,
      },
      {
        sql: `INSERT OR IGNORE INTO froit_arca_clientes (
          id, alias, nombre, doc_tipo, doc_nro, condicion_iva, domicilio, email, condicion_venta, concepto_default, created_at
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
        params: [
          apass.id,
          apass.alias,
          apass.nombre,
          apass.docTipo,
          apass.docNro,
          apass.condicionIva,
          apass.domicilio,
          apass.email,
          apass.condicionVenta,
          apass.conceptoDefault,
          new Date().toISOString(),
        ],
      },
      {
        sql: `CREATE INDEX IF NOT EXISTS idx_froit_arca_facturas_created ON froit_arca_facturas (created_at DESC)`,
      },
    ]).catch((err) => {
      tablesReadyPromise = null;
      throw err;
    });
  }
  await tablesReadyPromise;
}

const DEFAULT_CONFIG = {
  ...DEFAULT_EMISOR,
  cert_pem: "",
  key_pem: "",
  wsaa_cache: {},
  updated_at: null,
};

export async function readArcaConfig() {
  await ensureArcaTables();
  const rows = await sql("SELECT * FROM froit_arca_config WHERE id = 1 LIMIT 1");
  const r = rows[0];
  const fallbackCert = envPem(["ARCA_CERT", "AFIP_CERT"]);
  const fallbackKey = envPem(["ARCA_KEY", "AFIP_KEY"]);

  if (!r) {
    return {
      ...DEFAULT_CONFIG,
      cert_pem: fallbackCert,
      key_pem: fallbackKey,
    };
  }

  return {
    cuit: cleanDigits(r.cuit) || DEFAULT_EMISOR.cuit,
    nombre_fantasia: DEFAULT_EMISOR.nombre_fantasia,
    razon_social: r.razon_social || DEFAULT_EMISOR.razon_social,
    domicilio: r.domicilio || DEFAULT_EMISOR.domicilio,
    condicion_iva: r.condicion_iva || DEFAULT_EMISOR.condicion_iva,
    ingresos_brutos: r.ingresos_brutos || DEFAULT_EMISOR.ingresos_brutos,
    inicio_actividades: r.inicio_actividades || DEFAULT_EMISOR.inicio_actividades,
    punto_venta: Number(r.punto_venta) || DEFAULT_EMISOR.punto_venta,
    tipo_comprobante: Number(r.tipo_comprobante) || DEFAULT_EMISOR.tipo_comprobante,
    concepto_default: Number(r.concepto_default) || DEFAULT_EMISOR.concepto_default,
    alicuota_iva: Number(r.alicuota_iva ?? DEFAULT_EMISOR.alicuota_iva),
    produccion: Boolean(Number(r.produccion ?? 1)),
    cert_pem: r.cert_pem || fallbackCert,
    key_pem: r.key_pem || fallbackKey,
    wsaa_cache: parseJson(r.wsaa_cache, {}),
    updated_at: r.updated_at || null,
  };
}

export function publicArcaConfig(cfg) {
  const hasCert = Boolean(cfg.cert_pem && cfg.cert_pem.includes("BEGIN CERTIFICATE"));
  const hasKey = Boolean(cfg.key_pem && cfg.key_pem.includes("PRIVATE KEY"));
  const certInfo = hasCert ? inspectCert(cfg.cert_pem) : null;
  const pairError = hasCert && hasKey ? validateCertKeyPair(cfg.cert_pem, cfg.key_pem) : null;
  return {
    cuit: cfg.cuit,
    nombre_fantasia: cfg.nombre_fantasia || DEFAULT_EMISOR.nombre_fantasia,
    razon_social: cfg.razon_social,
    domicilio: cfg.domicilio,
    condicion_iva: cfg.condicion_iva,
    ingresos_brutos: cfg.ingresos_brutos,
    inicio_actividades: cfg.inicio_actividades,
    punto_venta: cfg.punto_venta,
    tipo_comprobante: cfg.tipo_comprobante,
    concepto_default: cfg.concepto_default,
    alicuota_iva: cfg.alicuota_iva,
    produccion: cfg.produccion,
    hasCert,
    hasKey,
    ready: hasCert && hasKey && !pairError && !certInfo?.expired,
    certInfo,
    pairError,
    updated_at: cfg.updated_at,
  };
}

export async function saveArcaConfig(patch) {
  const current = await readArcaConfig();
  const next = {
    cuit: patch.cuit !== undefined ? cleanDigits(patch.cuit) || DEFAULT_CUIT : current.cuit,
    nombre_fantasia: DEFAULT_EMISOR.nombre_fantasia,
    razon_social: patch.razon_social !== undefined ? String(patch.razon_social).trim() : current.razon_social,
    domicilio: patch.domicilio !== undefined ? String(patch.domicilio).trim() : current.domicilio,
    condicion_iva: patch.condicion_iva !== undefined ? String(patch.condicion_iva).trim() : current.condicion_iva,
    ingresos_brutos: patch.ingresos_brutos !== undefined ? String(patch.ingresos_brutos).trim() : current.ingresos_brutos,
    inicio_actividades: patch.inicio_actividades !== undefined ? String(patch.inicio_actividades).trim() : current.inicio_actividades,
    punto_venta: patch.punto_venta !== undefined ? Math.max(1, parseInt(patch.punto_venta, 10) || 2) : current.punto_venta,
    tipo_comprobante: patch.tipo_comprobante !== undefined ? Number(patch.tipo_comprobante) || 11 : current.tipo_comprobante,
    concepto_default: patch.concepto_default !== undefined ? Number(patch.concepto_default) || 2 : current.concepto_default,
    alicuota_iva: patch.alicuota_iva !== undefined ? Number(patch.alicuota_iva) : current.alicuota_iva,
    produccion: patch.produccion !== undefined ? Boolean(patch.produccion) : current.produccion,
    cert_pem: patch.cert_pem !== undefined && String(patch.cert_pem).trim() ? String(patch.cert_pem).trim() : current.cert_pem,
    key_pem: patch.key_pem !== undefined && String(patch.key_pem).trim() ? String(patch.key_pem).trim() : current.key_pem,
    wsaa_cache: patch.wsaa_cache !== undefined ? patch.wsaa_cache : current.wsaa_cache,
  };

  if (patch.clearCert) next.cert_pem = "";
  if (patch.clearWsaa || patch.cert_pem || patch.key_pem) {
    next.wsaa_cache = {};
    wsaaMemory.clear();
  }

  if ((patch.cert_pem || patch.key_pem) && next.cert_pem && next.key_pem) {
    const err = validateCertKeyPair(next.cert_pem, next.key_pem);
    if (err) throw new Error(err);
  }

  const now = new Date().toISOString();
  await sql(
    `INSERT INTO froit_arca_config (
      id, cuit, razon_social, domicilio, condicion_iva, ingresos_brutos, inicio_actividades,
      punto_venta, tipo_comprobante, concepto_default, alicuota_iva, produccion,
      cert_pem, key_pem, wsaa_cache, updated_at
    ) VALUES (1, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
    ON CONFLICT(id) DO UPDATE SET
      cuit = excluded.cuit,
      razon_social = excluded.razon_social,
      domicilio = excluded.domicilio,
      condicion_iva = excluded.condicion_iva,
      ingresos_brutos = excluded.ingresos_brutos,
      inicio_actividades = excluded.inicio_actividades,
      punto_venta = excluded.punto_venta,
      tipo_comprobante = excluded.tipo_comprobante,
      concepto_default = excluded.concepto_default,
      alicuota_iva = excluded.alicuota_iva,
      produccion = excluded.produccion,
      cert_pem = excluded.cert_pem,
      key_pem = excluded.key_pem,
      wsaa_cache = excluded.wsaa_cache,
      updated_at = excluded.updated_at`,
    [
      next.cuit,
      next.razon_social,
      next.domicilio,
      next.condicion_iva,
      next.ingresos_brutos,
      next.inicio_actividades,
      next.punto_venta,
      next.tipo_comprobante,
      next.concepto_default,
      next.alicuota_iva,
      next.produccion ? 1 : 0,
      next.cert_pem,
      next.key_pem,
      JSON.stringify(next.wsaa_cache || {}),
      now,
    ]
  );

  return { ...next, updated_at: now };
}

/** Obtiene un Ticket de Acceso WSAA reutilizando caché en memoria y D1. */
export async function getArcaAuth(cfg) {
  if (!cfg.cert_pem || !cfg.key_pem) {
    throw new Error("Falta cargar el certificado (.crt) y la clave privada de ARCA en Configuración.");
  }
  const pairError = validateCertKeyPair(cfg.cert_pem, cfg.key_pem);
  if (pairError) throw new Error(pairError);

  const envKey = cfg.produccion ? "prod" : "homo";
  const fp = crypto.createHash("sha256").update(cfg.cert_pem).digest("hex").slice(0, 16);
  const cacheKey = `${envKey}:${fp}`;
  const urls = cfg.produccion ? ARCA_URLS.prod : ARCA_URLS.homo;
  const margin = 5 * 60 * 1000;

  const mem = wsaaMemory.get(cacheKey);
  if (mem && mem.expiresAt > Date.now() + margin) {
    return { urls, auth: { token: mem.token, sign: mem.sign, cuit: cfg.cuit } };
  }

  const persisted = cfg.wsaa_cache?.[cacheKey];
  if (persisted?.token && persisted?.sign && Number(persisted.expiresAt) > Date.now() + margin) {
    wsaaMemory.set(cacheKey, persisted);
    return { urls, auth: { token: persisted.token, sign: persisted.sign, cuit: cfg.cuit } };
  }

  if (wsaaInFlight.has(cacheKey)) {
    const ticket = await wsaaInFlight.get(cacheKey);
    return { urls, auth: { token: ticket.token, sign: ticket.sign, cuit: cfg.cuit } };
  }

  const p = (async () => {
    const res = await loginWsaa({ cert: cfg.cert_pem, key: cfg.key_pem, production: cfg.produccion });
    const entry = { token: res.token, sign: res.sign, expiresAt: res.expiresAt, expiration: res.expiration };
    wsaaMemory.set(cacheKey, entry);
    const updatedCache = { ...(cfg.wsaa_cache || {}), [cacheKey]: entry };
    await sql("UPDATE froit_arca_config SET wsaa_cache = ?, updated_at = ? WHERE id = 1", [
      JSON.stringify(updatedCache),
      new Date().toISOString(),
    ]).catch(() => {});
    return entry;
  })();

  wsaaInFlight.set(cacheKey, p);
  try {
    const ticket = await p;
    return { urls, auth: { token: ticket.token, sign: ticket.sign, cuit: cfg.cuit } };
  } finally {
    if (wsaaInFlight.get(cacheKey) === p) wsaaInFlight.delete(cacheKey);
  }
}

function toClient(r) {
  return {
    id: r.id,
    alias: r.alias || r.nombre,
    nombre: r.nombre,
    docTipo: Number(r.doc_tipo) || 80,
    docNro: r.doc_nro || "",
    condicionIva: Number(r.condicion_iva) || 5,
    domicilio: r.domicilio || "",
    email: r.email || "",
    condicionVenta: r.condicion_venta || "Contado",
    conceptoDefault: r.concepto_default || "",
  };
}

export async function listArcaClients() {
  await ensureArcaTables();
  const rows = await sql("SELECT * FROM froit_arca_clientes ORDER BY created_at ASC");
  return rows.map(toClient);
}

export async function saveArcaClient(c) {
  await ensureArcaTables();
  const nombre = String(c?.nombre || "").trim();
  if (!nombre) throw new Error("Ingresá el nombre o razón social del cliente.");
  const id = c?.id ? String(c.id).trim() : crypto.randomUUID();
  const alias = String(c?.alias || nombre.split(" ")[0]).trim().slice(0, 32) || nombre.slice(0, 32);
  const now = new Date().toISOString();
  await sql(
    `INSERT INTO froit_arca_clientes (
      id, alias, nombre, doc_tipo, doc_nro, condicion_iva, domicilio, email, condicion_venta, concepto_default, created_at
    ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
    ON CONFLICT(id) DO UPDATE SET
      alias = excluded.alias,
      nombre = excluded.nombre,
      doc_tipo = excluded.doc_tipo,
      doc_nro = excluded.doc_nro,
      condicion_iva = excluded.condicion_iva,
      domicilio = excluded.domicilio,
      email = excluded.email,
      condicion_venta = excluded.condicion_venta,
      concepto_default = excluded.concepto_default`,
    [
      id,
      alias,
      nombre,
      Number(c?.docTipo) || 99,
      cleanDigits(c?.docNro),
      Number(c?.condicionIva) || 5,
      String(c?.domicilio || "").trim(),
      String(c?.email || "").trim(),
      String(c?.condicionVenta || "Contado").trim(),
      String(c?.conceptoDefault || "").trim(),
      now,
    ]
  );
  return { id, alias, nombre };
}

export async function deleteArcaClient(id) {
  await ensureArcaTables();
  await sql("DELETE FROM froit_arca_clientes WHERE id = ?", [String(id)]);
}

function toInvoice(r) {
  if (!r) return null;
  return {
    id: r.id,
    createdAt: r.created_at,
    entorno: r.entorno || "prod",
    cuitEmisor: r.cuit_emisor,
    puntoVenta: Number(r.punto_venta),
    cbteTipo: Number(r.cbte_tipo),
    cbteNro: Number(r.cbte_nro),
    fecha: r.fecha,
    concepto: Number(r.concepto) || 2,
    fchServDesde: r.fch_serv_desde || null,
    fchServHasta: r.fch_serv_hasta || null,
    fchVtoPago: r.fch_vto_pago || null,
    clienteNombre: r.cliente_nombre || "",
    clienteDocTipo: Number(r.cliente_doc_tipo) || 99,
    clienteDocNro: r.cliente_doc_nro || "0",
    clienteCondicionIva: Number(r.cliente_condicion_iva) || 5,
    clienteDomicilio: r.cliente_domicilio || "",
    clienteEmail: r.cliente_email || "",
    condicionVenta: r.condicion_venta || "Contado",
    proyectoId: r.proyecto_id || null,
    proyectoNombre: r.proyecto_nombre || "",
    items: parseJson(r.items_json, []),
    impNeto: Number(r.imp_neto) || 0,
    impIva: Number(r.imp_iva) || 0,
    impTotal: Number(r.imp_total) || 0,
    alicuotaIva: Number(r.alicuota_iva) || 0,
    cae: r.cae,
    caeVto: r.cae_vto,
    qrUrl: r.qr_url,
    observaciones: r.observaciones || "",
    asociado: parseJson(r.asociado_json, null),
    anuladaPorId: r.anulada_por_id || null,
    emisor: parseJson(r.emisor_snapshot_json, {}),
  };
}

export async function listArcaInvoices(limit = 100) {
  await ensureArcaTables();
  const rows = await sql("SELECT * FROM froit_arca_facturas ORDER BY created_at DESC LIMIT ?", [
    Math.min(200, Math.max(1, Number(limit) || 100)),
  ]);
  return rows.map(toInvoice);
}

export async function getArcaInvoice(id) {
  await ensureArcaTables();
  const rows = await sql("SELECT * FROM froit_arca_facturas WHERE id = ? LIMIT 1", [String(id)]);
  return toInvoice(rows[0]);
}

export async function saveArcaInvoice(inv) {
  await ensureArcaTables();
  const id = inv.id || crypto.randomUUID();
  const createdAt = inv.createdAt || new Date().toISOString();
  await sql(
    `INSERT INTO froit_arca_facturas (
      id, created_at, entorno, cuit_emisor, punto_venta, cbte_tipo, cbte_nro, fecha,
      concepto, fch_serv_desde, fch_serv_hasta, fch_vto_pago,
      cliente_nombre, cliente_doc_tipo, cliente_doc_nro, cliente_condicion_iva,
      cliente_domicilio, cliente_email, condicion_venta,
      proyecto_id, proyecto_nombre, items_json,
      imp_neto, imp_iva, imp_total, alicuota_iva,
      cae, cae_vto, qr_url, observaciones, asociado_json, anulada_por_id, emisor_snapshot_json
    ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    [
      id,
      createdAt,
      inv.entorno || "prod",
      inv.cuitEmisor,
      inv.puntoVenta,
      inv.cbteTipo,
      inv.cbteNro,
      inv.fecha,
      inv.concepto,
      inv.fchServDesde || null,
      inv.fchServHasta || null,
      inv.fchVtoPago || null,
      inv.clienteNombre || "",
      inv.clienteDocTipo,
      String(inv.clienteDocNro ?? "0"),
      inv.clienteCondicionIva,
      inv.clienteDomicilio || "",
      inv.clienteEmail || "",
      inv.condicionVenta || "Contado",
      inv.proyectoId || null,
      inv.proyectoNombre || "",
      JSON.stringify(inv.items || []),
      inv.impNeto,
      inv.impIva,
      inv.impTotal,
      inv.alicuotaIva || 0,
      inv.cae,
      inv.caeVto,
      inv.qrUrl,
      inv.observaciones || "",
      inv.asociado ? JSON.stringify(inv.asociado) : null,
      null,
      JSON.stringify(inv.emisor || {}),
    ]
  );
  return { ...inv, id, createdAt };
}

export async function markInvoiceAnulada(originalId, creditNoteId) {
  await ensureArcaTables();
  await sql("UPDATE froit_arca_facturas SET anulada_por_id = ? WHERE id = ?", [creditNoteId, originalId]);
}
