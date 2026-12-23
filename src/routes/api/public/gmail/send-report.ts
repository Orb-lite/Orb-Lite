import { createFileRoute } from "@tanstack/react-router";
import { z } from "zod";
import { sendTemplateEmail } from "@/lib/email-templates/send-email";
import { verifyCrmSupabaseRequest, verifyGmailBearerToken } from "@/lib/gmail.server";
import type { ReportPeriodKey } from "@/lib/report-pdf.server";
import {
  computeNextRunAt,
  generateAssignedUnitsReportBundle,
  generateMultiPeriodUnitReport,
  isMissingTableError,
  type ScheduleFrequency,
} from "@/lib/scheduled-emails.server";
import { wialonCall, type WialonHost } from "@/lib/wialon.server";

const bodySchema = z.object({
  scheduleId: z.string().uuid().optional(),
  targetType: z.enum(["unit", "wialon_user"]).default("unit"),
  wialonUserId: z.number().int().positive().nullish(),
  wialonUsername: z.string().optional(),
  host: z.enum(["lite", "full"]),
  sid: z.string().optional(),
  unitId: z.number().int().min(0).optional(),
  unitName: z.string().optional(),
  useFirstUnit: z.boolean().optional(),
  resourceId: z.number().int().positive().nullish(),
  templateId: z.number().int().positive().nullish(),
  lookbackHours: z.number().int().min(1).max(8760).default(24),
  periods: z
    .array(z.enum(["daily", "weekly", "monthly", "quarterly", "semiannual", "annual"]))
    .optional(),
  frequencyLabel: z.string().default("Programado"),
  recipients: z.array(z.string().trim().email()).min(1).max(20),
  includeSensors: z.boolean().default(true),
  includeCsv: z.boolean().default(true),
  includePdf: z.boolean().default(true),
});

