export interface CfdiParty {
  rfc: string;
  nombre: string;
  regimenFiscal: string;
  cp?: string | undefined;
  usoCfdi?: string | undefined;
}

export interface CfdiConcepto {
  claveProdServ: string;
  noIdentificacion?: string | undefined;
  cantidad: number;
  claveUnidad: string;
  unidad?: string | undefined;
  descripcion: string;
  valorUnitario: number;
  importe: number;
  descuento: number;
  objetoImp?: string | undefined;
}

export interface CfdiTaxRow {
  label: string;
  kind: "traslado" | "retencion";
  impuesto: string;
  tasa?: number | undefined;
  importe: number;
}

export interface CfdiTimbre {
  uuid: string;
  fechaTimbrado: string;
  rfcProvCertif: string;
  noCertificadoSat: string;
  selloCfd: string;
  selloSat: string;
  version: string;
}

export interface ParsedCfdi {
  version: string;
  serie?: string | undefined;
  folio?: string | undefined;
  fecha: string;
  tipoDeComprobante: string;
  formaPago?: string | undefined;
  metodoPago?: string | undefined;
  moneda: string;
  tipoCambio?: string | undefined;
  condicionesDePago?: string | undefined;
  lugarExpedicion: string;
  noCertificado: string;
  sello?: string | undefined;
  exportacion?: string | undefined;
  subtotal: number;
  descuento: number;
  total: number;
  emisor: CfdiParty;
  receptor: CfdiParty;
  conceptos: CfdiConcepto[];
  taxes: CfdiTaxRow[];
  timbre: CfdiTimbre | null;
}

export const TIPO_COMPROBANTE_LABELS: Record<string, string> = {
  I: "Ingreso",
  E: "Egreso",
  T: "Traslado",
  N: "Nómina",
  P: "Pago",
};

export const TIPO_COMPROBANTE_TITLES: Record<string, string> = {
  I: "FACTURA",
  E: "NOTA DE CRÉDITO",
  T: "TRASLADO",
  N: "NÓMINA",
  P: "COMPLEMENTO DE PAGO",
};

export const REGIMEN_FISCAL_LABELS: Record<string, string> = {
  "601": "General de Ley Personas Morales",
  "603": "Personas Morales con Fines no Lucrativos",
  "605": "Sueldos y Salarios e Ingresos Asimilados a Salarios",
  "606": "Arrendamiento",
  "607": "Régimen de Enajenación o Adquisición de Bienes",
  "608": "Demás ingresos",
  "610": "Residentes en el Extranjero sin Establecimiento Permanente en México",
  "611": "Ingresos por Dividendos (socios y accionistas)",
  "612": "Personas Físicas con Actividades Empresariales y Profesionales",
  "614": "Ingresos por intereses",
  "615": "Régimen de los ingresos por obtención de premios",
  "616": "Sin obligaciones fiscales",
  "620": "Sociedades Cooperativas de Producción que optan por diferir sus ingresos",
  "621": "Incorporación Fiscal",
  "622": "Actividades Agrícolas, Ganaderas, Silvícolas y Pesqueras",
  "623": "Opcional para Grupos de Sociedades",
  "624": "Coordinados",
  "625": "Régimen de las Actividades Empresariales con ingresos a través de Plataformas Tecnológicas",
  "626": "Régimen Simplificado de Confianza",
};

export const USO_CFDI_LABELS: Record<string, string> = {
  G01: "Adquisición de mercancías",
  G02: "Devoluciones, descuentos o bonificaciones",
  G03: "Gastos en general",
  I01: "Construcciones",
  I02: "Mobiliario y equipo de oficina por inversiones",
  I03: "Equipo de transporte",
  I04: "Equipo de cómputo y accesorios",
  I05: "Dados, troqueles, moldes, matrices y herramental",
  I06: "Comunicaciones telefónicas",
  I07: "Comunicaciones satelitales",
  I08: "Otra maquinaria y equipo",
  D01: "Honorarios médicos, dentales y gastos hospitalarios",
  D02: "Gastos médicos por incapacidad o discapacidad",
  D03: "Gastos funerales",
  D04: "Donativos",
  D05: "Intereses reales efectivamente pagados por créditos hipotecarios",
  D06: "Aportaciones voluntarias al SAR",
  D07: "Primas por seguros de gastos médicos",
  D08: "Gastos de transportación escolar obligatoria",
  D09: "Depósitos en cuentas para el ahorro",
  D10: "Pagos por servicios educativos (colegiaturas)",
  S01: "Sin efectos fiscales",
  CP01: "Pagos",
  CN01: "Nómina",
};

