import { createServerFn } from "@tanstack/react-start";
import { z } from "zod";

const tokenField = z.string().min(20).max(4096).optional();
const monthSchema = z
  .string()
  .trim()
  .regex(/^\d{4}-(0[1-9]|1[0-2])$/, "Usa el formato YYYY-MM.")
  .optional();

const billingCycleSchema = z.enum(["monthly", "quarterly", "semiannual", "annual"]);

const scopeUnitSchema = z.object({
  id: z.number().int().positive().nullable().optional(),
  name: z.string().trim().min(1).max(200),
  imei: z.string().trim().max(40).nullable().optional(),
});

const scopeRuleSchema = z.object({
  id: z.string().trim().min(1).max(80),
  platform: z.enum(["ORB-LITE", "ORB-FULL"]),
  platform_account_id: z.string().trim().max(80).default(""),
  platform_account_name: z.string().trim().max(160).default(""),
  service_type: z.enum(["all", "platform", "sim", "both"]).default("all"),
  selected_units: z.array(scopeUnitSchema).max(500).default([]),
  units_count: z.number().int().min(0).max(5000).default(0),
  billing_cycle: billingCycleSchema.nullable().optional(),
  notes: z.string().trim().max(240).nullable().optional(),
});

export const renewalInvoicingGetOverview = createServerFn({ method: "POST" })
  .validator((data: unknown) =>
    z
      .object({
        accessToken: tokenField,
        targetMonth: monthSchema,
        billingCycle: billingCycleSchema.optional(),
      })
      .parse(data),
  )
  .handler(async ({ data }) => {
    const { requireStrictCrmUser } = await import("@/lib/crm-auth.server");
    await requireStrictCrmUser(data.accessToken);

    const {
      buildMonthlyRenewalGroups,
      computeTargetMonth,
      getRenewalBillingConfig,
      listRenewalInvoiceRuns,
    } = await import("@/lib/renewal-invoicing.server");

    const { config, migrationPending } = await getRenewalBillingConfig();
    const targetMonth = data.targetMonth ?? computeTargetMonth(config.days_before_renewal);
    const effectiveCycle = data.billingCycle ?? config.billing_cycle ?? "monthly";
    const { groups, bounds } = await buildMonthlyRenewalGroups(
      targetMonth,
      config,
      effectiveCycle,
    );
    const { runs } = await listRenewalInvoiceRuns();

    const envStatus = {
      factyConfigured: Boolean((process.env["FACTY_API_KEY"] || "").trim()),
      resendConfigured: Boolean((process.env["RESEND_API_KEY"] || "").trim()),
      cronSecretConfigured: Boolean(
        (process.env["CRON_RESUMEN_SECRET"] || process.env["CRON_SECRET"] || "").trim(),
      ),
    };

    return {
      config,
      targetMonth,
      billingCycle: effectiveCycle,
      periodKey: bounds.periodKey,
      periodLabel: bounds.label,
      periodStart: bounds.start,
      periodEnd: bounds.end,
      periodMonths: bounds.months,
      groups,
      recentRuns: runs.slice(0, 30),
      migrationPending,
      envStatus,
    };
  });

