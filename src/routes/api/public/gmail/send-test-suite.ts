import { createFileRoute } from "@tanstack/react-router";
import { z } from "zod";
import { TEMPLATES } from "@/lib/email-templates/registry";
import { sendTemplateEmail } from "@/lib/email-templates/send-email";
import { verifyCrmSupabaseRequest, verifyGmailBearerToken } from "@/lib/gmail.server";
import { generateMultiPeriodUnitReport, isMissingTableError } from "@/lib/scheduled-emails.server";
import { wialonCall, type WialonHost } from "@/lib/wialon.server";

const bodySchema = z.object({
  recipientEmail: z.string().trim().email(),
  host: z.enum(["lite", "full"]).optional(),
  sid: z.string().optional(),
  includeAllTemplates: z.boolean().default(true),
  includeFirstUnitReport: z.boolean().default(true),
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
    return Response.json({ ok: false, error: "Correo destinatario inválido." }, { status: 400 });
  }

  const { recipientEmail, host, sid, includeAllTemplates, includeFirstUnitReport } = parsed.data;
  const fromEmail = verified.email
    ? `ORB-LITE <${verified.email}>`
    : "ORB-LITE <ventas@orb-lite.com>";
  const { supabaseAdmin } = await import("@/integrations/supabase/client.server");

  const results: Array<{
    key: string;
    label: string;
    sent: boolean;
    id?: string | undefined;
    reason?: string | undefined;
  }> = [];

  if (includeAllTemplates) {
    for (const [key, entry] of Object.entries(TEMPLATES)) {
      const res = await sendTemplateEmail(key, recipientEmail, {
        gmailAccessToken: token,
        from: fromEmail,
        forceRecipient: true,
        templateData: entry.previewData ?? {},
      });

      if (!res.sent && res.unauthorized) {
        return Response.json({ ok: false, error: res.reason }, { status: 401 });
      }

      results.push({
        key,
        label: entry.displayName ?? key,
        sent: res.sent,
        ...(res.sent ? { id: res.id } : { reason: res.reason }),
      });

      const { error: logErr } = await supabaseAdmin.from("email_dispatch_logs").insert({
        category: key === "reporte-programado" ? "reporte" : "renovacion",
        reference_id: `test-${key}`,
        provider: "gmail",
        sender_email: verified.email ?? null,
        recipients: [recipientEmail],
        subject:
          typeof entry.subject === "function"
            ? entry.subject(entry.previewData ?? {})
            : entry.subject,
        status: res.sent ? "sent" : "failed",
        provider_message_id: res.sent ? (res.id ?? null) : null,
        error_message: res.sent ? null : res.reason,
      });
      if (logErr && !isMissingTableError(logErr)) {
        console.warn("[gmail/send-test-suite] Error en bitácora:", logErr.message);
      }
    }
  }

  if (includeFirstUnitReport) {
    try {
      const candidateHosts: WialonHost[] = host ? [host as WialonHost] : ["full", "lite"];
      let resolvedHost: WialonHost = candidateHosts[0] ?? "full";
      let activeSid = sid?.trim() || "";

      if (!activeSid) {
        for (const candidateHost of candidateHosts) {
          const serverToken =
            (candidateHost === "full"
              ? process.env["WIALON_FULL_TOKEN"]
              : process.env["WIALON_LITE_TOKEN"]) ||
            process.env["WIALON_SERVICE_TOKEN"] ||
            "";
          if (!serverToken) continue;
          const loginRes = await wialonCall<{ eid?: string }>(candidateHost, "token/login", {
            token: serverToken,
            fl: 1,
          }).catch(() => null);
          if (loginRes?.eid) {
            activeSid = loginRes.eid;
            resolvedHost = candidateHost;
            break;
          }
        }
      }

      if (!activeSid) {
        results.push({
          key: "first-unit-report",
          label: "Reporte en vivo (1ra unidad)",
          sent: false,
          reason:
            "Conecta una sesión de Wialon desde la pestaña 'Correos y Reportes' del CRM para consultar la 1ra unidad.",
        });
      } else {
        const unitsRes = await wialonCall<{ items?: Array<{ id: number; nm?: string }> }>(
          resolvedHost,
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
        const firstUnit = unitsRes.items?.[0];
        if (!firstUnit) {
          results.push({
            key: "first-unit-report",
            label: "Reporte en vivo (1ra unidad)",
            sent: false,
            reason: "No se encontraron unidades en la sesión Wialon actual.",
          });
        } else {
          const bundle = await generateMultiPeriodUnitReport({
            host: resolvedHost,
            sid: activeSid,
            unitId: firstUnit.id,
            unitName: firstUnit.nm,
            periods: ["daily", "weekly", "monthly"],
            includeSensors: resolvedHost === "full",
            includeCsv: true,
            includePdf: true,
          });

          const res = await sendTemplateEmail("reporte-programado", recipientEmail, {
            gmailAccessToken: token,
            from: fromEmail,
            forceRecipient: true,
            attachments: bundle.attachments.length > 0 ? bundle.attachments : undefined,
            templateData: {
              unitName: bundle.unitName,
              platform: bundle.platform,
              periodLabel: "Día, Semana y Mes (3 PDFs + CSV)",
              frequencyLabel: "Prueba 1ra Unidad",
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
              hasCsvAttachment: true,
            },
          });

          if (!res.sent && res.unauthorized) {
            return Response.json({ ok: false, error: res.reason }, { status: 401 });
          }

          results.push({
            key: "first-unit-report",
            label: `Reporte en vivo (${bundle.unitName} · 3 PDFs + CSV)`,
            sent: res.sent,
            ...(res.sent ? { id: res.id } : { reason: res.reason }),
          });

          const { error: logErr } = await supabaseAdmin.from("email_dispatch_logs").insert({
            category: "reporte",
            reference_id: `test-first-unit-${firstUnit.id}`,
            provider: "gmail",
            sender_email: verified.email ?? null,
            recipients: [recipientEmail],
            subject: `Reporte Prueba 1ra Unidad — ${bundle.unitName} (Día, Semana y Mes)`,
            status: res.sent ? "sent" : "failed",
            provider_message_id: res.sent ? (res.id ?? null) : null,
            error_message: res.sent ? null : res.reason,
          });
          if (logErr && !isMissingTableError(logErr)) {
            console.warn("[gmail/send-test-suite] Error en bitácora:", logErr.message);
          }
        }
      }
    } catch (err) {
      results.push({
        key: "first-unit-report",
        label: "Reporte en vivo (1ra unidad)",
        sent: false,
        reason: err instanceof Error ? err.message : "Error consultando Wialon",
      });
    }
  }

  const sentCount = results.filter((r) => r.sent).length;
  return Response.json({
    ok: true,
    recipientEmail,
    sentCount,
    totalCount: results.length,
    results,
  });
}

export const Route = createFileRoute("/api/public/gmail/send-test-suite")({
  server: {
    handlers: {
      POST: ({ request }) => handle(request),
    },
  },
});
