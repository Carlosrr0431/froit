import crypto from "node:crypto";
import https from "node:https";
import forge from "node-forge";

export const ARCA_URLS = {
  prod: {
    wsaa: "https://wsaa.afip.gov.ar/ws/services/LoginCms",
    wsfe: "https://servicios1.afip.gov.ar/wsfev1/service.asmx",
  },
  homo: {
    wsaa: "https://wsaahomo.afip.gov.ar/ws/services/LoginCms",
    wsfe: "https://wswhomo.afip.gov.ar/wsfev1/service.asmx",
  },
};

function xmlEscape(value) {
  return String(value ?? "")
    .replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;");
}

function unescapeXml(value) {
  return String(value ?? "")
    .replaceAll("&lt;", "<")
    .replaceAll("&gt;", ">")
    .replaceAll("&quot;", '"')
    .replaceAll("&apos;", "'")
    .replaceAll("&amp;", "&");
}

function tag(xml, name) {
  const match = String(xml).match(new RegExp(`<(?:\\w+:)?${name}[^>]*>([\\s\\S]*?)</(?:\\w+:)?${name}>`));
  return match ? match[1].trim() : "";
}

function xmlBlocks(xml, name) {
  return [...String(xml).matchAll(new RegExp(`<(?:\\w+:)?${name}\\b[^>]*>[\\s\\S]*?</(?:\\w+:)?${name}>`, "g"))].map(
    (m) => m[0]
  );
}

function money(value) {
  return (Math.round((Number(value) || 0) * 100) / 100).toFixed(2);
}

function argentinaStamp(date) {
  const parts = new Intl.DateTimeFormat("sv-SE", {
    timeZone: "America/Argentina/Buenos_Aires",
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
    hour: "2-digit",
    minute: "2-digit",
    second: "2-digit",
    hourCycle: "h23",
  }).format(date);
  return `${parts.replace(" ", "T")}-03:00`;
}

export function todayAfip(date = new Date()) {
  return argentinaStamp(date).slice(0, 10).replaceAll("-", "");
}

export function createCsr({ cuit, alias = "froit" }) {
  const digits = String(cuit ?? "").replace(/\D/g, "");
  if (digits.length !== 11) throw new Error("El CUIT/CUIL debe tener 11 dígitos.");
  const keys = forge.pki.rsa.generateKeyPair(2048);
  const csr = forge.pki.createCertificationRequest();
  csr.publicKey = keys.publicKey;
  csr.setSubject([
    { name: "commonName", value: String(alias || "froit").trim().slice(0, 40) },
    { name: "serialNumber", value: `CUIT ${digits}` },
    { name: "countryName", value: "AR" },
  ]);
  csr.sign(keys.privateKey, forge.md.sha256.create());
  return {
    csr: forge.pki.certificationRequestToPem(csr),
    key: forge.pki.privateKeyToPem(keys.privateKey),
  };
}

export function inspectCert(certPem) {
  if (!certPem || !certPem.includes("BEGIN CERTIFICATE")) return null;
  try {
    const cert = forge.pki.certificateFromPem(certPem);
    const cn = cert.subject.getField("CN")?.value || "";
    const serial = cert.subject.getField("serialNumber")?.value || "";
    const notBefore = cert.validity?.notBefore?.toISOString?.() || null;
    const notAfter = cert.validity?.notAfter?.toISOString?.() || null;
    const expired = cert.validity?.notAfter ? cert.validity.notAfter.getTime() < Date.now() : false;
    return { cn, serial, notBefore, notAfter, expired };
  } catch {
    return null;
  }
}

export function validateCertKeyPair(certPem, keyPem) {
  try {
    const cert = forge.pki.certificateFromPem(certPem);
    const key = forge.pki.privateKeyFromPem(keyPem);
    if (cert.publicKey?.n && key?.n && cert.publicKey.n.toString(16) !== key.n.toString(16)) {
      return "El certificado (.crt) no coincide con la clave privada guardada. Asegurate de subir el certificado generado a partir de esta solicitud (.csr).";
    }
    return null;
  } catch (e) {
    return `Certificado o clave privada inválidos: ${e.message}`;
  }
}