export const renewalInvoicingSaveConfig = createServerFn({ method: "POST" })
  .validator((data: unknown) =>
    z
      .object({
        accessToken: tokenField,
        enabled: z.boolean(),
        auto_stamp_enabled: z.boolean(),
        send_email_enabled: z.boolean(),
        copy_internal_email: z.boolean(),
        billing_cycle: billingCycleSchema.default("monthly"),
        days_before_renewal: z.number().int().min(0).max(28),
        send_hour: z.number().int().min(0).max(23),
        prices_include_iva: z.boolean(),
        default_forma_pago: z.string().trim().regex(/^\d{2}$/),
        default_metodo_pago: z.enum(["PUE", "PPD"]),
        default_uso_cfdi: z.string().trim().regex(/^[A-Z0-9]{3,4}$/),
        default_clave_prod_serv: z.string().trim().regex(/^\d{8}$/),
        default_clave_unidad: z.string().trim().min(2).max(6),
        scope_rules: z.array(scopeRuleSchema).max(100).default([]),
      })
      .parse(data),
  )
  .handler(async ({ data }) => {
    const { requireStrictCrmUser } = await import("@/lib/crm-auth.server");
    const user = await requireStrictCrmUser(data.accessToken);

    const { saveRenewalBillingConfig } = await import("@/lib/renewal-invoicing.server");
    const { accessToken: _unused, ...patch } = data;
    void _unused;
    const saved = await saveRenewalBillingConfig(
      {
        ...patch,
        default_clave_unidad: patch.default_clave_unidad.toUpperCase(),
        default_uso_cfdi: patch.default_uso_cfdi.toUpperCase(),
        scope_rules: patch.scope_rules.map((r) => ({
          id: r.id,
          platform: r.platform,
          platform_account_id: r.platform_account_id,
          platform_account_name: r.platform_account_name,
          service_type: r.service_type,
          selected_units: r.selected_units.map((u) => ({
            id: u.id ?? null,
            name: u.name,
            imei: u.imei ?? null,
          })),
          units_count:
            r.selected_units.length > 0 ? r.selected_units.length : Math.max(0, r.units_count),
          billing_cycle: r.billing_cycle ?? null,
          notes: r.notes ?? null,
        })),
      },
      user.email,
    );
    return saved;
  });

export const renewalListPlatformAccounts = createServerFn({ method: "POST" })
  .validator((data: unknown) =>
    z
      .object({
        accessToken: tokenField,
        platform: z.enum(["ORB-LITE", "ORB-FULL"]),
      })
      .parse(data),
  )
  .handler(async ({ data }) => {
    const { requireStrictCrmUser } = await import("@/lib/crm-auth.server");
    await requireStrictCrmUser(data.accessToken);

    const host: "lite" | "full" = data.platform === "ORB-FULL" ? "full" : "lite";
    const token =
      (host === "full" ? process.env["WIALON_FULL_TOKEN"] : process.env["WIALON_LITE_TOKEN"]) ||
      process.env["WIALON_SERVICE_TOKEN"] ||
      "";

    if (token) {
      try {
        const { wialonCall } = await import("@/lib/wialon.server");
        const { fetchWialonUsersWithAssignedUnits } = await import("@/lib/scheduled-emails.server");
        const loginRes = await wialonCall<{ eid?: string }>(host, "token/login", {
          token,
          fl: 1,
        });
        if (loginRes.eid) {
          const users = await fetchWialonUsersWithAssignedUnits({
            host,
            sid: loginRes.eid,
          });
          return {
            source: "wialon" as const,
            platform: data.platform,
            accounts: users.map((u) => ({
              accountId: String(u.wialonUserId),
              accountName: u.fullName || u.wialonUsername,
              username: u.wialonUsername,
              email: u.email,
              units: u.assignedUnits.map((unit) => ({
                id: unit.id,
                name: unit.name,
                imei: null as string | null,
              })),
            })),
          };
        }
      } catch {
        // Caer a Supabase si el token de Wialon no responde
      }
    }

    const { supabaseAdmin } = await import("@/integrations/supabase/client.server");
    const [usersRes, renRes] = await Promise.all([
      supabaseAdmin
        .from("platform_users")
        .select("wialon_user_id, wialon_username, full_name, email")
        .eq("host", host)
        .limit(200),
      supabaseAdmin
        .from("renovaciones")
        .select("customer_name, customer_email, unit_name, imei, platform, renewal_kind")
        .eq("platform", data.platform)
        .not("status", "in", "(baja,cancelada,pagada)")
        .limit(500),
    ]);

    const renRows = (renRes.data ?? []) as Array<{
      customer_name: string | null;
      customer_email: string | null;
      unit_name: string | null;
      imei: string | null;
      platform: string | null;
      renewal_kind: string | null;
    }>;
    const userRows = (usersRes.data ?? []) as Array<{
      wialon_user_id: number | null;
      wialon_username: string | null;
      full_name: string | null;
      email: string | null;
    }>;

    const fallbackUnits = renRows
      .filter((r) => r.unit_name || r.imei)
      .map((r) => ({
        id: null as number | null,
        name: String(r.unit_name || `IMEI ${r.imei}`),
        imei: r.imei ? String(r.imei) : null,
      }));

    const seenNames = new Set<string>();
    const uniqueUnits = fallbackUnits.filter((u) => {
      const k = `${u.name.toLowerCase()}|${u.imei ?? ""}`;
      if (seenNames.has(k)) return false;
      seenNames.add(k);
      return true;
    });

    const accounts = userRows.map((u) => {
      const uname = String(u.wialon_username || "");
      const fname = String(u.full_name || uname);
      const email = u.email ? String(u.email).toLowerCase() : null;
      const matchedUnits = renRows
        .filter((r) => {
          const rEmail = r.customer_email ? String(r.customer_email).toLowerCase() : "";
          const rName = String(r.customer_name || "").toLowerCase();
          return (
            (email && rEmail === email) ||
            (fname && rName.includes(fname.toLowerCase())) ||
            (uname && rName.includes(uname.toLowerCase()))
          );
        })
        .filter((r) => r.unit_name || r.imei)
        .map((r) => ({
          id: null as number | null,
          name: String(r.unit_name || `IMEI ${r.imei}`),
          imei: r.imei ? String(r.imei) : null,
        }));

      return {
        accountId: u.wialon_user_id ? String(u.wialon_user_id) : uname,
        accountName: fname || uname,
        username: uname,
        email: u.email ? String(u.email) : null,
        units: matchedUnits.length > 0 ? matchedUnits : uniqueUnits,
      };
    });

    return {
      source: "supabase" as const,
      platform: data.platform,
      accounts,
      allKnownUnits: uniqueUnits,
    };
  });

