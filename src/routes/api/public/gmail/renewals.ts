import { createFileRoute } from "@tanstack/react-router";
import { z } from "zod";
import { sendTemplateEmail } from "@/lib/email-templates/send-email";
import { verifyCrmSupabaseRequest, verifyGmailBearerToken } from "@/lib/gmail.server";
import { evaluateRenewalNotice, isMissingTableError } from "@/lib/scheduled-emails.server";

const bodySchema = z.object({
  mode: z.enum(["due", "single"]).default("due"),
  renewalId: z.string().uuid().optional(),
  renewalIds: z.array(z.string().uuid()).optional(),
});

async function handle(request: Request) {
  const crmCheck = await verifyCrmSupabaseRequest(request);
  if (!crmCheck.authorized) {
    return Response.json({ ok: false, error: crmCheck.reason }, { status: 403 });
  }

  const authHeader = request.headers.get("authorization") ?? "";
  const token = authHeader.replace(/^Bearer\s+/i, "").trim();
  if (!token) {
    return Response.json(
      { ok: false, error: "Falta token de autorización de Google." },
      { status: 401 },
    );
  }

  const verified = await verifyGmailBearerToken(token);
  if (!verified.valid) {
    return Response.json({ ok: false, error: verified.reason }, { status: 401 });
  }

  const rawBody = await request.json().catch(() => ({}));
  const parsed = bodySchema.safeParse(rawBody);
  if (!parsed.success) {
    return Response.json({ ok: false, error: "Parámetros inválidos." }, { status: 400 });
  }

  const fromEmail = verified.email
    ? `ORB-LITE <${verified.email}>`
    : "ORB-LITE <ventas@orb-lite.com>";
  const { supabaseAdmin } = await import("@/integrations/supabase/client.server");

  const query = supabaseAdmin.from("renovaciones").select("*").neq("status", "baja");
  const { data: rows, error } =
    parsed.data.mode === "single" && parsed.data.renewalId
      ? await query.eq("id", parsed.data.renewalId)
      : await query;

  if (error) {
    return Response.json({ ok: false, error: error.message }, { status: 500 });
  }

  const today = new Date();
  const sent: Array<{ renewalId: string; to: string; noticeKey: string; id?: string | undefined }> =
    [];
  const failed: Array<{ renewalId: string; to: string; reason: string }> = [];

  for (const row of rows ?? []) {
    if (
      parsed.data.mode === "due" &&
      parsed.data.renewalIds?.length &&
      !parsed.data.renewalIds.includes(row.id)
    ) {
      continue;
    }

    let notice = evaluateRenewalNotice(row, today);
    // En modo individual permitimos enviar un recordatorio aunque no caiga exactamente en 10/5/3/1 días
    if (!notice && parsed.data.mode === "single") {
      const renewalDateStr = String(row.renewal_date ?? "").slice(0, 10);
      const rDate = new Date(`${renewalDateStr}T00:00:00Z`);
      const diff = Number.isNaN(rDate.getTime())
        ? 0
        : Math.round(
            (rDate.getTime() -
              Date.UTC(today.getUTCFullYear(), today.getUTCMonth(), today.getUTCDate())) /
              86_400_000,
          );
      const recipients = ["ventas@orb-lite.com"];
      const cEmail = typeof row.customer_email === "string" ? row.customer_email.trim() : "";
      if (
        cEmail &&
        /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(cEmail) &&
        cEmail.toLowerCase() !== "ventas@orb-lite.com"
      ) {
        recipients.push(cEmail);
      }
      notice = {
        renewalId: row.id,
        customerName: row.customer_name ?? null,
        customerEmail: cEmail || null,
        customerNumber: row.customer_number ?? null,
        variantName: row.variant_name ?? "Renovación de servicio",
        platform: row.platform ?? null,
        period: row.renewal_period ?? "annual",
        renewalDate: renewalDateStr,
        amount: Number(row.amount ?? 0),
        unitName: row.unit_name ?? null,
        imei: row.imei ?? null,
        iccid: row.iccid ?? null,
        simPhone: row.sim_phone ?? null,
        templateName: diff < -19 ? "aviso-adeudo" : "aviso-renovacion",
        noticeKey: `manual-${renewalDateStr}-${today.toISOString().slice(0, 10)}`,
        stageLabel: diff >= 0 ? `Vence en ${diff} día(s)` : `${-diff} día(s) de atraso`,
        daysLeft: Math.max(0, diff),
        daysOverdue: diff < 0 ? -diff : undefined,
        stage:
          diff <= -60 ? "baja" : diff <= -30 ? "segundo-mes" : diff < -19 ? "bloqueo" : undefined,
        alreadySent: false,
        recipients,
        subject: `Recordatorio de renovación — ${row.variant_name ?? "ORB-LITE"}`,
      };
    }

    if (!notice) continue;
    if (parsed.data.mode === "due" && notice.alreadySent) continue;

    const templateData: Record<string, unknown> = {
      customerName: notice.customerName,
      customerNumber: notice.customerNumber,
      variantName: notice.variantName,
      platform: notice.platform,
      period: notice.period,
      renewalDate: notice.renewalDate,
      amount: notice.amount,
      unitName: notice.unitName,
      imei: notice.imei,
      iccid: notice.iccid,
      simPhone: notice.simPhone,
      ...(notice.daysLeft !== undefined ? { daysLeft: notice.daysLeft } : {}),
      ...(notice.daysOverdue !== undefined ? { daysOverdue: notice.daysOverdue } : {}),
      ...(notice.stage ? { stage: notice.stage } : {}),
    };

    let anySent = false;
    for (const recipient of notice.recipients) {
      const isInternal = recipient.toLowerCase() === "ventas@orb-lite.com";
      const res = await sendTemplateEmail(notice.templateName, recipient, {
        gmailAccessToken: token,
        from: fromEmail,
        forceRecipient: true,
        templateData: { ...templateData, isInternal },
      });

      if (res.sent) {
        anySent = true;
        sent.push({
          renewalId: notice.renewalId,
          to: recipient,
          noticeKey: notice.noticeKey,
          id: res.id,
        });
      } else {
        if (res.unauthorized) {
          return Response.json({ ok: false, error: res.reason }, { status: 401 });
        }
        failed.push({ renewalId: notice.renewalId, to: recipient, reason: res.reason });
      }

      const { error: logErr } = await supabaseAdmin.from("email_dispatch_logs").insert({
        category: "renovacion",
        reference_id: notice.renewalId,
        provider: "gmail",
        sender_email: verified.email ?? null,
        recipients: [recipient],
        subject: notice.subject,
        status: res.sent ? "sent" : "failed",
        provider_message_id: res.sent ? (res.id ?? null) : null,
        error_message: res.sent ? null : res.reason,
      });
      if (logErr && !isMissingTableError(logErr)) {
        console.warn("[gmail/renewals] Error al registrar bitácora:", logErr.message);
      }
    }

    if (anySent) {
      const prevNotices: string[] = Array.isArray(row.notices) ? row.notices : [];
      const updatedNotices = prevNotices.includes(notice.noticeKey)
        ? prevNotices
        : [...prevNotices, notice.noticeKey];
      const nextStatus =
        notice.stage === "baja"
          ? "baja"
          : notice.stage === "bloqueo" || notice.stage === "segundo-mes"
            ? "adeudo"
            : null;
      await supabaseAdmin
        .from("renovaciones")
        .update({
          notices: updatedNotices,
          ...(nextStatus ? { status: nextStatus } : {}),
        })
        .eq("id", row.id);
    }
  }

  return Response.json({
    ok: true,
    sentCount: sent.length,
    failedCount: failed.length,
    sent,
    failed,
  });
}

export const Route = createFileRoute("/api/public/gmail/renewals")({
  server: {
    handlers: {
      POST: ({ request }) => handle(request),
    },
  },
});
