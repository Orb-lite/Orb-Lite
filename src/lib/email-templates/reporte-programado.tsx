import * as React from "react";
import {
  Body,
  Column,
  Container,
  Head,
  Heading,
  Hr,
  Html,
  Preview,
  Row,
  Section,
  Text,
} from "@react-email/components";
import type { TemplateEntry } from "./registry";

interface ReportTableSummary {
  label: string;
  header: string[];
  rows: string[][];
}

interface ReportSampleRow {
  timeLabel: string;
  speed: number | null;
  lat: number | null;
  lon: number | null;
  sensors?: Record<string, number>;
}

interface PeriodSummaryCard {
  key: "daily" | "weekly" | "monthly" | "quarterly" | "semiannual" | "annual";
  label: string;
  periodLabel: string;
  totalMessages: number;
  distanceKm: number;
  maxSpeed: number | null;
  avgSpeed: number | null;
}

interface UnitSummaryCard {
  unitName: string;
  totalMessages: number;
  distanceKm: number;
  maxSpeed: number | null;
  avgSpeed: number | null;
  pdfFileName?: string | undefined;
}

interface Props {
  unitName?: string;
  platform?: string;
  periodLabel?: string;
  frequencyLabel?: string;
  generatedAt?: string;
  totalMessages?: number;
  distanceKm?: number | null;
  maxSpeed?: number | null;
  avgSpeed?: number | null;
  sensorNames?: string[];
  sampleRows?: ReportSampleRow[];
  tables?: ReportTableSummary[];
  periodSummaries?: PeriodSummaryCard[];
  unitSummaries?: UnitSummaryCard[];
  attachmentNames?: string[];
  hasCsvAttachment?: boolean;
}

