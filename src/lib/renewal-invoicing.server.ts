import {
  getBillingCycleBounds,
  normalizeBillingPeriod,
  type BillingPeriod,
} from "@/lib/billing-period";
import { isMissingColumnError } from "@/lib/cron-auth.server";
import { sendTemplateEmail } from "@/lib/email-templates/send-email";
import {
  callFactyMcpTool,
  clearCachedFactyBalance,
  getCachedFactyClientId,
  getFactyConfig,
  isFactyRateLimitError,
  listFactyMcpTools,
  setCachedFactyClientId,
  validateSafeHttpsUrl,
} from "@/lib/facty.server";
import {
  formatRenewalServiceTypeLabel,
  matchRenewalAgainstScopeRules,
  normalizeRenewalServiceType,
  normalizeScopeRules,
  type RenewalScopeRule,
} from "@/lib/renewal-scope";
import { isMissingTableError } from "@/lib/scheduled-emails.server";

export const DEFAULT_TIMEZONE = "America/Mexico_City";

export interface RenewalLastRunSummary {
  source?: string | null;
  targetMonth?: string | null;
  billingCycle?: BillingPeriod | null;
  periodLabel?: string | null;
  stampedCount?: number;
  emailedCount?: number;
  skippedCount?: number;
  missingFiscalCount?: number;
  failedCount?: number;
  rateLimited?: boolean;
}

export interface RenewalInvoiceRunSummary {
  id: string;
  group_key: string;
  target_month: string;
  customer_number: number | null;
  customer_name: string;
  customer_email: string | null;
  rfc: string | null;
  renewal_ids: string[];
  units_count: number;
  subtotal: number;
  iva: number;
  total: number;
  status: string;
  facty_invoice_id: string | null;
  cfdi_uuid: string | null;
  pdf_url: string | null;
  xml_url: string | null;
  email_sent: boolean;
  error_message: string | null;
  created_at: string;
  updated_at: string;
}

export interface RenewalBillingConfig {
  id: string;
  enabled: boolean;
  auto_stamp_enabled: boolean;
  send_email_enabled: boolean;
  copy_internal_email: boolean;
  billing_cycle: BillingPeriod;
  days_before_renewal: number;
  send_hour: number;
  timezone: string;
  prices_include_iva: boolean;
  default_forma_pago: string;
  default_metodo_pago: "PUE" | "PPD";
  default_uso_cfdi: string;
  default_clave_prod_serv: string;
  default_clave_unidad: string;
  scope_rules: RenewalScopeRule[];
  last_run_at: string | null;
  last_run_summary: RenewalLastRunSummary | null;
  updated_at: string | null;
  updated_by: string | null;
}

export const DEFAULT_RENEWAL_BILLING_CONFIG: RenewalBillingConfig = {
  id: "default",
  enabled: false,
  auto_stamp_enabled: false,
  send_email_enabled: true,
  copy_internal_email: true,
  billing_cycle: "monthly",
  days_before_renewal: 5,
  send_hour: 9,
  timezone: DEFAULT_TIMEZONE,
  prices_include_iva: true,
  default_forma_pago: "03",
  default_metodo_pago: "PUE",
  default_uso_cfdi: "G03",
  default_clave_prod_serv: "83111603",
  default_clave_unidad: "E48",
  scope_rules: [],
  last_run_at: null,
  last_run_summary: null,
  updated_at: null,
  updated_by: null,
};

export interface GroupedRenewalItem {
  renewalId: string;
  label: string;
  description: string;
  platform: string;
  serviceType: string;
  serviceTypeLabel: string;
  platformAccountId: string | null;
  platformAccountName: string | null;
  unitName: string | null;
  imei: string | null;
  period: string;
  renewalDate: string;
  rawAmount: number;
  unitPriceNet: number;
  ivaAmount: number;
  lineTotal: number;
}

export interface MonthlyRenewalGroup {
  groupKey: string;
  targetMonth: string; // periodKey (ej. 2027-01, 2027-Q1, 2027-S1, 2027)
  billingCycle: BillingPeriod;
  periodLabel: string;
  periodMonths: number;
  customerNumber: number | null;
  customerName: string;
  customerEmail: string | null;
  rfc: string | null;
  legalName: string | null;
  fiscalZip: string | null;
  regimenFiscal: string | null;
  usoCfdi: string;
  unitsCount: number;
  renewalIds: string[];
  items: GroupedRenewalItem[];
  subtotal: number;
  iva: number;
  total: number;
  missingFields: string[];
  readyToStamp: boolean;
  readyToEmail: boolean;
  isSupplemental?: boolean;
  existingRun: {
    id: string;
    status: string;
    facty_invoice_id: string | null;
    cfdi_uuid: string | null;
    pdf_url: string | null;
    xml_url: string | null;
    email_sent: boolean;
    error_message: string | null;
    updated_at: string;
  } | null;
}

function round2(n: number): number {
  return Math.round((n + Number.EPSILON) * 100) / 100;
}

function extractDigits(raw: unknown, len: number): string {
  const s = String(raw ?? "").trim();
  const re = new RegExp(`\\b(\\d{${len}})\\b`);
  const m = s.match(re);
  return m?.[1] ?? "";
}

function extractUsoCfdi(raw: unknown): string {
  const s = String(raw ?? "").trim().toUpperCase();
  const m = s.match(/\b([A-Z][0-9]{2,3}|CP01|CN01)\b/);
  return m?.[1] ?? "";
}

function cleanRfc(raw: unknown): string {
  return String(raw ?? "")
    .trim()
    .toUpperCase()
    .replace(/[^A-ZÑ&0-9]/g, "");
}

function isValidRfc(rfc: string): boolean {
  return /^([A-ZÑ&]{3,4}\d{6}[A-Z0-9]{3})$/.test(rfc);
}

