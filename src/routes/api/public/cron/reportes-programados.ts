import { createFileRoute } from "@tanstack/react-router";
import { verifyCronSecret } from "@/lib/cron-auth.server";
import { sendTemplateEmail } from "@/lib/email-templates/send-email";
import type { ReportPeriodKey } from "@/lib/report-pdf.server";
import {
  computeNextRunAt,
  generateAssignedUnitsReportBundle,
  generateMultiPeriodUnitReport,
  isMissingTableError,
  type ScheduleFrequency,
} from "@/lib/scheduled-emails.server";
import { wialonCall, type WialonHost } from "@/lib/wialon.server";

async function loginWithServiceToken(host: WialonHost, token: string): Promise<string | null> {
  try {
    const res = await wialonCall<{ eid?: string }>(host, "token/login", { token });
    return res.eid ?? null;
  } catch {
    return null;
  }
}

function resolvePeriodFromSchedule(
  freq: ScheduleFrequency,
  lookbackHours: number,
): ReportPeriodKey {
  if (freq === "annual" || lookbackHours >= 8000) {
    return "annual";
  }
  if (freq === "semiannual" || lookbackHours >= 4000) {
    return "semiannual";
  }
  if (freq === "quarterly" || lookbackHours >= 2000) {
    return "quarterly";
  }
  if (freq === "monthly" || freq === "monthly_last_friday" || lookbackHours >= 600) {
    return "monthly";
  }
  if (freq === "weekly" || lookbackHours >= 120) {
    return "weekly";
  }
  return "daily";
}

function formatFrequencyLabel(freq: ScheduleFrequency): string {
  switch (freq) {
    case "weekly":
      return "Semanal (Viernes)";
    case "monthly_last_friday":
      return "Mensual (Último viernes)";
    case "monthly":
      return "Mensual";
    case "quarterly":
      return "Trimestral";
    case "semiannual":
      return "Semestral";
    case "annual":
      return "Anual";
    default:
      return "Diario";
  }
}

function formatPeriodWindowLabel(periodKey: ReportPeriodKey): string {
  switch (periodKey) {
    case "annual":
      return "Últimos 365 días (Año)";
    case "semiannual":
      return "Últimos 180 días (Semestre)";
    case "quarterly":
      return "Últimos 90 días (Trimestre)";
    case "monthly":
      return "Últimos 30 días (Mes)";
    case "weekly":
      return "Últimos 7 días (Semana)";
    default:
      return "Últimas 24 horas (Día)";
  }
}

async function handle(request: Request) {
  if (!verifyCronSecret(request)) {
    return new Response("Unauthorized", { status: 401 });
  }

  const { supabaseAdmin } = await import("@/integrations/supabase/client.server");
  const nowIso = new Date().toISOString();
  const { data: schedules, error } = await supabaseAdmin
    .from("scheduled_reports")
    .select("*")
    .eq("enabled", true)
    .lte("next_run_at", nowIso)
    .limit(20);

  if (isMissingTableError(error)) {
    return Response.json({ ok: true, processed: 0, note: "Tabla scheduled_reports pendiente." });
  }
  if (error) {
    return Response.json({ ok: false, error: error.message }, { status: 500 });
  }

  const sessions = new Map<WialonHost, string>();
  const processed: Array<{ id: string; sent: number; failed: number }> = [];

  for (const row of schedules ?? []) {
    const host = (row.host === "full" ? "full" : "lite") as WialonHost;
    const hostToken =
      (host === "full" ? process.env["WIALON_FULL_TOKEN"] : process.env["WIALON_LITE_TOKEN"]) ||
      process.env["WIALON_SERVICE_TOKEN"] ||
      "";
    if (!hostToken) continue;

    let sid = sessions.get(host);
    if (!sid) {
      const logged = await loginWithServiceToken(host, hostToken);
      if (!logged) continue;
      sid = logged;
      sessions.set(host, sid);
    }

    try {
      const freq = (row.frequency as ScheduleFrequency) || "daily";
      const periodKey = resolvePeriodFromSchedule(freq, Number(row.lookback_hours ?? 24));
      const freqLabel = formatFrequencyLabel(freq);
      const includePdf = row.include_pdf ?? true;
      const includeCsv = Boolean(row.include_csv);
      const recipients: string[] = Array.isArray(row.recipients) ? row.recipients : [];

      let attachments: Array<{
        filename: string;
        contentType: string;
        content: string | Uint8Array;
      }>;
      let templateData: Record<string, unknown>;

      if (row.target_type === "wialon_user" && row.wialon_user_id) {
        const bundle = await generateAssignedUnitsReportBundle({
          host,
          sid,
          wialonUserId: Number(row.wialon_user_id),
          wialonUsername: row.wialon_username,
          periods: [periodKey],
          includeSensors: Boolean(row.include_sensors),
          includePdf,
          resourceId: row.template_resource_id,
          templateId: row.template_id,
        });
        const periodLabel = formatPeriodWindowLabel(periodKey);
        attachments = bundle.attachments;
        templateData = {
          unitName: `Unidades asignadas (${row.wialon_username})`,
          platform: host === "full" ? "ORB-FULL" : "ORB-LITE",
          periodLabel,
          frequencyLabel: freqLabel,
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
        const bundle = await generateMultiPeriodUnitReport({
          host,
          sid,
          unitId: Number(row.unit_id),
          unitName: row.unit_name,
          periods: [periodKey],
          includeSensors: Boolean(row.include_sensors),
          includeCsv,
          includePdf,
          resourceId: row.template_resource_id,
          templateId: row.template_id,
        });
        attachments = bundle.attachments;
        templateData = {
          unitName: bundle.unitName,
          platform: bundle.platform,
          periodLabel: bundle.primarySummary.periodLabel,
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
          hasCsvAttachment: includeCsv,
        };
      }

      let sentCount = 0;
      let failedCount = 0;
      for (const recipient of recipients) {
        const res = await sendTemplateEmail("reporte-programado", recipient, {
          forceRecipient: true,
          attachments: attachments.length > 0 ? attachments : undefined,
          templateData,
        });
        if (res.sent) sentCount += 1;
        else failedCount += 1;
      }

      const nextRunAt = computeNextRunAt({
        frequency: freq,
        dayOfWeek: row.day_of_week,
        dayOfMonth: row.day_of_month,
        sendHour: row.send_hour ?? 8,
        sendMinute: row.send_minute ?? 0,
      });

      await supabaseAdmin
        .from("scheduled_reports")
        .update({
          last_sent_at: new Date().toISOString(),
          next_run_at: nextRunAt,
          last_error: failedCount > 0 ? "Fallo parcial al enviar" : null,
          updated_at: new Date().toISOString(),
        })
        .eq("id", row.id);

      processed.push({ id: row.id, sent: sentCount, failed: failedCount });
    } catch (err) {
      await supabaseAdmin
        .from("scheduled_reports")
        .update({
          last_error: err instanceof Error ? err.message : "Error ejecutando reporte",
          updated_at: new Date().toISOString(),
        })
        .eq("id", row.id);
    }
  }

  return Response.json({ ok: true, processed });
}

export const Route = createFileRoute("/api/public/cron/reportes-programados")({
  server: {
    handlers: {
      POST: ({ request }) => handle(request),
      GET: ({ request }) => handle(request),
    },
  },
});
