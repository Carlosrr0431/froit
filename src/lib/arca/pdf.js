import { jsPDF } from "jspdf";
import QRCode from "qrcode";
import {
  DEFAULT_EMISOR,
  cbteInfo,
  cleanDigits,
  condicionIvaLabel,
  docTipoLabel,
  formatAmountPlain,
  formatComprobante,
  formatFechaAr,
} from "@/lib/arca/constants";

// Paleta oficial FROIT (extraída de logo-froit.svg) sobre estructura oficial ARCA
const FROIT_NAVY = [23, 29, 54]; // #171d36 — Tono principal sobrio Froit
const FROIT_CYAN = [86, 195, 232]; // #56c3e8
const FROIT_VIOLET = [130, 106, 172]; // #826aac
const FROIT_MINT = [108, 191, 165]; // #6cbfa5
const FROIT_TINT = [243, 245, 252]; // #f3f5fc — Fondo suave personalizado
const FROIT_BORDER = [180, 190, 216]; // #b4bed8
const INK = [15, 23, 42];
const BODY = [38, 48, 70];
const MUTED = [86, 98, 125];
const WARN_BG = [254, 243, 199];
const WARN_TXT = [180, 83, 9];

const MARGIN = 10;
const PAGE_W = 210;
const PAGE_H = 297;
const CONTENT_W = PAGE_W - MARGIN * 2; // 190 mm (proporción exacta hoja oficial ARCA)
const CENTER_X = PAGE_W / 2;

export function invoiceFileName(inv) {
  const info = cbteInfo(inv.cbteTipo);
  const kind = info.kind === "nc" ? "nc" : info.kind === "nd" ? "nd" : "factura";
  const slug = String(inv.clienteNombre || "consumidor-final")
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .replace(/[^a-zA-Z0-9]+/g, "-")
    .replace(/^-|-$/g, "")
    .slice(0, 32);
  return `${kind}-${info.letter.toLowerCase()}-${formatComprobante(inv.puntoVenta, inv.cbteNro)}-${slug || "cliente"}.pdf`;
}

/**
 * Dibuja el logo vectorial oficial de FROIT (fiel a public/assets/logo-froit.svg)
 * con los 3 cubos de color (#56c3e8, #826aac, #6cbfa5) + la tipografía geométrica "froit".
 */
function drawFroitLogo(doc, x, y, widthMm = 34) {
  const s = widthMm / 200; // viewBox original: 0 0 200 76.1
  const px = (v) => x + v * s;
  const py = (v) => y + v * s;
  const pw = (v) => v * s;

  // 3 cubos icónicos de Froit
  doc.setFillColor(...FROIT_CYAN);
  doc.rect(px(0), py(19), pw(18.8), pw(18.8), "F");
  doc.setFillColor(...FROIT_VIOLET);
  doc.rect(px(18.8), py(37.9), pw(18.8), pw(18.8), "F");
  doc.setFillColor(...FROIT_MINT);
  doc.rect(px(0), py(56.7), pw(18.8), pw(18.8), "F");

  // Letras geométricas "froit" en azul noche Froit
  doc.setFillColor(...FROIT_NAVY);

  // "f"
  doc.rect(px(55.8), py(0), pw(20.4), pw(3.5), "F");
  doc.rect(px(55.8), py(0), pw(6.1), pw(76.1), "F");
  doc.rect(px(50.5), py(19), pw(22.0), pw(3.6), "F");

  // "r"
  doc.rect(px(81), py(19), pw(24.9), pw(3.6), "F");
  doc.rect(px(81), py(19), pw(6.1), pw(56.5), "F");

  // "o" (anillo geométrico)
  doc.rect(px(113.4), py(19), pw(34.4), pw(56.5), "F");
  doc.setFillColor(255, 255, 255);
  doc.rect(px(119.5), py(22.6), pw(22.1), pw(46.5), "F");

  // "i"
  doc.setFillColor(...FROIT_NAVY);
  doc.rect(px(161.2), py(4.2), pw(6.1), pw(6.5), "F");
  doc.rect(px(161.2), py(19), pw(6.1), pw(56.5), "F");

  // "t"
  doc.rect(px(182), py(7.4), pw(6.1), pw(68.1), "F");
  doc.rect(px(178), py(19), pw(20.5), pw(3.6), "F");
  doc.rect(px(182), py(69.1), pw(18.0), pw(6.4), "F");
}

