import { createFileRoute } from "@tanstack/react-router";
import { normalizeBillingPeriod } from "@/lib/billing-period";
import { verifyCronSecret } from "@/lib/cron-auth.server";
import { sendTemplateEmail } from "@/lib/email-templates/send-email";
import { evaluateRenewalNotice, isMissingTableError } from "@/lib/scheduled-emails.server";

async function handle(request: Request) {
  if (!verifyCronSecret(request)) {
    return new Response("Unauthorized", { status: 401 });
  }

  const url = new URL(request.url);
  const rawPeriodFilter = (url.searchParams.get("period") ?? "").trim();
  const hasValidFilter =
    rawPeriodFilter.length > 0 &&
    /^(monthly|quarterly|semiannual|annual|mensual|trimestral|semestral|anual|1m|3m|6m|12m)$/i.test(
      rawPeriodFilter,
    );
  if (rawPeriodFilter && !hasValidFilter) {
    return Response.json(
      {
        ok: false,
        error: "Parámetro period inválido. Usa: monthly, quarterly, semiannual o annual.",
      },
      { status: 400 },
    );
  }
  const periodFilter = hasValidFilter ? normalizeBillingPeriod(rawPeriodFilter) : null;

  const { supabaseAdmin } = await import("@/integrations/supabase/client.server");
  let query = supabaseAdmin
    .from("renovaciones")
    .select("*")
    .not("status", "in", "(baja,cancelada,pagada)");

  if (periodFilter) {
    query = query.eq("renewal_period", periodFilter);
  }

  const { data, error } = await query;

  if (error) {
    return new Response(JSON.stringify({ ok: false, error: error.message }), {
      status: 500,
      headers: { "content-type": "application/json" },
    });
  }

  const today = new Date();
  const sent: string[] = [];
  const skipped: string[] = [];
  const failed: Array<{ target: string; noticeKey: string; reason: string }> = [];

  for (const row of data ?? []) {
    const notice = evaluateRenewalNotice(row, today);
    if (!notice) continue;
    if (notice.alreadySent) {
      skipped.push(`${row.id}:${notice.noticeKey}`);
      continue;
    }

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
      try {
        const res = await sendTemplateEmail(notice.templateName, recipient, {
          idempotencyKey: `${notice.templateName}-${row.id}-${notice.noticeKey}-${isInternal ? "ventas" : "cliente"}`,
          forceRecipient: true,
          templateData: { ...templateData, isInternal },
        });
        if (res.sent) {
          anySent = true;
          sent.push(`${recipient}:${notice.noticeKey}`);
        } else {
          failed.push({ target: recipient, noticeKey: notice.noticeKey, reason: res.reason });
        }

        const { error: logErr } = await supabaseAdmin.from("email_dispatch_logs").insert({
          category: "renovacion",
          reference_id: row.id,
          provider: res.sent ? (res.provider ?? "resend") : "none",
          recipients: [recipient],
          subject: notice.subject,
          status: res.sent ? "sent" : "failed",
          provider_message_id: res.sent ? (res.id ?? null) : null,
          error_message: res.sent ? null : res.reason,
        });
        if (logErr && !isMissingTableError(logErr)) {
          console.warn("[cron/avisos-renovacion] log error:", logErr.message);
        }
      } catch (err) {
        failed.push({
          target: recipient,
          noticeKey: notice.noticeKey,
          reason: err instanceof Error ? err.message : "Error desconocido",
        });
      }
    }

    if (anySent) {
      const prevNotices: string[] = Array.isArray(row.notices) ? row.notices : [];
      const newStatus =
        notice.stage === "baja"
          ? "baja"
          : notice.stage === "bloqueo" || notice.stage === "segundo-mes"
            ? "adeudo"
            : null;
      await supabaseAdmin
        .from("renovaciones")
        .update({
          notices: [...prevNotices, notice.noticeKey],
          ...(newStatus ? { status: newStatus } : {}),
        })
        .eq("id", row.id);
    }
  }

  return new Response(
    JSON.stringify({
      ok: true,
      periodFilter,
      sent,
      skipped,
      failed,
      reviewed: (data ?? []).length,
    }),
    { headers: { "content-type": "application/json" } },
  );
}

export const Route = createFileRoute("/api/public/cron/avisos-renovacion")({
  server: {
    handlers: {
      POST: ({ request }) => handle(request),
      GET: ({ request }) => handle(request),
    },
  },
});
