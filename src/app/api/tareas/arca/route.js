import { denyIfNoSession } from "@/lib/tareas/auth";
import { ensureConfigured } from "@/lib/tareas/store";
import { cleanDigits, DEFAULT_CUIT } from "@/lib/arca/constants";
import { createCsr, getPuntosVenta, lastVoucherNumber, todayAfip } from "@/lib/arca/ws";
import {
  deleteArcaClient,
  getArcaAuth,
  listArcaClients,
  listArcaInvoices,
  publicArcaConfig,
  readArcaConfig,
  saveArcaClient,
  saveArcaConfig,
} from "@/lib/arca/store";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";

export async function GET(req) {
  const denied = await denyIfNoSession(req);
  if (denied) return denied;
  try {
    ensureConfigured();
    const [cfg, invoices, clients] = await Promise.all([
      readArcaConfig(),
      listArcaInvoices(100),
      listArcaClients(),
    ]);
    return Response.json({
      config: publicArcaConfig(cfg),
      invoices,
      clients,
      today: todayAfip(),
    });
  } catch (e) {
    return Response.json({ error: e?.message || "No se pudo cargar facturación ARCA." }, { status: 500 });
  }
}

export async function POST(req) {
  const denied = await denyIfNoSession(req);
  if (denied) return denied;
  try {
    ensureConfigured();
    const body = await req.json().catch(() => ({}));
    const action = body.action || "save";

    if (action === "saveClient") {
      const savedClient = await saveArcaClient(body.client || body);
      const clients = await listArcaClients();
      return Response.json({ ok: true, client: savedClient, clients });
    }

    if (action === "deleteClient") {
      await deleteArcaClient(body.id);
      const clients = await listArcaClients();
      return Response.json({ ok: true, clients });
    }

    if (action === "csr") {
      const current = await readArcaConfig();
      const cuit = cleanDigits(body.cuit || current.cuit) || DEFAULT_CUIT;
      const alias = String(body.alias || "froit").trim() || "froit";
      const { csr, key } = createCsr({ cuit, alias });
      const saved = await saveArcaConfig({
        cuit,
        key_pem: key,
        clearCert: true,
        clearWsaa: true,
      });
      return Response.json({
        ok: true,
        csr,
        filename: `froit-${cuit}.csr`,
        config: publicArcaConfig(saved),
      });
    }

    if (action === "test") {
      const cfg = await readArcaConfig();
      const { urls, auth } = await getArcaAuth(cfg);
      const [puntosVenta, ultimo] = await Promise.all([
        getPuntosVenta({ urls, auth }).catch((err) => ({ error: err.message })),
        lastVoucherNumber({
          urls,
          auth,
          puntoVenta: cfg.punto_venta,
          tipo: cfg.tipo_comprobante,
        }).catch((err) => ({ error: err.message })),
      ]);

      return Response.json({
        ok: true,
        entorno: cfg.produccion ? "prod" : "homo",
        cuit: cfg.cuit,
        puntoVenta: cfg.punto_venta,
        tipoComprobante: cfg.tipo_comprobante,
        puntosVenta: Array.isArray(puntosVenta) ? puntosVenta : [],
        puntosVentaError: Array.isArray(puntosVenta) ? null : puntosVenta?.error || null,
        ultimoComprobante: typeof ultimo === "number" ? ultimo : null,
        ultimoError: typeof ultimo === "number" ? null : ultimo?.error || null,
      });
    }

    const saved = await saveArcaConfig({
      cuit: body.cuit,
      razon_social: body.razon_social,
      domicilio: body.domicilio,
      condicion_iva: body.condicion_iva,
      ingresos_brutos: body.ingresos_brutos,
      inicio_actividades: body.inicio_actividades,
      punto_venta: body.punto_venta,
      tipo_comprobante: body.tipo_comprobante,
      concepto_default: body.concepto_default,
      alicuota_iva: body.alicuota_iva,
      produccion: body.produccion,
      cert_pem: body.cert_pem,
      key_pem: body.key_pem,
    });

    return Response.json({
      ok: true,
      config: publicArcaConfig(saved),
    });
  } catch (e) {
    return Response.json({ error: e?.message || "No se pudo guardar la configuración ARCA." }, { status: 400 });
  }
}