export const renewalInvoicingRunNow = createServerFn({ method: "POST" })
  .validator((data: unknown) =>
    z
      .object({
        accessToken: tokenField,
        targetMonth: z.string().trim().regex(/^\d{4}-(0[1-9]|1[0-2])$/),
        billingCycle: billingCycleSchema.optional(),
        dryRun: z.boolean().default(true),
        groupKeys: z.array(z.string().trim().min(3).max(160)).max(200).optional(),
      })
      .parse(data),
  )
  .handler(async ({ data }) => {
    const { requireStrictCrmUser } = await import("@/lib/crm-auth.server");
    await requireStrictCrmUser(data.accessToken);

    const { runRenewalInvoicingBatch } = await import("@/lib/renewal-invoicing.server");
    return runRenewalInvoicingBatch({
      targetMonth: data.targetMonth,
      ...(data.billingCycle ? { billingCycle: data.billingCycle } : {}),
      dryRun: data.dryRun,
      ...(data.groupKeys ? { groupKeys: data.groupKeys } : {}),
      triggerSource: "manual",
    });
  });

const backfillEntrySchema = z.object({
  orderId: z.string().trim().min(1).max(120),
  customerNumber: z.number().int().nullable(),
  customerName: z.string().trim().min(1).max(200),
  customerEmail: z.string().trim().max(160).nullable(),
  customerPhone: z.string().trim().max(60).nullable(),
  variantId: z.string().trim().min(1).max(80),
  variantName: z.string().trim().min(1).max(200),
  platform: z.enum(["ORB-LITE", "ORB-FULL"]),
  renewalKind: z.enum(["platform", "sim", "both"]),
  renewalPeriod: billingCycleSchema,
  unitName: z.string().trim().max(200).nullable(),
  imei: z.string().trim().max(40).nullable(),
  iccid: z.string().trim().max(40).nullable(),
  simPhone: z.string().trim().max(40).nullable(),
  amount: z.number().finite().positive().max(1_000_000),
  renewalDate: z.string().trim().regex(/^\d{4}-\d{2}-\d{2}$/),
  saleDate: z.string().trim().regex(/^\d{4}-\d{2}-\d{2}$/),
});