function isValidEmail(email: string | null | undefined): email is string {
  if (!email) return false;
  return /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email.trim());
}

export function getMexicoNowParts(now: Date = new Date()): {
  dateStr: string;
  year: number;
  month: number;
  day: number;
  hour: number;
} {
  const fmt = new Intl.DateTimeFormat("en-CA", {
    timeZone: DEFAULT_TIMEZONE,
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
    hour: "2-digit",
    hour12: false,
  });
  const parts = fmt.formatToParts(now);
  const get = (t: string) => parts.find((p) => p.type === t)?.value ?? "00";
  const year = Number(get("year"));
  const month = Number(get("month"));
  const day = Number(get("day"));
  const rawHour = Number(get("hour"));
  const hour = rawHour === 24 ? 0 : rawHour;
  return {
    dateStr: `${year}-${String(month).padStart(2, "0")}-${String(day).padStart(2, "0")}`,
    year,
    month,
    day,
    hour,
  };
}

export function computeTargetMonth(daysAhead: number, now: Date = new Date()): string {
  const p = getMexicoNowParts(now);
  const base = new Date(Date.UTC(p.year, p.month - 1, p.day));
  base.setUTCDate(base.getUTCDate() + Math.max(0, Math.min(28, Math.floor(daysAhead))));
  const y = base.getUTCFullYear();
  const m = String(base.getUTCMonth() + 1).padStart(2, "0");
  return `${y}-${m}`;
}

export function getMonthDateBounds(
  targetMonth: string,
  billingCycle: BillingPeriod = "monthly",
): { start: string; end: string; periodKey: string; label: string; months: number } {
  const b = getBillingCycleBounds(targetMonth, billingCycle);
  return {
    start: b.start,
    end: b.end,
    periodKey: b.periodKey,
    label: b.label,
    months: b.months,
  };
}

export async function getRenewalBillingConfig(): Promise<{
  config: RenewalBillingConfig;
  migrationPending: boolean;
}> {
  const { supabaseAdmin } = await import("@/integrations/supabase/client.server");
  const { data, error } = await supabaseAdmin
    .from("renewal_billing_config")
    .select("*")
    .eq("id", "default")
    .maybeSingle();

  if (isMissingTableError(error)) {
    return { config: { ...DEFAULT_RENEWAL_BILLING_CONFIG }, migrationPending: true };
  }
  if (error) {
    throw new Error(error.message);
  }
  if (!data) {
    return { config: { ...DEFAULT_RENEWAL_BILLING_CONFIG }, migrationPending: false };
  }
  return {
    config: {
      ...DEFAULT_RENEWAL_BILLING_CONFIG,
      ...data,
      billing_cycle: normalizeBillingPeriod(data.billing_cycle, "monthly"),
      default_metodo_pago: data.default_metodo_pago === "PPD" ? "PPD" : "PUE",
      scope_rules: normalizeScopeRules((data as Record<string, unknown>)["scope_rules"]),
    } as RenewalBillingConfig,
    migrationPending: false,
  };
}

export async function saveRenewalBillingConfig(
  patch: Partial<
    Pick<
      RenewalBillingConfig,
      | "enabled"
      | "auto_stamp_enabled"
      | "send_email_enabled"
      | "copy_internal_email"
      | "billing_cycle"
      | "days_before_renewal"
      | "send_hour"
      | "prices_include_iva"
      | "default_forma_pago"
      | "default_metodo_pago"
      | "default_uso_cfdi"
      | "default_clave_prod_serv"
      | "default_clave_unidad"
      | "scope_rules"
    >
  >,
  updatedBy: string,
): Promise<{ config: RenewalBillingConfig; warning?: string | undefined }> {
  const { supabaseAdmin } = await import("@/integrations/supabase/client.server");
  const normalizedScope =
    "scope_rules" in patch ? normalizeScopeRules(patch.scope_rules) : undefined;
  const payload: Record<string, unknown> = {
    id: "default",
    ...patch,
    ...(normalizedScope !== undefined ? { scope_rules: normalizedScope } : {}),
    updated_at: new Date().toISOString(),
    updated_by: updatedBy,
  };
  const requestedCycle =
    "billing_cycle" in payload
      ? normalizeBillingPeriod(payload["billing_cycle"], "monthly")
      : undefined;

  let { data, error } = await supabaseAdmin
    .from("renewal_billing_config")
    .upsert(payload, { onConflict: "id" })
    .select("*")
    .single();

  const missingCols: string[] = [];
  // Reintentar sin columnas nuevas si aún no se aplican las migraciones opcionales en Supabase.
  if (error && isMissingColumnError(error)) {
    const errMsg = String(error.message || "").toLowerCase();
    const retryPayload = { ...payload };
    if ("scope_rules" in retryPayload && (errMsg.includes("scope_rules") || !errMsg.includes("billing_cycle"))) {
      delete retryPayload["scope_rules"];
      missingCols.push("scope_rules");
    }
    if ("billing_cycle" in retryPayload && errMsg.includes("billing_cycle")) {
      delete retryPayload["billing_cycle"];
      missingCols.push("billing_cycle");
    }
    let retry = await supabaseAdmin
      .from("renewal_billing_config")
      .upsert(retryPayload, { onConflict: "id" })
      .select("*")
      .single();

    if (retry.error && isMissingColumnError(retry.error) && "billing_cycle" in retryPayload) {
      delete retryPayload["billing_cycle"];
      missingCols.push("billing_cycle");
      retry = await supabaseAdmin
        .from("renewal_billing_config")
        .upsert(retryPayload, { onConflict: "id" })
        .select("*")
        .single();
    }

    if (retry.error && isMissingColumnError(retry.error) && "scope_rules" in retryPayload) {
      delete retryPayload["scope_rules"];
      missingCols.push("scope_rules");
      retry = await supabaseAdmin
        .from("renewal_billing_config")
        .upsert(retryPayload, { onConflict: "id" })
        .select("*")
        .single();
    }

    data = retry.data;
    error = retry.error;
  }

  if (isMissingTableError(error)) {
    throw new Error(
      "Aplica primero la migración SQL 20261222010000_renewal_auto_invoicing.sql en Supabase para guardar la programación.",
    );
  }
  if (error) {
    throw new Error(error.message);
  }

  const warningParts: string[] = [];
  if (missingCols.includes("billing_cycle")) {
    warningParts.push("20261223000000_cron_billing_periods.sql");
  }
  if (missingCols.includes("scope_rules")) {
    warningParts.push("20261223010000_renewal_scope_rules.sql");
  }

  const savedConfig = {
    ...DEFAULT_RENEWAL_BILLING_CONFIG,
    ...data,
    billing_cycle:
      missingCols.includes("billing_cycle") && requestedCycle
        ? requestedCycle
        : normalizeBillingPeriod(data.billing_cycle, "monthly"),
    default_metodo_pago: data.default_metodo_pago === "PPD" ? "PPD" : "PUE",
    scope_rules:
      missingCols.includes("scope_rules") && normalizedScope !== undefined
        ? normalizedScope
        : normalizeScopeRules((data as Record<string, unknown>)["scope_rules"]),
  } as RenewalBillingConfig;

  return {
    config: savedConfig,
    ...(warningParts.length > 0
      ? {
          warning: `Configuración guardada parcialmente. Aplica ${warningParts.join(" y ")} en Supabase para persistir los campos nuevos.`,
        }
      : {}),
  };
}

