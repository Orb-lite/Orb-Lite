import { createFileRoute } from "@tanstack/react-router";
import { isBillingPeriod, normalizeBillingPeriod, type BillingPeriod } from "@/lib/billing-period";
import { verifyCronSecret } from "@/lib/cron-auth.server";
import {
  computeTargetMonth,
  getMexicoNowParts,
  getRenewalBillingConfig,
  runRenewalInvoicingBatch,
} from "@/lib/renewal-invoicing.server";

async function handle(request: Request) {
  if (!verifyCronSecret(request)) {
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
    const forceDryRun = url.searchParams.get("dryRun") === "1";
    const nowMx = getMexicoNowParts();

    if (!forceHour && nowMx.hour !== config.send_hour) {
      return Response.json({
        ok: true,
        skipped: true,
        reason: `Fuera de hora programada (actual ${nowMx.hour}:00 MX, configurada ${config.send_hour}:00 MX).`,
      });
    }

    const requestedCycleRaw = (
      url.searchParams.get("cycle") ??
      url.searchParams.get("period") ??
      ""
    ).trim();
    let billingCycle: BillingPeriod = config.billing_cycle ?? "monthly";
    if (requestedCycleRaw) {
      const normalized = normalizeBillingPeriod(requestedCycleRaw, billingCycle);
      if (
        isBillingPeriod(normalized) &&
        /^(monthly|quarterly|semiannual|annual|mensual|trimestral|semestral|anual|mes|trimestre|semestre|ano|año|1m|3m|6m|12m)$/i.test(
          requestedCycleRaw,
        )
      ) {
        billingCycle = normalized;
      } else {
        return Response.json(
          {
            ok: false,
            error: "Parámetro cycle inválido. Usa: monthly, quarterly, semiannual o annual.",
          },
          { status: 400 },
        );
      }
    }

    const requestedMonth = url.searchParams.get("month")?.trim();
    const targetMonth =
      requestedMonth && /^\d{4}-(0[1-9]|1[0-2])$/.test(requestedMonth)
        ? requestedMonth
        : computeTargetMonth(config.days_before_renewal);

    // Respeta auto_stamp_enabled y ?dryRun=1: si cualquiera aplica, solo simula sin consumir timbres ni enviar correos.
    const dryRun = forceDryRun || !config.auto_stamp_enabled;
    const summary = await runRenewalInvoicingBatch({
      targetMonth,
      billingCycle,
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