export const renewalPreviewBackfillFromSales = createServerFn({ method: "POST" })
  .validator((data: unknown) =>
    z
      .object({
        accessToken: tokenField,
        searchQuery: z.string().trim().max(120).optional(),
        onlyPaid: z.boolean().default(false),
        advanceToUpcoming: z.boolean().default(true),
      })
      .parse(data),
  )
  .handler(async ({ data }) => {
    const { requireStrictCrmUser } = await import("@/lib/crm-auth.server");
    await requireStrictCrmUser(data.accessToken);

    const { supabaseAdmin } = await import("@/integrations/supabase/client.server");
    const { deriveRenewalsFromOrders } = await import("@/lib/renewal-backfill");

    const [solRes, custRes, renRes] = await Promise.all([
      supabaseAdmin.from("solicitudes").select("*").order("created_at", { ascending: true }).limit(1000),
      supabaseAdmin.from("customers").select("*").limit(1000),
      supabaseAdmin.from("renovaciones").select("*").limit(2000),
    ]);

    if (solRes.error) throw new Error(solRes.error.message);
    if (renRes.error) throw new Error(renRes.error.message);

    const rawQuery = (data.searchQuery ?? "").trim();
    const searchTerms = rawQuery
      ? rawQuery
          .split(",")
          .map((t) => t.trim())
          .filter(Boolean)
      : [];

    const drafts = deriveRenewalsFromOrders({
      solicitudes: solRes.data ?? [],
      customers: custRes.data ?? [],
      existingRenovaciones: renRes.data ?? [],
      searchTerms,
      onlyPaid: data.onlyPaid,
      advanceToUpcoming: data.advanceToUpcoming,
    });

    return {
      drafts,
      scannedOrders: (solRes.data ?? []).length,
      pendingCount: drafts.filter((d) => !d.alreadyExists).length,
      existingCount: drafts.filter((d) => d.alreadyExists).length,
    };
  });

export const renewalApplyBackfillFromSales = createServerFn({ method: "POST" })
  .validator((data: unknown) =>
    z
      .object({
        accessToken: tokenField,
        entries: z.array(backfillEntrySchema).min(1).max(200),
      })
      .parse(data),
  )
  .handler(async ({ data }) => {
    const { requireStrictCrmUser } = await import("@/lib/crm-auth.server");
    await requireStrictCrmUser(data.accessToken);

    const { supabaseAdmin } = await import("@/integrations/supabase/client.server");
    const { normalizeText } = await import("@/lib/renewal-backfill");

    const { data: existingRows, error: fetchErr } = await supabaseAdmin
      .from("renovaciones")
      .select("last_order_id, variant_id, unit_name, imei, iccid")
      .limit(2000);
    if (fetchErr) throw new Error(fetchErr.message);

    const existingKeys = new Set<string>();
    const existingByImei = new Set<string>();
    const existingByIccid = new Set<string>();
    for (const r of existingRows ?? []) {
      const o = String(r.last_order_id ?? "").trim();
      const v = String(r.variant_id ?? "").trim();
      const u = normalizeText(r.unit_name);
      if (o && v) existingKeys.add(`${o}:${v}:${u}`);
      if (r.imei && v) existingByImei.add(`${String(r.imei).trim()}:${v}`);
      if (r.iccid && v) existingByIccid.add(`${String(r.iccid).trim()}:${v}`);
    }

    const toInsert: Array<Record<string, unknown>> = [];
    let skippedCount = 0;

    for (const e of data.entries) {
      const key = `${e.orderId}:${e.variantId}:${normalizeText(e.unitName)}`;
      const dup =
        existingKeys.has(key) ||
        (e.imei !== null && existingByImei.has(`${e.imei}:${e.variantId}`)) ||
        (e.iccid !== null && existingByIccid.has(`${e.iccid}:${e.variantId}`));
      if (dup) {
        skippedCount += 1;
        continue;
      }
      existingKeys.add(key);
      toInsert.push({
        customer_number: e.customerNumber,
        customer_name: e.customerName,
        customer_email: e.customerEmail,
        customer_phone: e.customerPhone,
        variant_id: e.variantId,
        variant_name: e.variantName,
        platform: e.platform,
        renewal_kind: e.renewalKind,
        renewal_period: e.renewalPeriod,
        unit_name: e.unitName,
        imei: e.imei,
        iccid: e.iccid,
        sim_phone: e.simPhone,
        amount: e.amount,
        renewal_date: e.renewalDate,
        last_paid_at: `${e.saleDate}T12:00:00.000Z`,
        status: "activa",
        last_order_id: e.orderId,
        notices: [],
      });
    }

    if (toInsert.length > 0) {
      const { error: insertErr } = await supabaseAdmin.from("renovaciones").insert(toInsert);
      if (insertErr) throw new Error(insertErr.message);
    }

    return {
      insertedCount: toInsert.length,
      skippedCount,
    };
  });