export async function listRenewalInvoiceRuns(targetMonth?: string): Promise<{
  runs: RenewalInvoiceRunSummary[];
  migrationPending: boolean;
}> {
  const { supabaseAdmin } = await import("@/integrations/supabase/client.server");
  let query = supabaseAdmin
    .from("renewal_invoice_runs")
    .select(
      "id, group_key, target_month, customer_number, customer_name, customer_email, rfc, renewal_ids, units_count, subtotal, iva, total, status, facty_invoice_id, cfdi_uuid, pdf_url, xml_url, email_sent, error_message, created_at, updated_at",
    )
    .order("created_at", { ascending: false })
    .limit(100);

  if (targetMonth) {
    query = query.eq("target_month", targetMonth);
  }
  const { data, error } = await query;
  if (isMissingTableError(error)) {
    return { runs: [], migrationPending: true };
  }
  if (error) {
    throw new Error(error.message);
  }
  const runs: RenewalInvoiceRunSummary[] = (data ?? []).map((r: Record<string, any>) => ({
    id: String(r["id"] ?? ""),
    group_key: String(r["group_key"] ?? ""),
    target_month: String(r["target_month"] ?? ""),
    customer_number:
      r["customer_number"] !== null && r["customer_number"] !== undefined
        ? Number(r["customer_number"])
        : null,
    customer_name: String(r["customer_name"] ?? ""),
    customer_email: r["customer_email"] ? String(r["customer_email"]) : null,
    rfc: r["rfc"] ? String(r["rfc"]) : null,
    renewal_ids: Array.isArray(r["renewal_ids"])
      ? (r["renewal_ids"] as unknown[]).map((id) => String(id))
      : [],
    units_count: Number(r["units_count"] ?? 0),
    subtotal: Number(r["subtotal"] ?? 0),
    iva: Number(r["iva"] ?? 0),
    total: Number(r["total"] ?? 0),
    status: String(r["status"] ?? ""),
    facty_invoice_id: r["facty_invoice_id"] ? String(r["facty_invoice_id"]) : null,
    cfdi_uuid: r["cfdi_uuid"] ? String(r["cfdi_uuid"]) : null,
    pdf_url: r["pdf_url"] ? String(r["pdf_url"]) : null,
    xml_url: r["xml_url"] ? String(r["xml_url"]) : null,
    email_sent: Boolean(r["email_sent"]),
    error_message: r["error_message"] ? String(r["error_message"]) : null,
    created_at: String(r["created_at"] ?? ""),
    updated_at: String(r["updated_at"] ?? r["created_at"] ?? ""),
  }));
  return { runs, migrationPending: false };
}