const Email = ({
  unitName = "Unidad",
  platform = "ORB-LITE",
  periodLabel = "Últimas 24 horas",
  frequencyLabel = "Programado",
  generatedAt,
  totalMessages = 0,
  distanceKm = null,
  maxSpeed = null,
  avgSpeed = null,
  sensorNames = [],
  sampleRows = [],
  tables = [],
  periodSummaries = [],
  unitSummaries = [],
  attachmentNames = [],
  hasCsvAttachment = false,
}: Props) => (
  <Html lang="es" dir="ltr">
    <Head />
    <Preview>{`Reporte ${frequencyLabel}: ${unitName} (${periodLabel})`}</Preview>
    <Body style={main}>
      <Container style={container}>
        <Section style={header}>
          <Row>
            <Column>
              <Heading style={logo}>{platform}</Heading>
              <Text style={headerSub}>Rastreo GPS Satelital · Reporte Automático</Text>
            </Column>
            <Column style={{ textAlign: "right" as const }}>
              <Text style={docType}>{frequencyLabel.toUpperCase()}</Text>
            </Column>
          </Row>
        </Section>

        <Section style={card}>
          <Text style={sectionTitle}>RESUMEN DE UNIDAD</Text>
          <Text style={unitHeading}>{unitName}</Text>
          <Text style={detail}>
            <strong>Periodo analizado:</strong> {periodLabel}
          </Text>
          {generatedAt ? (
            <Text style={detail}>
              <strong>Generado:</strong> {generatedAt}
            </Text>
          ) : null}
          <Hr style={hr} />
          <Row>
            <Column>
              <Text style={statLabel}>REGISTROS GPS</Text>
              <Text style={statValue}>{totalMessages}</Text>
            </Column>
            {distanceKm != null ? (
              <Column>
                <Text style={statLabel}>DISTANCIA</Text>
                <Text style={statValue}>{distanceKm.toFixed(1)} km</Text>
              </Column>
            ) : null}
            <Column>
              <Text style={statLabel}>VELOCIDAD MÁX.</Text>
              <Text style={statValue}>{maxSpeed != null ? `${maxSpeed} km/h` : "—"}</Text>
            </Column>
            <Column>
              <Text style={statLabel}>VELOCIDAD PROM.</Text>
              <Text style={statValue}>{avgSpeed != null ? `${avgSpeed} km/h` : "—"}</Text>
            </Column>
          </Row>
          {sensorNames.length > 0 ? (
            <Text style={{ ...detail, marginTop: "10px" }}>
              <strong>Sensores incluidos:</strong> {sensorNames.join(", ")}
            </Text>
          ) : null}
        </Section>

        {periodSummaries.length > 1 ? (
          <Section style={card}>
            <Text style={sectionTitle}>RESUMEN POR PERIODO (DÍA · SEMANA · MES)</Text>
            <Hr style={hr} />
            {periodSummaries.map((p) => (
              <Text key={p.key} style={tableRow}>
                <strong>{p.label}:</strong> {p.periodLabel} · {p.totalMessages} registros ·{" "}
                {p.distanceKm.toFixed(1)} km · Máx {p.maxSpeed ?? 0} km/h · Prom {p.avgSpeed ?? 0}{" "}
                km/h
              </Text>
            ))}
          </Section>
        ) : null}

        {unitSummaries.length > 0 ? (
          <Section style={card}>
            <Text style={sectionTitle}>UNIDADES ASIGNADAS (PDF INDIVIDUAL POR UNIDAD)</Text>
            <Hr style={hr} />
            {unitSummaries.map((u, idx) => (
              <Text key={`${u.unitName}-${idx}`} style={tableRow}>
                <strong>{u.unitName}</strong> · {u.totalMessages} reg. · {u.distanceKm.toFixed(1)}{" "}
                km · Máx {u.maxSpeed ?? 0} km/h · Prom {u.avgSpeed ?? 0} km/h
                {u.pdfFileName ? ` · PDF: ${u.pdfFileName}` : ""}
              </Text>
            ))}
          </Section>
        ) : null}

        {tables.map((tbl, i) => (
          <Section key={`${tbl.label}-${i}`} style={card}>
            <Text style={sectionTitle}>{tbl.label.toUpperCase()}</Text>
            <Text style={tableHeader}>{tbl.header.slice(0, 6).join(" · ")}</Text>
            <Hr style={hr} />
            {tbl.rows.slice(0, 12).map((r, rIdx) => (
              <Text key={rIdx} style={tableRow}>
                {r.slice(0, 6).join(" · ")}
              </Text>
            ))}
            {tbl.rows.length > 12 ? (
              <Text style={muted}>Se muestran 12 de {tbl.rows.length} filas en esta tabla.</Text>
            ) : null}
          </Section>
        ))}

        {sampleRows.length > 0 ? (
          <Section style={card}>
            <Text style={sectionTitle}>ÚLTIMOS REGISTROS DE POSICIÓN</Text>
            {sampleRows.slice(0, 10).map((row, idx) => (
              <Text key={idx} style={tableRow}>
                <strong>{row.timeLabel}</strong> ·{" "}
                {row.speed != null ? `${row.speed} km/h` : "0 km/h"} ·{" "}
                {row.lat != null && row.lon != null
                  ? `${row.lat.toFixed(5)}, ${row.lon.toFixed(5)}`
                  : "Sin coordenadas"}
              </Text>
            ))}
          </Section>
        ) : null}

        {attachmentNames.length > 0 ? (
          <Section style={card}>
            <Text style={sectionTitle}>DOCUMENTOS ADJUNTOS EN ESTE CORREO</Text>
            {attachmentNames.map((fileName) => (
              <Text key={fileName} style={tableRow}>
                • {fileName}
              </Text>
            ))}
          </Section>
        ) : null}

        <Text style={footer}>
          {hasCsvAttachment && attachmentNames.length === 0
            ? "Se adjunta el archivo CSV completo del periodo para análisis en Excel. "
            : ""}
          Enviado automáticamente desde ORB-LITE vía Gmail API · ventas@orb-lite.com
        </Text>
      </Container>
    </Body>
  </Html>
);