function drawBox(doc, x, y, w, h, fill = null, border = FROIT_BORDER) {
  doc.setDrawColor(...border);
  doc.setLineWidth(0.35);
  if (fill) {
    doc.setFillColor(...fill);
    doc.rect(x, y, w, h, "FD");
  } else {
    doc.rect(x, y, w, h, "S");
  }
}

function drawFroitAccentBar(doc, x, y, w, h = 1.1) {
  const part = w / 3;
  doc.setFillColor(...FROIT_CYAN);
  doc.rect(x, y, part, h, "F");
  doc.setFillColor(...FROIT_VIOLET);
  doc.rect(x + part, y, part, h, "F");
  doc.setFillColor(...FROIT_MINT);
  doc.rect(x + part * 2, y, part, h, "F");
}

export async function generateInvoicePdf(invoice, fallbackConfig = {}) {
  const doc = new jsPDF({ unit: "mm", format: "a4", orientation: "portrait" });
  const info = cbteInfo(invoice.cbteTipo);
  const emisor = {
    nombre_fantasia: invoice.emisor?.nombre_fantasia || fallbackConfig.nombre_fantasia || DEFAULT_EMISOR.nombre_fantasia,
    razon_social: invoice.emisor?.razon_social || fallbackConfig.razon_social || DEFAULT_EMISOR.razon_social,
    domicilio: invoice.emisor?.domicilio || fallbackConfig.domicilio || DEFAULT_EMISOR.domicilio,
    condicion_iva: invoice.emisor?.condicion_iva || fallbackConfig.condicion_iva || DEFAULT_EMISOR.condicion_iva,
    ingresos_brutos: invoice.emisor?.ingresos_brutos || fallbackConfig.ingresos_brutos || DEFAULT_EMISOR.ingresos_brutos,
    inicio_actividades:
      invoice.emisor?.inicio_actividades || fallbackConfig.inicio_actividades || DEFAULT_EMISOR.inicio_actividades,
  };

  let y = MARGIN;
  const isHomo = invoice.entorno === "homo";

  // 1) Banda superior ORIGINAL (fiel a ARCA, con tono Froit + filete tricolor)
  drawFroitAccentBar(doc, MARGIN, y, CONTENT_W, 1.2);
  y += 1.2;
  drawBox(doc, MARGIN, y, CONTENT_W, 8.5, isHomo ? WARN_BG : FROIT_TINT, FROIT_NAVY);
  doc.setFont("helvetica", "bold");
  doc.setFontSize(10.5);
  doc.setTextColor(...(isHomo ? WARN_TXT : FROIT_NAVY));
  doc.text(
    isHomo ? "HOMOLOGACIÓN — COMPROBANTE DE PRUEBA SIN VALIDEZ FISCAL" : "ORIGINAL",
    CENTER_X,
    y + 5.8,
    { align: "center" }
  );
  y += 8.5;

  // 2) Cabecera dividida ARCA (Emisor izq | Letra centro | Datos comprobante der)
  const headH = 44;
  drawBox(doc, MARGIN, y, CONTENT_W, headH, null, FROIT_NAVY);

  // Recuadro central de la Letra (C / B / A) — igual que ARCA pero en tono Froit
  const letterW = 16;
  const letterH = 15;
  drawBox(doc, CENTER_X - letterW / 2, y, letterW, letterH, FROIT_NAVY, FROIT_NAVY);
  doc.setFont("helvetica", "bold");
  doc.setFontSize(22);
  doc.setTextColor(255, 255, 255);
  doc.text(info.letter, CENTER_X, y + 9.5, { align: "center" });
  doc.setFontSize(7.2);
  doc.setTextColor(220, 228, 255);
  doc.text(`COD. ${info.code}`, CENTER_X, y + 13.4, { align: "center" });

  // Línea divisoria vertical central (desde el recuadro de la letra hasta el borde inferior)
  doc.setDrawColor(...FROIT_NAVY);
  doc.setLineWidth(0.35);
  doc.line(CENTER_X, y + letterH, CENTER_X, y + headH);

  // --- Izquierda: Logo FROIT + datos del emisor ---
  const leftX = MARGIN + 4;
  const leftMaxW = CONTENT_W / 2 - 13;
  drawFroitLogo(doc, MARGIN + 24, y + 3.2, 34);

  doc.setFontSize(8.2);
  let ly = y + 22.5;
  doc.setFont("helvetica", "bold");
  doc.setTextColor(...FROIT_NAVY);
  doc.text("Razón Social:", leftX, ly);
  doc.setFont("helvetica", "normal");
  doc.setTextColor(...INK);
  const razonLines = doc.splitTextToSize(String(emisor.razon_social), leftMaxW - 21).slice(0, 2);
  doc.text(razonLines, leftX + 21, ly);

  ly += Math.max(6.8, razonLines.length * 4 + 2.5);
  doc.setFont("helvetica", "bold");
  doc.setTextColor(...FROIT_NAVY);
  doc.text("Domicilio Comercial:", leftX, ly);
  doc.setFont("helvetica", "normal");
  doc.setTextColor(...INK);
  const domLines = doc.splitTextToSize(String(emisor.domicilio || "-"), leftMaxW - 31).slice(0, 2);
  doc.text(domLines, leftX + 31, ly);

  ly += Math.max(6.8, domLines.length * 4 + 2.5);
  doc.setFont("helvetica", "bold");
  doc.setTextColor(...FROIT_NAVY);
  doc.text("Condición frente al IVA:", leftX, ly);
  doc.setFont("helvetica", "bold");
  doc.setTextColor(...INK);
  const condEmisorTxt = emisor.condicion_iva === "Monotributo" ? "Responsable Monotributo" : emisor.condicion_iva;
  doc.text(condEmisorTxt, leftX + 36, ly);

  // --- Derecha: FACTURA + PV/Comp + CUIT/IIBB/Inicio ---
  const rightX = CENTER_X + 12;
  doc.setFont("helvetica", "bold");
  doc.setFontSize(17);
  doc.setTextColor(...FROIT_NAVY);
  const bigTitle = info.kind === "nc" ? "NOTA DE CRÉDITO" : info.kind === "nd" ? "NOTA DE DÉBITO" : "FACTURA";
  doc.text(bigTitle, rightX, y + 10);

  doc.setFontSize(8.5);
  const pvStr = String(Number(invoice.puntoVenta) || 0).padStart(5, "0");
  const nroStr = String(Number(invoice.cbteNro) || 0).padStart(8, "0");

  doc.setFont("helvetica", "bold");
  doc.setTextColor(...FROIT_NAVY);
  doc.text("Punto de Venta:", rightX, y + 17.5);
  doc.setTextColor(...INK);
  doc.text(pvStr, rightX + 25.5, y + 17.5);

  doc.setTextColor(...FROIT_NAVY);
  doc.text("Comp. Nro:", rightX + 41, y + 17.5);
  doc.setTextColor(...INK);
  doc.text(nroStr, rightX + 59.5, y + 17.5);

  doc.setTextColor(...FROIT_NAVY);
  doc.text("Fecha de Emisión:", rightX, y + 23);
  doc.setTextColor(...INK);
  doc.text(formatFechaAr(invoice.fecha), rightX + 29, y + 23);

  const iniFmt = emisor.inicio_actividades
    ? emisor.inicio_actividades.includes("-")
      ? formatFechaAr(emisor.inicio_actividades.replaceAll("-", ""))
      : emisor.inicio_actividades
    : "-";

  const rightMeta = [
    ["CUIT:", cleanDigits(invoice.cuitEmisor) || DEFAULT_EMISOR.cuit, 11],
    ["Ingresos Brutos:", emisor.ingresos_brutos || "-", 26],
    ["Fecha de Inicio de Actividades:", iniFmt, 48],
  ];
  let ry = y + 30.5;
  for (const [label, val, offset] of rightMeta) {
    doc.setFont("helvetica", "bold");
    doc.setTextColor(...FROIT_NAVY);
    doc.text(label, rightX, ry);
    doc.setFont("helvetica", "normal");
    doc.setTextColor(...INK);
    doc.text(String(val), rightX + offset, ry);
    ry += 4.6;
  }

  y += headH;

  // 3) Franja Período Facturado (si Concepto = 2 o 3) — idéntica a ARCA
  if (Number(invoice.concepto) === 2 || Number(invoice.concepto) === 3) {
    drawBox(doc, MARGIN, y, CONTENT_W, 8.5, FROIT_TINT, FROIT_NAVY);
    doc.setFontSize(8.5);
    const cols = [
      ["Período Facturado Desde:", formatFechaAr(invoice.fchServDesde || invoice.fecha), MARGIN + 3],
      ["Hasta:", formatFechaAr(invoice.fchServHasta || invoice.fecha), MARGIN + 72],
      ["Fecha de Vto. para el pago:", formatFechaAr(invoice.fchVtoPago || invoice.fecha), MARGIN + 118],
    ];
    for (const [label, val, cx] of cols) {
      doc.setFont("helvetica", "bold");
      doc.setTextColor(...FROIT_NAVY);
      doc.text(label, cx, y + 5.6);
      const w = doc.getTextWidth(label);
      doc.setFont("helvetica", "normal");
      doc.setTextColor(...INK);
      doc.text(val, cx + w + 2.5, y + 5.6);
    }
    y += 8.5;
  }

  // 4) Bloque Datos del Receptor — idéntico a ARCA
  const hasAsoc = Boolean(invoice.asociado?.nro);
  const clientH = hasAsoc ? 29 : 23.5;
  y += 1.2;
  drawBox(doc, MARGIN, y, CONTENT_W, clientH, null, FROIT_NAVY);

  doc.setFontSize(8.2);
  const docLabelShort =
    Number(invoice.clienteDocTipo) === 99
      ? "Documento:"
      : `${docTipoLabel(invoice.clienteDocTipo).split(" ")[0]}:`;
  const docValue =
    Number(invoice.clienteDocTipo) === 99 || !invoice.clienteDocNro || invoice.clienteDocNro === "0"
      ? "Sin identificar"
      : cleanDigits(invoice.clienteDocNro);

  const clientName = invoice.clienteNombre || "Consumidor Final";
  const clientNameLines = doc.splitTextToSize(clientName, 69).slice(0, 2);

  // Fila 1: CUIT + Razón Social
  doc.setFont("helvetica", "bold");
  doc.setTextColor(...FROIT_NAVY);
  doc.text(docLabelShort, MARGIN + 3, y + 5.4);
  doc.setFont("helvetica", "normal");
  doc.setTextColor(...INK);
  doc.text(docValue, MARGIN + 3 + doc.getTextWidth(docLabelShort) + 2, y + 5.4);

  doc.setFont("helvetica", "bold");
  doc.setTextColor(...FROIT_NAVY);
  doc.text("Apellido y Nombre / Razón Social:", MARGIN + 68, y + 5.4);
  doc.setFont("helvetica", "normal");
  doc.setTextColor(...INK);
  doc.text(clientNameLines, MARGIN + 118, y + 5.4);

  // Fila 2: Condición IVA + Domicilio
  const row2Y = y + (clientNameLines.length > 1 ? 12.6 : 11.4);
  doc.setFont("helvetica", "bold");
  doc.setTextColor(...FROIT_NAVY);
  doc.text("Condición frente al IVA:", MARGIN + 3, row2Y);
  doc.setFont("helvetica", "normal");
  doc.setTextColor(...INK);
  doc.text(condicionIvaLabel(invoice.clienteCondicionIva), MARGIN + 38, row2Y);

  doc.setFont("helvetica", "bold");
  doc.setTextColor(...FROIT_NAVY);
  doc.text("Domicilio:", MARGIN + 99, row2Y);
  doc.setFont("helvetica", "normal");
  doc.setTextColor(...INK);
  const clientDom = doc.splitTextToSize(invoice.clienteDomicilio || "-", 72).slice(0, 1);
  doc.text(clientDom, MARGIN + 115, row2Y);

  // Fila 3: Condición de venta
  const row3Y = row2Y + 6.2;
  doc.setFont("helvetica", "bold");
  doc.setTextColor(...FROIT_NAVY);
  doc.text("Condición de venta:", MARGIN + 3, row3Y);
  doc.setFont("helvetica", "normal");
  doc.setTextColor(...INK);
  doc.text(invoice.condicionVenta || "Contado", MARGIN + 34, row3Y);

  if (hasAsoc) {
    const asocInfo = cbteInfo(invoice.asociado.tipo);
    doc.setFont("helvetica", "bold");
    doc.setTextColor(...FROIT_NAVY);
    doc.text("Comprobante Asociado:", MARGIN + 3, row3Y + 5.5);
    doc.setFont("helvetica", "normal");
    doc.setTextColor(...INK);
    doc.text(
      `${asocInfo.label} ${formatComprobante(invoice.asociado.puntoVenta, invoice.asociado.nro)} (${formatFechaAr(
        invoice.asociado.fecha
      )})`,
      MARGIN + 38,
      row3Y + 5.5
    );
  }

  y += clientH + 3;

  // 5) Tabla de ítems con las 8 columnas exactas de ARCA en tono Froit
  // Columnas: Código | Producto / Servicio | Cantidad | U. Medida | Precio Unit. | % Bonif | Imp. Bonif. | Subtotal
  const colX = {
    code: MARGIN + 2,
    desc: MARGIN + 15,
    qty: MARGIN + 85,
    unit: MARGIN + 88,
    price: MARGIN + 131,
    bonPct: MARGIN + 146,
    bonImp: MARGIN + 165,
    sub: MARGIN + CONTENT_W - 2.5,
  };

  drawBox(doc, MARGIN, y, CONTENT_W, 7.5, FROIT_NAVY, FROIT_NAVY);
  doc.setFont("helvetica", "bold");
  doc.setFontSize(7.6);
  doc.setTextColor(255, 255, 255);
  doc.text("Código", colX.code, y + 4.9);
  doc.text("Producto / Servicio", colX.desc, y + 4.9);
  doc.text("Cantidad", colX.qty, y + 4.9, { align: "right" });
  doc.text("U. Medida", colX.unit, y + 4.9);
  doc.text("Precio Unit.", colX.price, y + 4.9, { align: "right" });
  doc.text("% Bonif", colX.bonPct, y + 4.9, { align: "right" });
  doc.text("Imp. Bonif.", colX.bonImp, y + 4.9, { align: "right" });
  doc.text("Subtotal", colX.sub, y + 4.9, { align: "right" });
  y += 7.5;
  drawFroitAccentBar(doc, MARGIN, y, CONTENT_W, 0.7);
  y += 2;

  const items =
    Array.isArray(invoice.items) && invoice.items.length
      ? invoice.items
      : [{ description: "POR PRESTACIÓN DE SERVICIOS TECNOLÓGICOS", qty: 1, unitPrice: invoice.impTotal }];

  doc.setFont("helvetica", "normal");
  doc.setFontSize(8.1);

  for (let idx = 0; idx < items.length; idx += 1) {
    const item = items[idx];
    const descLines = doc.splitTextToSize(String(item.description || "SERVICIOS"), 58);
    const qty = Number(item.qty) || 1;
    const unit = Number(item.unitPrice) || 0;
    const sub = Math.round(qty * unit * 100) / 100;
    const rowH = Math.max(7, descLines.length * 4 + 3);

    if (idx % 2 === 1) {
      doc.setFillColor(...FROIT_TINT);
      doc.rect(MARGIN, y - 1, CONTENT_W, rowH, "F");
    }

    doc.setTextColor(...INK);
    doc.text(item.code ? String(item.code) : "", colX.code, y + 3.2);
    doc.text(descLines, colX.desc, y + 3.2);
    doc.setTextColor(...BODY);
    doc.text(formatAmountPlain(qty), colX.qty, y + 3.2, { align: "right" });
    doc.text(item.unit || "unidades", colX.unit, y + 3.2);
    doc.text(formatAmountPlain(unit), colX.price, y + 3.2, { align: "right" });
    doc.text("0,00", colX.bonPct, y + 3.2, { align: "right" });
    doc.text("0,00", colX.bonImp, y + 3.2, { align: "right" });
    doc.setFont("helvetica", "bold");
    doc.setTextColor(...INK);
    doc.text(formatAmountPlain(sub), colX.sub, y + 3.2, { align: "right" });
    doc.setFont("helvetica", "normal");

    y += rowH;
    doc.setDrawColor(...FROIT_BORDER);
    doc.setLineWidth(0.18);
    doc.line(MARGIN, y - 0.8, MARGIN + CONTENT_W, y - 0.8);
  }

  // 6) Caja de totales (posición y formato oficial ARCA)
  const footerStartY = PAGE_H - MARGIN - 45;
  const totalsH = 30;
  const totalsY = Math.max(y + 8, footerStartY - totalsH - 13);
  drawBox(doc, MARGIN, totalsY, CONTENT_W, totalsH, null, FROIT_NAVY);

  const labelRightX = MARGIN + CONTENT_W - 35;
  const valRightX = MARGIN + CONTENT_W - 4;
  const isA = info.letter === "A";
  const isB = info.letter === "B";
  const showIvaA = isA && Number(invoice.impIva) > 0;

  let ty = totalsY + 10;
  doc.setFontSize(9);

  if (showIvaA) {
    doc.setFont("helvetica", "bold");
    doc.setTextColor(...FROIT_NAVY);
    doc.text("Importe Neto Gravado: $", labelRightX, ty, { align: "right" });
    doc.setTextColor(...INK);
    doc.text(formatAmountPlain(invoice.impNeto), valRightX, ty, { align: "right" });
    ty += 6;

    doc.setTextColor(...FROIT_NAVY);
    doc.text(`IVA ${invoice.alicuotaIva || 21}%: $`, labelRightX, ty, { align: "right" });
    doc.setTextColor(...INK);
    doc.text(formatAmountPlain(invoice.impIva), valRightX, ty, { align: "right" });
    ty += 7;
  } else {
    doc.setFont("helvetica", "bold");
    doc.setTextColor(...FROIT_NAVY);
    doc.text("Subtotal: $", labelRightX, ty, { align: "right" });
    doc.setTextColor(...INK);
    doc.text(formatAmountPlain(invoice.impTotal), valRightX, ty, { align: "right" });
    ty += 6;

    doc.setTextColor(...FROIT_NAVY);
    doc.text("Importe Otros Tributos: $", labelRightX, ty, { align: "right" });
    doc.setTextColor(...INK);
    doc.text("0,00", valRightX, ty, { align: "right" });
    ty += 7;
  }

  doc.setFont("helvetica", "bold");
  doc.setFontSize(10.2);
  doc.setTextColor(...FROIT_NAVY);
  doc.text("Importe Total: $", labelRightX, ty, { align: "right" });
  doc.text(formatAmountPlain(invoice.impTotal), valRightX, ty, { align: "right" });

  if (isB && Number(invoice.impIva) > 0) {
    doc.setFont("helvetica", "normal");
    doc.setFontSize(7.5);
    doc.setTextColor(...MUTED);
    doc.text(
      `Régimen de Transparencia Fiscal (Ley 27.743) — IVA Contenido: $ ${formatAmountPlain(invoice.impIva)}`,
      MARGIN + 4,
      totalsY + totalsH - 3.5
    );
  }

  // 7) Franja de marca `"FROIT"` (igual que el pie intermedio de ARCA)
  const brandStripY = totalsY + totalsH + 4;
  drawBox(doc, MARGIN, brandStripY, CONTENT_W, 8.5, FROIT_TINT, FROIT_NAVY);
  doc.setFont("helvetica", "bolditalic");
  doc.setFontSize(9.5);
  doc.setTextColor(...FROIT_NAVY);
  doc.text(`"${emisor.nombre_fantasia || "FROIT"}"`, CENTER_X, brandStripY + 5.7, { align: "center" });

  // 8) Pie oficial ARCA con QR, leyenda legal, Pág. 1/1 y CAE
  const qrY = brandStripY + 10.5;
  if (invoice.qrUrl) {
    try {
      const qrDataUrl = await QRCode.toDataURL(invoice.qrUrl, {
        errorCorrectionLevel: "M",
        margin: 1,
        width: 260,
      });
      doc.addImage(qrDataUrl, "PNG", MARGIN + 1, qrY, 31, 31);
    } catch {
      // Continuar con datos textuales de CAE si fallara el QR
    }
  }

  const arcaX = MARGIN + 35;
  doc.setFont("helvetica", "bold");
  doc.setFontSize(14);
  doc.setTextColor(...FROIT_NAVY);
  doc.text("ARCA", arcaX, qrY + 8.5);
  doc.setFont("helvetica", "normal");
  doc.setFontSize(5.4);
  doc.setTextColor(...MUTED);
  doc.text("AGENCIA DE RECAUDACIÓN", arcaX, qrY + 11.4);
  doc.text("Y CONTROL ADUANERO", arcaX, qrY + 13.7);

  doc.setFont("helvetica", "bolditalic");
  doc.setFontSize(8.8);
  doc.setTextColor(...INK);
  doc.text("Comprobante Autorizado", arcaX, qrY + 20.5);

  doc.setFont("helvetica", "italic");
  doc.setFontSize(6.6);
  doc.setTextColor(...BODY);
  doc.text(
    "Esta Agencia no se responsabiliza por los datos ingresados en el detalle de la operación",
    arcaX,
    qrY + 26.5
  );

  // Pág. 1/1 centrado
  doc.setFont("helvetica", "bold");
  doc.setFontSize(9);
  doc.setTextColor(...INK);
  doc.text("Pág. 1/1", CENTER_X, qrY + 8, { align: "center" });

  // CAE y vencimiento a la derecha
  const caeLabelX = MARGIN + CONTENT_W - 35;
  const caeValX = MARGIN + CONTENT_W - 32;
  doc.setFont("helvetica", "bold");
  doc.setFontSize(9);
  doc.setTextColor(...FROIT_NAVY);
  doc.text("CAE N°:", caeLabelX, qrY + 6.5, { align: "right" });
  doc.setFont("helvetica", "normal");
  doc.setTextColor(...INK);
  doc.text(String(invoice.cae || "-"), caeValX, qrY + 6.5);

  doc.setFont("helvetica", "bold");
  doc.setTextColor(...FROIT_NAVY);
  doc.text("Fecha de Vto. de CAE:", caeLabelX, qrY + 12.2, { align: "right" });
  doc.setFont("helvetica", "normal");
  doc.setTextColor(...INK);
  doc.text(formatFechaAr(invoice.caeVto), caeValX, qrY + 12.2);

  if (invoice.observaciones) {
    doc.setFont("helvetica", "italic");
    doc.setFontSize(6.5);
    doc.setTextColor(...MUTED);
    doc.text(`Obs.: ${String(invoice.observaciones).slice(0, 100)}`, arcaX, qrY + 30.8);
  }

  // Filete inferior Froit
  drawFroitAccentBar(doc, MARGIN, PAGE_H - MARGIN - 1.2, CONTENT_W, 1.2);

  return Buffer.from(doc.output("arraybuffer"));
}