export async function buildMonthlyRenewalGroups(
  targetMonth: string,
  config: RenewalBillingConfig,
  billingCycleOverride?: BillingPeriod,
): Promise<{
  groups: MonthlyRenewalGroup[];
  migrationPending: boolean;
  bounds: ReturnType<typeof getBillingCycleBounds>;
}> {
  const { supabaseAdmin } = await import("@/integrations/supabase/client.server");
  const effectiveCycle: BillingPeriod = billingCycleOverride ?? config.billing_cycle ?? "monthly";
  const bounds = getBillingCycleBounds(targetMonth, effectiveCycle);

  const [renRes, custRes, runsRes] = await Promise.all([
    supabaseAdmin
      .from("renovaciones")
      .select("*")
      .gte("renewal_date", bounds.start)
      .lte("renewal_date", bounds.end)
      .or("status.is.null,status.not.in.(baja,cancelada,pagada)")
      .order("renewal_date", { ascending: true }),
    supabaseAdmin
      .from("customers")
      .select("customer_number, full_name, email, phone, billing"),
    listRenewalInvoiceRuns(bounds.periodKey),
  ]);

  if (renRes.error) throw new Error(renRes.error.message);
  if (custRes.error && !isMissingTableError(custRes.error)) {
    throw new Error(custRes.error.message);
  }

  const custByNumber = new Map<number, any>();
  const custByEmail = new Map<string, any>();
  for (const c of custRes.data ?? []) {
    if (c.customer_number !== null && c.customer_number !== undefined) {
      custByNumber.set(Number(c.customer_number), c);
    }
    if (typeof c.email === "string" && c.email.trim()) {
      custByEmail.set(c.email.trim().toLowerCase(), c);
    }
  }

  const runByKey = new Map<string, RenewalInvoiceRunSummary>();
  for (const r of runsRes.runs) {
    if (r.group_key) runByKey.set(r.group_key, r);
  }

  const activeScopeRules = normalizeScopeRules(config.scope_rules);
  const ruleMatchCounts = new Map<string, number>();

  const grouped = new Map<
    string,
    {
      rows: Array<{ row: any; matchedRule: RenewalScopeRule | null }>;
      customer: any | null;
      customerNumber: number | null;
    }
  >();

  const stampedRunsByBaseKey = new Map<string, RenewalInvoiceRunSummary[]>();
  const stampedRunKeyByRenewalId = new Map<string, string>();
  const stampedRenewalIdsByBaseKey = new Map<string, Set<string>>();
  for (const r of runsRes.runs) {
    if (!r.group_key || !r.facty_invoice_id) continue;
    const baseKey = r.group_key.includes(":extra:")
      ? r.group_key.split(":extra:")[0]!
      : r.group_key;
    const list = stampedRunsByBaseKey.get(baseKey) ?? [];
    list.push(r);
    stampedRunsByBaseKey.set(baseKey, list);
    const idSet = stampedRenewalIdsByBaseKey.get(baseKey) ?? new Set<string>();
    for (const rid of r.renewal_ids) {
      const s = String(rid);
      idSet.add(s);
      if (!stampedRunKeyByRenewalId.has(s)) {
        stampedRunKeyByRenewalId.set(s, r.group_key);
      }
    }
    stampedRenewalIdsByBaseKey.set(baseKey, idSet);
  }

  for (const row of renRes.data ?? []) {
    const rawCustNum =
      row.customer_number !== null && row.customer_number !== undefined
        ? Number(row.customer_number)
        : null;
    const rowEmail = typeof row.customer_email === "string" ? row.customer_email.trim().toLowerCase() : "";
    let customer =
      (rawCustNum !== null ? custByNumber.get(rawCustNum) : undefined) ??
      (rowEmail ? custByEmail.get(rowEmail) : undefined) ??
      null;

    const initialBilling =
      customer?.billing && typeof customer.billing === "object"
        ? (customer.billing as Record<string, any>)
        : {};
    const initialRfc = cleanRfc(initialBilling["rfc"]);

    const scopeCheck = matchRenewalAgainstScopeRules(
      {
        ...row,
        customer_number: rawCustNum,
        billing_rfc: initialRfc || null,
      },
      activeScopeRules,
      ruleMatchCounts,
    );
    if (!scopeCheck.matched) {
      continue;
    }

    // Si la renovación no tenía customer_number pero coincidió con una regla
    // ligada a un perfil de facturación en Supabase, usar ese perfil para CFDI 4.0.
    const custNum = rawCustNum ?? scopeCheck.matchedRule?.customer_number ?? null;
    if (!customer && scopeCheck.matchedRule?.customer_number) {
      customer = custByNumber.get(scopeCheck.matchedRule.customer_number) ?? null;
    }

    const billing =
      customer?.billing && typeof customer.billing === "object"
        ? (customer.billing as Record<string, any>)
        : {};
    const rfc = cleanRfc(billing["rfc"]);
    const resolvedName = String(
      row.customer_name || billing["legalName"] || customer?.full_name || "Cliente sin nombre",
    ).trim();

    let keyPart: string;
    if (custNum !== null && Number.isFinite(custNum)) {
      keyPart = `c:${custNum}`;
    } else if (rfc) {
      keyPart = `r:${rfc}`;
    } else if (rowEmail) {
      keyPart = `e:${rowEmail}`;
    } else {
      keyPart = `n:${resolvedName.toLowerCase().replace(/[^a-z0-9]+/g, "_").slice(0, 40)}`;
    }

    const baseGroupKey = `${bounds.periodKey}:${keyPart}`;
    const stampedIds = stampedRenewalIdsByBaseKey.get(baseGroupKey);
    const hasPriorStampedRun = (stampedRunsByBaseKey.get(baseGroupKey)?.length ?? 0) > 0;
    const rowId = String(row.id ?? "");

    // Si este periodo ya tenía factura(s) timbrada(s):
    // - Los equipos ya facturados permanecen en su run original (sin duplicar cobro).
    // - Los equipos NUEVOS agregados después se agrupan en un complemento (:extra:...)
    //   para facturarse automáticamente en este mismo periodo.
    let groupKey = baseGroupKey;
    const existingStampedKey = stampedRunKeyByRenewalId.get(rowId);
    if (existingStampedKey) {
      groupKey = existingStampedKey;
    } else if (hasPriorStampedRun && stampedIds && stampedIds.size > 0) {
      const existingUnstampedExtra = Array.from(grouped.keys()).find(
        (k) => k.startsWith(`${baseGroupKey}:extra:`) && !runByKey.get(k)?.facty_invoice_id,
      );
      groupKey =
        existingUnstampedExtra ?? `${baseGroupKey}:extra:${rowId.replace(/-/g, "").slice(0, 8)}`;
    }

    const existing = grouped.get(groupKey);
    if (existing) {
      existing.rows.push({ row, matchedRule: scopeCheck.matchedRule });
      if (!existing.customer && customer) existing.customer = customer;
    } else {
      grouped.set(groupKey, {
        rows: [{ row, matchedRule: scopeCheck.matchedRule }],
        customer,
        customerNumber: custNum,
      });
    }
  }

  const groups: MonthlyRenewalGroup[] = [];

  for (const [groupKey, entry] of grouped.entries()) {
    const first = entry.rows[0]!.row;
    const billing =
      entry.customer?.billing && typeof entry.customer.billing === "object"
        ? (entry.customer.billing as Record<string, any>)
        : {};

    const rfc = cleanRfc(billing["rfc"]) || null;
    const legalName =
      String(billing["legalName"] || entry.customer?.full_name || first.customer_name || "")
        .trim()
        .toUpperCase() || null;
    const fiscalZip = extractDigits(billing["fiscalZip"], 5) || null;
    const regimenFiscal = extractDigits(billing["taxRegime"], 3) || null;
    const usoCfdi = extractUsoCfdi(billing["cfdiUse"]) || config.default_uso_cfdi;
    const customerEmail =
      String(billing["email"] || first.customer_email || entry.customer?.email || "").trim() || null;

    const items: GroupedRenewalItem[] = entry.rows.map(({ row: r, matchedRule }) => {
      const rawAmount = Math.max(0, Number(r.amount ?? 0));
      const unitPriceNet = config.prices_include_iva ? round2(rawAmount / 1.16) : round2(rawAmount);
      const ivaAmount = config.prices_include_iva
        ? round2(rawAmount - unitPriceNet)
        : round2(unitPriceNet * 0.16);
      const lineTotal = round2(unitPriceNet + ivaAmount);
      const serviceType = normalizeRenewalServiceType(r.renewal_kind);
      const serviceTypeLabel = formatRenewalServiceTypeLabel(serviceType);

      const label = String(r.variant_name || "Renovación de servicio GPS").trim();
      const accountTag = matchedRule?.platform_account_id
        ? `Cuenta ID: ${matchedRule.platform_account_id}`
        : "";
      const unitTag = [
        accountTag,
        r.unit_name ? `Unidad: ${r.unit_name}` : "",
        r.imei ? `IMEI: ${r.imei}` : "",
      ]
        .filter(Boolean)
        .join(" · ");
      const description = unitTag
        ? `${label} (${unitTag}) — ${bounds.periodKey}`
        : `${label} — ${bounds.label}`;

      return {
        renewalId: String(r.id),
        label,
        description: description.slice(0, 240),
        platform: String(r.platform || "ORB-LITE"),
        serviceType,
        serviceTypeLabel,
        platformAccountId: matchedRule?.platform_account_id || null,
        platformAccountName: matchedRule?.platform_account_name || null,
        unitName: r.unit_name ? String(r.unit_name) : null,
        imei: r.imei ? String(r.imei) : null,
        period: normalizeBillingPeriod(r.renewal_period, "annual"),
        renewalDate: String(r.renewal_date || "").slice(0, 10),
        rawAmount: round2(rawAmount),
        unitPriceNet,
        ivaAmount,
        lineTotal,
      };
    });

    const subtotal = round2(items.reduce((s, it) => s + it.unitPriceNet, 0));
    const iva = round2(items.reduce((s, it) => s + it.ivaAmount, 0));
    const total = round2(subtotal + iva);

    const missingFields: string[] = [];
    if (!rfc || !isValidRfc(rfc)) missingFields.push("RFC válido");
    if (!legalName || legalName.length < 2) missingFields.push("Razón social");
    if (!fiscalZip) missingFields.push("C.P. fiscal (5 dígitos)");
    if (!regimenFiscal) missingFields.push("Régimen fiscal (3 dígitos)");
    if (!isValidEmail(customerEmail)) missingFields.push("Correo electrónico");
    if (total <= 0) missingFields.push("Importe mayor a $0");

    const run = runByKey.get(groupKey);
    groups.push({
      groupKey,
      targetMonth: bounds.periodKey,
      billingCycle: bounds.cycle,
      periodLabel: bounds.label,
      periodMonths: bounds.months,
      customerNumber: entry.customerNumber,
      customerName: String(
        first.customer_name || entry.customer?.full_name || legalName || "Cliente",
      ).trim(),
      customerEmail,
      rfc,
      legalName,
      fiscalZip,
      regimenFiscal,
      usoCfdi,
      unitsCount: items.length,
      renewalIds: items.map((i) => i.renewalId),
      items,
      subtotal,
      iva,
      total,
      missingFields,
      readyToStamp: missingFields.filter((m) => m !== "Correo electrónico").length === 0,
      readyToEmail: isValidEmail(customerEmail),
      isSupplemental: groupKey.includes(":extra:"),
      existingRun: run
        ? {
            id: String(run.id),
            status: String(run.status),
            facty_invoice_id: run.facty_invoice_id ? String(run.facty_invoice_id) : null,
            cfdi_uuid: run.cfdi_uuid ? String(run.cfdi_uuid) : null,
            pdf_url: run.pdf_url ? String(run.pdf_url) : null,
            xml_url: run.xml_url ? String(run.xml_url) : null,
            email_sent: Boolean(run.email_sent),
            error_message: run.error_message ? String(run.error_message) : null,
            updated_at: String(run.updated_at || run.created_at),
          }
        : null,
    });
  }

  groups.sort((a, b) => b.total - a.total || a.customerName.localeCompare(b.customerName));
  return { groups, migrationPending: runsRes.migrationPending, bounds };
}

