import { isBillingPeriod, type BillingPeriod } from "@/lib/billing-period";

export type RenewalPlatformCode = "ORB-LITE" | "ORB-FULL";
export type RenewalServiceType = "all" | "platform" | "sim" | "both";

export interface RenewalScopeUnit {
  id?: number | null;
  name: string;
  imei?: string | null;
}

export interface RenewalScopeRule {
  id: string;
  customer_number?: number | null;
  customer_name?: string | null;
  billing_rfc?: string | null;
  platform: RenewalPlatformCode;
  platform_account_id: string;
  platform_account_name: string;
  service_type: RenewalServiceType;
  selected_units: RenewalScopeUnit[];
  units_count: number;
  billing_cycle?: BillingPeriod | null;
  notes?: string | null;
}

export const RENEWAL_PLATFORM_OPTIONS: Array<{
  value: RenewalPlatformCode;
  host: "lite" | "full";
  label: string;
  domain: string;
}> = [
  { value: "ORB-LITE", host: "lite", label: "ORB-LITE (Wialon Lite)", domain: "lite.wialon.us" },
  {
    value: "ORB-FULL",
    host: "full",
    label: "ORB-FULL (Wialon Hosting)",
    domain: "hosting.wialon.com",
  },
];

export const RENEWAL_SERVICE_TYPE_OPTIONS: Array<{
  value: RenewalServiceType;
  label: string;
  shortLabel: string;
}> = [
  { value: "all", label: "Todos los servicios", shortLabel: "Todos" },
  { value: "platform", label: "Solo plataforma", shortLabel: "Plataforma" },
  { value: "sim", label: "Solo chip / SIM de datos", shortLabel: "Chip / SIM" },
  { value: "both", label: "Plataforma + Chip / SIM", shortLabel: "Plataforma + Chip" },
];

export function formatRenewalServiceTypeLabel(kind: string | null | undefined): string {
  const s = String(kind ?? "").trim().toLowerCase();
  if (s === "sim") return "Chip / SIM";
  if (s === "both") return "Plataforma + Chip";
  if (s === "platform") return "Plataforma";
  if (s === "all") return "Todos";
  return "Plataforma";
}

export function normalizeRenewalPlatform(raw: unknown): RenewalPlatformCode {
  const s = String(raw ?? "").trim().toUpperCase();
  if (s === "ORB-FULL" || s === "FULL" || s.includes("FULL") || s.includes("HOSTING")) {
    return "ORB-FULL";
  }
  return "ORB-LITE";
}

export function normalizeRenewalServiceType(raw: unknown): RenewalServiceType {
  const s = String(raw ?? "").trim().toLowerCase();
  if (s === "platform" || s === "plataforma") return "platform";
  if (s === "sim" || s === "chip" || s === "datos") return "sim";
  if (s === "both" || s === "ambos" || s === "completo") return "both";
  return "all";
}

export function normalizeScopeRules(raw: unknown): RenewalScopeRule[] {
  if (!Array.isArray(raw)) return [];
  const out: RenewalScopeRule[] = [];
  for (let i = 0; i < raw.length; i++) {
    const item = raw[i];
    if (!item || typeof item !== "object") continue;
    const obj = item as Record<string, unknown>;
    const rawUnits = Array.isArray(obj["selected_units"]) ? obj["selected_units"] : [];
    const selectedUnits: RenewalScopeUnit[] = [];
    for (const u of rawUnits) {
      if (!u || typeof u !== "object") continue;
      const uo = u as Record<string, unknown>;
      const name = String(uo["name"] ?? "").trim();
      const imei = uo["imei"] ? String(uo["imei"]).trim() : null;
      if (!name && !imei) continue;
      const rawId = uo["id"];
      const parsedId =
        rawId !== null && rawId !== undefined && Number.isFinite(Number(rawId)) && Number(rawId) > 0
          ? Number(rawId)
          : null;
      selectedUnits.push({
        id: parsedId,
        name: name || `IMEI ${imei}`,
        imei: imei || null,
      });
    }
    const rawCount = Number(obj["units_count"] ?? selectedUnits.length);
    const unitsCount =
      selectedUnits.length > 0
        ? selectedUnits.length
        : Number.isFinite(rawCount) && rawCount > 0
          ? Math.floor(rawCount)
          : 0;
    const rawCycle = obj["billing_cycle"];
    const billingCycle = isBillingPeriod(rawCycle) ? rawCycle : null;

    const rawCustNum = obj["customer_number"];
    const customerNumber =
      rawCustNum !== null &&
      rawCustNum !== undefined &&
      Number.isFinite(Number(rawCustNum)) &&
      Number(rawCustNum) > 0
        ? Math.floor(Number(rawCustNum))
        : null;
    const customerName = obj["customer_name"] ? String(obj["customer_name"]).trim().slice(0, 200) : null;
    const billingRfc = obj["billing_rfc"]
      ? String(obj["billing_rfc"])
          .trim()
          .toUpperCase()
          .replace(/[^A-ZÑ&0-9]/g, "")
          .slice(0, 13)
      : null;

    out.push({
      id: String(obj["id"] ?? `scope-${i + 1}`).trim() || `scope-${i + 1}`,
      customer_number: customerNumber,
      customer_name: customerName || null,
      billing_rfc: billingRfc || null,
      platform: normalizeRenewalPlatform(obj["platform"]),
      platform_account_id: String(obj["platform_account_id"] ?? "").trim(),
      platform_account_name: String(obj["platform_account_name"] ?? "").trim(),
      service_type: normalizeRenewalServiceType(obj["service_type"]),
      selected_units: selectedUnits,
      units_count: unitsCount,
      billing_cycle: billingCycle,
      notes: obj["notes"] ? String(obj["notes"]).trim().slice(0, 240) : null,
    });
  }
  return out;
}

