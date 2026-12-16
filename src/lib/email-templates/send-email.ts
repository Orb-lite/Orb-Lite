import * as React from "react";
import { render } from "@react-email/render";
import { TEMPLATES } from "./registry";
import { sendViaGmailApi, type GmailAttachment } from "@/lib/gmail.server";

const SITE_NAME = "ORB-LITE";
const DEFAULT_FROM =
  process.env["RESEND_FROM"] || process.env["EMAIL_FROM"] || `${SITE_NAME} <ventas@orb-lite.com>`;

function encodeBytesToBase64(bytes: Uint8Array): string {
  const chunkSize = 0x8000;
  let binary = "";
  for (let i = 0; i < bytes.length; i += chunkSize) {
    binary += String.fromCharCode(...bytes.subarray(i, i + chunkSize));
  }
  return btoa(binary);
}

export type SendTemplateEmailResult =
  | { sent: true; id?: string | undefined; provider?: "gmail" | "resend" | undefined }
  | { sent: false; reason: string; unauthorized?: boolean | undefined };

export interface SendTemplateEmailOptions {
  templateData?: Record<string, unknown>;
  /** Clave de idempotencia para evitar duplicados en reintentos */
  idempotencyKey?: string;
  replyTo?: string;
  /** Token OAuth de Gmail del usuario conectado para enviar vía Gmail API */
  gmailAccessToken?: string | undefined;
  /** Remitente explícito (ej. correo de la cuenta Google conectada) */
  from?: string | undefined;
  /** Adjuntos opcionales (soportado nativamente en Gmail API) */
  attachments?: GmailAttachment[] | undefined;
  /** Permite forzar el destinatario pasado por parámetro incluso si la plantilla define `to` */
  forceRecipient?: boolean | undefined;
}

/**
 * Módulo de envío de correos de ORB-LITE.
 *
 * Prioridad:
 * 1. Gmail API (`options.gmailAccessToken`) usando `https://gmail.googleapis.com/gmail/v1/users/me/messages/send`
 * 2. Resend (`RESEND_API_KEY`) para tareas automáticas en segundo plano si no hay token de Gmail
 */
export async function sendTemplateEmail(
  templateName: string,
  to: string,
  options: SendTemplateEmailOptions = {},
): Promise<SendTemplateEmailResult> {
  const template = TEMPLATES[templateName];
  if (!template) {
    throw new Error(
      `Template '${templateName}' no encontrado. Disponibles: ${Object.keys(TEMPLATES).join(", ")}`,
    );
  }

  const recipient = options.forceRecipient ? to || template.to : template.to || to;
  if (!recipient) {
    throw new Error("El destinatario es obligatorio (la plantilla no define un destinatario fijo)");
  }

  const templateData = options.templateData ?? {};
  const element = React.createElement(template.component, templateData);
  const html = await render(element);
  const text = await render(element, { plainText: true });
  const subject =
    typeof template.subject === "function" ? template.subject(templateData) : template.subject;

  const fromAddress =
    options.from || process.env["RESEND_FROM"] || process.env["EMAIL_FROM"] || DEFAULT_FROM;

  if (options.gmailAccessToken) {
    const gmailRes = await sendViaGmailApi({
      accessToken: options.gmailAccessToken,
      from: fromAddress,
      to: recipient,
      subject,
      html,
      text,
      replyTo: options.replyTo,
      attachments: options.attachments,
    });
    if (gmailRes.sent) {
      console.log(`[Gmail API] Correo enviado a ${recipient} (ID: ${gmailRes.id})`);
      return { sent: true, id: gmailRes.id, provider: "gmail" };
    }
    console.error("[Gmail API] Error al enviar correo:", gmailRes.reason);
    return {
      sent: false,
      reason: gmailRes.reason,
      ...(gmailRes.unauthorized ? { unauthorized: true } : {}),
    };
  }

  const resendApiKey = process.env["RESEND_API_KEY"];
  if (resendApiKey) {
    try {
      const response = await fetch("https://api.resend.com/emails", {
        method: "POST",
        headers: {
          Authorization: `Bearer ${resendApiKey.trim()}`,
          "Content-Type": "application/json",
          ...(options.idempotencyKey ? { "Idempotency-Key": options.idempotencyKey } : {}),
        },
        body: JSON.stringify({
          from: fromAddress,
          to: recipient,
          subject,
          html,
          text,
          ...(options.replyTo ? { reply_to: options.replyTo } : {}),
          ...(options.attachments?.length
            ? {
                attachments: options.attachments.map((a) => ({
                  filename: a.filename,
                  content:
                    typeof a.content === "string"
                      ? encodeBytesToBase64(new TextEncoder().encode(a.content))
                      : encodeBytesToBase64(a.content),
                })),
              }
            : {}),
        }),
      });

      const data = (await response.json()) as {
        id?: string;
        message?: string;
        error?: { message?: string };
      };
      if (!response.ok) {
        console.error("[Resend] Error al enviar correo:", data);
        return {
          sent: false,
          reason: data.message || data.error?.message || "Error al enviar correo con Resend",
        };
      }

      console.log(`[Resend] Correo enviado exitosamente a: ${recipient} (ID: ${data.id})`);
      return { sent: true, id: data.id, provider: "resend" };
    } catch (err: unknown) {
      console.error("[Resend] Excepción al llamar a Resend API:", err);
      return {
        sent: false,
        reason: err instanceof Error ? err.message : "Error de red con Resend",
      };
    }
  }

  console.warn(
    "[Email] ⚠️ Sin sesión de Gmail API ni RESEND_API_KEY configurada para envío automático.",
  );
  return {
    sent: false,
    reason: "Conecta Gmail API o configura RESEND_API_KEY en el servidor para enviar correos.",
  };
}