export const FORMA_PAGO_LABELS: Record<string, string> = {
  "01": "Efectivo",
  "02": "Cheque nominativo",
  "03": "Transferencia electrónica de fondos",
  "04": "Tarjeta de crédito",
  "05": "Monedero electrónico",
  "06": "Dinero electrónico",
  "08": "Vales de despensa",
  "12": "Dación en pago",
  "13": "Pago por subrogación",
  "14": "Pago por consignación",
  "15": "Condonación",
  "17": "Compensación",
  "23": "Novación",
  "24": "Confusión",
  "25": "Remisión de deuda",
  "26": "Prescripción o caducidad",
  "27": "A satisfacción del acreedor",
  "28": "Tarjeta de débito",
  "29": "Tarjeta de servicios",
  "30": "Aplicación de anticipos",
  "31": "Intermediario pagos",
  "99": "Por definir",
};

export const METODO_PAGO_LABELS: Record<string, string> = {
  PUE: "Pago en una sola exhibición",
  PPD: "Pago en parcialidades o diferido",
};

export const MONEDA_LABELS: Record<string, string> = {
  MXN: "Peso Mexicano",
  USD: "Dólar americano",
  EUR: "Euro",
  CAD: "Dólar canadiense",
  GBP: "Libra esterlina",
};

export const OBJETO_IMP_LABELS: Record<string, string> = {
  "01": "01 - No objeto de impuesto",
  "02": "02 - Sí objeto",
  "03": "03 - Sí objeto y no obligado al desglose",
  "04": "04 - Sí objeto y no causa impuesto",
  "05": "05 - Sí objeto de impuesto, IVA crédito PODEBI",
  "06": "06 - Sí objeto de IVA, no traslado IVA",
  "07": "07 - No traslado del IVA, sí desglose IEPS",
  "08": "08 - No traslado del IVA, no desglose IEPS",
};

export const IMPUESTO_LABELS: Record<string, string> = {
  "001": "ISR",
  "002": "IVA",
  "003": "IEPS",
};

export function labelWithCode(code: string | undefined, map: Record<string, string>): string {
  const c = (code ?? "").trim();
  if (!c) return "—";
  const label = map[c];
  return label ? `${c}: ${label}` : c;
}

export function labelWithDash(code: string | undefined, map: Record<string, string>): string {
  const c = (code ?? "").trim();
  if (!c) return "—";
  const label = map[c];
  return label ? `${c} - ${label}` : c;
}

function getElementsByLocalName(parent: Document | Element, localName: string): Element[] {
  const nodes = parent.getElementsByTagName("*");
  const result: Element[] = [];
  for (let i = 0; i < nodes.length; i++) {
    const el = nodes.item(i);
    if (el && el.localName === localName) {
      result.push(el);
    }
  }
  return result;
}

function getDirectChild(parent: Element, localName: string): Element | null {
  for (let i = 0; i < parent.children.length; i++) {
    const child = parent.children.item(i);
    if (child && child.localName === localName) {
      return child;
    }
  }
  return null;
}

function getDirectChildren(parent: Element, localName: string): Element[] {
  const result: Element[] = [];
  for (let i = 0; i < parent.children.length; i++) {
    const child = parent.children.item(i);
    if (child && child.localName === localName) {
      result.push(child);
    }
  }
  return result;
}

function attr(el: Element | null, name: string): string {
  if (!el) return "";
  return el.getAttribute(name) ?? "";
}

function numAttr(el: Element | null, name: string): number {
  const raw = attr(el, name).trim();
  if (!raw) return 0;
  const n = Number(raw);
  return Number.isFinite(n) ? n : 0;
}