export function normalizeMatchText(value: unknown): string {
  return String(value ?? "")
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .trim()
    .toLowerCase();
}

export function matchRenewalAgainstScopeRules(
  row: {
    platform?: string | null;
    renewal_kind?: string | null;
    unit_name?: string | null;
    imei?: string | null;
    customer_number?: number | null;
    customer_name?: string | null;
    billing_rfc?: string | null;
  },
  rules: RenewalScopeRule[],
  ruleMatchCounts: Map<string, number>,
): { matched: boolean; matchedRule: RenewalScopeRule | null } {
  if (rules.length === 0) {
    return { matched: true, matchedRule: null };
  }

  const rowPlatform = normalizeRenewalPlatform(row.platform);
  const rowKind = normalizeRenewalServiceType(row.renewal_kind);
  const rowUnit = normalizeMatchText(row.unit_name);
  const rowImei = String(row.imei ?? "").replace(/\D/g, "");
  const rowCustNum =
    row.customer_number !== null && row.customer_number !== undefined && Number.isFinite(Number(row.customer_number))
      ? Number(row.customer_number)
      : null;
  const rowRfc = String(row.billing_rfc ?? "")
    .trim()
    .toUpperCase()
    .replace(/[^A-ZÑ&0-9]/g, "");

  for (const rule of rules) {
    if (rule.platform !== rowPlatform) continue;
    if (rule.service_type !== "all" && rule.service_type !== rowKind) continue;

    // Si la regla está ligada a un perfil de facturación específico de Supabase,
    // exigir coincidencia por número de cliente o RFC (salvo coincidencia explícita de IMEI/unidad).
    const hasBillingFilter = Boolean(rule.customer_number || rule.billing_rfc);
    const billingMatched =
      (rule.customer_number && rowCustNum && rule.customer_number === rowCustNum) ||
      (rule.billing_rfc && rowRfc && rule.billing_rfc === rowRfc);

    if (rule.selected_units.length > 0) {
      const unitMatched = rule.selected_units.some((u) => {
        const targetName = normalizeMatchText(u.name);
        const targetImei = String(u.imei ?? "").replace(/\D/g, "");
        if (targetImei && rowImei && targetImei === rowImei) return true;
        if (
          targetName &&
          rowUnit &&
          (rowUnit === targetName || rowUnit.includes(targetName) || targetName.includes(rowUnit))
        ) {
          return true;
        }
        return false;
      });
      if (!unitMatched) continue;
      if (hasBillingFilter && !billingMatched && (rowCustNum || rowRfc)) continue;
    } else if (hasBillingFilter && !billingMatched) {
      continue;
    }

    const usedCount = ruleMatchCounts.get(rule.id) ?? 0;
    if (rule.selected_units.length === 0 && rule.units_count > 0 && usedCount >= rule.units_count) {
      continue;
    }

    ruleMatchCounts.set(rule.id, usedCount + 1);
    return { matched: true, matchedRule: rule };
  }

  return { matched: false, matchedRule: null };
}