function inferDefaultPeriods(lookbackHours: number): ReportPeriodKey[] {
  if (lookbackHours <= 24) return ["daily"];
  if (lookbackHours <= 168) return ["weekly"];
  if (lookbackHours <= 744) return ["monthly"];
  if (lookbackHours <= 2200) return ["quarterly"];
  if (lookbackHours <= 4500) return ["semiannual"];
  return ["annual"];
}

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
    return Response.json({ ok: false, error: "Parámetros de reporte inválidos." }, { status: 400 });
  }

  const input = parsed.data;
  const host = input.host as WialonHost;
  let activeSid = input.sid?.trim() || "";
  if (!activeSid) {
    const serverToken =
      (host === "full" ? process.env["WIALON_FULL_TOKEN"] : process.env["WIALON_LITE_TOKEN"]) ||
      process.env["WIALON_SERVICE_TOKEN"] ||
      "";
    if (serverToken) {
      const loginRes = await wialonCall<{ eid?: string }>(host, "token/login", {
        token: serverToken,
        fl: 1,
      }).catch(() => null);
      activeSid = loginRes?.eid ?? "";
    }
  }

  if (!activeSid) {
    return Response.json(
      { ok: false, error: "Conecta una sesión de Wialon desde el CRM para consultar la unidad." },
      { status: 400 },
    );
  }

  const periods: ReportPeriodKey[] =
    input.periods && input.periods.length > 0
      ? input.periods
      : inferDefaultPeriods(input.lookbackHours);

  const fromEmail = verified.email
    ? `ORB-LITE <${verified.email}>`
    : "ORB-LITE <ventas@orb-lite.com>";
  const { supabaseAdmin } = await import("@/integrations/supabase/client.server");

  let templateData: Record<string, unknown>;
  let attachments: Array<{ filename: string; contentType: string; content: string | Uint8Array }>;
  let reportLabel: string;
  let totalMessagesCount = 0;

  if (input.targetType === "wialon_user" && input.wialonUserId) {
    const userLabel = input.wialonUsername || `Usuario #${input.wialonUserId}`;
    const bundle = await generateAssignedUnitsReportBundle({
      host,
      sid: activeSid,
      wialonUserId: input.wialonUserId,
      wialonUsername: userLabel,
      periods,
      includeSensors: input.includeSensors,
      includePdf: input.includePdf,
      resourceId: input.resourceId,
      templateId: input.templateId,
    });
    const periodText =
      periods.length > 1
        ? "Día, Semana y Mes"
        : periods[0] === "annual"
          ? "Últimos 365 días (Año)"
          : periods[0] === "semiannual"
            ? "Últimos 180 días (Semestre)"
            : periods[0] === "quarterly"
              ? "Últimos 90 días (Trimestre)"
              : periods[0] === "monthly"
                ? "Últimos 30 días (Mes)"
                : periods[0] === "weekly"
                  ? "Últimos 7 días (Semana)"
                  : "Últimas 24 horas (Día)";

    reportLabel = `Unidades de ${userLabel} (${bundle.assignedUnits.length})`;
    totalMessagesCount = bundle.totalMessages;
    attachments = bundle.attachments;
    templateData = {
      unitName: reportLabel,
      platform: host === "full" ? "ORB-FULL" : "ORB-LITE",
      periodLabel: periodText,
      frequencyLabel: periods.length > 1 ? "Día · Semana · Mes" : input.frequencyLabel,
      generatedAt: bundle.generatedAt,
      totalMessages: bundle.totalMessages,
      distanceKm: bundle.totalDistanceKm,
      maxSpeed: bundle.maxSpeed,
      avgSpeed: bundle.avgSpeed,
      unitSummaries: bundle.unitSummaries,
      attachmentNames: bundle.attachments.map((a) => a.filename),
      hasCsvAttachment: false,
    };
  } else {
    let targetUnitId = input.unitId && input.unitId > 0 ? input.unitId : undefined;
    let targetUnitName = input.unitName;

    if (!targetUnitId || input.useFirstUnit) {
      const unitsRes = await wialonCall<{ items?: Array<{ id: number; nm?: string }> }>(
        host,
        "core/search_items",
        {
          spec: {
            itemsType: "avl_unit",
            propName: "sys_name",
            propValueMask: "*",
            sortType: "sys_name",
          },
          force: 1,
          flags: 1,
          from: 0,
          to: 1,
        },
        activeSid,
      );
      const first = unitsRes.items?.[0];
      if (!first) {
        return Response.json(
          { ok: false, error: "No se encontraron unidades en esta sesión de Wialon." },
          { status: 404 },
        );
      }
      targetUnitId = first.id;
      targetUnitName = first.nm ?? `Unidad ${first.id}`;
    }

    const bundle = await generateMultiPeriodUnitReport({
      host,
      sid: activeSid,
      unitId: targetUnitId,
      unitName: targetUnitName,
      periods,
      includeSensors: input.includeSensors,
      includeCsv: input.includeCsv,
      includePdf: input.includePdf,
      resourceId: input.resourceId,
      templateId: input.templateId,
    });

    const periodLabel =
      periods.length > 1
        ? "Día, Semana y Mes (PDFs por periodo)"
        : bundle.primarySummary.periodLabel;
    const freqLabel = periods.length > 1 ? "Diario · Semanal · Mensual" : input.frequencyLabel;

    reportLabel = bundle.unitName;
    totalMessagesCount = bundle.primarySummary.totalMessages;
    attachments = bundle.attachments;
    templateData = {
      unitName: bundle.unitName,
      platform: bundle.platform,
      periodLabel,
      frequencyLabel: freqLabel,
      generatedAt: bundle.generatedAt,
      totalMessages: bundle.primarySummary.totalMessages,
      distanceKm: bundle.primarySummary.distanceKm,
      maxSpeed: bundle.primarySummary.maxSpeed,
      avgSpeed: bundle.primarySummary.avgSpeed,
      sensorNames: bundle.sensorNames,
      sampleRows: bundle.sampleRows,
      tables: bundle.tables,
      periodSummaries: bundle.periodSummaries,
      attachmentNames: bundle.attachments.map((a) => a.filename),
      hasCsvAttachment: input.includeCsv,
    };
  }

  const subject = `Reporte ${String(templateData["frequencyLabel"])} — ${reportLabel} (${String(templateData["periodLabel"])})`;
  const sent: Array<{ to: string; id?: string | undefined }> = [];
  const failed: Array<{ to: string; reason: string }> = [];

  for (const recipient of input.recipients) {
    const res = await sendTemplateEmail("reporte-programado", recipient, {
      gmailAccessToken: token,
      from: fromEmail,
      forceRecipient: true,
      attachments: attachments.length > 0 ? attachments : undefined,
      templateData,
    });

    if (res.sent) {
      sent.push({ to: recipient, id: res.id });
    } else {
      if (res.unauthorized) {
        return Response.json({ ok: false, error: res.reason }, { status: 401 });
      }
      failed.push({ to: recipient, reason: res.reason });
    }

    const { error: logErr } = await supabaseAdmin.from("email_dispatch_logs").insert({
      category: "reporte",
      reference_id: input.scheduleId ?? reportLabel,
      provider: "gmail",
      sender_email: verified.email ?? null,
      recipients: [recipient],
      subject,
      status: res.sent ? "sent" : "failed",
      provider_message_id: res.sent ? (res.id ?? null) : null,
      error_message: res.sent ? null : res.reason,
    });
    if (logErr && !isMissingTableError(logErr)) {
      console.warn("[gmail/send-report] Error en bitácora:", logErr.message);
    }
  }

  if (input.scheduleId) {
    const { data: existing } = await supabaseAdmin
      .from("scheduled_reports")
      .select("frequency, day_of_week, day_of_month, send_hour, send_minute")
      .eq("id", input.scheduleId)
      .maybeSingle();
    const nextRunAt = existing
      ? computeNextRunAt({
          frequency: (existing.frequency as ScheduleFrequency) || "daily",
          dayOfWeek: existing.day_of_week,
          dayOfMonth: existing.day_of_month,
          sendHour: existing.send_hour ?? 8,
          sendMinute: existing.send_minute ?? 0,
        })
      : undefined;
    await supabaseAdmin
      .from("scheduled_reports")
      .update({
        last_sent_at: new Date().toISOString(),
        last_error: failed.length > 0 ? failed[0]!.reason : null,
        ...(nextRunAt ? { next_run_at: nextRunAt } : {}),
        updated_at: new Date().toISOString(),
      })
      .eq("id", input.scheduleId);
  }

  return Response.json({
    ok: true,
    unitName: reportLabel,
    totalMessages: totalMessagesCount,
    attachmentCount: attachments.length,
    sentCount: sent.length,
    failedCount: failed.length,
    sent,
    failed,
  });
}

export const Route = createFileRoute("/api/public/gmail/send-report")({
  server: {
    handlers: {
      POST: ({ request }) => handle(request),
    },
  },
});