export function parseCfdiXml(xmlText: string): ParsedCfdi {
  const trimmed = xmlText.trim();
  if (!trimmed) {
    throw new Error("El archivo XML está vacío.");
  }

  const parser = new DOMParser();
  const doc = parser.parseFromString(trimmed, "application/xml");
  const parseErr = doc.getElementsByTagName("parsererror");
  if (parseErr.length > 0) {
    throw new Error("El archivo no es un XML válido. Verifica que sea el XML original del SAT o de tu PAC.");
  }

  const root = doc.documentElement;
  if (!root || root.localName !== "Comprobante") {
    throw new Error("No se encontró el nodo cfdi:Comprobante. Selecciona un CFDI 4.0 o 3.3 válido.");
  }

  const emisorEl = getDirectChild(root, "Emisor");
  const receptorEl = getDirectChild(root, "Receptor");
  const conceptosEl = getDirectChild(root, "Conceptos");
  const impuestosEl = getDirectChild(root, "Impuestos");
  const timbreEl = getElementsByLocalName(doc, "TimbreFiscalDigital")[0] ?? null;

  if (!emisorEl || !receptorEl) {
    throw new Error("El XML no contiene información completa de Emisor o Receptor.");
  }

  const conceptos: CfdiConcepto[] = conceptosEl
    ? getDirectChildren(conceptosEl, "Concepto").map((c) => ({
        claveProdServ: attr(c, "ClaveProdServ"),
        noIdentificacion: attr(c, "NoIdentificacion") || undefined,
        cantidad: numAttr(c, "Cantidad"),
        claveUnidad: attr(c, "ClaveUnidad"),
        unidad: attr(c, "Unidad") || undefined,
        descripcion: attr(c, "Descripcion"),
        valorUnitario: numAttr(c, "ValorUnitario"),
        importe: numAttr(c, "Importe"),
        descuento: numAttr(c, "Descuento"),
        objetoImp: attr(c, "ObjetoImp") || undefined,
      }))
    : [];

  if (conceptos.length === 0) {
    throw new Error("El XML no contiene conceptos.");
  }

  const taxMap = new Map<string, CfdiTaxRow>();
  if (impuestosEl) {
    const trasladosEl = getDirectChild(impuestosEl, "Traslados");
    if (trasladosEl) {
      for (const t of getDirectChildren(trasladosEl, "Traslado")) {
        const impuesto = attr(t, "Impuesto") || "002";
        const tipoFactor = attr(t, "TipoFactor");
        const tasaRaw = attr(t, "TasaOCuota");
        const tasa = tasaRaw ? Number(tasaRaw) : undefined;
        const importe = numAttr(t, "Importe");
        const impName = IMPUESTO_LABELS[impuesto] ?? impuesto;
        const pct =
          tipoFactor === "Exento"
            ? " (Exento)"
            : tasa !== undefined && Number.isFinite(tasa)
              ? ` (${Number((tasa * 100).toFixed(2))}%)`
              : "";
        const key = `T:${impuesto}:${tipoFactor}:${tasaRaw}`;
        const prev = taxMap.get(key);
        if (prev) {
          prev.importe += importe;
        } else {
          taxMap.set(key, {
            label: `${impName} Trasladado${pct}`,
            kind: "traslado",
            impuesto,
            tasa,
            importe,
          });
        }
      }
    }

    const retencionesEl = getDirectChild(impuestosEl, "Retenciones");
    if (retencionesEl) {
      for (const r of getDirectChildren(retencionesEl, "Retencion")) {
        const impuesto = attr(r, "Impuesto") || "001";
        const importe = numAttr(r, "Importe");
        const impName = IMPUESTO_LABELS[impuesto] ?? impuesto;
        const key = `R:${impuesto}`;
        const prev = taxMap.get(key);
        if (prev) {
          prev.importe += importe;
        } else {
          taxMap.set(key, {
            label: `${impName} Retenido`,
            kind: "retencion",
            impuesto,
            importe,
          });
        }
      }
    }
  }

  // Fallback si sólo existen atributos de totales de impuestos
  if (taxMap.size === 0 && impuestosEl) {
    const totalTras = numAttr(impuestosEl, "TotalImpuestosTrasladados");
    if (totalTras > 0) {
      taxMap.set("T:total", {
        label: "Impuestos Trasladados",
        kind: "traslado",
        impuesto: "002",
        importe: totalTras,
      });
    }
    const totalRet = numAttr(impuestosEl, "TotalImpuestosRetenidos");
    if (totalRet > 0) {
      taxMap.set("R:total", {
        label: "Impuestos Retenidos",
        kind: "retencion",
        impuesto: "001",
        importe: totalRet,
      });
    }
  }

  const timbre: CfdiTimbre | null = timbreEl
    ? {
        uuid: attr(timbreEl, "UUID").toUpperCase(),
        fechaTimbrado: attr(timbreEl, "FechaTimbrado"),
        rfcProvCertif: attr(timbreEl, "RfcProvCertif").toUpperCase(),
        noCertificadoSat: attr(timbreEl, "NoCertificadoSAT"),
        selloCfd: attr(timbreEl, "SelloCFD") || attr(root, "Sello"),
        selloSat: attr(timbreEl, "SelloSAT"),
        version: attr(timbreEl, "Version") || "1.1",
      }
    : null;

  return {
    version: attr(root, "Version") || "4.0",
    serie: attr(root, "Serie") || undefined,
    folio: attr(root, "Folio") || undefined,
    fecha: attr(root, "Fecha"),
    tipoDeComprobante: (attr(root, "TipoDeComprobante") || "I").toUpperCase(),
    formaPago: attr(root, "FormaPago") || undefined,
    metodoPago: attr(root, "MetodoPago") || undefined,
    moneda: (attr(root, "Moneda") || "MXN").toUpperCase(),
    tipoCambio: attr(root, "TipoCambio") || undefined,
    condicionesDePago: attr(root, "CondicionesDePago") || undefined,
    lugarExpedicion: attr(root, "LugarExpedicion"),
    noCertificado: attr(root, "NoCertificado"),
    sello: attr(root, "Sello") || undefined,
    exportacion: attr(root, "Exportacion") || undefined,
    subtotal: numAttr(root, "SubTotal"),
    descuento: numAttr(root, "Descuento"),
    total: numAttr(root, "Total"),
    emisor: {
      rfc: attr(emisorEl, "Rfc").toUpperCase(),
      nombre: attr(emisorEl, "Nombre"),
      regimenFiscal: attr(emisorEl, "RegimenFiscal"),
      cp: attr(root, "LugarExpedicion"),
    },
    receptor: {
      rfc: attr(receptorEl, "Rfc").toUpperCase(),
      nombre: attr(receptorEl, "Nombre"),
      regimenFiscal: attr(receptorEl, "RegimenFiscalReceptor"),
      cp: attr(receptorEl, "DomicilioFiscalReceptor"),
      usoCfdi: attr(receptorEl, "UsoCFDI"),
    },
    conceptos,
    taxes: Array.from(taxMap.values()),
    timbre,
  };
}