export const template = {
  component: Email,
  subject: (d: Record<string, unknown>) =>
    `Reporte ${String(d["frequencyLabel"] ?? "Programado")} — ${String(d["unitName"] ?? "ORB-LITE")} (${String(d["periodLabel"] ?? "24h")})`,
  displayName: "Reporte programado de unidad",
  previewData: {
    unitName: "Camioneta Nissan #04",
    platform: "ORB-LITE",
    periodLabel: "Día, Semana y Mes",
    frequencyLabel: "Diario / Semanal / Mensual",
    generatedAt: "16 de diciembre de 2026, 08:00",
    totalMessages: 248,
    distanceKm: 184.5,
    maxSpeed: 98,
    avgSpeed: 42,
    sensorNames: ["Ignición", "Voltaje"],
    periodSummaries: [
      {
        key: "daily",
        label: "Diario",
        periodLabel: "Últimas 24 horas",
        totalMessages: 248,
        distanceKm: 184.5,
        maxSpeed: 98,
        avgSpeed: 42,
      },
      {
        key: "weekly",
        label: "Semanal",
        periodLabel: "Últimos 7 días",
        totalMessages: 1620,
        distanceKm: 1120.4,
        maxSpeed: 108,
        avgSpeed: 45,
      },
      {
        key: "monthly",
        label: "Mensual",
        periodLabel: "Últimos 30 días",
        totalMessages: 6410,
        distanceKm: 4380.2,
        maxSpeed: 112,
        avgSpeed: 44,
      },
    ],
    attachmentNames: [
      "reporte-diario-Camioneta-Nissan-04.pdf",
      "reporte-semanal-Camioneta-Nissan-04.pdf",
      "reporte-mensual-Camioneta-Nissan-04.pdf",
    ],
    sampleRows: [
      { timeLabel: "16/12 07:45", speed: 64, lat: 20.6597, lon: -103.3496 },
      { timeLabel: "16/12 07:30", speed: 0, lat: 20.6542, lon: -103.3411 },
    ],
    hasCsvAttachment: true,
  },
} satisfies TemplateEntry;

const main = { backgroundColor: "#ffffff", fontFamily: "Arial, sans-serif" };
const container = { padding: "24px", maxWidth: "600px", margin: "0 auto" };
const header = {
  backgroundColor: "#0B0E14",
  borderRadius: "12px",
  padding: "20px 24px",
  marginBottom: "20px",
};
const logo = { color: "#A3E635", fontSize: "24px", margin: "0", letterSpacing: "2px" };
const headerSub = { color: "#94A3B8", fontSize: "12px", margin: "4px 0 0" };
const docType = {
  color: "#ffffff",
  fontSize: "12px",
  fontWeight: "bold" as const,
  letterSpacing: "1.5px",
  margin: "0",
};
const card = {
  border: "1px solid #E2E8F0",
  borderRadius: "12px",
  padding: "16px",
  marginBottom: "16px",
};
const sectionTitle = {
  color: "#0B0E14",
  fontSize: "11px",
  fontWeight: "bold" as const,
  letterSpacing: "1.5px",
  margin: "0 0 8px",
};
const unitHeading = {
  color: "#0B0E14",
  fontSize: "18px",
  fontWeight: "bold" as const,
  margin: "0 0 6px",
};
const detail = { color: "#475569", fontSize: "12px", margin: "2px 0" };
const statLabel = {
  color: "#64748B",
  fontSize: "10px",
  fontWeight: "bold" as const,
  letterSpacing: "1px",
  margin: "0",
};
const statValue = {
  color: "#0B0E14",
  fontSize: "16px",
  fontWeight: "bold" as const,
  margin: "2px 0 0",
};
const hr = { borderColor: "#E2E8F0", margin: "12px 0" };
const tableHeader = {
  color: "#0B0E14",
  fontSize: "11px",
  fontWeight: "bold" as const,
  margin: "0",
};
const tableRow = {
  color: "#334155",
  fontSize: "12px",
  margin: "4px 0",
  borderBottom: "1px solid #F1F5F9",
  paddingBottom: "4px",
};
const muted = { color: "#64748B", fontSize: "11px", margin: "6px 0 0" };
const footer = {
  color: "#94A3B8",
  fontSize: "11px",
  textAlign: "center" as const,
  marginTop: "12px",
};