function pickId(obj: any): string {
  if (!obj || typeof obj !== "object") return "";
  return String(
    obj["id"] ??
      obj["invoiceId"] ??
      obj["clientId"] ??
      obj["invoice"]?.["id"] ??
      obj["client"]?.["id"] ??
      obj["data"]?.["id"] ??
      "",
  ).trim();
}

function pickUuid(obj: any): string {
  if (!obj || typeof obj !== "object") return "";
  return String(
    obj["uuid"] ??
      obj["folioFiscal"] ??
      obj["invoice"]?.["uuid"] ??
      obj["data"]?.["uuid"] ??
      "",
  )
    .trim()
    .toUpperCase();
}

async function sleep(ms: number): Promise<void> {
  await new Promise((resolve) => setTimeout(resolve, ms));
}

export interface RunBatchResult {
  targetMonth: string; // periodKey (ej. 2027-01, 2027-Q1, 2027-S1, 2027)
  billingCycle: BillingPeriod;
  periodLabel: string;
  periodMonths: number;
  dryRun: boolean;
  totalGroups: number;
  stampedCount: number;
  emailedCount: number;
  skippedCount: number;
  missingFiscalCount: number;
  failedCount: number;
  rateLimited: boolean;
  details: Array<{
    groupKey: string;
    customerName: string;
    unitsCount: number;
    total: number;
    status: string;
    message: string;
    cfdiUuid?: string | null | undefined;
  }>;
}

