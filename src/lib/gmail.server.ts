export interface GmailAttachment {
  filename: string;
  contentType: string;
  content: string | Uint8Array;
}

export interface SendGmailOptions {
  accessToken: string;
  from: string;
  to: string | string[];
  subject: string;
  html: string;
  text: string;
  replyTo?: string | undefined;
  attachments?: GmailAttachment[] | undefined;
}

export type SendGmailResult =
  | { sent: true; id: string; threadId?: string | undefined }
  | { sent: false; reason: string; unauthorized?: boolean | undefined };

function encodeBase64Bytes(bytes: Uint8Array): string {
  const chunkSize = 0x8000;
  let binary = "";
  for (let i = 0; i < bytes.length; i += chunkSize) {
    const chunk = bytes.subarray(i, i + chunkSize);
    binary += String.fromCharCode(...chunk);
  }
  return btoa(binary);
}

function encodeBase64Utf8(str: string): string {
  return encodeBase64Bytes(new TextEncoder().encode(str));
}

function toBase64Url(bytes: Uint8Array): string {
  return encodeBase64Bytes(bytes).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
}

function wrapBase64(b64: string, width = 76): string {
  const lines: string[] = [];
  for (let i = 0; i < b64.length; i += width) {
    lines.push(b64.slice(i, i + width));
  }
  return lines.join("\r\n");
}

function encodeMimeHeader(value: string): string {
  if (/^[\x20-\x7e]*$/.test(value)) return value;
  return `=?UTF-8?B?${encodeBase64Utf8(value)}?=`;
}

function sanitizeHeaderValue(value: string): string {
  return value.replace(/[\r\n]+/g, " ").trim();
}

