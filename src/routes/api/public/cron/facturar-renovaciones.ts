import { timingSafeEqual } from "node:crypto";
import { createFileRoute } from "@tanstack/react-router";
import {
  computeTargetMonth,
  getMexicoNowParts,
  getRenewalBillingConfig,
  runRenewalInvoicingBatch,
} from "@/lib/renewal-invoicing.server";

function safeSecretEqual(a: string, b: string): boolean {
  const bufA = Buffer.from(a, "utf8");
  const bufB = Buffer.from(b, "utf8");
  if (bufA.length !== bufB.length) return false;
  return timingSafeEqual(bufA, bufB);
}

async function handle(request: Request) {
  const secret = (process.env["CRON_RESUMEN_SECRET"] ?? process.env["CRON_SECRET"] ?? "").trim();
  const rawAuth = request.headers.get("authorization") ?? "";
  const provided = (
    request.headers.get("x-cron-secret") ?? rawAuth.replace(/^Bearer\s+/i, "")
  ).trim();

  if (!secret || !provided || !safeSecretEqual(provided, secret)) {
    return new Response("Unauthorized", { status: 401 });
  }

  try {
    const { config, migrationPending } = await getRenewalBillingConfig();
    if (migrationPending) {
      return Response.json({
        ok: true,
        skipped: true,
        reason: "Migración SQL renewal_auto_invoicing pendiente en Supabase.",
      });
    }
    if (!config.enabled) {
      return Response.json({
        ok: true,
        skipped: true,
        reason: "Automatización desactivada en CRM → Facturación y CSD → Renovaciones auto.",
      });
    }

    const url = new URL(request.url);
    const forceHour = url.searchParams.get("force") === "1";
    const nowMx = getMexicoNowParts();

    if (!forceHour && nowMx.hour !== config.send_hour) {
      return Response.json({
        ok: true,
        skipped: true,
        reason: `Fuera de hora programada (actual ${nowMx.hour}:00 MX, configurada ${config.send_hour}:00 MX).`,
      });
    }

    const requestedMonth = url.searchParams.get("month")?.trim();
    const targetMonth =
      requestedMonth && /^\d{4}-(0[1-9]|1[0-2])$/.test(requestedMonth)
        ? requestedMonth
        : computeTargetMonth(config.days_before_renewal);

    // Respeta auto_stamp_enabled: si está apagado, solo simula sin consumir timbres ni enviar correos.
    const dryRun = !config.auto_stamp_enabled;
    const summary = await runRenewalInvoicingBatch({
      targetMonth,
      dryRun,
      configOverride: config,
      triggerSource: "cron",
    });

    return Response.json({ ok: true, ...summary });
  } catch (err) {
    return Response.json(
      { ok: false, error: err instanceof Error ? err.message : "Error ejecutando cron" },
      { status: 500 },
    );
  }
}

export const Route = createFileRoute("/api/public/cron/facturar-renovaciones")({
  server: {
    handlers: {
      POST: ({ request }) => handle(request),
      GET: ({ request }) => handle(request),
    },
  },
});