export function formatMoney(amount: number): string {
  const safe = Number.isFinite(amount) ? amount : 0;
  return new Intl.NumberFormat("en-US", {
    style: "currency",
    currency: "USD",
    minimumFractionDigits: 2,
    maximumFractionDigits: 2,
  }).format(safe);
}

export function formatQty(qty: number): string {
  if (!Number.isFinite(qty)) return "0";
  return Number.isInteger(qty) ? String(qty) : qty.toFixed(2).replace(/\.?0+$/, "");
}

const MONTHS_ES = [
  "ene",
  "feb",
  "mar",
  "abr",
  "may",
  "jun",
  "jul",
  "ago",
  "sep",
  "oct",
  "nov",
  "dic",
];

export function formatCfdiHeaderDate(raw: string): string {
  const m = raw.trim().match(/^(\d{4})-(\d{2})-(\d{2})T(\d{2}):(\d{2})/);
  if (!m) return raw;
  const year = m[1];
  const monthIdx = Number(m[2]) - 1;
  const day = Number(m[3]);
  const hh = m[4];
  const mm = m[5];
  const monthLabel = MONTHS_ES[monthIdx] ?? m[2];
  return `${day} ${monthLabel} ${year}  ${hh}:${mm}`;
}

export function buildCadenaOriginalTfd(timbre: CfdiTimbre): string {
  return `||${timbre.version}|${timbre.uuid}|${timbre.fechaTimbrado}|${timbre.rfcProvCertif}|${timbre.selloCfd}|${timbre.noCertificadoSat}||`;
}

export function buildSatQrUrl(cfdi: ParsedCfdi): string | null {
  if (!cfdi.timbre?.uuid) return null;
  const totalFixed = cfdi.total.toFixed(6);
  const sello = cfdi.timbre.selloCfd || cfdi.sello || "";
  const fe = sello.slice(-8);
  const params = new URLSearchParams({
    id: cfdi.timbre.uuid,
    re: cfdi.emisor.rfc,
    rr: cfdi.receptor.rfc,
    tt: totalFixed,
    fe,
  });
  return `https://verificacfdi.facturaelectronica.sat.gob.mx/default.aspx?${params.toString()}`;
}

export function buildOrbLitePdfFilename(cfdi: ParsedCfdi): string {
  const rfc = (cfdi.receptor.rfc || "CLIENTE").replace(/[^A-Z0-9]/gi, "").slice(0, 13);
  const refRaw = [cfdi.serie, cfdi.folio].filter(Boolean).join("-") || cfdi.timbre?.uuid.slice(0, 8) || "CFDI";
  const ref = refRaw.replace(/[^A-Z0-9-]/gi, "");
  return `Factura_ORB-LITE_${rfc}_${ref}.pdf`;
}
