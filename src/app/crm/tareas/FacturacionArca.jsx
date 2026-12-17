"use client";

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import {
  AlertTriangle,
  Building2,
  CheckCircle2,
  ChevronDown,
  Copy,
  Download,
  ExternalLink,
  Eye,
  FileSpreadsheet,
  FileText,
  KeyRound,
  Pencil,
  Plus,
  Receipt,
  RefreshCw,
  RotateCcw,
  Search,
  Settings2,
  ShieldCheck,
  Trash2,
  Upload,
  UserRound,
  X,
} from "lucide-react";
import {
  ALICUOTAS_IVA,
  CBTE_TYPES,
  CONCEPTOS,
  CONDICIONES_EMISOR,
  CONDICIONES_IVA_RECEPTOR,
  CONDICIONES_VENTA,
  DEFAULT_CUIT,
  DOC_TIPOS,
  afipToIsoDate,
  cbteInfo,
  cleanDigits,
  condicionIvaLabel,
  creditNoteTypeFor,
  formatComprobante,
  formatCuit,
  formatFechaAr,
  formatMoney,
} from "@/lib/arca/constants";

const api = (url, body) =>
  fetch(
    url,
    body
      ? { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) }
      : { cache: "no-store" }
  ).then(async (r) => {
    const data = await r.json().catch(() => ({}));
    if (!r.ok && !data.error) data.error = `Error HTTP ${r.status}`;
    return data;
  });

function emptyItem(description = "") {
  return { description, qty: 1, unitPrice: "" };
}

function emptyClientDraft() {
  return {
    id: "",
    alias: "",
    nombre: "",
    docTipo: 80,
    docNro: "",
    condicionIva: 1,
    domicilio: "",
    email: "",
    condicionVenta: "Transferencia bancaria",
    conceptoDefault: "POR PRESTACIÓN DE SERVICIOS TECNOLÓGICOS",
  };
}

