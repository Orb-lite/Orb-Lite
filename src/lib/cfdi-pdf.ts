import { jsPDF } from "jspdf";
import QRCode from "qrcode";
import orbLiteLogoUrl from "@/assets/orb-lite-logo.png";
import {
  FORMA_PAGO_LABELS,
  METODO_PAGO_LABELS,
  MONEDA_LABELS,
  OBJETO_IMP_LABELS,
  REGIMEN_FISCAL_LABELS,
  TIPO_COMPROBANTE_LABELS,
  TIPO_COMPROBANTE_TITLES,
  USO_CFDI_LABELS,
  buildCadenaOriginalTfd,
  buildOrbLitePdfFilename,
  buildSatQrUrl,
  formatCfdiHeaderDate,
  formatMoney,
  formatQty,
  labelWithDash,
  type ParsedCfdi,
} from "@/lib/cfdi-xml";

// Paleta ORB-LITE basada en la plantilla oficial de factura
const NAVY: [number, number, number] = [15, 27, 36]; // #0F1B24
const LIME: [number, number, number] = [154, 230, 38]; // #9AE626
const LIME_DARK: [number, number, number] = [86, 143, 16]; // #568F10
const CARD_BG: [number, number, number] = [244, 246, 248]; // #F4F6F8
const BORDER: [number, number, number] = [217, 224, 230]; // #D9E0E6
const ROW_LINE: [number, number, number] = [229, 233, 238]; // #E5E9EE
const INK: [number, number, number] = [17, 24, 39]; // #111827
const MUTED: [number, number, number] = [82, 96, 109]; // #52606D
const LIGHT_TEXT: [number, number, number] = [214, 222, 231]; // #D6DEE7
const WHITE: [number, number, number] = [255, 255, 255];

const PAGE_W = 215.9; // US Letter width (mm)
const PAGE_H = 279.4; // US Letter height (mm)
const MARGIN_X = 12.5;
const CONTENT_W = PAGE_W - MARGIN_X * 2;
const FOOTER_H = 9.5;
const FOOTER_Y = PAGE_H - FOOTER_H;

interface LoadedImage {
  dataUrl: string;
  aspect: number;
}

let cachedLogo: LoadedImage | null = null;

async function loadOrbLiteLogo(): Promise<LoadedImage | null> {
  if (cachedLogo) return cachedLogo;
  try {
    const img = await new Promise<HTMLImageElement>((resolve, reject) => {
      const el = new Image();
      el.crossOrigin = "anonymous";
      el.onload = () => resolve(el);
      el.onerror = () => reject(new Error("No se pudo cargar el logotipo."));
      el.src = orbLiteLogoUrl;
    });
    const canvas = document.createElement("canvas");
    canvas.width = img.naturalWidth || 600;
    canvas.height = img.naturalHeight || 400;
    const ctx = canvas.getContext("2d");
    if (!ctx) return null;
    ctx.drawImage(img, 0, 0);
    cachedLogo = {
      dataUrl: canvas.toDataURL("image/png"),
      aspect: canvas.width / canvas.height,
    };
    return cachedLogo;
  } catch {
    return null;
  }
}

export async function generateSatQrDataUrl(cfdi: ParsedCfdi): Promise<string | null> {
  const qrUrl = buildSatQrUrl(cfdi);
  if (!qrUrl) return null;
  return QRCode.toDataURL(qrUrl, {
    errorCorrectionLevel: "M",
    margin: 1,
    width: 360,
    color: {
      dark: "#000000",
      light: "#FFFFFF",
    },
  });
}

function drawFooter(doc: jsPDF, issuerName: string) {
  doc.setFillColor(...LIME);
  doc.rect(0, FOOTER_Y - 1.1, PAGE_W, 1.1, "F");
  doc.setFillColor(...NAVY);
  doc.rect(0, FOOTER_Y, PAGE_W, FOOTER_H, "F");
  doc.setFont("helvetica", "bold");
  doc.setFontSize(8);
  doc.setTextColor(...LIME);
  const label = `ORB-LITE  ·  RASTREO GPS SATELITAL  ·  ${issuerName.toUpperCase()}`;
  doc.text(label, PAGE_W / 2, FOOTER_Y + 6, { align: "center" });
}