export function signLoginTicket(certPem, keyPem, service = "wsfe") {
  const now = Date.now();
  const uniqueId = Math.floor(now / 1000);
  const tra = `<?xml version="1.0" encoding="UTF-8"?>
<loginTicketRequest version="1.0">
  <header>
    <uniqueId>${uniqueId}</uniqueId>
    <generationTime>${argentinaStamp(new Date(now - 10 * 60 * 1000))}</generationTime>
    <expirationTime>${argentinaStamp(new Date(now + 12 * 60 * 60 * 1000))}</expirationTime>
  </header>
  <service>${service}</service>
</loginTicketRequest>`;

  const cert = forge.pki.certificateFromPem(certPem);
  const key = forge.pki.privateKeyFromPem(keyPem);
  const p7 = forge.pkcs7.createSignedData();
  p7.content = forge.util.createBuffer(tra, "utf8");
  p7.addCertificate(cert);
  p7.addSigner({
    key,
    certificate: cert,
    digestAlgorithm: forge.pki.oids.sha256,
    authenticatedAttributes: [
      { type: forge.pki.oids.contentType, value: forge.pki.oids.data },
      { type: forge.pki.oids.messageDigest },
      { type: forge.pki.oids.signingTime, value: new Date() },
    ],
  });
  p7.sign({ detached: false });
  const der = forge.asn1.toDer(p7.toAsn1()).getBytes();
  return forge.util.encode64(der).replace(/\s+/g, "");
}

function arcaAgent(open) {
  const base = { keepAlive: false, family: 4, minVersion: "TLSv1.2" };
  if (open) return new https.Agent(base);
  return new https.Agent({
    ...base,
    maxVersion: "TLSv1.2",
    ciphers: "DEFAULT@SECLEVEL=0",
    secureOptions: crypto.constants.SSL_OP_LEGACY_SERVER_CONNECT,
  });
}

function connectionError(err) {
  const cause = err?.cause?.code || err?.code || err?.message || "corte";
  return new Error(`No se pudo conectar con ARCA (${cause}).`);
}

function postXml(url, action, envelope, open) {
  const target = new URL(url);
  const body = Buffer.from(envelope, "utf8");
  const agent = arcaAgent(open);
  return new Promise((resolve, reject) => {
    let settled = false;
    const finish = (fn, value) => {
      if (settled) return;
      settled = true;
      agent.destroy();
      fn(value);
    };
    const req = https.request(
      {
        protocol: target.protocol,
        hostname: target.hostname,
        port: target.port || 443,
        path: `${target.pathname}${target.search}`,
        method: "POST",
        agent,
        servername: target.hostname,
        headers: {
          "Content-Type": "text/xml; charset=utf-8",
          SOAPAction: action,
          "Content-Length": body.length,
          Connection: "close",
        },
        timeout: 20000,
      },
      (res) => {
        const chunks = [];
        res.on("data", (c) => chunks.push(c));
        res.on("end", () =>
          finish(resolve, { status: res.statusCode || 0, text: Buffer.concat(chunks).toString("utf8") })
        );
        res.on("error", (err) => finish(reject, connectionError(err)));
      }
    );
    req.on("timeout", () => {
      req.destroy();
      finish(reject, new Error("ARCA no respondió a tiempo."));
    });
    req.on("error", (err) => finish(reject, connectionError(err)));
    req.write(body);
    req.end();
  });
}

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

function isTransient(err) {
  return /conectar con ARCA|no respondió|ECONNRESET|ETIMEDOUT|EPIPE|ECONNREFUSED|socket hang up/i.test(
    err?.message || ""
  );
}

async function soap(url, action, body) {
  const envelope = `<?xml version="1.0" encoding="UTF-8"?>
<soapenv:Envelope xmlns:soapenv="http://schemas.xmlsoap.org/soap/envelope/">
  <soapenv:Body>${body}</soapenv:Body>
</soapenv:Envelope>`;
  const pauses = [0, 700, 1600, 3000];
  let lastError;
  for (let i = 0; i < pauses.length; i += 1) {
    if (pauses[i]) await sleep(pauses[i]);
    try {
      const res = await postXml(url, action, envelope, i >= 2);
      const fault = tag(res.text, "faultstring");
      if (res.status >= 500 && !fault) throw new Error(`No se pudo conectar con ARCA (HTTP ${res.status}).`);
      if (res.status >= 400 || fault) throw new Error(unescapeXml(fault || `ARCA respondió ${res.status}`));
      return res.text;
    } catch (err) {
      lastError = err;
      if (!isTransient(err) || i === pauses.length - 1) throw err;
    }
  }
  throw lastError;
}

