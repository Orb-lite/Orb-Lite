import * as React from "react";
import {
  Body,
  Container,
  Head,
  Heading,
  Hr,
  Html,
  Preview,
  Section,
  Text,
} from "@react-email/components";
import type { TemplateEntry } from "./registry";

interface UnitItem {
  name: string;
  imei?: string | null;
}

interface Props {
  orderId?: string;
  customerName?: string;
  customerNumber?: number | null;
  periodLabel?: string; // ej. "anual", "semestral", "trimestral", "mensual"
  frequencyPhrase?: string; // ej. "cada año", "cada 6 meses", "cada 3 meses", "cada mes"
  nextRenewalDate?: string | null; // ej. "1 de diciembre de 2027"
  units?: UnitItem[];
}

const BienvenidaClienteEmail = (p: Props) => {
  const units = p.units ?? [];
  const freqPhrase = p.frequencyPhrase || "cada año";
  const displayName = p.customerName?.trim() || "";

  return (
    <Html lang="es" dir="ltr">
      <Head />
      <Preview>
        {`¡Gracias por elegir ORB-LITE${displayName ? `, ${displayName}` : ""}! Recordatorios de renovación y solicitud de reportes.`}
      </Preview>
      <Body style={main}>
        <Container style={container}>
          <Section style={header}>
            <Heading style={logo}>ORB-LITE</Heading>
            <Text style={headerSub}>Rastreo GPS Satelital</Text>
          </Section>

          <Heading as="h2" style={h2}>
            {displayName ? `¡Gracias por elegirnos, ${displayName}!` : "¡Gracias por elegirnos!"}
          </Heading>
          <Text style={bodyText}>
            Agradecemos tu confianza en <strong>ORB-LITE</strong>. Tu servicio
            {p.orderId ? (
              <>
                {" "}
                correspondiente al pedido <strong>#{p.orderId}</strong>
              </>
            ) : null}{" "}
            {p.customerNumber ? (
              <>
                (Cliente <strong>#{p.customerNumber}</strong>)
              </>
            ) : null}{" "}
            ha quedado registrado correctamente.
          </Text>

          <Section style={highlightCard}>
            <Text style={cardLabel}>RECORDATORIOS DE RENOVACIÓN</Text>
            <Text style={cardText}>
              <strong>{freqPhrase.charAt(0).toUpperCase() + freqPhrase.slice(1)}</strong> te
              enviaremos recordatorios oportunos antes de tu fecha de renovación para que tus equipos
              continúen activos sin interrupciones.
            </Text>
            {p.nextRenewalDate ? (
              <Text style={cardMeta}>
                Próxima fecha estimada de renovación: <strong>{p.nextRenewalDate}</strong>
              </Text>
            ) : null}
          </Section>

          {units.length > 0 ? (
            <Section style={card}>
              <Text style={sectionTitle}>EQUIPOS / UNIDADES REGISTRADOS</Text>
              {units.map((u, i) => (
                <Text key={`${u.name}-${u.imei ?? i}`} style={unitRow}>
                  • <strong>{u.name}</strong>
                  {u.imei ? <span style={unitMeta}> — IMEI {u.imei}</span> : null}
                </Text>
              ))}
            </Section>
          ) : null}

          <Section style={supportCard}>
            <Text style={supportLabel}>¿DESEAS RECIBIR REPORTES AUTOMÁTICOS?</Text>
            <Text style={bodyTextSmall}>
              Si deseas recibir reportes programados en tu correo, favor de notificar a nuestro
              equipo de soporte indicándonos:
            </Text>
            <Text style={bulletRow}>
              • De quiénes necesitas el reporte (<strong>equipo y/o unidad</strong>).
            </Text>
            <Text style={bulletRow}>
              • Qué <strong>periodo</strong> prefieres (diario, semanal, mensual, trimestral,
              semestral o anual) para agendarlo.
            </Text>
            <Text style={supportContact}>
              Escríbenos a <strong>ventas@orb-lite.com</strong> o por WhatsApp al{" "}
              <strong>33 1835 9421</strong>.
            </Text>
          </Section>

          <Text style={bodyText}>
            Estamos a tus órdenes para cualquier duda o ajuste en tu cuenta.
          </Text>

          <Hr style={hr} />
          <Text style={footer}>
            ORB-LITE · ventas@orb-lite.com · WhatsApp 33 1835 9421 · orb-lite.com
          </Text>
        </Container>
      </Body>
    </Html>
  );
};

export const template = {
  component: BienvenidaClienteEmail,
  subject: (d: Record<string, any>) =>
    `¡Gracias por elegir ORB-LITE!${d["orderId"] ? ` · Pedido #${d["orderId"]}` : ""}`,
  displayName: "Bienvenida y recordatorios de servicio (cliente)",
  previewData: {
    orderId: "MAN-MXZE6ES3",
    customerName: "DISTRIBUCION Y LOGISTICA GIR IZCA",
    customerNumber: 27611,
    periodLabel: "anual",
    frequencyPhrase: "cada año",
    nextRenewalDate: "1 de diciembre de 2027",
    units: [
      { name: "7574M5-M", imei: "868018072328993" },
      { name: "7640M5-M", imei: "868018072329900" },
      { name: "7645M5-P", imei: "868018072329819" },
      { name: "3513N2-T", imei: "868018072329645" },
    ],
  },
} satisfies TemplateEntry;

const main = { backgroundColor: "#ffffff", fontFamily: "Arial, sans-serif" };
const container = { padding: "24px", maxWidth: "560px", margin: "0 auto" };
const header = {
  backgroundColor: "#0B0E14",
  borderRadius: "12px",
  padding: "20px 24px",
  marginBottom: "20px",
};
const logo = { color: "#A3E635", fontSize: "24px", margin: "0", letterSpacing: "2px" };
const headerSub = { color: "#94A3B8", fontSize: "12px", margin: "4px 0 0" };
const h2 = { color: "#0B0E14", fontSize: "20px", margin: "0 0 10px" };
const bodyText = { color: "#334155", fontSize: "14px", lineHeight: "1.55", margin: "0 0 16px" };
const bodyTextSmall = {
  color: "#334155",
  fontSize: "13px",
  lineHeight: "1.5",
  margin: "0 0 8px",
};
const highlightCard = {
  backgroundColor: "#F7FEE7",
  border: "1px solid #A3E635",
  borderRadius: "12px",
  padding: "16px",
  marginBottom: "16px",
};
const cardLabel = {
  color: "#3F6212",
  fontSize: "11px",
  fontWeight: "bold" as const,
  letterSpacing: "1.4px",
  margin: "0 0 6px",
};
const cardText = { color: "#1E293B", fontSize: "13px", lineHeight: "1.5", margin: "0" };
const cardMeta = { color: "#3F6212", fontSize: "12px", margin: "8px 0 0" };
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
  letterSpacing: "1.4px",
  margin: "0 0 10px",
};
const unitRow = { color: "#0B0E14", fontSize: "13px", margin: "4px 0" };
const unitMeta = { color: "#64748B", fontSize: "12px" };
const supportCard = {
  backgroundColor: "#F8FAFC",
  border: "1px solid #CBD5E1",
  borderRadius: "12px",
  padding: "16px",
  marginBottom: "16px",
};
const supportLabel = {
  color: "#0B0E14",
  fontSize: "11px",
  fontWeight: "bold" as const,
  letterSpacing: "1.4px",
  margin: "0 0 8px",
};
const bulletRow = { color: "#1E293B", fontSize: "13px", lineHeight: "1.5", margin: "4px 0" };
const supportContact = { color: "#475569", fontSize: "12px", margin: "10px 0 0" };
const hr = { borderColor: "#E2E8F0", margin: "16px 0 12px" };
const footer = { color: "#94A3B8", fontSize: "11px", textAlign: "center" as const };