export default function FacturacionArca({ projects = [], today, notify, onStatusChange }) {
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState("");
  const [config, setConfig] = useState(null);
  const [invoices, setInvoices] = useState([]);
  const [clients, setClients] = useState([]);
  const [tab, setTab] = useState("emitir");
  const initialTabChosen = useRef(false);
  const initialClientApplied = useRef(false);
  const priceInputRef = useRef(null);

  // Estado del formulario de emisión
  const todayIso = today || new Date().toISOString().slice(0, 10);
  const [selectedClientId, setSelectedClientId] = useState("");
  const [cbteTipo, setCbteTipo] = useState(11);
  const [concepto, setConcepto] = useState(2);
  const [proyectoId, setProyectoId] = useState("");
  const [clienteNombre, setClienteNombre] = useState("");
  const [clienteDocTipo, setClienteDocTipo] = useState(99);
  const [clienteDocNro, setClienteDocNro] = useState("");
  const [clienteCondicionIva, setClienteCondicionIva] = useState(5);
  const [clienteDomicilio, setClienteDomicilio] = useState("");
  const [clienteEmail, setClienteEmail] = useState("");
  const [condicionVenta, setCondicionVenta] = useState("Contado");
  const [alicuotaIva, setAlicuotaIva] = useState(21);
  const [fecha, setFecha] = useState(todayIso);
  const [fchServDesde, setFchServDesde] = useState(todayIso);
  const [fchServHasta, setFchServHasta] = useState(todayIso);
  const [fchVtoPago, setFchVtoPago] = useState(todayIso);
  const [showExtra, setShowExtra] = useState(false);
  const [items, setItems] = useState([emptyItem()]);
  const [originalId, setOriginalId] = useState("");
  const [emitting, setEmitting] = useState(false);
  const [emitError, setEmitError] = useState("");
  const [lastEmitted, setLastEmitted] = useState(null);

  // Gestor de empresas / clientes frecuentes
  const [clientModal, setClientModal] = useState(null); // null | draft object
  const [clientBusy, setClientBusy] = useState(false);

  const applyClient = useCallback(
    (cl, { silent = false, focusPrice = true } = {}) => {
      if (!cl) return;
      setSelectedClientId(cl.id);
      setClienteNombre(cl.nombre || "");
      setClienteDocTipo(cl.docTipo ?? 80);
      setClienteDocNro(cl.docNro || "");
      setClienteCondicionIva(cl.condicionIva ?? 5);
      setClienteDomicilio(cl.domicilio || "");
      setClienteEmail(cl.email || "");
      setCondicionVenta(cl.condicionVenta || "Contado");
      setItems((prev) => {
        const desc = cl.conceptoDefault || "POR PRESTACIÓN DE SERVICIOS TECNOLÓGICOS";
        if (prev.length <= 1) {
          return [{ description: desc, qty: prev[0]?.qty || 1, unitPrice: prev[0]?.unitPrice || "" }];
        }
        return prev;
      });
      if (!silent) notify?.(`${cl.alias || cl.nombre} cargado — solo ingresá el monto`);
      if (focusPrice) setTimeout(() => priceInputRef.current?.focus(), 60);
    },
    [notify]
  );

  const clearClient = () => {
    setSelectedClientId("");
    setClienteNombre("");
    setClienteDocTipo(99);
    setClienteDocNro("");
    setClienteCondicionIva(5);
    setClienteDomicilio("");
    setClienteEmail("");
    setCondicionVenta("Contado");
    setItems([emptyItem("")]);
  };

  const load = useCallback(async () => {
    try {
      const res = await api("/api/tareas/arca");
      if (res.error) {
        setLoadError(res.error);
        return;
      }
      setLoadError("");
      setConfig(res.config);
      setInvoices(res.invoices || []);
      const list = res.clients || [];
      setClients(list);
      onStatusChange?.(res.config);
      if (!initialTabChosen.current) {
        initialTabChosen.current = true;
        setTab(res.config?.ready ? "emitir" : "config");
      }
      if (!initialClientApplied.current && list.length > 0) {
        initialClientApplied.current = true;
        const apass = list.find((c) => c.id === "apass-salta" || c.alias?.toUpperCase() === "APASS") || list[0];
        applyClient(apass, { silent: true, focusPrice: false });
      }
    } catch (e) {
      setLoadError(e.message || "Error al cargar ARCA.");
    } finally {
      setLoading(false);
    }
  }, [onStatusChange, applyClient]);

  useEffect(() => {
    load();
  }, [load]);

  // Sincronizar defaults cuando carga config
  useEffect(() => {
    if (!config) return;
    const valid = CBTE_TYPES.filter((t) => t.emisor.includes(config.condicion_iva || "Monotributo"));
    setCbteTipo((prev) => (valid.some((t) => t.id === prev) ? prev : config.tipo_comprobante || valid[0]?.id || 11));
    setConcepto(config.concepto_default || 2);
    setAlicuotaIva(config.alicuota_iva ?? 21);
  }, [config]);

  // Estado de configuración
  const [cfgForm, setCfgForm] = useState(null);
  const [certInput, setCertInput] = useState("");
  const [keyInput, setKeyInput] = useState("");
  const [showManualKey, setShowManualKey] = useState(false);
  const [showGuide, setShowGuide] = useState(true);
  const [cfgBusy, setCfgBusy] = useState("");
  const [cfgMsg, setCfgMsg] = useState(null);
  const [testResult, setTestResult] = useState(null);
  const certFileRef = useRef(null);

  useEffect(() => {
    if (config && !cfgForm) {
      setCfgForm({ ...config });
      setShowGuide(!config.ready);
    }
  }, [config, cfgForm]);

  const [search, setSearch] = useState("");

  const allowedTypes = useMemo(() => {
    const cond = config?.condicion_iva || "Monotributo";
    return CBTE_TYPES.filter((t) => t.emisor.includes(cond));
  }, [config?.condicion_iva]);

  const currentTypeInfo = useMemo(() => cbteInfo(cbteTipo), [cbteTipo]);
  const selectedClient = useMemo(
    () => clients.find((c) => c.id === selectedClientId) || null,
    [clients, selectedClientId]
  );

  const total = useMemo(
    () =>
      items.reduce((sum, it) => {
        const q = Number(it.qty) || 0;
        const p = Number(it.unitPrice) || 0;
        return sum + q * p;
      }, 0),
    [items]
  );

  const monthStats = useMemo(() => {
    const ym = todayIso.slice(0, 7).replace("-", "");
    const ofMonth = invoices.filter((i) => String(i.fecha || "").startsWith(ym));
    const billed = ofMonth.reduce((acc, inv) => {
      const info = cbteInfo(inv.cbteTipo);
      return acc + (info.kind === "nc" ? -inv.impTotal : inv.impTotal);
    }, 0);
    return { count: ofMonth.length, billed };
  }, [invoices, todayIso]);

  const filteredInvoices = useMemo(() => {
    const q = search.trim().toLowerCase();
    if (!q) return invoices;
    return invoices.filter((inv) => {
      const num = formatComprobante(inv.puntoVenta, inv.cbteNro);
      return (
        inv.clienteNombre?.toLowerCase().includes(q) ||
        inv.proyectoNombre?.toLowerCase().includes(q) ||
        inv.cae?.toLowerCase().includes(q) ||
        num.includes(q)
      );
    });
  }, [invoices, search]);

  const applyProject = (pid) => {
    setProyectoId(pid);
    const proj = projects.find((p) => p.id === pid);
    if (!proj) return;
    if (!clienteNombre.trim() && proj.client) setClienteNombre(proj.client);
    setItems((prev) => {
      if (prev.length === 1 && !prev[0].description.trim()) {
        return [{ ...prev[0], description: `POR PRESTACIÓN DE SERVICIOS TECNOLÓGICOS — ${proj.name}` }];
      }
      return prev;
    });
  };

  const onDocNroChange = (val) => {
    const digits = cleanDigits(val).slice(0, 11);
    setClienteDocNro(digits);
    if (!digits) {
      setClienteDocTipo(99);
    } else if (digits.length === 11) {
      setClienteDocTipo(80);
    } else if (digits.length >= 7 && digits.length <= 8) {
      setClienteDocTipo(96);
    }
  };

  const updateItem = (idx, patch) => {
    setItems((prev) => prev.map((it, i) => (i === idx ? { ...it, ...patch } : it)));
  };

  const resetEmitForm = () => {
    setLastEmitted(null);
    setEmitError("");
    setOriginalId("");
    setCbteTipo(config?.tipo_comprobante || 11);
    setFecha(todayIso);
    setFchServDesde(todayIso);
    setFchServHasta(todayIso);
    setFchVtoPago(todayIso);
    if (selectedClient) {
      setItems([emptyItem(selectedClient.conceptoDefault || "POR PRESTACIÓN DE SERVICIOS TECNOLÓGICOS")]);
      setTimeout(() => priceInputRef.current?.focus(), 60);
    } else {
      clearClient();
    }
  };

  const saveClientDraft = async (e) => {
    e.preventDefault();
    if (!clientModal?.nombre?.trim()) return;
    setClientBusy(true);
    try {
      const res = await api("/api/tareas/arca", { action: "saveClient", client: clientModal });
      if (res.error) {
        notify?.(res.error, true);
        return;
      }
      const list = res.clients || [];
      setClients(list);
      const saved = list.find((c) => c.id === res.client?.id);
      if (saved) applyClient(saved, { silent: true, focusPrice: true });
      setClientModal(null);
      notify?.(`Empresa ${res.client?.alias || ""} guardada`);
    } finally {
      setClientBusy(false);
    }
  };

  const removeClient = async (cl) => {
    if (!window.confirm(`¿Eliminar "${cl.alias || cl.nombre}" de tus empresas guardadas?`)) return;
    const res = await api("/api/tareas/arca", { action: "deleteClient", id: cl.id });
    if (res.error) return notify?.(res.error, true);
    setClients(res.clients || []);
    if (selectedClientId === cl.id) clearClient();
    notify?.(`Empresa ${cl.alias} eliminada`);
  };

  const startCreditNote = (inv) => {
    const ncType = creditNoteTypeFor(inv.cbteTipo);
    setSelectedClientId("");
    setCbteTipo(ncType);
    setOriginalId(inv.id);
    setConcepto(inv.concepto || 2);
    setProyectoId(inv.proyectoId || "");
    setClienteNombre(inv.clienteNombre || "");
    setClienteDocTipo(inv.clienteDocTipo || 99);
    setClienteDocNro(inv.clienteDocNro === "0" ? "" : inv.clienteDocNro || "");
    setClienteCondicionIva(inv.clienteCondicionIva || 5);
    setClienteDomicilio(inv.clienteDomicilio || "");
    setClienteEmail(inv.clienteEmail || "");
    setCondicionVenta(inv.condicionVenta || "Contado");
    setAlicuotaIva(inv.alicuotaIva || config?.alicuota_iva || 21);
    setItems(
      inv.items?.length
        ? inv.items.map((it) => ({
            description: `Anulación ${cbteInfo(inv.cbteTipo).short} ${formatComprobante(inv.puntoVenta, inv.cbteNro)} — ${it.description}`,
            qty: it.qty,
            unitPrice: it.unitPrice,
          }))
        : [{ description: `Anulación ${formatComprobante(inv.puntoVenta, inv.cbteNro)}`, qty: 1, unitPrice: inv.impTotal }]
    );
    setLastEmitted(null);
    setEmitError("");
    setTab("emitir");
    notify?.(`Nota de Crédito precargada para anular ${formatComprobante(inv.puntoVenta, inv.cbteNro)}`);
  };

  const submitInvoice = async (e) => {
    e.preventDefault();
    setEmitError("");
    const validItems = items
      .map((it) => ({
        description: it.description.trim(),
        qty: Number(it.qty) || 1,
        unitPrice: Number(it.unitPrice) || 0,
      }))
      .filter((it) => it.description && it.unitPrice > 0);

    if (!validItems.length) {
      setEmitError("Completá al menos una descripción y un importe mayor a $0.");
      return;
    }

    setEmitting(true);
    try {
      const proj = projects.find((p) => p.id === proyectoId);
      const res = await api("/api/tareas/arca/emitir", {
        cbteTipo,
        concepto,
        fecha,
        fchServDesde,
        fchServHasta,
        fchVtoPago,
        proyectoId: proyectoId || null,
        proyectoNombre: proj?.name || selectedClient?.alias || "",
        clienteNombre: clienteNombre.trim(),
        clienteDocTipo,
        clienteDocNro,
        clienteCondicionIva,
        clienteDomicilio: clienteDomicilio.trim(),
        clienteEmail: clienteEmail.trim(),
        condicionVenta,
        alicuotaIva,
        originalId: originalId || null,
        items: validItems,
      });

      if (res.error) {
        setEmitError(res.error);
        return;
      }

      setLastEmitted(res.invoice);
      notify?.(`Comprobante ${formatComprobante(res.invoice.puntoVenta, res.invoice.cbteNro)} autorizado por ARCA`);
      await load();
    } catch (err) {
      setEmitError(err.message || "Error al emitir factura.");
    } finally {
      setEmitting(false);
    }
  };

  const copySummary = (inv) => {
    const info = cbteInfo(inv.cbteTipo);
    const text = [
      `${info.label} N° ${formatComprobante(inv.puntoVenta, inv.cbteNro)}`,
      `Fecha: ${formatFechaAr(inv.fecha)}`,
      `Cliente: ${inv.clienteNombre || "Consumidor Final"}`,
      `Importe: ${formatMoney(inv.impTotal)}`,
      `CAE: ${inv.cae} (Vto: ${formatFechaAr(inv.caeVto)})`,
    ].join("\n");
    navigator.clipboard?.writeText(text);
    notify?.("Datos de la factura copiados");
  };

  // Acciones de Configuración ARCA
  const setCfg = (field, val) => setCfgForm((prev) => ({ ...(prev || config), [field]: val }));

  const onCondicionEmisorChange = (cond) => {
    const defaultTipo = cond === "Responsable Inscripto" ? 6 : 11;
    setCfgForm((prev) => ({ ...(prev || config), condicion_iva: cond, tipo_comprobante: defaultTipo }));
  };

  const saveConfig = async (e) => {
    e?.preventDefault();
    setCfgBusy("save");
    setCfgMsg(null);
    try {
      const res = await api("/api/tareas/arca", {
        action: "save",
        ...cfgForm,
        cert_pem: certInput.trim() || undefined,
        key_pem: keyInput.trim() || undefined,
      });
      if (res.error) {
        setCfgMsg({ bad: true, text: res.error });
        return;
      }
      setCertInput("");
      setKeyInput("");
      setConfig(res.config);
      setCfgForm({ ...res.config });
      onStatusChange?.(res.config);
      setCfgMsg({ bad: false, text: "Configuración guardada correctamente." });
      notify?.("Configuración ARCA guardada");
    } finally {
      setCfgBusy("");
    }
  };

  const generateCsr = async () => {
    setCfgBusy("csr");
    setCfgMsg(null);
    setTestResult(null);
    try {
      const cuit = cleanDigits(cfgForm?.cuit || config?.cuit || DEFAULT_CUIT);
      const res = await api("/api/tareas/arca", { action: "csr", cuit, alias: "froit" });
      if (res.error) {
        setCfgMsg({ bad: true, text: res.error });
        return;
      }
      const blob = new Blob([res.csr], { type: "application/pkcs10" });
      const url = URL.createObjectURL(blob);
      const a = document.createElement("a");
      a.href = url;
      a.download = res.filename || `froit-${cuit}.csr`;
      a.click();
      URL.revokeObjectURL(url);
      setConfig(res.config);
      setCfgForm({ ...res.config });
      onStatusChange?.(res.config);
      setShowGuide(true);
      setCfgMsg({
        bad: false,
        text: `Solicitud ${a.download} descargada y clave privada guardada. Subila en ARCA → Certificados Digitales y luego cargá acá el archivo .crt que te devuelva ARCA.`,
      });
      notify?.("Solicitud .csr descargada");
    } finally {
      setCfgBusy("");
    }
  };

  const testConnection = async () => {
    setCfgBusy("test");
    setCfgMsg(null);
    setTestResult(null);
    try {
      const res = await api("/api/tareas/arca", { action: "test" });
      if (res.error) {
        setCfgMsg({ bad: true, text: res.error });
        return;
      }
      setTestResult(res);
      setCfgMsg({
        bad: false,
        text: `Conexión exitosa con ARCA (${res.entorno === "prod" ? "Producción" : "Homologación"}) para CUIT ${formatCuit(res.cuit)}.`,
      });
      notify?.("Conexión con ARCA verificada");
    } finally {
      setCfgBusy("");
    }
  };

  const onReadCertFile = (e) => {
    const file = e.target.files?.[0];
    if (!file) return;
    const reader = new FileReader();
    reader.onload = () => {
      setCertInput(String(reader.result || "").trim());
      notify?.(`Archivo ${file.name} cargado — tocá Guardar configuración`);
    };
    reader.readAsText(file);
    e.target.value = "";
  };

  if (loading) {
    return (
      <div className="card">
        <div className="row">
          <RefreshCw size={18} className="spin" />
          <span>Cargando módulo de facturación ARCA…</span>
        </div>
      </div>
    );
  }

  if (loadError && !config) {
    return (
      <div className="card">
        <h2>No se pudo cargar Facturación ARCA</h2>
        <div className="alert">
          <AlertTriangle size={18} />
          {loadError}
        </div>
      </div>
    );
  }

  const envLabel = config?.produccion ? "Producción" : "Homologación";
  const statusTone = config?.ready ? (config.produccion ? "ok" : "warn") : "warn";
  const statusText = config?.ready
    ? `ARCA listo · ${envLabel}`
    : config?.hasKey && !config?.hasCert
    ? "Falta subir certificado .crt"
    : "Pendiente de vincular";

  return (
    <>
      <div className="row between" style={{ marginBottom: 6 }}>
        <div>
          <h1>Facturación digital ARCA</h1>
          <p className="sub" style={{ marginBottom: 16 }}>
            CUIL/CUIT <b>{formatCuit(config?.cuit || DEFAULT_CUIT)}</b> · Punto de venta{" "}
            <b>{String(config?.punto_venta || 2).padStart(5, "0")}</b> · Comprobantes oficiales con CAE y QR.
          </p>
        </div>
        <span className={`pill ${statusTone}`}>
          <i />
          {statusText}
        </span>
      </div>

      <div className="seg">
        <button className={tab === "emitir" ? "on" : ""} onClick={() => setTab("emitir")}>
          Emitir factura
        </button>
        <button className={tab === "historial" ? "on" : ""} onClick={() => setTab("historial")}>
          Historial ({invoices.length})
        </button>
        <button className={tab === "config" ? "on" : ""} onClick={() => setTab("config")}>
          Configuración ARCA
        </button>
      </div>

      {/* ========================= TAB 1: EMITIR ========================= */}
      {tab === "emitir" && (
        <>
          {!config?.ready && (
            <div className="alert" style={{ marginBottom: 18 }}>
              <AlertTriangle size={18} />
              <div style={{ flex: 1 }}>
                <b>Todavía falta vincular tu certificado digital de ARCA.</b> Sin el archivo <code>.crt</code> no se puede
                solicitar CAE.
              </div>
              <button className="btn primary" onClick={() => setTab("config")}>
                <KeyRound size={15} />
                Configurar ahora
              </button>
            </div>
          )}

          {lastEmitted ? (
            <div className="card arca-ok">
              <div className="row between" style={{ marginBottom: 16 }}>
                <div className="wa-hero">
                  <div className="ic" style={{ background: "var(--ok)" }}>
                    <CheckCircle2 size={28} />
                  </div>
                  <div>
                    <span className="tag ok" style={{ marginBottom: 6 }}>
                      Comprobante autorizado por ARCA ({lastEmitted.entorno === "prod" ? "Producción" : "Homologación"})
                    </span>
                    <h2 style={{ fontSize: 22 }}>
                      {cbteInfo(lastEmitted.cbteTipo).label} N°{" "}
                      {formatComprobante(lastEmitted.puntoVenta, lastEmitted.cbteNro)}
                    </h2>
                  </div>
                </div>
                <div style={{ textAlign: "right" }}>
                  <div style={{ fontSize: 12.5, color: "var(--muted)", fontWeight: 650 }}>IMPORTE TOTAL</div>
                  <div style={{ fontSize: 28, fontWeight: 800, color: "var(--brand)" }}>
                    {formatMoney(lastEmitted.impTotal)}
                  </div>
                </div>
              </div>

              <div className="arca-meta">
                <div>
                  <span>Cliente</span>
                  <b>{lastEmitted.clienteNombre}</b>
                </div>
                <div>
                  <span>Fecha</span>
                  <b>{formatFechaAr(lastEmitted.fecha)}</b>
                </div>
                <div>
                  <span>CAE N°</span>
                  <b>{lastEmitted.cae}</b>
                </div>
                <div>
                  <span>Vencimiento CAE</span>
                  <b>{formatFechaAr(lastEmitted.caeVto)}</b>
                </div>
              </div>

              <div className="row gap-s" style={{ marginTop: 18 }}>
                <a
                  className="btn primary"
                  href={`/api/tareas/arca/pdf/${lastEmitted.id}?download=1`}
                  target="_blank"
                  rel="noreferrer"
                >
                  <Download size={16} />
                  Descargar PDF (3 hojas)
                </a>
                <a
                  className="btn"
                  href={`/api/tareas/arca/pdf/${lastEmitted.id}`}
                  target="_blank"
                  rel="noreferrer"
                >
                  <Eye size={16} />
                  Ver / Imprimir
                </a>
                <button className="btn" onClick={() => copySummary(lastEmitted)}>
                  <Copy size={15} />
                  Copiar datos
                </button>
                <button className="btn ghost" style={{ marginLeft: "auto" }} onClick={resetEmitForm}>
                  <Plus size={15} />
                  Nueva factura
                </button>
              </div>
            </div>
          ) : (
            <form className="card" onSubmit={submitInvoice}>
              <div className="card-h">
                <h2>
                  {currentTypeInfo.kind === "nc"
                    ? "Emitir Nota de Crédito"
                    : currentTypeInfo.kind === "nd"
                    ? "Emitir Nota de Débito"
                    : "Nueva factura digital"}
                </h2>
                <span className="tag brand">
                  Pto. Vta. {String(config?.punto_venta || 2).padStart(5, "0")} · {envLabel}
                </span>
              </div>

              {/* Selector rápido de Empresas / Instituciones guardadas */}
              <div className="arca-clients-box">
                <div className="row between" style={{ marginBottom: 10 }}>
                  <span className="arca-clients-title">
                    <Building2 size={15} />
                    Empresas e instituciones (1 clic carga todos los datos)
                  </span>
                  <button
                    type="button"
                    className="btn"
                    style={{ padding: "5px 11px", fontSize: 12.5 }}
                    onClick={() => setClientModal(emptyClientDraft())}
                  >
                    <Plus size={14} />
                    Agregar empresa
                  </button>
                </div>

                <div className="arca-clients-row">
                  {clients.map((cl) => {
                    const active = selectedClientId === cl.id;
                    return (
                      <div key={cl.id} className={`arca-client-pill ${active ? "on" : ""}`}>
                        <button
                          type="button"
                          className="arca-client-main"
                          onClick={() => applyClient(cl)}
                          title={`${cl.nombre} · ${condicionIvaLabel(cl.condicionIva)}`}
                        >
                          <Building2 size={15} />
                          <span>
                            <b>{cl.alias}</b>
                            {cl.docNro ? <small>{formatCuit(cl.docNro)}</small> : null}
                          </span>
                        </button>
                        <button
                          type="button"
                          className="arca-client-ic"
                          onClick={() => setClientModal({ ...cl })}
                          title={`Editar ${cl.alias}`}
                        >
                          <Pencil size={13} />
                        </button>
                        {clients.length > 1 && (
                          <button
                            type="button"
                            className="arca-client-ic del"
                            onClick={() => removeClient(cl)}
                            title={`Eliminar ${cl.alias}`}
                          >
                            <X size={13} />
                          </button>
                        )}
                      </div>
                    );
                  })}

                  <button
                    type="button"
                    className={`arca-client-free ${!selectedClientId ? "on" : ""}`}
                    onClick={clearClient}
                  >
                    <UserRound size={14} />
                    Consumidor Final / Libre
                  </button>
                </div>

                {selectedClient && (
                  <div className="arca-client-summary">
                    <span>
                      <b>{selectedClient.nombre}</b> · CUIT {formatCuit(selectedClient.docNro)} ·{" "}
                      {condicionIvaLabel(selectedClient.condicionIva)} · {selectedClient.domicilio}
                    </span>
                  </div>
                )}
              </div>

              {/* Formulario inline para agregar / editar empresa */}
              {clientModal && (
                <div className="arca-client-editor">
                  <div className="row between" style={{ marginBottom: 12 }}>
                    <b style={{ fontSize: 14.5 }}>
                      {clientModal.id ? `Editar empresa: ${clientModal.alias}` : "Nueva empresa o institución"}
                    </b>
                    <button type="button" className="btn ghost" onClick={() => setClientModal(null)}>
                      <X size={15} />
                    </button>
                  </div>
                  <div className="arca-grid3">
                    <label className="fld">
                      Nombre corto (botón)
                      <input
                        className="inp"
                        placeholder="Ej. APASS, Remax, Empresa X"
                        value={clientModal.alias}
                        onChange={(e) => setClientModal((m) => ({ ...m, alias: e.target.value }))}
                        required
                      />
                    </label>
                    <label className="fld">
                      Razón Social completa (como figura en ARCA)
                      <input
                        className="inp"
                        placeholder="Ej. ASOCIACION DE..."
                        value={clientModal.nombre}
                        onChange={(e) => setClientModal((m) => ({ ...m, nombre: e.target.value }))}
                        required
                      />
                    </label>
                    <label className="fld">
                      CUIT / DNI (solo números)
                      <input
                        className="inp"
                        inputMode="numeric"
                        placeholder="30709013560"
                        value={clientModal.docNro}
                        onChange={(e) => {
                          const d = cleanDigits(e.target.value).slice(0, 11);
                          setClientModal((m) => ({ ...m, docNro: d, docTipo: d.length === 11 ? 80 : d.length >= 7 ? 96 : 99 }));
                        }}
                      />
                    </label>
                    <label className="fld">
                      Condición frente al IVA
                      <select
                        className="inp"
                        value={clientModal.condicionIva}
                        onChange={(e) => setClientModal((m) => ({ ...m, condicionIva: Number(e.target.value) }))}
                      >
                        {CONDICIONES_IVA_RECEPTOR.map((c) => (
                          <option key={c.id} value={c.id}>
                            {c.label}
                          </option>
                        ))}
                      </select>
                    </label>
                    <label className="fld">
                      Domicilio comercial / legal
                      <input
                        className="inp"
                        placeholder="Calle, altura, ciudad"
                        value={clientModal.domicilio}
                        onChange={(e) => setClientModal((m) => ({ ...m, domicilio: e.target.value }))}
                      />
                    </label>
                    <label className="fld">
                      Condición de venta habitual
                      <select
                        className="inp"
                        value={clientModal.condicionVenta}
                        onChange={(e) => setClientModal((m) => ({ ...m, condicionVenta: e.target.value }))}
                      >
                        {CONDICIONES_VENTA.map((c) => (
                          <option key={c} value={c}>
                            {c}
                          </option>
                        ))}
                      </select>
                    </label>
                    <label className="fld" style={{ gridColumn: "span 2" }}>
                      Concepto / descripción habitual de factura
                      <input
                        className="inp"
                        placeholder="POR PRESTACIÓN DE SERVICIOS TECNOLÓGICOS"
                        value={clientModal.conceptoDefault}
                        onChange={(e) => setClientModal((m) => ({ ...m, conceptoDefault: e.target.value }))}
                      />
                    </label>
                    <label className="fld">
                      Email (opcional)
                      <input
                        type="email"
                        className="inp"
                        placeholder="tesoreria@empresa.com"
                        value={clientModal.email}
                        onChange={(e) => setClientModal((m) => ({ ...m, email: e.target.value }))}
                      />
                    </label>
                  </div>
                  <div className="row gap-s" style={{ marginTop: 14 }}>
                    <button
                      type="button"
                      className="btn primary"
                      disabled={clientBusy || !clientModal.nombre.trim()}
                      onClick={saveClientDraft}
                    >
                      {clientBusy ? <RefreshCw size={15} className="spin" /> : <CheckCircle2 size={15} />}
                      {clientBusy ? "Guardando…" : "Guardar empresa"}
                    </button>
                    <button type="button" className="btn" onClick={() => setClientModal(null)}>
                      Cancelar
                    </button>
                  </div>
                </div>
              )}

              {/* Detalle y Monto primero arriba cuando hay empresa cargada, o bien siempre visible con foco */}
              <div className="arca-sep" style={{ marginTop: 14 }}>
                Detalle a facturar {selectedClient ? `· Solo ingresá el monto para ${selectedClient.alias}` : ""}
              </div>
              <div className="arca-items">
                {items.map((it, idx) => {
                  const sub = (Number(it.qty) || 0) * (Number(it.unitPrice) || 0);
                  return (
                    <div key={idx} className="arca-item-row">
                      <input
                        className="inp"
                        placeholder="Descripción del servicio o producto (ej. POR PRESTACIÓN DE SERVICIOS TECNOLÓGICOS)"
                        value={it.description}
                        onChange={(e) => updateItem(idx, { description: e.target.value })}
                        required
                      />
                      <input
                        type="number"
                        min="0.01"
                        step="any"
                        className="inp"
                        placeholder="Cant."
                        value={it.qty}
                        onChange={(e) => updateItem(idx, { qty: e.target.value })}
                        title="Cantidad"
                      />
                      <input
                        ref={idx === 0 ? priceInputRef : undefined}
                        type="number"
                        min="0"
                        step="0.01"
                        className="inp arca-price-inp"
                        placeholder="Monto $"
                        value={it.unitPrice}
                        onChange={(e) => updateItem(idx, { unitPrice: e.target.value })}
                        required
                        title="Precio unitario en pesos"
                      />
                      <div className="arca-sub">{formatMoney(sub)}</div>
                      {items.length > 1 && (
                        <button
                          type="button"
                          className="btn ghost danger"
                          onClick={() => setItems((prev) => prev.filter((_, i) => i !== idx))}
                          title="Quitar ítem"
                        >
                          <Trash2 size={15} />
                        </button>
                      )}
                    </div>
                  );
                })}
              </div>

              <button
                type="button"
                className="btn ghost"
                style={{ marginTop: 8, fontSize: 13.5 }}
                onClick={() => setItems((prev) => [...prev, emptyItem()])}
              >
                <Plus size={15} />
                Agregar otro ítem
              </button>

              <div className="arca-sep">Datos del comprobante y cliente</div>
              <div className="arca-grid3">
                <label className="fld">
                  Tipo de comprobante
                  <select className="inp" value={cbteTipo} onChange={(e) => setCbteTipo(Number(e.target.value))}>
                    {allowedTypes.map((t) => (
                      <option key={t.id} value={t.id}>
                        {t.label} (Cód. {t.code})
                      </option>
                    ))}
                  </select>
                </label>

                <label className="fld">
                  Concepto
                  <select className="inp" value={concepto} onChange={(e) => setConcepto(Number(e.target.value))}>
                    {CONCEPTOS.map((c) => (
                      <option key={c.id} value={c.id}>
                        {c.label}
                      </option>
                    ))}
                  </select>
                </label>

                <label className="fld">
                  Condición de venta
                  <select className="inp" value={condicionVenta} onChange={(e) => setCondicionVenta(e.target.value)}>
                    {CONDICIONES_VENTA.map((c) => (
                      <option key={c} value={c}>
                        {c}
                      </option>
                    ))}
                  </select>
                </label>
              </div>

              {(currentTypeInfo.kind === "nc" || currentTypeInfo.kind === "nd") && (
                <label className="fld" style={{ marginTop: 14 }}>
                  Factura original asociada (obligatorio para Nota de Crédito/Débito)
                  <select
                    className="inp"
                    value={originalId}
                    onChange={(e) => setOriginalId(e.target.value)}
                    required
                  >
                    <option value="">Seleccioná la factura emitida…</option>
                    {invoices
                      .filter((inv) => cbteInfo(inv.cbteTipo).kind === "factura")
                      .map((inv) => (
                        <option key={inv.id} value={inv.id}>
                          {cbteInfo(inv.cbteTipo).label} {formatComprobante(inv.puntoVenta, inv.cbteNro)} —{" "}
                          {inv.clienteNombre} ({formatMoney(inv.impTotal)})
                        </option>
                      ))}
                  </select>
                </label>
              )}

              <div className="arca-grid3" style={{ marginTop: 14 }}>
                <label className="fld">
                  Nombre o Razón Social
                  <input
                    className="inp"
                    placeholder="Consumidor Final o nombre del cliente"
                    value={clienteNombre}
                    onChange={(e) => setClienteNombre(e.target.value)}
                  />
                </label>

                <label className="fld">
                  CUIT / CUIL / DNI
                  <div className="arca-doc-row">
                    <select
                      className="inp"
                      value={clienteDocTipo}
                      onChange={(e) => setClienteDocTipo(Number(e.target.value))}
                    >
                      {DOC_TIPOS.map((d) => (
                        <option key={d.id} value={d.id}>
                          {d.id === 99 ? "Sin doc." : d.label}
                        </option>
                      ))}
                    </select>
                    <input
                      className="inp"
                      inputMode="numeric"
                      placeholder={clienteDocTipo === 99 ? "Sin identificar" : "Solo números"}
                      value={clienteDocNro}
                      onChange={(e) => onDocNroChange(e.target.value)}
                    />
                  </div>
                </label>

                <label className="fld">
                  Condición IVA del cliente
                  <select
                    className="inp"
                    value={clienteCondicionIva}
                    onChange={(e) => setClienteCondicionIva(Number(e.target.value))}
                  >
                    {CONDICIONES_IVA_RECEPTOR.map((c) => (
                      <option key={c.id} value={c.id}>
                        {c.label}
                      </option>
                    ))}
                  </select>
                </label>
              </div>

              <div className="row between" style={{ marginTop: 10 }}>
                <button
                  type="button"
                  className="btn ghost"
                  style={{ fontSize: 13 }}
                  onClick={() => setShowExtra((s) => !s)}
                >
                  <ChevronDown
                    size={15}
                    style={{ transform: showExtra ? "rotate(180deg)" : "none", transition: "transform .15s" }}
                  />
                  {showExtra ? "Ocultar domicilio, proyecto y fechas" : "Domicilio, email, proyecto y fechas de servicio"}
                </button>
              </div>

              {showExtra && (
                <div className="arca-extra">
                  <div className="arca-grid3">
                    <label className="fld">
                      Domicilio del cliente
                      <input
                        className="inp"
                        placeholder="Ej. General Mosconi 49 - Salta"
                        value={clienteDomicilio}
                        onChange={(e) => setClienteDomicilio(e.target.value)}
                      />
                    </label>
                    <label className="fld">
                      Email del cliente
                      <input
                        type="email"
                        className="inp"
                        placeholder="tesoreria@apass.org.ar"
                        value={clienteEmail}
                        onChange={(e) => setClienteEmail(e.target.value)}
                      />
                    </label>
                    {projects.length > 0 && (
                      <label className="fld">
                        Vincular a proyecto (opcional)
                        <select className="inp" value={proyectoId} onChange={(e) => applyProject(e.target.value)}>
                          <option value="">Ninguno</option>
                          {projects.map((p) => (
                            <option key={p.id} value={p.id}>
                              {p.name}
                            </option>
                          ))}
                        </select>
                      </label>
                    )}
                  </div>

                  <div className="arca-grid4" style={{ marginTop: 12 }}>
                    <label className="fld">
                      Fecha comprobante
                      <input type="date" className="inp" value={fecha} onChange={(e) => setFecha(e.target.value)} />
                    </label>
                    {concepto !== 1 && (
                      <>
                        <label className="fld">
                          Servicio desde
                          <input
                            type="date"
                            className="inp"
                            value={fchServDesde}
                            onChange={(e) => setFchServDesde(e.target.value)}
                          />
                        </label>
                        <label className="fld">
                          Servicio hasta
                          <input
                            type="date"
                            className="inp"
                            value={fchServHasta}
                            onChange={(e) => setFchServHasta(e.target.value)}
                          />
                        </label>
                        <label className="fld">
                          Vto. de pago
                          <input
                            type="date"
                            className="inp"
                            value={fchVtoPago}
                            onChange={(e) => setFchVtoPago(e.target.value)}
                          />
                        </label>
                      </>
                    )}
                    {currentTypeInfo.needsIva && (
                      <label className="fld">
                        Alícuota IVA
                        <select
                          className="inp"
                          value={alicuotaIva}
                          onChange={(e) => setAlicuotaIva(Number(e.target.value))}
                        >
                          {ALICUOTAS_IVA.map((a) => (
                            <option key={a.id} value={a.value}>
                              {a.label}
                            </option>
                          ))}
                        </select>
                      </label>
                    )}
                  </div>
                </div>
              )}

              {emitError && (
                <div className="alert" style={{ marginTop: 14 }}>
                  <AlertTriangle size={18} />
                  {emitError}
                </div>
              )}

              <div className="arca-foot">
                <div>
                  <span style={{ fontSize: 12.5, color: "var(--muted)", fontWeight: 700, textTransform: "uppercase" }}>
                    Total a emitir ({currentTypeInfo.label})
                  </span>
                  <div style={{ fontSize: 28, fontWeight: 800, letterSpacing: "-.03em", color: "var(--text)" }}>
                    {formatMoney(total)}
                  </div>
                </div>
                <button
                  type="submit"
                  className="btn primary"
                  style={{ padding: "13px 24px", fontSize: 15 }}
                  disabled={emitting || !config?.ready || total <= 0}
                >
                  {emitting ? <RefreshCw size={17} className="spin" /> : <Receipt size={17} />}
                  {emitting ? "Solicitando CAE a ARCA…" : `Emitir ${currentTypeInfo.label}`}
                </button>
              </div>
            </form>
          )}
        </>
      )}

      {/* ========================= TAB 2: HISTORIAL ========================= */}
      {tab === "historial" && (
        <>
          <div className="stats" style={{ marginBottom: 20 }}>
            <div className="stat">
              <div className="ic" style={{ background: "#e0e7ff", color: "#4338ca" }}>
                <Receipt size={22} />
              </div>
              <div>
                <b style={{ fontSize: 22 }}>{formatMoney(monthStats.billed)}</b>
                <span>Facturado este mes</span>
              </div>
            </div>
            <div className="stat">
              <div className="ic" style={{ background: "#d1fae5", color: "#047857" }}>
                <FileSpreadsheet size={22} />
              </div>
              <div>
                <b>{monthStats.count}</b>
                <span>Comprobantes del mes</span>
              </div>
            </div>
            <div className="stat">
              <div className="ic" style={{ background: "#fef3c7", color: "#b45309" }}>
                <FileText size={22} />
              </div>
              <div>
                <b>{invoices.length}</b>
                <span>Total histórico</span>
              </div>
            </div>
          </div>

          <div className="card">
            <div className="card-h">
              <h2>Comprobantes autorizados</h2>
              <div className="row gap-s">
                <div className="arca-search">
                  <Search size={15} />
                  <input
                    className="inp"
                    placeholder="Buscar cliente, número o CAE…"
                    value={search}
                    onChange={(e) => setSearch(e.target.value)}
                  />
                </div>
                <button className="btn" onClick={load} title="Actualizar">
                  <RefreshCw size={15} />
                </button>
              </div>
            </div>

            {filteredInvoices.length === 0 ? (
              <div className="empty">
                <Receipt size={28} />
                {invoices.length === 0
                  ? "Todavía no emitiste ninguna factura desde Froit."
                  : "No hay comprobantes que coincidan con la búsqueda."}
              </div>
            ) : (
              <div className="arca-list">
                {filteredInvoices.map((inv) => {
                  const info = cbteInfo(inv.cbteTipo);
                  return (
                    <div key={inv.id} className="arca-row">
                      <div className={`arca-badge ${info.kind === "nc" ? "nc" : ""}`}>{info.letter}</div>
                      <div style={{ flex: 1, minWidth: 0 }}>
                        <div className="row gap-s" style={{ marginBottom: 2 }}>
                          <b>
                            {info.label} {formatComprobante(inv.puntoVenta, inv.cbteNro)}
                          </b>
                          {inv.entorno === "homo" && <span className="tag warn">Homologación</span>}
                          {inv.anuladaPorId && <span className="tag bad">Anulada c/NC</span>}
                          {inv.proyectoNombre && <span className="tag brand">{inv.proyectoNombre}</span>}
                        </div>
                        <div className="arca-row-sub">
                          <span>{inv.clienteNombre || "Consumidor Final"}</span>
                          <span>·</span>
                          <span>{formatFechaAr(inv.fecha)}</span>
                          <span>·</span>
                          <span>CAE {inv.cae}</span>
                        </div>
                      </div>
                      <div className="arca-row-amount">
                        <b style={{ color: info.kind === "nc" ? "var(--bad)" : "var(--text)" }}>
                          {info.kind === "nc" ? "-" : ""}
                          {formatMoney(inv.impTotal)}
                        </b>
                      </div>
                      <div className="row gap-s">
                        <a
                          className="btn ghost"
                          href={`/api/tareas/arca/pdf/${inv.id}`}
                          target="_blank"
                          rel="noreferrer"
                          title="Ver PDF"
                        >
                          <Eye size={16} />
                        </a>
                        <a
                          className="btn"
                          style={{ padding: "7px 11px", fontSize: 13 }}
                          href={`/api/tareas/arca/pdf/${inv.id}?download=1`}
                          target="_blank"
                          rel="noreferrer"
                        >
                          <Download size={14} />
                          PDF
                        </a>
                        {info.kind === "factura" && !inv.anuladaPorId && (
                          <button
                            className="btn ghost"
                            onClick={() => startCreditNote(inv)}
                            title="Emitir Nota de Crédito para anular"
                          >
                            <RotateCcw size={15} />
                          </button>
                        )}
                      </div>
                    </div>
                  );
                })}
              </div>
            )}
          </div>
        </>
      )}

      {/* ========================= TAB 3: CONFIGURACIÓN ========================= */}
      {tab === "config" && cfgForm && (
        <>
          <div className="card">
            <div className="card-h" style={{ marginBottom: showGuide ? 14 : 0 }}>
              <div className="row gap-s">
                <ShieldCheck size={20} style={{ color: "var(--brand)" }} />
                <h2>Guía rápida: vincular tu CUIL {formatCuit(cfgForm.cuit || DEFAULT_CUIT)} con ARCA (solo 1 vez)</h2>
              </div>
              <div className="row gap-s">
                <a
                  className="btn"
                  style={{ padding: "6px 12px", fontSize: 13 }}
                  href="https://auth.afip.gob.ar/contribuyente_/login.xhtml"
                  target="_blank"
                  rel="noreferrer"
                >
                  Ir a ARCA <ExternalLink size={13} />
                </a>
                <button className="btn ghost" onClick={() => setShowGuide((g) => !g)}>
                  {showGuide ? "Ocultar" : "Ver pasos"}
                </button>
              </div>
            </div>

            {showGuide && (
              <ol className="steps">
                <li>
                  <span>
                    Tocá <b>Generar solicitud (.csr)</b> abajo. Se descarga <code>froit-{cfgForm.cuit || DEFAULT_CUIT}.csr</code> y
                    la clave privada se guarda automáticamente en el sistema.
                  </span>
                </li>
                <li>
                  <span>
                    Entrá a <b>ARCA con Clave Fiscal</b> → <b>Administración de Certificados Digitales</b> → <i>Agregar alias</i>{" "}
                    (ej. <code>froit</code>) → subí el archivo <code>.csr</code> y descargá el certificado <b>.crt</b>.
                  </span>
                </li>
                <li>
                  <span>
                    En ARCA → <b>Administrador de Relaciones de Clave Fiscal</b> → <i>Nueva Relación</i> → <b>ARCA → WebServices → Facturación Electrónica (wsfe)</b> → elegí tu alias <code>froit</code>. Además, verificá en <b>Administración de Puntos de Venta</b> que tengas un punto de venta tipo <i>Factura Electrónica — Web Services</i>.
                  </span>
                </li>
                <li>
                  <span>
                    Subí o pegá el archivo <b>.crt</b> acá abajo, guardá y tocá <b>Probar conexión con ARCA</b> para verificar tus puntos de venta.
                  </span>
                </li>
              </ol>
            )}
          </div>

          <form className="card" onSubmit={saveConfig}>
            <div className="card-h">
              <h2>
                <Settings2 size={18} style={{ verticalAlign: "-3px", marginRight: 8 }} />
                Datos del emisor y certificado ARCA
              </h2>
              <div className="row gap-s">
                {config?.hasKey && <span className="tag ok">Clave privada OK</span>}
                {config?.hasCert ? (
                  <span className={`tag ${config.certInfo?.expired ? "bad" : "ok"}`}>
                    {config.certInfo?.expired
                      ? "Certificado vencido"
                      : `Certificado OK${
                          config.certInfo?.notAfter
                            ? ` (vence ${new Date(config.certInfo.notAfter).toLocaleDateString("es-AR")})`
                            : ""
                        }`}
                  </span>
                ) : (
                  <span className="tag warn">Sin certificado .crt</span>
                )}
              </div>
            </div>

            {config?.pairError && (
              <div className="alert" style={{ marginBottom: 14 }}>
                <AlertTriangle size={18} />
                {config.pairError}
              </div>
            )}

            <div className="arca-grid2">
              <label className="fld">
                CUIT / CUIL emisor
                <input
                  className="inp"
                  inputMode="numeric"
                  value={cfgForm.cuit || ""}
                  onChange={(e) => setCfg("cuit", cleanDigits(e.target.value).slice(0, 11))}
                />
              </label>

              <label className="fld">
                Razón social / Nombre y Apellido (aparece en el PDF)
                <input
                  className="inp"
                  placeholder="RODRIGUEZ RODRIGUEZ CARLOS FACUNDO"
                  value={cfgForm.razon_social || ""}
                  onChange={(e) => setCfg("razon_social", e.target.value)}
                />
              </label>

              <label className="fld">
                Condición frente al IVA
                <select
                  className="inp"
                  value={cfgForm.condicion_iva || "Monotributo"}
                  onChange={(e) => onCondicionEmisorChange(e.target.value)}
                >
                  {CONDICIONES_EMISOR.map((c) => (
                    <option key={c.id} value={c.id}>
                      {c.label}
                    </option>
                  ))}
                </select>
              </label>

              <label className="fld">
                Punto de venta (Web Services en ARCA)
                <input
                  type="number"
                  min="1"
                  className="inp"
                  value={cfgForm.punto_venta || 2}
                  onChange={(e) => setCfg("punto_venta", parseInt(e.target.value, 10) || 2)}
                />
              </label>

              <label className="fld">
                Domicilio fiscal / comercial
                <input
                  className="inp"
                  placeholder="Mza 14 Casa 20 - Salta, Salta"
                  value={cfgForm.domicilio || ""}
                  onChange={(e) => setCfg("domicilio", e.target.value)}
                />
              </label>

              <label className="fld">
                Inicio de actividades
                <input
                  type="date"
                  className="inp"
                  value={
                    cfgForm.inicio_actividades?.includes("-")
                      ? cfgForm.inicio_actividades
                      : afipToIsoDate(cfgForm.inicio_actividades)
                  }
                  onChange={(e) => setCfg("inicio_actividades", e.target.value)}
                />
              </label>

              <label className="fld">
                Ingresos Brutos (opcional)
                <input
                  className="inp"
                  placeholder="20401501356"
                  value={cfgForm.ingresos_brutos || ""}
                  onChange={(e) => setCfg("ingresos_brutos", e.target.value)}
                />
              </label>

              <label className="fld">
                Concepto habitual
                <select
                  className="inp"
                  value={cfgForm.concepto_default || 2}
                  onChange={(e) => setCfg("concepto_default", Number(e.target.value))}
                >
                  {CONCEPTOS.map((c) => (
                    <option key={c.id} value={c.id}>
                      {c.label}
                    </option>
                  ))}
                </select>
              </label>
            </div>

            <div className="row" style={{ marginTop: 16 }}>
              <label className="chk">
                <input
                  type="checkbox"
                  checked={Boolean(cfgForm.produccion)}
                  onChange={(e) => setCfg("produccion", e.target.checked)}
                />
                Modo Producción (facturas reales en ARCA). Destildalo solo si querés probar en Homologación.
              </label>
            </div>

            <div className="arca-sep">Certificado digital ARCA</div>

            <div className="row gap-s" style={{ marginBottom: 12 }}>
              <button type="button" className="btn" disabled={!!cfgBusy} onClick={generateCsr}>
                {cfgBusy === "csr" ? <RefreshCw size={15} className="spin" /> : <KeyRound size={15} />}
                1. Generar solicitud (.csr)
              </button>

              <input
                ref={certFileRef}
                type="file"
                accept=".crt,.pem,.cer,.txt"
                style={{ display: "none" }}
                onChange={onReadCertFile}
              />
              <button
                type="button"
                className="btn"
                disabled={!!cfgBusy}
                onClick={() => certFileRef.current?.click()}
              >
                <Upload size={15} />
                2. Subir archivo .crt
              </button>

              <button
                type="button"
                className="btn ghost"
                onClick={() => setShowManualKey((s) => !s)}
                style={{ fontSize: 13 }}
              >
                {showManualKey ? "Ocultar clave privada manual" : "Ya tengo clave .key de otro sistema"}
              </button>
            </div>

            <label className="fld">
              Certificado (.crt) devuelto por ARCA
              <textarea
                rows={4}
                className="inp arca-mono"
                placeholder="-----BEGIN CERTIFICATE----- (dejalo vacío si ya está cargado y no querés reemplazarlo)"
                value={certInput}
                onChange={(e) => setCertInput(e.target.value)}
              />
            </label>

            {showManualKey && (
              <label className="fld" style={{ marginTop: 12 }}>
                Clave privada (.key) — solo si no usaste “Generar solicitud (.csr)”
                <textarea
                  rows={4}
                  className="inp arca-mono"
                  placeholder="-----BEGIN PRIVATE KEY-----"
                  value={keyInput}
                  onChange={(e) => setKeyInput(e.target.value)}
                />
              </label>
            )}

            {cfgMsg && (
              <div
                className="alert"
                style={{
                  marginTop: 14,
                  background: cfgMsg.bad ? "#fee2e2" : "#d1fae5",
                  borderColor: cfgMsg.bad ? "#fca5a5" : "#6ee7b7",
                  color: cfgMsg.bad ? "#991b1b" : "#065f46",
                }}
              >
                {cfgMsg.bad ? <AlertTriangle size={18} /> : <CheckCircle2 size={18} />}
                <span>{cfgMsg.text}</span>
              </div>
            )}

            {testResult && (
              <div className="arca-test-box">
                <div>
                  <b>Puntos de venta Web Services habilitados en ARCA:</b>{" "}
                  {testResult.puntosVenta?.length ? (
                    <span className="row gap-s" style={{ marginTop: 6 }}>
                      {testResult.puntosVenta.map((pv) => (
                        <button
                          key={pv.nro}
                          type="button"
                          className={`chip ${Number(cfgForm.punto_venta) === pv.nro ? "on set" : ""}`}
                          onClick={() => setCfg("punto_venta", pv.nro)}
                        >
                          PV {String(pv.nro).padStart(5, "0")} · {pv.emisionTipo || "WS"}
                          {pv.bloqueado ? " (Bloqueado)" : ""}
                        </button>
                      ))}
                    </span>
                  ) : (
                    <span style={{ color: "var(--warn)" }}>
                      {testResult.puntosVentaError ||
                        "ARCA no devolvió puntos de venta de Web Services. Creá uno en ARCA → Administración de Puntos de Venta."}
                    </span>
                  )}
                </div>
                <div style={{ marginTop: 8, fontSize: 13.5, color: "var(--text2)" }}>
                  {testResult.ultimoError ? (
                    <span style={{ color: "var(--bad)" }}>
                      Último comprobante PV {cfgForm.punto_venta}: {testResult.ultimoError}
                    </span>
                  ) : (
                    <span>
                      Último comprobante autorizado en PV {String(testResult.puntoVenta).padStart(5, "0")} (
                      {cbteInfo(testResult.tipoComprobante).label}):{" "}
                      <b>N° {testResult.ultimoComprobante}</b> (próximo:{" "}
                      <b>{testResult.ultimoComprobante + 1}</b>)
                    </span>
                  )}
                </div>
              </div>
            )}

            <div className="row gap-s" style={{ marginTop: 18 }}>
              <button type="submit" className="btn primary" disabled={!!cfgBusy}>
                {cfgBusy === "save" ? <RefreshCw size={15} className="spin" /> : <CheckCircle2 size={15} />}
                {cfgBusy === "save" ? "Guardando…" : "Guardar configuración"}
              </button>
              <button
                type="button"
                className="btn"
                disabled={!!cfgBusy || !config?.ready}
                onClick={testConnection}
              >
                {cfgBusy === "test" ? <RefreshCw size={15} className="spin" /> : <ShieldCheck size={15} />}
                {cfgBusy === "test" ? "Conectando con ARCA…" : "Probar conexión con ARCA"}
              </button>
            </div>
          </form>
        </>
      )}
    </>
  );
}