export function buildRawMimeMessage(opts: Omit<SendGmailOptions, "accessToken">): string {
  const toHeader = (Array.isArray(opts.to) ? opts.to : [opts.to])
    .map(sanitizeHeaderValue)
    .filter(Boolean)
    .join(", ");
  const fromHeader = sanitizeHeaderValue(opts.from);
  const subjectHeader = encodeMimeHeader(sanitizeHeaderValue(opts.subject));
  const altBoundary = `----orb_alt_${crypto.randomUUID().replace(/-/g, "")}`;
  const mixBoundary = `----orb_mix_${crypto.randomUUID().replace(/-/g, "")}`;
  const attachments = opts.attachments ?? [];

  const headers: string[] = [
    `From: ${fromHeader}`,
    `To: ${toHeader}`,
    `Subject: ${subjectHeader}`,
    "MIME-Version: 1.0",
  ];
  if (opts.replyTo) {
    headers.push(`Reply-To: ${sanitizeHeaderValue(opts.replyTo)}`);
  }

  const altBody = [
    `--${altBoundary}`,
    'Content-Type: text/plain; charset="UTF-8"',
    "Content-Transfer-Encoding: base64",
    "",
    wrapBase64(encodeBase64Utf8(opts.text)),
    "",
    `--${altBoundary}`,
    'Content-Type: text/html; charset="UTF-8"',
    "Content-Transfer-Encoding: base64",
    "",
    wrapBase64(encodeBase64Utf8(opts.html)),
    "",
    `--${altBoundary}--`,
  ].join("\r\n");

  let rawMessage: string;
  if (attachments.length === 0) {
    headers.push(`Content-Type: multipart/alternative; boundary="${altBoundary}"`);
    rawMessage = `${headers.join("\r\n")}\r\n\r\n${altBody}`;
  } else {
    headers.push(`Content-Type: multipart/mixed; boundary="${mixBoundary}"`);
    const parts: string[] = [
      `--${mixBoundary}`,
      `Content-Type: multipart/alternative; boundary="${altBoundary}"`,
      "",
      altBody,
    ];
    for (const att of attachments) {
      const safeName = sanitizeHeaderValue(att.filename).replace(/"/g, "");
      const bytes =
        typeof att.content === "string" ? new TextEncoder().encode(att.content) : att.content;
      parts.push(
        `--${mixBoundary}`,
        `Content-Type: ${sanitizeHeaderValue(att.contentType)}; name="${safeName}"`,
        "Content-Transfer-Encoding: base64",
        `Content-Disposition: attachment; filename="${safeName}"`,
        "",
        wrapBase64(encodeBase64Bytes(bytes)),
      );
    }
    parts.push(`--${mixBoundary}--`);
    rawMessage = `${headers.join("\r\n")}\r\n\r\n${parts.join("\r\n")}`;
  }

  return toBase64Url(new TextEncoder().encode(rawMessage));
}

export async function verifyGmailBearerToken(
  accessToken: string,
): Promise<{ valid: true; email?: string | undefined } | { valid: false; reason: string }> {
  const token = accessToken.trim();
  if (!token) return { valid: false, reason: "Token de acceso de Google faltante." };
  try {
    const res = await fetch(
      `https://www.googleapis.com/oauth2/v3/tokeninfo?access_token=${encodeURIComponent(token)}`,
    );
    if (!res.ok) {
      return { valid: false, reason: "La sesión de Google expiró o no es válida." };
    }
    const info = (await res.json()) as { scope?: string; email?: string; expires_in?: string };
    const scopes = (info.scope ?? "").split(/\s+/);
    const hasSend =
      scopes.includes("https://www.googleapis.com/auth/gmail.send") ||
      scopes.includes("https://mail.google.com/");
    if (!hasSend) {
      return {
        valid: false,
        reason: "Falta el permiso de Gmail para enviar correos. Vuelve a conectar Google.",
      };
    }
    return { valid: true, ...(info.email ? { email: info.email } : {}) };
  } catch (err) {
    return {
      valid: false,
      reason: err instanceof Error ? err.message : "No se pudo validar la sesión de Google.",
    };
  }
}

export async function sendViaGmailApi(opts: SendGmailOptions): Promise<SendGmailResult> {
  const token = opts.accessToken.trim();
  if (!token) {
    return { sent: false, reason: "No hay token de acceso de Gmail.", unauthorized: true };
  }

  try {
    const raw = buildRawMimeMessage({
      from: opts.from,
      to: opts.to,
      subject: opts.subject,
      html: opts.html,
      text: opts.text,
      replyTo: opts.replyTo,
      attachments: opts.attachments,
    });

    const response = await fetch("https://gmail.googleapis.com/gmail/v1/users/me/messages/send", {
      method: "POST",
      headers: {
        Authorization: `Bearer ${token}`,
        "Content-Type": "application/json",
      },
      body: JSON.stringify({ raw }),
    });

    const payload = (await response.json().catch(() => ({}))) as {
      id?: string;
      threadId?: string;
      error?: { code?: number; message?: string; status?: string };
    };

    if (!response.ok) {
      const msg = payload.error?.message || `Error ${response.status} de Gmail API`;
      const unauthorized = response.status === 401 || response.status === 403;
      return { sent: false, reason: msg, unauthorized };
    }

    return {
      sent: true,
      id: payload.id ?? `gmail-${Date.now()}`,
      ...(payload.threadId ? { threadId: payload.threadId } : {}),
    };
  } catch (err) {
    return {
      sent: false,
      reason: err instanceof Error ? err.message : "Excepción al llamar a Gmail API",
    };
  }
}

const ALLOWED_CRM_EMAILS = ["ventas@orb-lite.com", "isaacgomezestrada60@gmail.com"];

export async function verifyCrmSupabaseRequest(
  request: Request,
): Promise<{ authorized: true; email: string } | { authorized: false; reason: string }> {
  const jwt = (request.headers.get("x-supabase-token") ?? "").trim();
  if (!jwt) {
    return { authorized: false, reason: "Se requiere sesión activa del CRM para ejecutar envíos." };
  }

  try {
    const { supabaseAdmin } = await import("@/integrations/supabase/client.server");
    const claimsRes = await supabaseAdmin.auth.getClaims(jwt);
    const claimEmail = String(claimsRes.data?.claims?.email ?? "").toLowerCase();
    if (claimEmail && ALLOWED_CRM_EMAILS.includes(claimEmail)) {
      return { authorized: true, email: claimEmail };
    }

    const userRes = await supabaseAdmin.auth.getUser(jwt);
    const userEmail = String(userRes.data?.user?.email ?? "").toLowerCase();
    if (userEmail && ALLOWED_CRM_EMAILS.includes(userEmail)) {
      return { authorized: true, email: userEmail };
    }

    return {
      authorized: false,
      reason: "Acceso restringido exclusivamente al administrador del CRM.",
    };
  } catch {
    return { authorized: false, reason: "Sesión del CRM inválida o expirada." };
  }
}