function afipErrors(xml) {
  const blocks = [...xmlBlocks(xml, "Err"), ...xmlBlocks(xml, "Obs")];
  return blocks
    .map((b) => [tag(b, "Code"), unescapeXml(tag(b, "Msg"))].filter(Boolean).join(" - "))
    .filter(Boolean)
    .join(" | ");
}

function authXml({ token, sign, cuit }) {
  return `<Auth><Token>${xmlEscape(token)}</Token><Sign>${xmlEscape(sign)}</Sign><Cuit>${xmlEscape(cuit)}</Cuit></Auth>`;
}

export async function loginWsaa({ cert, key, production }) {
  const cms = signLoginTicket(cert, key, "wsfe");
  const urls = production ? ARCA_URLS.prod : ARCA_URLS.homo;
  const xml = await soap(
    urls.wsaa,
    "http://wsaa.view.sua.dvadac.desein.afip.gov/loginCms",
    `<loginCms xmlns="http://wsaa.view.sua.dvadac.desein.afip.gov"><in0>${cms}</in0></loginCms>`
  );
  const inner = unescapeXml(tag(xml, "loginCmsReturn"));
  const token = tag(inner, "token");
  const sign = tag(inner, "sign");
  const expiration = tag(inner, "expirationTime");
  if (!token || !sign) throw new Error("ARCA no devolvió el ticket de acceso.");
  const parsedExp = expiration ? Date.parse(expiration) : NaN;
  const expiresAt = Number.isFinite(parsedExp) ? parsedExp : Date.now() + 10 * 60 * 60 * 1000;
  return { token, sign, expiration, expiresAt, urls };
}

export async function getPuntosVenta({ urls, auth }) {
  const xml = await soap(
    urls.wsfe,
    "http://ar.gov.afip.dif.FEV1/FEParamGetPtosVenta",
    `<FEParamGetPtosVenta xmlns="http://ar.gov.afip.dif.FEV1/">${authXml(auth)}</FEParamGetPtosVenta>`
  );
  const errors = afipErrors(xml);
  const blocks = xmlBlocks(xml, "PtoVenta");
  if (!blocks.length && errors) {
    // Código 602 = "Sin resultados" (aún no hay punto de venta Web Service creado en ARCA)
    if (/\b602\b/.test(errors)) return [];
    throw new Error(errors);
  }
  return blocks.map((b) => ({
    nro: Number(tag(b, "Nro") || 0),
    emisionTipo: unescapeXml(tag(b, "EmisionTipo")),
    bloqueado: tag(b, "Bloqueado") === "S",
    fchBaja: tag(b, "FchBaja") || null,
  }));
}

export async function lastVoucherNumber({ urls, auth, puntoVenta, tipo }) {
  const xml = await soap(
    urls.wsfe,
    "http://ar.gov.afip.dif.FEV1/FECompUltimoAutorizado",
    `<FECompUltimoAutorizado xmlns="http://ar.gov.afip.dif.FEV1/">${authXml(auth)}<PtoVta>${Number(puntoVenta)}</PtoVta><CbteTipo>${Number(tipo)}</CbteTipo></FECompUltimoAutorizado>`
  );
  const errors = afipErrors(xml);
  if (errors) throw new Error(errors);
  return Number(tag(xml, "CbteNro") || 0);
}

