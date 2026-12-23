import { jsPDF } from "jspdf";
import autoTable from "jspdf-autotable";

export type ReportPeriodKey =
  | "daily"
  | "weekly"
  | "monthly"
  | "quarterly"
  | "semiannual"
  | "annual";

export interface PdfReportRow {
  timeLabel: string;
  speed: number | null;
  lat: number | null;
  lon: number | null;
  sensors: Record<string, number>;
}

export interface PdfReportTable {
  label: string;
  header: string[];
  rows: string[][];
}

export interface BuildUnitReportPdfParams {
  unitName: string;
  platform: "ORB-LITE" | "ORB-FULL";
  periodKey: ReportPeriodKey;
  periodLabel: string;
  frequencyLabel: string;
  generatedAt: string;
  totalMessages: number;
  distanceKm: number;
  maxSpeed: number | null;
  avgSpeed: number | null;
  sensorNames: string[];
  rows: PdfReportRow[];
  tables?: PdfReportTable[];
}

const PERIOD_BADGE: Record<ReportPeriodKey, string> = {
  daily: "REPORTE DIARIO",
  weekly: "REPORTE SEMANAL",
  monthly: "REPORTE MENSUAL",
  quarterly: "REPORTE TRIMESTRAL",
  semiannual: "REPORTE SEMESTRAL",
  annual: "REPORTE ANUAL",
};