async function upsertInvoiceRunSafe(
  supabaseAdmin: any,
  row: Record<string, unknown>,
  billingCycle: BillingPeriod,
  periodMonths: number,
) {
  const withCycle = {
    ...row,
    billing_cycle: billingCycle,
    period_months: periodMonths,
  };
  const first = await supabaseAdmin
    .from("renewal_invoice_runs")
    .upsert(withCycle, { onConflict: "group_key" });
  if (first.error && isMissingColumnError(first.error)) {
    await supabaseAdmin
      .from("renewal_invoice_runs")
      .upsert(row, { onConflict: "group_key" });
  }
}

export async function runRenewalInvoicingBatch(options: {
  targetMonth: string;
  billingCycle?: BillingPeriod | undefined;
  dryRun: boolean;
  groupKeys?: string[] | undefined;
  configOverride?: RenewalBillingConfig | undefined;
  triggerSource: "cron" | "manual";
}): Promise<RunBatchResult> {
  const { config, migrationPending } = options.configOverride
    ? { config: options.configOverride, migrationPending: false }
    : await getRenewalBillingConfig();

  const effectiveCycle: BillingPeriod = options.billingCycle ?? config.billing_cycle ?? "monthly";
  const { groups, bounds } = await buildMonthlyRenewalGroups(
    options.targetMonth,
    config,
    effectiveCycle,
  );
  const selected =
    options.groupKeys && options.groupKeys.length > 0
      ? groups.filter((g) => options.groupKeys!.includes(g.groupKey))
      : groups;

  const result: RunBatchResult = {
    targetMonth: bounds.periodKey,
    billingCycle: bounds.cycle,
    periodLabel: bounds.label,
    periodMonths: bounds.months,
    dryRun: options.dryRun,
    totalGroups: selected.length,
    stampedCount: 0,
    emailedCount: 0,
    skippedCount: 0,
    missingFiscalCount: 0,
    failedCount: 0,
    rateLimited: false,
    details: [],
  };

  if (options.dryRun) {
    for (const g of selected) {
      if (g.existingRun?.status === "timbrado_y_enviado") {
        result.skippedCount += 1;
        result.details.push({
          groupKey: g.groupKey,
          customerName: g.customerName,
          unitsCount: g.unitsCount,
          total: g.total,
          status: "ya_procesado",
          message: "Ya fue timbrado y enviado anteriormente.",
          cfdiUuid: g.existingRun.cfdi_uuid,
        });
      } else if (!g.readyToStamp) {
        result.missingFiscalCount += 1;
        result.details.push({
          groupKey: g.groupKey,
          customerName: g.customerName,
          unitsCount: g.unitsCount,
          total: g.total,
          status: "pendiente_datos_fiscales",
          message: `Faltan: ${g.missingFields.join(", ")}`,
        });
      } else {
        result.details.push({
          groupKey: g.groupKey,
          customerName: g.customerName,
          unitsCount: g.unitsCount,
          total: g.total,
          status: "listo_simulacion",
          message: `Simulación OK: ${g.unitsCount} equipo(s) consolidado(s) en 1 factura por $${g.total.toFixed(2)} MXN.`,
        });
      }
    }
    return result;
  }

  if (migrationPending) {
    throw new Error(
      "Aplica primero la migración SQL 20261222010000_renewal_auto_invoicing.sql en Supabase para evitar facturas duplicadas.",
    );
  }

  const factyCfg = getFactyConfig();
  if (!factyCfg.configured) {
    throw new Error("Configura FACTY_API_KEY en Settings → Secrets para timbrar renovaciones.");
  }

  const { supabaseAdmin } = await import("@/integrations/supabase/client.server");
  const tools = await listFactyMcpTools();
  const createClientDef = tools.find((t) => t.name === "create_client");
  const clientProps = createClientDef?.inputSchema?.properties ?? {};
  const createInvDef = tools.find((t) => t.name === "create_invoice");
  const invProps = createInvDef?.inputSchema?.properties ?? {};

  for (let idx = 0; idx < selected.length; idx++) {
    const g = selected[idx]!;
    if (result.rateLimited) {
      result.skippedCount += 1;
      result.details.push({
        groupKey: g.groupKey,
        customerName: g.customerName,
        unitsCount: g.unitsCount,
        total: g.total,
        status: "pausado_rate_limit",
        message: "Pausado temporalmente por límite de solicitudes en Facty.",
      });
      continue;
    }

    // Ya completado al 100%
    if (
      g.existingRun &&
      g.existingRun.facty_invoice_id &&
      (g.existingRun.email_sent || !config.send_email_enabled)
    ) {
      result.skippedCount += 1;
      result.details.push({
        groupKey: g.groupKey,
        customerName: g.customerName,
        unitsCount: g.unitsCount,
        total: g.total,
        status: "ya_procesado",
        message: "Ya fue procesado anteriormente (sin duplicados).",
        cfdiUuid: g.existingRun.cfdi_uuid,
      });
      continue;
    }

    if (!g.readyToStamp) {
      result.missingFiscalCount += 1;
      await upsertInvoiceRunSafe(
        supabaseAdmin,
        {
          group_key: g.groupKey,
          target_month: g.targetMonth,
          customer_number: g.customerNumber,
          customer_name: g.customerName,
          customer_email: g.customerEmail,
          rfc: g.rfc,
          renewal_ids: g.renewalIds,
          units_count: g.unitsCount,
          items: g.items,
          subtotal: g.subtotal,
          iva: g.iva,
          total: g.total,
          status: "pendiente_datos_fiscales",
          error_message: `Faltan: ${g.missingFields.join(", ")}`,
          updated_at: new Date().toISOString(),
        },
        g.billingCycle,
        g.periodMonths,
      );
      result.details.push({
        groupKey: g.groupKey,
        customerName: g.customerName,
        unitsCount: g.unitsCount,
        total: g.total,
        status: "pendiente_datos_fiscales",
        message: `Faltan: ${g.missingFields.join(", ")}`,
      });
      continue;
    }

    let factyInvoiceId = g.existingRun?.facty_invoice_id ?? null;
    let cfdiUuid = g.existingRun?.cfdi_uuid ?? null;
    let pdfUrl = g.existingRun?.pdf_url ?? null;
    let xmlUrl = g.existingRun?.xml_url ?? null;

    // Paso 1: Timbrar en Facty solo si no existe ya factyInvoiceId (idempotente)
    if (!factyInvoiceId) {
      try {
        let clientId = getCachedFactyClientId(g.rfc!) ?? "";
        if (!clientId) {
          const clientArgs: Record<string, unknown> = {
            rfc: g.rfc!,
            legalName: g.legalName!,
            cp: g.fiscalZip!,
            regimenFiscal: g.regimenFiscal!,
            usoCfdiDefault: g.usoCfdi,
          };
          if (g.customerEmail) clientArgs["email"] = g.customerEmail;
          if (Object.prototype.hasOwnProperty.call(clientProps, "upsert")) {
            clientArgs["upsert"] = true;
          }
          try {
            const clientRes = await callFactyMcpTool("create_client", clientArgs);
            clientId = pickId(clientRes.parsed);
          } catch (err) {
            const msg = err instanceof Error ? err.message : "";
            if (isFactyRateLimitError(msg)) throw err;
            if (/exist|duplic|conflict|409/i.test(msg)) {
              const listRes = await callFactyMcpTool("list_clients", { search: g.rfc! });
              const parsed = listRes.parsed as any;
              const arr: any[] = Array.isArray(parsed)
                ? parsed
                : Array.isArray(parsed?.clients)
                  ? parsed.clients
                  : Array.isArray(parsed?.data)
                    ? parsed.data
                    : Array.isArray(parsed?.items)
                      ? parsed.items
                      : [];
              const found = arr.find(
                (c) => String(c?.["rfc"] ?? "").toUpperCase() === g.rfc!.toUpperCase(),
              );
              if (found?.["id"]) {
                clientId = String(found["id"]);
              } else {
                throw err;
              }
            } else {
              throw err;
            }
          }
          if (clientId) setCachedFactyClientId(g.rfc!, clientId);
        }

        if (!clientId) {
          throw new Error("Facty no devolvió el ID del cliente receptor.");
        }

        const invoiceArgs: Record<string, unknown> = {
          type: "ingreso",
          clientId,
          usoCfdi: g.usoCfdi,
          formaPago: config.default_forma_pago,
          metodoPago: config.default_metodo_pago,
          items: g.items.map((it) => ({
            claveProdServ: config.default_clave_prod_serv,
            claveUnidad: config.default_clave_unidad,
            description: it.description,
            quantity: 1,
            unitPrice: it.unitPriceNet,
            iva: 0.16,
          })),
        };
        if (Object.prototype.hasOwnProperty.call(invProps, "idempotencyKey")) {
          invoiceArgs["idempotencyKey"] = `orb-lite:renov:${g.groupKey}`;
        }

        const invRes = await callFactyMcpTool("create_invoice", invoiceArgs);
        clearCachedFactyBalance();
        const invObj = (invRes.parsed as Record<string, any>) ?? {};
        factyInvoiceId = pickId(invObj) || null;
        cfdiUuid = pickUuid(invObj) || null;
        pdfUrl = validateSafeHttpsUrl(invObj["pdfUrl"] ?? invObj["pdf_url"] ?? invObj["invoice"]?.["pdfUrl"]);
        xmlUrl = validateSafeHttpsUrl(invObj["xmlUrl"] ?? invObj["xml_url"] ?? invObj["invoice"]?.["xmlUrl"]);

        // Si no vinieron URLs firmadas en create_invoice, consultar get_invoice
        if (factyInvoiceId && (!pdfUrl || !xmlUrl)) {
          try {
            const detail = await callFactyMcpTool("get_invoice", { invoiceId: factyInvoiceId });
            const dObj = (detail.parsed as Record<string, any>) ?? {};
            pdfUrl =
              pdfUrl ??
              validateSafeHttpsUrl(dObj["pdfUrl"] ?? dObj["pdf_url"] ?? dObj["invoice"]?.["pdfUrl"]);
            xmlUrl =
              xmlUrl ??
              validateSafeHttpsUrl(dObj["xmlUrl"] ?? dObj["xml_url"] ?? dObj["invoice"]?.["xmlUrl"]);
            cfdiUuid = cfdiUuid || pickUuid(dObj) || null;
          } catch {
            // No bloquear si get_invoice falla tras timbrar
          }
        }

        result.stampedCount += 1;

        await upsertInvoiceRunSafe(
          supabaseAdmin,
          {
            group_key: g.groupKey,
            target_month: g.targetMonth,
            customer_number: g.customerNumber,
            customer_name: g.customerName,
            customer_email: g.customerEmail,
            rfc: g.rfc,
            renewal_ids: g.renewalIds,
            units_count: g.unitsCount,
            items: g.items,
            subtotal: g.subtotal,
            iva: g.iva,
            total: g.total,
            status: "timbrado",
            facty_invoice_id: factyInvoiceId,
            cfdi_uuid: cfdiUuid,
            pdf_url: pdfUrl,
            xml_url: xmlUrl,
            email_sent: false,
            error_message: null,
            updated_at: new Date().toISOString(),
          },
          g.billingCycle,
          g.periodMonths,
        );

        // Pausa ligera entre timbrados para evitar HTTP 429 en Facty
        if (idx < selected.length - 1) {
          await sleep(1200);
        }
      } catch (err) {
        const msg = err instanceof Error ? err.message : "Error al timbrar en Facty";
        if (isFactyRateLimitError(msg)) {
          result.rateLimited = true;
        }
        result.failedCount += 1;
        await upsertInvoiceRunSafe(
          supabaseAdmin,
          {
            group_key: g.groupKey,
            target_month: g.targetMonth,
            customer_number: g.customerNumber,
            customer_name: g.customerName,
            customer_email: g.customerEmail,
            rfc: g.rfc,
            renewal_ids: g.renewalIds,
            units_count: g.unitsCount,
            items: g.items,
            subtotal: g.subtotal,
            iva: g.iva,
            total: g.total,
            status: "error_timbrado",
            error_message: msg,
            updated_at: new Date().toISOString(),
          },
          g.billingCycle,
          g.periodMonths,
        );
        result.details.push({
          groupKey: g.groupKey,
          customerName: g.customerName,
          unitsCount: g.unitsCount,
          total: g.total,
          status: "error_timbrado",
          message: msg,
        });
        continue;
      }
    }

    // Paso 2: Enviar correo al cliente (y copia opcional a ventas@orb-lite.com)
    let emailSent = Boolean(g.existingRun?.email_sent);
    let emailProvider: string | null = null;
    let emailMessageId: string | null = null;
    let emailErr: string | null = null;

    if (config.send_email_enabled && !emailSent) {
      if (!isValidEmail(g.customerEmail)) {
        emailErr = "El cliente no tiene correo válido registrado.";
      } else {
        const templateData = {
          customerName: g.customerName,
          targetMonth: g.targetMonth,
          unitsCount: g.unitsCount,
          subtotal: g.subtotal,
          iva: g.iva,
          total: g.total,
          items: g.items.map((it) => ({
            label: it.label,
            platform: it.platform,
            unitName: it.unitName ?? undefined,
            imei: it.imei ?? undefined,
            period: it.period,
            amount: it.lineTotal,
          })),
          cfdiUuid: cfdiUuid ?? undefined,
          pdfUrl: pdfUrl ?? undefined,
          xmlUrl: xmlUrl ?? undefined,
          rfc: g.rfc ?? undefined,
        };

        const sendRes = await sendTemplateEmail("factura-renovacion", g.customerEmail, {
          forceRecipient: true,
          idempotencyKey: `factura-renov-${g.groupKey}-cliente`,
          templateData: { ...templateData, isInternal: false },
        });

        if (sendRes.sent) {
          emailSent = true;
          emailProvider = sendRes.provider ?? "resend";
          emailMessageId = sendRes.id ?? null;
          result.emailedCount += 1;
        } else {
          emailErr = sendRes.reason;
        }

        await supabaseAdmin.from("email_dispatch_logs").insert({
          category: "factura_renovacion",
          reference_id: g.groupKey,
          provider: sendRes.sent ? (sendRes.provider ?? "resend") : "none",
          recipients: [g.customerEmail],
          subject: `Factura de renovación ${g.targetMonth} · ${g.customerName}`,
          status: sendRes.sent ? "sent" : "failed",
          provider_message_id: sendRes.sent ? (sendRes.id ?? null) : null,
          error_message: sendRes.sent ? null : sendRes.reason,
        });

        if (config.copy_internal_email) {
          await sendTemplateEmail("factura-renovacion", "ventas@orb-lite.com", {
            forceRecipient: true,
            idempotencyKey: `factura-renov-${g.groupKey}-ventas`,
            templateData: { ...templateData, isInternal: true },
          });
        }
      }
    }

    const finalStatus = emailSent
      ? "timbrado_y_enviado"
      : !config.send_email_enabled
        ? "timbrado"
        : "timbrado_correo_pendiente";

    await supabaseAdmin
      .from("renewal_invoice_runs")
      .update({
        status: finalStatus,
        email_sent: emailSent,
        email_provider: emailProvider,
        email_message_id: emailMessageId,
        error_message: emailErr,
        updated_at: new Date().toISOString(),
      })
      .eq("group_key", g.groupKey);

    result.details.push({
      groupKey: g.groupKey,
      customerName: g.customerName,
      unitsCount: g.unitsCount,
      total: g.total,
      status: finalStatus,
      message: emailSent
        ? `Factura timbrada y enviada a ${g.customerEmail}.`
        : emailErr || "Factura timbrada (correo omitido).",
      cfdiUuid,
    });
  }

  // Guardar resumen de la última ejecución en la configuración
  if (options.triggerSource === "cron" || options.triggerSource === "manual") {
    await supabaseAdmin
      .from("renewal_billing_config")
      .upsert(
        {
          id: "default",
          last_run_at: new Date().toISOString(),
          last_run_summary: {
            source: options.triggerSource,
            targetMonth: result.targetMonth,
            billingCycle: result.billingCycle,
            periodLabel: result.periodLabel,
            stampedCount: result.stampedCount,
            emailedCount: result.emailedCount,
            skippedCount: result.skippedCount,
            missingFiscalCount: result.missingFiscalCount,
            failedCount: result.failedCount,
            rateLimited: result.rateLimited,
          },
          updated_at: new Date().toISOString(),
        },
        { onConflict: "id" },
      );
  }

  return result;
}