export async function requestCae({ urls, auth, puntoVenta, voucher }) {
  const concepto = Number(voucher.concepto) || 2;
  const isService = concepto === 2 || concepto === 3;
  const serviceDatesXml = isService
    ? `<FchServDesde>${voucher.fchServDesde || voucher.cbteFch}</FchServDesde>
        <FchServHasta>${voucher.fchServHasta || voucher.cbteFch}</FchServHasta>
        <FchVtoPago>${voucher.fchVtoPago || voucher.cbteFch}</FchVtoPago>`
    : "";

  const ivaXml =
    voucher.includeIva && Number(voucher.impIva) > 0
      ? `<Iva><AlicIva><Id>${Number(voucher.ivaId) || 5}</Id><BaseImp>${money(voucher.impNeto)}</BaseImp><Importe>${money(voucher.impIva)}</Importe></AlicIva></Iva>`
      : "";

  const asociadoXml = voucher.asociado
    ? `<CbtesAsoc><CbteAsoc><Tipo>${Number(voucher.asociado.tipo)}</Tipo><PtoVta>${Number(voucher.asociado.puntoVenta)}</PtoVta><Nro>${Number(voucher.asociado.nro)}</Nro>${
        voucher.asociado.cuit ? `<Cuit>${String(voucher.asociado.cuit).replace(/\D/g, "")}</Cuit>` : ""
      }${
        voucher.asociado.fecha
          ? `<CbteFch>${String(voucher.asociado.fecha).replace(/\D/g, "")}</CbteFch>`
          : ""
      }</CbteAsoc></CbtesAsoc>`
    : "";

  const body = `<FECAESolicitar xmlns="http://ar.gov.afip.dif.FEV1/">${authXml(auth)}
    <FeCAEReq>
      <FeCabReq><CantReg>1</CantReg><PtoVta>${Number(puntoVenta)}</PtoVta><CbteTipo>${Number(voucher.tipo)}</CbteTipo></FeCabReq>
      <FeDetReq><FECAEDetRequest>
        <Concepto>${concepto}</Concepto>
        <DocTipo>${Number(voucher.docTipo)}</DocTipo>
        <DocNro>${String(voucher.docNro ?? "0").replace(/\D/g, "") || "0"}</DocNro>
        <CbteDesde>${Number(voucher.cbteNro)}</CbteDesde>
        <CbteHasta>${Number(voucher.cbteNro)}</CbteHasta>
        <CbteFch>${voucher.cbteFch}</CbteFch>
        <ImpTotal>${money(voucher.impTotal)}</ImpTotal>
        <ImpTotConc>0.00</ImpTotConc>
        <ImpNeto>${money(voucher.impNeto)}</ImpNeto>
        <ImpOpEx>0.00</ImpOpEx>
        <ImpIVA>${money(voucher.impIva)}</ImpIVA>
        <ImpTrib>0.00</ImpTrib>
        ${serviceDatesXml}
        <MonId>PES</MonId>
        <MonCotiz>1</MonCotiz>
        <CondicionIVAReceptorId>${Number(voucher.condicionIvaReceptor) || 5}</CondicionIVAReceptorId>
        ${asociadoXml}
        ${ivaXml}
      </FECAEDetRequest></FeDetReq>
    </FeCAEReq>
  </FECAESolicitar>`;

  const xml = await soap(urls.wsfe, "http://ar.gov.afip.dif.FEV1/FECAESolicitar", body);
  const errors = afipErrors(xml);
  const cae = tag(xml, "CAE");
  const vto = tag(xml, "CAEFchVto");
  const resultado = tag(xml, "Resultado");
  if (!cae || resultado === "R") {
    throw new Error(errors || "ARCA rechazó el comprobante.");
  }
  return { cae, vto, observaciones: errors };
}

export function buildQrUrl({ fecha, cuit, ptoVta, tipoCmp, nroCmp, importe, tipoDocRec, nroDocRec, cae }) {
  const f = String(fecha).replace(/\D/g, "");
  const payload = {
    ver: 1,
    fecha: `${f.slice(0, 4)}-${f.slice(4, 6)}-${f.slice(6, 8)}`,
    cuit: Number(String(cuit).replace(/\D/g, "")),
    ptoVta: Number(ptoVta),
    tipoCmp: Number(tipoCmp),
    nroCmp: Number(nroCmp),
    importe: Math.round(Number(importe) * 100) / 100,
    moneda: "PES",
    ctz: 1,
    tipoCodAut: "E",
    codAut: Number(cae),
  };
  const docTipo = Number(tipoDocRec);
  const docNro = Number(String(nroDocRec ?? "0").replace(/\D/g, "") || 0);
  if (docTipo && docTipo !== 99 && docNro > 0) {
    payload.tipoDocRec = docTipo;
    payload.nroDocRec = docNro;
  }
  return `https://www.afip.gob.ar/fe/qr/?p=${Buffer.from(JSON.stringify(payload), "utf8").toString("base64")}`;
}
