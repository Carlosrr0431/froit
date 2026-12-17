import { denyIfNoSession } from "@/lib/tareas/auth";
import { ensureConfigured } from "@/lib/tareas/store";
import {
  alicuotaIvaId,
  cbteInfo,
  cleanDigits,
  isoToAfipDate,
} from "@/lib/arca/constants";
import { buildQrUrl, lastVoucherNumber, requestCae, todayAfip } from "@/lib/arca/ws";
import {
  getArcaAuth,
  getArcaInvoice,
  markInvoiceAnulada,
  readArcaConfig,
  saveArcaInvoice,
} from "@/lib/arca/store";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";

function round2(n) {
  return Math.round((Number(n) || 0) * 100) / 100;
}

export async function POST(req) {
  const denied = await denyIfNoSession(req);
  if (denied) return denied;

  try {
    ensureConfigured();
    const body = await req.json().catch(() => ({}));
    const cfg = await readArcaConfig();

    const cbteTipo = Number(body.cbteTipo || cfg.tipo_comprobante || 11);
    const info = cbteInfo(cbteTipo);
    const puntoVenta = Math.max(1, Number(body.puntoVenta || cfg.punto_venta || 1));
    const concepto = [1, 2, 3].includes(Number(body.concepto))
      ? Number(body.concepto)
      : Number(cfg.concepto_default || 2);

    const rawItems = Array.isArray(body.items) ? body.items : [];
    const items = rawItems
      .map((it) => ({
        description: String(it?.description || "").trim(),
        qty: Math.max(0.01, Number(it?.qty) || 1),
        unitPrice: Math.max(0, Number(it?.unitPrice) || 0),
      }))
      .filter((it) => it.description && it.unitPrice > 0);

    if (!items.length) {
      return Response.json({ error: "Cargá al menos un ítem con descripción e importe mayor a 0." }, { status: 400 });
    }

    const impTotal = round2(items.reduce((acc, it) => acc + it.qty * it.unitPrice, 0));
    if (impTotal <= 0) {
      return Response.json({ error: "El importe total debe ser mayor a $0." }, { status: 400 });
    }

    let docTipo = Number(body.clienteDocTipo ?? 99);
    let docNro = cleanDigits(body.clienteDocNro);
    if (docTipo === 99 || !docNro) {
      docTipo = 99;
      docNro = "0";
    }

    if (info.letter === "A" && (docTipo !== 80 || docNro.length !== 11)) {
      return Response.json(
        { error: "Para Factura o Nota A es obligatorio ingresar el CUIT (11 dígitos) del cliente." },
        { status: 400 }
      );
    }
    if ((docTipo === 80 || docTipo === 86) && docNro.length !== 11) {
      return Response.json({ error: "El CUIT/CUIL del cliente debe tener exactamente 11 dígitos." }, { status: 400 });
    }
    if (docTipo === 96 && (docNro.length < 7 || docNro.length > 8)) {
      return Response.json({ error: "El DNI del cliente debe tener 7 u 8 dígitos." }, { status: 400 });
    }

    let condicionIvaReceptor = Number(body.clienteCondicionIva || 5);
    if (info.letter === "A" && condicionIvaReceptor === 5) {
      condicionIvaReceptor = 1;
    }

    const fecha = isoToAfipDate(body.fecha) || todayAfip();
    const fchServDesde = concepto === 1 ? null : isoToAfipDate(body.fchServDesde) || fecha;
    const fchServHasta = concepto === 1 ? null : isoToAfipDate(body.fchServHasta) || fecha;
    const fchVtoPago = concepto === 1 ? null : isoToAfipDate(body.fchVtoPago) || fecha;

    let asociado = null;
    const originalId = body.originalId ? String(body.originalId) : null;
    if (info.kind === "nc" || info.kind === "nd") {
      if (originalId) {
        const orig = await getArcaInvoice(originalId);
        if (!orig) {
          return Response.json({ error: "No se encontró el comprobante original asociado." }, { status: 404 });
        }
        asociado = {
          tipo: orig.cbteTipo,
          puntoVenta: orig.puntoVenta,
          nro: orig.cbteNro,
          cuit: orig.cuitEmisor,
          fecha: orig.fecha,
        };
      } else if (body.asociado?.nro) {
        asociado = {
          tipo: Number(body.asociado.tipo || 11),
          puntoVenta: Number(body.asociado.puntoVenta || puntoVenta),
          nro: Number(body.asociado.nro),
          cuit: cfg.cuit,
          fecha: isoToAfipDate(body.asociado.fecha) || fecha,
        };
      } else {
        return Response.json(
          { error: "Las Notas de Crédito/Débito requieren asociar una factura original." },
          { status: 400 }
        );
      }
    }

    const rate = info.needsIva ? Number(body.alicuotaIva ?? cfg.alicuota_iva ?? 21) : 0;
    const includeIva = info.needsIva && rate > 0;
    const impNeto = includeIva ? round2(impTotal / (1 + rate / 100)) : impTotal;
    const impIva = includeIva ? round2(impTotal - impNeto) : 0;

    const { urls, auth } = await getArcaAuth(cfg);
    const ultimo = await lastVoucherNumber({ urls, auth, puntoVenta, tipo: cbteTipo });
    const cbteNro = ultimo + 1;

    const caeRes = await requestCae({
      urls,
      auth,
      puntoVenta,
      voucher: {
        tipo: cbteTipo,
        concepto,
        docTipo,
        docNro,
        cbteNro,
        cbteFch: fecha,
        fchServDesde,
        fchServHasta,
        fchVtoPago,
        impTotal,
        impNeto,
        impIva,
        includeIva,
        ivaId: alicuotaIvaId(rate),
        condicionIvaReceptor,
        asociado,
      },
    });

    const qrUrl = buildQrUrl({
      fecha,
      cuit: cfg.cuit,
      ptoVta: puntoVenta,
      tipoCmp: cbteTipo,
      nroCmp: cbteNro,
      importe: impTotal,
      tipoDocRec: docTipo,
      nroDocRec: docNro,
      cae: caeRes.cae,
    });

    const saved = await saveArcaInvoice({
      entorno: cfg.produccion ? "prod" : "homo",
      cuitEmisor: cfg.cuit,
      puntoVenta,
      cbteTipo,
      cbteNro,
      fecha,
      concepto,
      fchServDesde,
      fchServHasta,
      fchVtoPago,
      clienteNombre: String(body.clienteNombre || "").trim() || "Consumidor Final",
      clienteDocTipo: docTipo,
      clienteDocNro: docNro,
      clienteCondicionIva: condicionIvaReceptor,
      clienteDomicilio: String(body.clienteDomicilio || "").trim(),
      clienteEmail: String(body.clienteEmail || "").trim(),
      condicionVenta: String(body.condicionVenta || "Transferencia bancaria").trim(),
      proyectoId: body.proyectoId ? String(body.proyectoId) : null,
      proyectoNombre: String(body.proyectoNombre || "").trim(),
      items,
      impNeto,
      impIva,
      impTotal,
      alicuotaIva: rate,
      cae: caeRes.cae,
      caeVto: caeRes.vto,
      qrUrl,
      observaciones: caeRes.observaciones || "",
      asociado,
      emisor: {
        nombre_fantasia: cfg.nombre_fantasia || "FROIT",
        razon_social: cfg.razon_social,
        domicilio: cfg.domicilio,
        condicion_iva: cfg.condicion_iva,
        ingresos_brutos: cfg.ingresos_brutos,
        inicio_actividades: cfg.inicio_actividades,
      },
    });

    if (originalId && info.kind === "nc") {
      await markInvoiceAnulada(originalId, saved.id).catch(() => {});
    }

    return Response.json({ ok: true, invoice: saved });
  } catch (e) {
    return Response.json(
      { error: e?.message || "ARCA no pudo autorizar el comprobante." },
      { status: 400 }
    );
  }
}
