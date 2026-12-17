export const DEFAULT_CUIT = "20401501356";

export const DEFAULT_EMISOR = {
  cuit: DEFAULT_CUIT,
  nombre_fantasia: "FROIT",
  razon_social: "RODRIGUEZ RODRIGUEZ CARLOS FACUNDO",
  domicilio: "Mza 14 Casa 20 - Salta, Salta",
  condicion_iva: "Monotributo",
  ingresos_brutos: "20401501356",
  inicio_actividades: "2026-07-01",
  punto_venta: 2,
  tipo_comprobante: 11,
  concepto_default: 2,
  alicuota_iva: 21,
  produccion: true,
};

export const DEFAULT_CLIENTES = [
  {
    id: "apass-salta",
    alias: "APASS",
    nombre: "ASOCIACION DE PRODUCTORES ASESORES DE SEGUROS DE SALTA",
    docTipo: 80,
    docNro: "30709013560",
    condicionIva: 4,
    domicilio: "General Mosconi 49 Piso:- Dpto:- - Salta, Salta",
    email: "tesoreria@apass.org.ar",
    condicionVenta: "Contado",
    conceptoDefault: "POR PRESTACIÓN DE SERVICIOS TECNOLÓGICOS",
  },
];

export const CONDICIONES_EMISOR = [
  { id: "Monotributo", label: "Responsable Monotributo (Factura C)" },
  { id: "Responsable Inscripto", label: "IVA Responsable Inscripto (Factura A / B)" },
  { id: "IVA Exento", label: "IVA Sujeto Exento (Factura C)" },
];

export const CBTE_TYPES = [
  { id: 11, letter: "C", code: "011", label: "Factura C", short: "FC C", kind: "factura", needsIva: false, emisor: ["Monotributo", "IVA Exento"] },
  { id: 13, letter: "C", code: "013", label: "Nota de Crédito C", short: "NC C", kind: "nc", needsIva: false, emisor: ["Monotributo", "IVA Exento"] },
  { id: 12, letter: "C", code: "012", label: "Nota de Débito C", short: "ND C", kind: "nd", needsIva: false, emisor: ["Monotributo", "IVA Exento"] },
  { id: 6, letter: "B", code: "006", label: "Factura B", short: "FC B", kind: "factura", needsIva: true, emisor: ["Responsable Inscripto"] },
  { id: 1, letter: "A", code: "001", label: "Factura A", short: "FC A", kind: "factura", needsIva: true, emisor: ["Responsable Inscripto"] },
  { id: 8, letter: "B", code: "008", label: "Nota de Crédito B", short: "NC B", kind: "nc", needsIva: true, emisor: ["Responsable Inscripto"] },
  { id: 3, letter: "A", code: "003", label: "Nota de Crédito A", short: "NC A", kind: "nc", needsIva: true, emisor: ["Responsable Inscripto"] },
  { id: 7, letter: "B", code: "007", label: "Nota de Débito B", short: "ND B", kind: "nd", needsIva: true, emisor: ["Responsable Inscripto"] },
  { id: 2, letter: "A", code: "002", label: "Nota de Débito A", short: "ND A", kind: "nd", needsIva: true, emisor: ["Responsable Inscripto"] },
];

export const CONCEPTOS = [
  { id: 2, label: "Servicios" },
  { id: 1, label: "Productos" },
  { id: 3, label: "Productos y Servicios" },
];

export const DOC_TIPOS = [
  { id: 99, label: "Sin identificar (Cons. Final)" },
  { id: 96, label: "DNI" },
  { id: 80, label: "CUIT" },
  { id: 86, label: "CUIL" },
];

export const CONDICIONES_IVA_RECEPTOR = [
  { id: 5, label: "Consumidor Final" },
  { id: 6, label: "Responsable Monotributo" },
  { id: 1, label: "IVA Responsable Inscripto" },
  { id: 4, label: "IVA Sujeto Exento" },
  { id: 13, label: "Monotributista Social" },
  { id: 15, label: "IVA No Alcanzado" },
];

export const CONDICIONES_VENTA = [
  "Contado",
  "Transferencia bancaria",
  "Mercado Pago",
  "Tarjeta de débito",
  "Tarjeta de crédito",
  "Cuenta corriente",
  "Otra",
];

export const ALICUOTAS_IVA = [
  { value: 21, id: 5, label: "21%" },
  { value: 10.5, id: 4, label: "10,5%" },
  { value: 0, id: 3, label: "0% (Exento / Sin IVA)" },
];

export function cbteInfo(cbteTipo) {
  const n = Number(cbteTipo);
  return CBTE_TYPES.find((t) => t.id === n) || {
    id: n,
    letter: "C",
    code: String(n || 11).padStart(3, "0"),
    label: `Comprobante ${n}`,
    short: `Cbte ${n}`,
    kind: "factura",
    needsIva: false,
  };
}

export function creditNoteTypeFor(cbteTipo) {
  const map = { 11: 13, 6: 8, 1: 3 };
  return map[Number(cbteTipo)] || 13;
}

export function docTipoLabel(id) {
  return DOC_TIPOS.find((d) => d.id === Number(id))?.label || "Documento";
}

export function condicionIvaLabel(id) {
  return CONDICIONES_IVA_RECEPTOR.find((c) => c.id === Number(id))?.label || "Consumidor Final";
}

export function conceptoLabel(id) {
  return CONCEPTOS.find((c) => c.id === Number(id))?.label || "Servicios";
}

export function alicuotaIvaId(rate) {
  const n = Number(rate);
  if (Math.abs(n - 21) < 0.01) return 5;
  if (Math.abs(n - 10.5) < 0.01) return 4;
  return 3;
}

export function cleanDigits(v) {
  return String(v ?? "").replace(/\D/g, "");
}

export function formatCuit(cuit) {
  const d = cleanDigits(cuit);
  if (d.length !== 11) return d || "-";
  return `${d.slice(0, 2)}-${d.slice(2, 10)}-${d.slice(10)}`;
}

export function formatComprobante(ptoVta, nro) {
  return `${String(Number(ptoVta) || 0).padStart(5, "0")}-${String(Number(nro) || 0).padStart(8, "0")}`;
}

export function formatFechaAr(yyyymmdd) {
  const d = cleanDigits(yyyymmdd);
  if (d.length !== 8) return yyyymmdd || "-";
  return `${d.slice(6, 8)}/${d.slice(4, 6)}/${d.slice(0, 4)}`;
}

export function isoToAfipDate(iso) {
  const d = cleanDigits(iso);
  return d.length === 8 ? d : "";
}

export function afipToIsoDate(yyyymmdd) {
  const d = cleanDigits(yyyymmdd);
  if (d.length !== 8) return "";
  return `${d.slice(0, 4)}-${d.slice(4, 6)}-${d.slice(6, 8)}`;
}

export function formatMoney(n) {
  return new Intl.NumberFormat("es-AR", {
    style: "currency",
    currency: "ARS",
    minimumFractionDigits: 2,
    maximumFractionDigits: 2,
  }).format(Number(n) || 0);
}

export function formatAmountPlain(n) {
  return new Intl.NumberFormat("es-AR", {
    minimumFractionDigits: 2,
    maximumFractionDigits: 2,
  }).format(Number(n) || 0);
}