function drawLabeledRow(
  doc: jsPDF,
  label: string,
  value: string,
  x: number,
  y: number,
  maxWidth: number,
  options?: { fontSize?: number; gap?: number },
): number {
  const fontSize = options?.fontSize ?? 8;
  doc.setFontSize(fontSize);
  doc.setFont("helvetica", "normal");
  doc.setTextColor(...MUTED);
  const labelWidth = doc.getTextWidth(label + " ");
  doc.text(label, x, y);

  doc.setFont("helvetica", "bold");
  doc.setTextColor(...INK);
  const valLines = doc.splitTextToSize(value, Math.max(20, maxWidth - labelWidth)) as string[];
  doc.text(valLines, x + labelWidth, y);
  return y + valLines.length * (fontSize * 0.44 + 0.65) + (options?.gap ?? 0.9);
}

export async function generateOrbLiteCfdiPdf(cfdi: ParsedCfdi): Promise<jsPDF> {
  const doc = new jsPDF({
    orientation: "portrait",
    unit: "mm",
    format: "letter",
    compress: true,
  });

  const [logo, qrDataUrl] = await Promise.all([loadOrbLiteLogo(), generateSatQrDataUrl(cfdi)]);

  const issuerName = cfdi.emisor.nombre || "ORB-LITE";
  const docTitle = TIPO_COMPROBANTE_TITLES[cfdi.tipoDeComprobante] ?? "FACTURA";
  const docTypeLabel = TIPO_COMPROBANTE_LABELS[cfdi.tipoDeComprobante] ?? cfdi.tipoDeComprobante;
  const serieFolio = [cfdi.serie, cfdi.folio].filter(Boolean).join("-");

  // ── 1. HEADER BAND ──────────────────────────────────────────────────────────
  const headerH = 42;
  doc.setFillColor(...NAVY);
  doc.rect(0, 0, PAGE_W, headerH, "F");
  doc.setFillColor(...LIME);
  doc.rect(0, headerH, PAGE_W, 1.5, "F");

  // Logo ORB-LITE (izquierda)
  if (logo) {
    const maxLogoH = 22.5;
    const maxLogoW = 46;
    let drawH = maxLogoH;
    let drawW = drawH * logo.aspect;
    if (drawW > maxLogoW) {
      drawW = maxLogoW;
      drawH = drawW / logo.aspect;
    }
    doc.addImage(logo.dataUrl, "PNG", MARGIN_X, 5.2, drawW, drawH, undefined, "FAST");
  } else {
    doc.setFont("helvetica", "bold");
    doc.setFontSize(18);
    doc.setTextColor(...LIME);
    doc.text("ORB-LITE", MARGIN_X, 18);
  }

  doc.setFont("helvetica", "bold");
  doc.setFontSize(8.2);
  doc.setTextColor(...LIME);
  doc.text("GPS  ·  WIALON  ·  LOGÍSTICA", MARGIN_X, 32.8);

  doc.setFont("helvetica", "normal");
  doc.setFontSize(8.5);
  doc.setTextColor(...LIGHT_TEXT);
  doc.text(issuerName.toUpperCase(), MARGIN_X, 37.8);

  // Título derecho + badge total
  const rightX = PAGE_W - MARGIN_X;
  doc.setFont("helvetica", "bold");
  doc.setFontSize(22);
  doc.setTextColor(...WHITE);
  doc.text(docTitle, rightX, 14.5, { align: "right" });

  doc.setFont("helvetica", "normal");
  doc.setFontSize(9.5);
  doc.setTextColor(...LIGHT_TEXT);
  const subtitle = serieFolio
    ? `CFDI ${cfdi.version} — ${docTypeLabel} · ${serieFolio}`
    : `CFDI ${cfdi.version} — ${docTypeLabel}`;
  doc.text(subtitle, rightX, 20.8, { align: "right" });

  doc.setFontSize(8.4);
  doc.text(formatCfdiHeaderDate(cfdi.fecha), rightX, 26.2, { align: "right" });

  const pillText = `Total ${formatMoney(cfdi.total)} ${cfdi.moneda}`;
  doc.setFont("helvetica", "bold");
  doc.setFontSize(9.5);
  const pillW = Math.max(44, doc.getTextWidth(pillText) + 10);
  const pillH = 7.6;
  const pillX = rightX - pillW;
  const pillY = 30.2;
  doc.setFillColor(...LIME);
  doc.roundedRect(pillX, pillY, pillW, pillH, 1.5, 1.5, "F");
  doc.setTextColor(...NAVY);
  doc.text(pillText, pillX + pillW / 2, pillY + 5.1, { align: "center" });

  // ── 2. EMISOR & RECEPTOR CARDS ──────────────────────────────────────────────
  let y = headerH + 8;
  const cardGap = 6;
  const cardW = (CONTENT_W - cardGap) / 2;
  const padX = 4.5;
  const innerW = cardW - padX * 2;

  const calcLines = (txt: string, size: number, bold = false) => {
    doc.setFont("helvetica", bold ? "bold" : "normal");
    doc.setFontSize(size);
    return doc.splitTextToSize(txt, innerW) as string[];
  };

  const emisorNameLines = calcLines(cfdi.emisor.nombre || "—", 9.2, true);
  const emisorRegLines = calcLines(
    `Régimen: ${labelWithDash(cfdi.emisor.regimenFiscal, REGIMEN_FISCAL_LABELS)}`,
    8,
  );
  const emisorH = 12 + emisorNameLines.length * 4.2 + 9.2 + emisorRegLines.length * 3.8 + 4.5;

  const recNameLines = calcLines(cfdi.receptor.nombre || "—", 9.2, true);
  const recRegLines = calcLines(
    `Régimen: ${labelWithDash(cfdi.receptor.regimenFiscal, REGIMEN_FISCAL_LABELS)}`,
    8,
  );
  const recUsoLines = calcLines(
    `Uso CFDI: ${labelWithDash(cfdi.receptor.usoCfdi, USO_CFDI_LABELS)}`,
    8,
  );
  const recH =
    12 +
    recNameLines.length * 4.2 +
    9.2 +
    recRegLines.length * 3.8 +
    recUsoLines.length * 3.8 +
    5;

  const cardsH = Math.max(emisorH, recH, 36);

  // Tarjeta EMISOR
  doc.setFillColor(...CARD_BG);
  doc.setDrawColor(...BORDER);
  doc.setLineWidth(0.25);
  doc.roundedRect(MARGIN_X, y, cardW, cardsH, 1.5, 1.5, "FD");

  doc.setFont("helvetica", "bold");
  doc.setFontSize(7.8);
  doc.setTextColor(...LIME_DARK);
  doc.text("EMISOR", MARGIN_X + padX, y + 6);
  doc.setDrawColor(...LIME);
  doc.setLineWidth(0.35);
  doc.line(MARGIN_X + padX, y + 7.6, MARGIN_X + cardW - padX, y + 7.6);

  let ey = y + 13;
  doc.setFont("helvetica", "bold");
  doc.setFontSize(9.2);
  doc.setTextColor(...INK);
  doc.text(emisorNameLines, MARGIN_X + padX, ey);
  ey += emisorNameLines.length * 4.2 + 1.2;

  doc.setFont("helvetica", "normal");
  doc.setFontSize(8);
  doc.setTextColor(...MUTED);
  doc.text(`RFC: ${cfdi.emisor.rfc || "—"}`, MARGIN_X + padX, ey);
  ey += 4.3;
  doc.text(`CP expedición: ${cfdi.lugarExpedicion || "—"}`, MARGIN_X + padX, ey);
  ey += 4.3;
  doc.text(emisorRegLines, MARGIN_X + padX, ey);

  // Tarjeta RECEPTOR
  const rx = MARGIN_X + cardW + cardGap;
  doc.setFillColor(...CARD_BG);
  doc.setDrawColor(...BORDER);
  doc.setLineWidth(0.25);
  doc.roundedRect(rx, y, cardW, cardsH, 1.5, 1.5, "FD");

  doc.setFont("helvetica", "bold");
  doc.setFontSize(7.8);
  doc.setTextColor(...LIME_DARK);
  doc.text("RECEPTOR", rx + padX, y + 6);
  doc.setDrawColor(...LIME);
  doc.setLineWidth(0.35);
  doc.line(rx + padX, y + 7.6, rx + cardW - padX, y + 7.6);

  let ry = y + 13;
  doc.setFont("helvetica", "bold");
  doc.setFontSize(9.2);
  doc.setTextColor(...INK);
  doc.text(recNameLines, rx + padX, ry);
  ry += recNameLines.length * 4.2 + 1.2;

  doc.setFont("helvetica", "normal");
  doc.setFontSize(8);
  doc.setTextColor(...MUTED);
  doc.text(`RFC: ${cfdi.receptor.rfc || "—"}`, rx + padX, ry);
  ry += 4.3;
  doc.text(`CP fiscal: ${cfdi.receptor.cp || "—"}`, rx + padX, ry);
  ry += 4.3;
  doc.text(recRegLines, rx + padX, ry);
  ry += recRegLines.length * 3.8 + 0.6;
  doc.text(recUsoLines, rx + padX, ry);

  // ── 3. TABLA DE CONCEPTOS ───────────────────────────────────────────────────
  y += cardsH + 8;

  const colQtyX = MARGIN_X;
  const colQtyW = 16;
  const colDescX = colQtyX + colQtyW + 2;
  const colDescW = 112;
  const colUnitX = colDescX + colDescW + 2;
  const colUnitW = 28;
  const colImpX = colUnitX + colUnitW + 2;
  const colImpW = MARGIN_X + CONTENT_W - colImpX;

  const drawTableHeader = (topY: number) => {
    doc.setFillColor(...NAVY);
    doc.rect(MARGIN_X, topY, CONTENT_W, 8.2, "F");
    doc.setFont("helvetica", "bold");
    doc.setFontSize(7.6);
    doc.setTextColor(...WHITE);
    doc.text("CANT.", colQtyX + colQtyW / 2, topY + 5.3, { align: "center" });
    doc.text("CONCEPTO", colDescX, topY + 5.3);
    doc.text("P. UNIT.", colUnitX + colUnitW, topY + 5.3, { align: "right" });
    doc.text("IMPORTE", colImpX + colImpW - 1.5, topY + 5.3, { align: "right" });
    return topY + 8.2;
  };

  y = drawTableHeader(y);

  for (const item of cfdi.conceptos) {
    doc.setFont("helvetica", "bold");
    doc.setFontSize(8.8);
    const descLines = doc.splitTextToSize(item.descripcion || "—", colDescW) as string[];

    const unitLabel = item.unidad
      ? `${item.unidad} (${item.claveUnidad})`
      : item.claveUnidad || "—";
    const metaParts = [`Clave ProdServ: ${item.claveProdServ || "—"}`, unitLabel];
    if (item.objetoImp) {
      metaParts.push(`Objeto de impuesto: ${OBJETO_IMP_LABELS[item.objetoImp] ?? item.objetoImp}`);
    }
    if (item.noIdentificacion) {
      metaParts.push(`No. Id: ${item.noIdentificacion}`);
    }
    if (item.descuento > 0) {
      metaParts.push(`Descuento: ${formatMoney(item.descuento)}`);
    }

    doc.setFont("helvetica", "normal");
    doc.setFontSize(7.2);
    const metaLines = doc.splitTextToSize(metaParts.join("  |  "), colDescW) as string[];

    const rowH = Math.max(14, descLines.length * 4 + metaLines.length * 3.4 + 6.5);

    if (y + rowH > FOOTER_Y - 14) {
      drawFooter(doc, issuerName);
      doc.addPage();
      y = 14;
      y = drawTableHeader(y);
    }

    const baselineY = y + 6.2;

    doc.setFont("helvetica", "bold");
    doc.setFontSize(8.8);
    doc.setTextColor(...INK);
    doc.text(formatQty(item.cantidad), colQtyX + colQtyW / 2, baselineY, { align: "center" });
    doc.text(descLines, colDescX, baselineY);

    doc.setFont("helvetica", "normal");
    doc.setFontSize(7.2);
    doc.setTextColor(...MUTED);
    doc.text(metaLines, colDescX, baselineY + descLines.length * 4 + 0.6);

    doc.setFont("helvetica", "normal");
    doc.setFontSize(8.6);
    doc.setTextColor(...INK);
    doc.text(formatMoney(item.valorUnitario), colUnitX + colUnitW, baselineY, { align: "right" });

    doc.setFont("helvetica", "bold");
    doc.setFontSize(8.8);
    doc.text(formatMoney(item.importe), colImpX + colImpW - 1.5, baselineY, { align: "right" });

    y += rowH;
    doc.setDrawColor(...ROW_LINE);
    doc.setLineWidth(0.25);
    doc.line(MARGIN_X, y, MARGIN_X + CONTENT_W, y);
  }

  // ── 4. DATOS DE PAGO + TOTALES ──────────────────────────────────────────────
  const payRowsCount = 3 + (cfdi.tipoCambio && cfdi.tipoCambio !== "1" ? 1 : 0) + (cfdi.condicionesDePago ? 1 : 0);
  const payCardH = Math.max(27, 11 + payRowsCount * 4.6 + 2);

  const taxRowsCount = cfdi.taxes.length + (cfdi.descuento > 0 ? 1 : 0);
  const totalsRowH = 6.8;
  const totalHighlightH = 9.2;
  const totalsCardH = (1 + taxRowsCount) * totalsRowH + totalHighlightH;
  const summaryH = Math.max(payCardH, totalsCardH);

  y += 7;
  if (y + summaryH > FOOTER_Y - 12) {
    drawFooter(doc, issuerName);
    doc.addPage();
    y = 14;
  }

  // Tarjeta izquierda: DATOS DE PAGO
  const payW = 104;
  doc.setFillColor(...CARD_BG);
  doc.setDrawColor(...BORDER);
  doc.setLineWidth(0.25);
  doc.roundedRect(MARGIN_X, y, payW, payCardH, 1.5, 1.5, "FD");

  doc.setFont("helvetica", "bold");
  doc.setFontSize(7.8);
  doc.setTextColor(...LIME_DARK);
  doc.text("DATOS DE PAGO", MARGIN_X + 4.5, y + 6);

  let py = y + 11.4;
  py = drawLabeledRow(
    doc,
    "Forma de pago:",
    labelWithDash(cfdi.formaPago, FORMA_PAGO_LABELS),
    MARGIN_X + 4.5,
    py,
    payW - 9,
    { fontSize: 7.9, gap: 0.7 },
  );
  py = drawLabeledRow(
    doc,
    "Método de pago:",
    labelWithDash(cfdi.metodoPago, METODO_PAGO_LABELS),
    MARGIN_X + 4.5,
    py,
    payW - 9,
    { fontSize: 7.9, gap: 0.7 },
  );
  py = drawLabeledRow(
    doc,
    "Moneda:",
    labelWithDash(cfdi.moneda, MONEDA_LABELS),
    MARGIN_X + 4.5,
    py,
    payW - 9,
    { fontSize: 7.9, gap: 0.7 },
  );
  if (cfdi.tipoCambio && cfdi.tipoCambio !== "1") {
    py = drawLabeledRow(doc, "Tipo de cambio:", cfdi.tipoCambio, MARGIN_X + 4.5, py, payW - 9, {
      fontSize: 7.9,
      gap: 0.7,
    });
  }
  if (cfdi.condicionesDePago) {
    drawLabeledRow(
      doc,
      "Condiciones:",
      cfdi.condicionesDePago,
      MARGIN_X + 4.5,
      py,
      payW - 9,
      { fontSize: 7.9, gap: 0.5 },
    );
  }

  // Caja derecha: TOTALES
  const totW = 79;
  const totX = MARGIN_X + CONTENT_W - totW;
  doc.setFillColor(...WHITE);
  doc.setDrawColor(...BORDER);
  doc.setLineWidth(0.25);
  doc.rect(totX, y, totW, totalsCardH, "FD");

  let ty = y;
  const drawTotalRow = (label: string, val: string) => {
    doc.setFont("helvetica", "normal");
    doc.setFontSize(8.2);
    doc.setTextColor(...MUTED);
    doc.text(label, totX + 4, ty + 4.6);

    doc.setFont("helvetica", "bold");
    doc.setTextColor(...INK);
    doc.text(val, totX + totW - 4, ty + 4.6, { align: "right" });

    ty += totalsRowH;
    doc.setDrawColor(...ROW_LINE);
    doc.line(totX, ty, totX + totW, ty);
  };

  drawTotalRow("Subtotal", formatMoney(cfdi.subtotal));
  if (cfdi.descuento > 0) {
    drawTotalRow("Descuento", `-${formatMoney(cfdi.descuento)}`);
  }
  for (const tax of cfdi.taxes) {
    const sign = tax.kind === "retencion" ? "-" : "";
    drawTotalRow(tax.label, `${sign}${formatMoney(tax.importe)}`);
  }

  // Fila TOTAL verde limón
  doc.setFillColor(...LIME);
  doc.rect(totX, ty, totW, totalHighlightH, "F");
  doc.setFont("helvetica", "bold");
  doc.setFontSize(10);
  doc.setTextColor(...NAVY);
  doc.text("TOTAL", totX + 4, ty + 6);
  doc.text(formatMoney(cfdi.total), totX + totW - 4, ty + 6, { align: "right" });

  // ── 5. CERTIFICACIÓN DIGITAL SAT ────────────────────────────────────────────
  y += summaryH + 10;

  if (y + 82 > FOOTER_Y - 4) {
    drawFooter(doc, issuerName);
    doc.addPage();
    y = 14;
  }

  doc.setFont("helvetica", "bold");
  doc.setFontSize(8.2);
  doc.setTextColor(...LIME_DARK);
  doc.text("DATOS DE CERTIFICACIÓN DIGITAL SAT", MARGIN_X, y);
  doc.setDrawColor(...LIME);
  doc.setLineWidth(0.45);
  doc.line(MARGIN_X, y + 1.8, MARGIN_X + CONTENT_W, y + 1.8);
  y += 6.8;

  if (!cfdi.timbre) {
    doc.setFillColor(254, 249, 195);
    doc.setDrawColor(234, 179, 8);
    doc.setLineWidth(0.3);
    doc.roundedRect(MARGIN_X, y, CONTENT_W, 14, 1.5, 1.5, "FD");
    doc.setFont("helvetica", "bold");
    doc.setFontSize(8.5);
    doc.setTextColor(133, 77, 14);
    doc.text(
      "VISTA PREVIA SIN TIMBRAR — Este XML no contiene nodo TimbreFiscalDigital del SAT.",
      MARGIN_X + 4,
      y + 6.2,
    );
    doc.setFont("helvetica", "normal");
    doc.setFontSize(7.5);
    doc.text(
      "Cuando descargues el XML timbrado desde el SAT o Facty, esta sección mostrará UUID, sellos, cadena original y QR.",
      MARGIN_X + 4,
      y + 10.6,
    );
  } else {
    const kvRows: Array<[string, string]> = [
      ["Folio Fiscal (UUID):", cfdi.timbre.uuid || "—"],
      ["Fecha y hora de certificación:", cfdi.timbre.fechaTimbrado || "—"],
      ["No. de serie CSD del emisor:", cfdi.noCertificado || "—"],
      ["No. de serie certificado SAT:", cfdi.timbre.noCertificadoSat || "—"],
      ["RFC proveedor de certificación:", cfdi.timbre.rfcProvCertif || "—"],
    ];

    for (const [k, v] of kvRows) {
      doc.setFont("helvetica", "normal");
      doc.setFontSize(7.8);
      doc.setTextColor(...MUTED);
      doc.text(k, MARGIN_X, y);

      doc.setFont("helvetica", "bold");
      doc.setFontSize(7.9);
      doc.setTextColor(...INK);
      doc.text(v, MARGIN_X + CONTENT_W, y, { align: "right" });
      y += 4.9;
    }

    y += 1.5;

    const drawSealBox = (title: string, text: string) => {
      doc.setFont("helvetica", "bold");
      doc.setFontSize(7.6);
      doc.setTextColor(...MUTED);
      doc.text(title, MARGIN_X, y);
      y += 2;

      doc.setFont("courier", "normal");
      doc.setFontSize(5.7);
      const wrapped = doc.splitTextToSize(text || "—", CONTENT_W - 5) as string[];
      const boxH = Math.max(8, wrapped.length * 2.55 + 3.6);

      if (y + boxH > FOOTER_Y - 6) {
        drawFooter(doc, issuerName);
        doc.addPage();
        y = 14;
      }

      doc.setFillColor(...CARD_BG);
      doc.setDrawColor(...BORDER);
      doc.setLineWidth(0.2);
      doc.roundedRect(MARGIN_X, y, CONTENT_W, boxH, 0.9, 0.9, "FD");
      doc.setTextColor(...INK);
      doc.text(wrapped, MARGIN_X + 2.5, y + 3.6);
      y += boxH + 4;
    };

    drawSealBox("Sello digital del CFDI", cfdi.timbre.selloCfd || cfdi.sello || "—");
    drawSealBox("Sello digital del SAT", cfdi.timbre.selloSat || "—");

    // QR + Cadena original
    const qrSize = 29;
    const cadenaText = buildCadenaOriginalTfd(cfdi.timbre);
    const cadenaX = MARGIN_X + qrSize + 5;
    const cadenaW = CONTENT_W - qrSize - 5;

    doc.setFont("courier", "normal");
    doc.setFontSize(5.8);
    const cadenaLines = doc.splitTextToSize(cadenaText, cadenaW - 4) as string[];
    const cadenaBoxH = Math.max(qrSize - 4, cadenaLines.length * 2.6 + 4);

    if (y + Math.max(qrSize, cadenaBoxH + 4) > FOOTER_Y - 5) {
      drawFooter(doc, issuerName);
      doc.addPage();
      y = 14;
    }

    if (qrDataUrl) {
      doc.setDrawColor(...BORDER);
      doc.setLineWidth(0.25);
      doc.rect(MARGIN_X, y, qrSize, qrSize, "D");
      doc.addImage(qrDataUrl, "PNG", MARGIN_X + 0.5, y + 0.5, qrSize - 1, qrSize - 1, undefined, "FAST");
    }

    doc.setFont("helvetica", "bold");
    doc.setFontSize(7.6);
    doc.setTextColor(...MUTED);
    doc.text("Cadena original del complemento de certificación digital del SAT", cadenaX, y + 2.8);

    doc.setFillColor(...CARD_BG);
    doc.setDrawColor(...BORDER);
    doc.setLineWidth(0.2);
    doc.roundedRect(cadenaX, y + 4.3, cadenaW, cadenaBoxH, 0.9, 0.9, "FD");
    doc.setFont("courier", "normal");
    doc.setFontSize(5.8);
    doc.setTextColor(...INK);
    doc.text(cadenaLines, cadenaX + 2.2, y + 7.9);
  }

  // Footer en la última página
  drawFooter(doc, issuerName);

  return doc;
}

export async function downloadOrbLiteCfdiPdf(cfdi: ParsedCfdi): Promise<string> {
  const doc = await generateOrbLiteCfdiPdf(cfdi);
  const fileName = buildOrbLitePdfFilename(cfdi);
  doc.save(fileName);
  return fileName;
}