export function generateUnitReportPdfBytes(params: BuildUnitReportPdfParams): Uint8Array {
  const doc = new jsPDF({ orientation: "portrait", unit: "mm", format: "a4" });
  const pageWidth = doc.internal.pageSize.getWidth();
  const margin = 14;

  // Header oscuro acorde al branding ORB-LITE
  doc.setFillColor(11, 14, 20);
  doc.rect(0, 0, pageWidth, 34, "F");

  doc.setTextColor(163, 230, 53); // #A3E635
  doc.setFont("helvetica", "bold");
  doc.setFontSize(18);
  doc.text(params.platform, margin, 14);

  doc.setTextColor(148, 163, 184);
  doc.setFont("helvetica", "normal");
  doc.setFontSize(9);
  doc.text("Rastreo GPS Satelital · Reporte Automático de Unidad", margin, 20);

  // Badge del periodo en la esquina superior derecha
  doc.setTextColor(255, 255, 255);
  doc.setFont("helvetica", "bold");
  doc.setFontSize(10);
  doc.text(PERIOD_BADGE[params.periodKey], pageWidth - margin, 14, { align: "right" });

  doc.setTextColor(203, 213, 225);
  doc.setFont("helvetica", "normal");
  doc.setFontSize(8.5);
  doc.text(params.frequencyLabel, pageWidth - margin, 20, { align: "right" });
  doc.text(`Generado: ${params.generatedAt}`, pageWidth - margin, 26, { align: "right" });

  // Bloque de identificación de la unidad
  let y = 44;
  doc.setTextColor(11, 14, 20);
  doc.setFont("helvetica", "bold");
  doc.setFontSize(15);
  doc.text(params.unitName, margin, y);

  y += 6;
  doc.setTextColor(71, 85, 105);
  doc.setFont("helvetica", "normal");
  doc.setFontSize(9.5);
  doc.text(`Periodo analizado: ${params.periodLabel}`, margin, y);

  // Tarjetas de KPIs
  y += 7;
  const kpis = [
    { label: "REGISTROS GPS", value: String(params.totalMessages) },
    { label: "DISTANCIA APROX.", value: `${params.distanceKm.toFixed(1)} km` },
    {
      label: "VELOCIDAD MÁX.",
      value: params.maxSpeed != null ? `${params.maxSpeed} km/h` : "—",
    },
    {
      label: "VELOCIDAD PROM.",
      value: params.avgSpeed != null ? `${params.avgSpeed} km/h` : "—",
    },
  ];
  const gap = 3;
  const boxW = (pageWidth - margin * 2 - gap * 3) / 4;

  kpis.forEach((kpi, idx) => {
    const x = margin + idx * (boxW + gap);
    doc.setDrawColor(226, 232, 240);
    doc.setFillColor(248, 250, 252);
    doc.roundedRect(x, y, boxW, 18, 2, 2, "FD");

    doc.setTextColor(100, 116, 139);
    doc.setFont("helvetica", "bold");
    doc.setFontSize(7);
    doc.text(kpi.label, x + 3, y + 6);

    doc.setTextColor(11, 14, 20);
    doc.setFont("helvetica", "bold");
    doc.setFontSize(12);
    doc.text(kpi.value, x + 3, y + 14);
  });

  y += 24;

  if (params.sensorNames.length > 0) {
    doc.setTextColor(51, 65, 85);
    doc.setFont("helvetica", "normal");
    doc.setFontSize(8.5);
    const sensorLine = doc.splitTextToSize(
      `Sensores detectados: ${params.sensorNames.join(", ")}`,
      pageWidth - margin * 2,
    );
    doc.text(sensorLine, margin, y);
    y += sensorLine.length * 4.5 + 3;
  }

  // Tablas de plantilla Wialon si se ejecutó plantilla
  if (params.tables && params.tables.length > 0) {
    for (const tbl of params.tables) {
      if (y > 245) {
        doc.addPage();
        y = 18;
      }
      doc.setTextColor(11, 14, 20);
      doc.setFont("helvetica", "bold");
      doc.setFontSize(10);
      doc.text(tbl.label.toUpperCase(), margin, y);
      y += 3;

      autoTable(doc, {
        startY: y,
        margin: { left: margin, right: margin },
        head: [tbl.header.slice(0, 7)],
        body: tbl.rows.slice(0, 60).map((r) => r.slice(0, 7)),
        theme: "grid",
        styles: { fontSize: 7.5, cellPadding: 2, textColor: [30, 41, 59] },
        headStyles: { fillColor: [11, 14, 20], textColor: [163, 230, 53], fontStyle: "bold" },
        alternateRowStyles: { fillColor: [248, 250, 252] },
      });

      const lastTableY = (doc as unknown as { lastAutoTable?: { finalY?: number } }).lastAutoTable
        ?.finalY;
      y = (lastTableY ?? y + 20) + 8;
    }
  }

  // Historial de posiciones GPS (muestreo ordenado del periodo)
  if (y > 240) {
    doc.addPage();
    y = 18;
  }
  doc.setTextColor(11, 14, 20);
  doc.setFont("helvetica", "bold");
  doc.setFontSize(10);
  doc.text("REGISTROS DE POSICIÓN Y VELOCIDAD", margin, y);
  y += 3;

  const activeSensors = params.sensorNames.slice(0, 3);
  const headRow = ["Fecha / Hora (CDMX)", "Velocidad", "Coordenadas", ...activeSensors];
  const sampleRows = downsampleRows(params.rows, 80);

  if (sampleRows.length === 0) {
    doc.setTextColor(100, 116, 139);
    doc.setFont("helvetica", "italic");
    doc.setFontSize(9);
    doc.text("Sin registros de posición GPS reportados en este periodo.", margin, y + 6);
  } else {
    autoTable(doc, {
      startY: y,
      margin: { left: margin, right: margin },
      head: [headRow],
      body: sampleRows.map((r) => [
        r.timeLabel,
        r.speed != null ? `${r.speed} km/h` : "0 km/h",
        r.lat != null && r.lon != null ? `${r.lat.toFixed(5)}, ${r.lon.toFixed(5)}` : "—",
        ...activeSensors.map((s) => (r.sensors[s] != null ? String(r.sensors[s]) : "—")),
      ]),
      theme: "striped",
      styles: { fontSize: 7.5, cellPadding: 2, textColor: [30, 41, 59] },
      headStyles: { fillColor: [11, 14, 20], textColor: [163, 230, 53], fontStyle: "bold" },
      alternateRowStyles: { fillColor: [248, 250, 252] },
    });
  }

  // Pie de página en todas las páginas
  const pageCount = doc.getNumberOfPages();
  for (let p = 1; p <= pageCount; p++) {
    doc.setPage(p);
    doc.setTextColor(148, 163, 184);
    doc.setFont("helvetica", "normal");
    doc.setFontSize(7.5);
    doc.text(
      `ORB-LITE Telemetría · ${params.unitName} · Página ${p} de ${pageCount}`,
      pageWidth / 2,
      doc.internal.pageSize.getHeight() - 8,
      { align: "center" },
    );
  }

  return new Uint8Array(doc.output("arraybuffer"));
}

function downsampleRows<T>(rows: T[], maxItems: number): T[] {
  if (rows.length <= maxItems) return rows;
  const step = rows.length / maxItems;
  const sampled: T[] = [];
  for (let i = 0; i < maxItems; i++) {
    const item = rows[Math.min(rows.length - 1, Math.floor(i * step))];
    if (item) sampled.push(item);
  }
  return sampled;
}
