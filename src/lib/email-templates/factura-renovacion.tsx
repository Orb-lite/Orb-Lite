import {
  Body,
  Button,
  Container,
  Head,
  Heading,
  Hr,
  Html,
  Preview,
  Section,
  Text,
} from "@react-email/components";
import * as React from "react";
import { formatBillingPeriodLabel } from "@/lib/billing-period";
import type { TemplateEntry } from "./registry";

export interface RenewalInvoiceEmailItem {
  label: string;
  platform?: string;
  unitName?: string;
  imei?: string;
  period?: string;
  amount: number;
}

export interface FacturaRenovacionProps {
  customerName?: string;
  targetMonth?: string;
  unitsCount?: number;
  subtotal?: number;
  iva?: number;
  total?: number;
  items?: RenewalInvoiceEmailItem[];
  cfdiUuid?: string;
  pdfUrl?: string;
  xmlUrl?: string;
  rfc?: string;
  isInternal?: boolean;
}

function money(n: number | undefined): string {
  const safe = Number.isFinite(Number(n)) ? Number(n) : 0;
  return new Intl.NumberFormat("es-MX", {
    style: "currency",
    currency: "MXN",
    minimumFractionDigits: 2,
    maximumFractionDigits: 2,
  }).format(safe);
}

function isSafeHttps(url: string | undefined): url is string {
  if (!url) return false;
  try {
    return new URL(url).protocol === "https:";
  } catch {
    return false;
  }
}

export const FacturaRenovacionEmail = ({
  customerName = "Cliente",
  targetMonth = "2027-01",
  unitsCount = 1,
  subtotal = 0,
  iva = 0,
  total = 0,
  items = [],
  cfdiUuid,
  pdfUrl,
  xmlUrl,
  rfc,
  isInternal = false,
}: FacturaRenovacionProps) => {
  const safePdf = isSafeHttps(pdfUrl) ? pdfUrl : undefined;
  const safeXml = isSafeHttps(xmlUrl) ? xmlUrl : undefined;

  return (
    <Html>
      <Head />
      <Preview>{`Factura de renovación ${targetMonth} (${unitsCount} equipo${unitsCount === 1 ? "" : "s"}) · ${money(total)}`}</Preview>
      <Body style={main}>
        <Container style={container}>
          <Section style={header}>
            <Heading style={logo}>ORB-LITE</Heading>
            <Text style={tagline}>GPS · WIALON · LOGÍSTICA</Text>
          </Section>

          <Section style={body}>
            <Heading style={h1}>
              {isInternal
                ? `Copia interna · Factura de renovación ${targetMonth}`
                : `Factura de renovación · ${targetMonth}`}
            </Heading>

            <Text style={text}>
              Hola <strong>{customerName}</strong>, te compartimos el resumen consolidado de tus{" "}
              <strong>
                {unitsCount} equipo{unitsCount === 1 ? "" : "s"}
              </strong>{" "}
              con renovación en <strong>{targetMonth}</strong>.
            </Text>

            {rfc || cfdiUuid ? (
              <Section style={metaBox}>
                {rfc ? (
                  <Text style={metaLine}>
                    <strong>RFC receptor:</strong> {rfc}
                  </Text>
                ) : null}
                {cfdiUuid ? (
                  <Text style={metaLine}>
                    <strong>Folio Fiscal (UUID):</strong> {cfdiUuid}
                  </Text>
                ) : null}
              </Section>
            ) : null}

            <Section style={itemsBox}>
              <Text style={sectionLabel}>Equipos incluidos en esta factura</Text>
              {items.map((item, idx) => (
                <Section key={idx} style={itemRow}>
                  <Text style={itemTitle}>{item.label}</Text>
                  <Text style={itemMeta}>
                    {[
                      item.platform,
                      item.unitName ? `Unidad: ${item.unitName}` : "",
                      item.imei ? `IMEI: ${item.imei}` : "",
                      formatBillingPeriodLabel(item.period),
                    ]
                      .filter(Boolean)
                      .join(" · ")}
                  </Text>
                  <Text style={itemPrice}>{money(item.amount)}</Text>
                </Section>
              ))}
              <Hr style={divider} />
              <Text style={totalLine}>Subtotal: {money(subtotal)}</Text>
              <Text style={totalLine}>IVA (16%): {money(iva)}</Text>
              <Text style={grandTotal}>Total: {money(total)} MXN</Text>
            </Section>

            {safePdf || safeXml ? (
              <Section style={buttonRow}>
                {safePdf ? (
                  <Button href={safePdf} style={primaryBtn}>
                    Descargar PDF
                  </Button>
                ) : null}
                {safeXml ? (
                  <Button href={safeXml} style={secondaryBtn}>
                    Descargar XML
                  </Button>
                ) : null}
              </Section>
            ) : null}

            <Text style={footerNote}>
              ¿Tienes dudas sobre algún equipo o necesitas ajustar tus datos fiscales? Responde a
              este correo o escríbenos a ventas@orb-lite.com (WhatsApp: 33 1835 9421).
            </Text>
          </Section>

          <Section style={footer}>
            <Text style={footerText}>ORB-LITE · RASTREO GPS SATELITAL</Text>
          </Section>
        </Container>
      </Body>
    </Html>
  );
};

export const template: TemplateEntry = {
  component: FacturaRenovacionEmail,
  displayName: "Factura consolidada de renovación",
  subject: (data) => {
    const isInternal = Boolean(data["isInternal"]);
    const month = typeof data["targetMonth"] === "string" ? data["targetMonth"] : "";
    const customer = typeof data["customerName"] === "string" ? data["customerName"] : "Cliente";
    const totalVal = typeof data["total"] === "number" ? data["total"] : undefined;
    return `${isInternal ? "[Copia] " : ""}Factura de renovación ${month} · ${customer} (${money(totalVal)})`;
  },
  previewData: {
    customerName: "Cliente Demo",
    targetMonth: "2027-01",
    unitsCount: 2,
    subtotal: 431.03,
    iva: 68.97,
    total: 500,
    items: [
      { label: "Renovación anual WIALON Lite", platform: "ORB-LITE", unitName: "Camioneta 1", period: "annual", amount: 250 },
      { label: "Renovación anual WIALON Lite", platform: "ORB-LITE", unitName: "Camioneta 2", period: "annual", amount: 250 },
    ],
  },
};

const main = {
  backgroundColor: "#f4f6f8",
  fontFamily: "-apple-system, BlinkMacSystemFont, 'Segoe UI', Roboto, Helvetica, Arial, sans-serif",
  padding: "24px 12px",
};

const container = {
  maxWidth: "600px",
  margin: "0 auto",
  backgroundColor: "#ffffff",
  borderRadius: "8px",
  overflow: "hidden" as const,
  border: "1px solid #d9e0e6",
};

const header = {
  backgroundColor: "#0f1b24",
  padding: "20px 24px",
  borderBottom: "4px solid #9ae626",
};

const logo = {
  color: "#9ae626",
  fontSize: "22px",
  margin: "0",
  letterSpacing: "2px",
};

const tagline = {
  color: "#d6dee7",
  fontSize: "11px",
  margin: "4px 0 0",
  letterSpacing: "1.5px",
};

const body = {
  padding: "24px",
};

const h1 = {
  color: "#111827",
  fontSize: "19px",
  margin: "0 0 12px",
};

const text = {
  color: "#334155",
  fontSize: "14px",
  lineHeight: "22px",
  margin: "0 0 16px",
};

const metaBox = {
  backgroundColor: "#f4f6f8",
  border: "1px solid #d9e0e6",
  borderRadius: "6px",
  padding: "12px 14px",
  marginBottom: "16px",
};

const metaLine = {
  color: "#111827",
  fontSize: "12px",
  margin: "2px 0",
  fontFamily: "monospace",
};

const itemsBox = {
  border: "1px solid #d9e0e6",
  borderRadius: "6px",
  padding: "14px",
  backgroundColor: "#f8fafc",
  marginBottom: "18px",
};

const sectionLabel = {
  color: "#568f10",
  fontSize: "11px",
  fontWeight: "700",
  letterSpacing: "0.08em",
  textTransform: "uppercase" as const,
  margin: "0 0 10px",
};

const itemRow = {
  borderTop: "1px solid #e5e9ee",
  padding: "8px 0",
};

const itemTitle = {
  color: "#111827",
  fontSize: "13px",
  fontWeight: "700",
  margin: "0",
};

const itemMeta = {
  color: "#52606d",
  fontSize: "11px",
  margin: "2px 0",
};

const itemPrice = {
  color: "#111827",
  fontSize: "13px",
  fontWeight: "600",
  margin: "2px 0 0",
};

const divider = {
  borderColor: "#d9e0e6",
  margin: "12px 0",
};

const totalLine = {
  color: "#52606d",
  fontSize: "13px",
  margin: "2px 0",
  textAlign: "right" as const,
};

const grandTotal = {
  color: "#0f1b24",
  backgroundColor: "#9ae626",
  padding: "8px 12px",
  borderRadius: "4px",
  fontSize: "15px",
  fontWeight: "800",
  margin: "8px 0 0",
  textAlign: "right" as const,
};

const buttonRow = {
  marginBottom: "16px",
};

const primaryBtn = {
  backgroundColor: "#9ae626",
  color: "#0f1b24",
  fontSize: "13px",
  fontWeight: "700",
  padding: "10px 18px",
  borderRadius: "6px",
  textDecoration: "none",
  marginRight: "10px",
};

const secondaryBtn = {
  backgroundColor: "#0f1b24",
  color: "#ffffff",
  fontSize: "13px",
  fontWeight: "700",
  padding: "10px 18px",
  borderRadius: "6px",
  textDecoration: "none",
};

const footerNote = {
  color: "#64748b",
  fontSize: "12px",
  lineHeight: "18px",
  margin: "12px 0 0",
};

const footer = {
  backgroundColor: "#0f1b24",
  borderTop: "2px solid #9ae626",
  padding: "12px 24px",
  textAlign: "center" as const,
};

const footerText = {
  color: "#9ae626",
  fontSize: "11px",
  fontWeight: "700",
  letterSpacing: "0.1em",
  margin: "0",
};
