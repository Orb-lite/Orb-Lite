/**
 * Bitácora y ciclo de vida automático de órdenes de cron de renovaciones:
 * 1. Desde cada venta (tienda o CRM) se genera el cron order correspondiente
 *    (mensual, trimestral, semestral o anual) tomando como base la fecha de venta.
 * 2. Al confirmar el pago de una venta o de una renovación, se marca el ciclo
 *    pagado (`status: "pagada"`) y se crea automáticamente el siguiente cron order
 *    para el próximo periodo (+1, +3, +6 o +12 meses).
 */
import { renewalMeta } from "@/data/catalog";
import {
  BILLING_PERIOD_MONTHS,
  computeInitialRenewalDateFromSale,
  extractMexicoYearMonth,
  formatBillingPeriodLabel,
  getNextRenewalDateForPeriod,
  normalizeBillingPeriod,
  type BillingPeriod,
} from "@/lib/billing-period";
import { inferRenewalPlan, normalizeText } from "@/lib/renewal-backfill";
import {
  normalizeRenewalPlatform,
  normalizeRenewalServiceType,
  normalizeScopeRules,
} from "@/lib/renewal-scope";
import { isMissingColumnError } from "@/lib/cron-auth.server";
import { isMissingTableError } from "@/lib/scheduled-emails.server";

export type RenewalPeriodo = BillingPeriod;

/** Próxima fecha de renovación: día 1 tras sumar 1, 3, 6 o 12 meses. */
export function nextRenewalDate(period: RenewalPeriodo, from: Date = new Date()): string {
  return getNextRenewalDateForPeriod(period, from);
}

/**
 * Suma 1, 3, 6 o 12 meses a una fecha y devuelve siempre el día 1 (`YYYY-MM-01`)
 * usando el mes calendario de Ciudad de México para timestamps ISO.
 * Ejemplo (anual): cualquier venta entre el 1 y 31 de dic 2026 → `2027-12-01`.
 */
export function advanceRenewalDateByPeriod(baseDateStr: string, period: BillingPeriod): string {
  const stepMonths = BILLING_PERIOD_MONTHS[period] ?? 12;
  const { year, monthIndex } = extractMexicoYearMonth(String(baseDateStr ?? ""));
  const d = new Date(Date.UTC(year, monthIndex + stepMonths, 1));
  return d.toISOString().slice(0, 10);
}

export interface RenewalSaleLine {
  variantId: string;
  variantName: string;
  amount: number;
  quantity?: number;
  renewal?: Record<string, string | null | undefined> | null;
}

export interface RenewalCustomer {
  orderId: string;
  customerNumber?: number | null;
  customerName?: string | null;
  customerEmail?: string | null;
  customerPhone?: string | null;
}

export interface OrderForCronSync {
  orderId: string;
  customerNumber?: number | null;
  customerName?: string | null;
  customerEmail?: string | null;
  customerPhone?: string | null;
  saleDateIso?: string | null;
  items: Array<Record<string, unknown>>;
  isPaid: boolean;
}

function cleanStr(v: unknown): string | null {
  const s = typeof v === "string" ? v.trim() : "";
  return s.length > 0 ? s : null;
}

/**
 * Sincroniza los cron orders de renovación desde una venta (creación o confirmación de pago).
 * - Crea 1 registro por cada equipo/unidad (nunca colapsa múltiples unidades de un mismo pedido).
 * - Si `isPaid` es true, marca `last_paid_at` en el registro del pedido y cierra ciclos vencidos
 *   previos del mismo equipo/IMEI/ICCID como `"pagada"` para evitar cobros duplicados.
 */
export async function syncRenewalsFromOrder(
  supabaseAdmin: any,
  order: OrderForCronSync,
): Promise<{ created: number; updated: number; closedPrevious: number }> {
  const saleIso = order.saleDateIso || new Date().toISOString();
  const saleYm = extractMexicoYearMonth(saleIso);
  const saleMonth = `${saleYm.year}-${String(saleYm.monthIndex + 1).padStart(2, "0")}`;
  const nowIso = new Date().toISOString();

  let created = 0;
  let updated = 0;
  let closedPrevious = 0;
  const newlyAddedUnits: Array<{
    platform: "ORB-LITE" | "ORB-FULL";
    serviceType: "platform" | "sim" | "both";
    name: string;
    imei: string | null;
  }> = [];

  for (const rawItem of order.items ?? []) {
    const plan = inferRenewalPlan(rawItem as Record<string, any>);
    if (!plan) continue;

    const qty = Math.max(1, Math.min(200, Math.floor(Number(rawItem["quantity"] ?? 1) || 1)));
    const renObj =
      rawItem["renewal"] && typeof rawItem["renewal"] === "object"
        ? (rawItem["renewal"] as Record<string, unknown>)
        : {};
    const baseUnitName = cleanStr(renObj["unitName"] ?? rawItem["unitName"]);
    const rawUnitPrice = Number(
      rawItem["unitPrice"] ?? rawItem["unit_price"] ?? rawItem["price"] ?? 0,
    );
    const unitAmount = Number.isFinite(rawUnitPrice) && rawUnitPrice > 0 ? rawUnitPrice : plan.amount;
    const imeiBase = qty === 1 ? cleanStr(renObj["imei"]) : null;
    const iccidBase = qty === 1 ? cleanStr(renObj["iccid"]) : null;
    const simPhoneBase = qty === 1 ? cleanStr(renObj["simPhone"]) : null;
    const targetRenewalDate = computeInitialRenewalDateFromSale(saleIso, plan.renewalPeriod);

    for (let slot = 1; slot <= qty; slot++) {
      const slotUnitName =
        baseUnitName || (qty > 1 ? `Equipo ${slot}/${qty} (Pedido ${order.orderId})` : null);
      const normSlot = normalizeText(slotUnitName);

      try {
        // 1) Buscar si ya existe el cron order creado para ESTE mismo pedido y unidad
        const { data: orderRows } = await supabaseAdmin
          .from("renovaciones")
          .select("id, unit_name, imei, iccid, renewal_date, status, last_paid_at")
          .eq("last_order_id", order.orderId)
          .eq("variant_id", plan.variantId)
          .limit(100);

        const existingForOrder = ((orderRows ?? []) as Array<Record<string, any>>).find((r) => {
          const rImei = cleanStr(r["imei"]);
          const rIccid = cleanStr(r["iccid"]);
          const rUnit = normalizeText(r["unit_name"]);
          if (imeiBase && rImei && imeiBase === rImei) return true;
          if (iccidBase && rIccid && iccidBase === rIccid) return true;
          if (normSlot && rUnit && normSlot === rUnit) return true;
          return !imeiBase && !iccidBase && !normSlot && !rImei && !rIccid && !rUnit;
        });

        const payload = {
          customer_number: order.customerNumber ?? null,
          customer_name: order.customerName ?? null,
          customer_email: order.customerEmail ?? null,
          customer_phone: order.customerPhone ?? null,
          variant_id: plan.variantId,
          variant_name: plan.variantName,
          platform: plan.platform,
          renewal_kind: plan.renewalKind,
          renewal_period: plan.renewalPeriod,
          unit_name: slotUnitName,
          imei: imeiBase,
          iccid: iccidBase,
          sim_phone: simPhoneBase,
          amount: unitAmount,
          renewal_date: targetRenewalDate,
          last_paid_at: order.isPaid ? nowIso : null,
          status: "activa",
          last_order_id: order.orderId,
          notices: [],
          updated_at: nowIso,
        };

        if (existingForOrder?.["id"]) {
          await supabaseAdmin
            .from("renovaciones")
            .update({
              ...payload,
              // Preservar la fecha programada si el usuario ya la ajustó manualmente
              renewal_date: String(existingForOrder["renewal_date"] || targetRenewalDate).slice(
                0,
                10,
              ),
              last_paid_at: order.isPaid
                ? (existingForOrder["last_paid_at"] ?? nowIso)
                : existingForOrder["last_paid_at"] ?? null,
            })
            .eq("id", existingForOrder["id"]);
          updated += 1;
        } else {
          await supabaseAdmin.from("renovaciones").insert(payload);
          created += 1;
          newlyAddedUnits.push({
            platform: plan.platform,
            serviceType: plan.renewalKind,
            name: slotUnitName || plan.variantName,
            imei: imeiBase,
          });
        }

        // 2) Si el pago ya está confirmado y existían cron orders previos vencidos o del mes
        //    para este mismo IMEI/ICCID, marcarlos como "pagada" para no volver a cobrarlos.
        if (order.isPaid && (imeiBase || iccidBase)) {
          let prevQuery = supabaseAdmin
            .from("renovaciones")
            .select("id, renewal_date, last_order_id, status")
            .neq("status", "pagada")
            .neq("status", "cancelada")
            .neq("status", "baja")
            .neq("last_order_id", order.orderId)
            .lte("renewal_date", `${saleMonth}-31`)
            .limit(20);

          if (imeiBase) {
            prevQuery = prevQuery.eq("imei", imeiBase);
          } else if (iccidBase) {
            prevQuery = prevQuery.eq("iccid", iccidBase);
          }

          const { data: prevRows } = await prevQuery;
          for (const prev of (prevRows ?? []) as Array<Record<string, any>>) {
            await supabaseAdmin
              .from("renovaciones")
              .update({
                status: "pagada",
                last_paid_at: nowIso,
                updated_at: nowIso,
              })
              .eq("id", prev["id"]);
            closedPrevious += 1;
          }
        }
      } catch (error) {
        console.error("No se pudo sincronizar el cron order de renovación", error);
      }
    }
  }

  // Si el cliente ya tiene una regla de alcance en el cron (por customer_number),
  // anexar automáticamente los nuevos equipos/servicios para que no queden fuera del periodo.
  if (newlyAddedUnits.length > 0 && order.customerNumber) {
    await appendAddedUnitsToMatchingScopeRules(
      supabaseAdmin,
      order.customerNumber,
      newlyAddedUnits,
    );
  }

  return { created, updated, closedPrevious };
}

async function appendAddedUnitsToMatchingScopeRules(
  supabaseAdmin: any,
  customerNumber: number,
  addedUnits: Array<{
    platform: "ORB-LITE" | "ORB-FULL";
    serviceType: "platform" | "sim" | "both";
    name: string;
    imei: string | null;
  }>,
): Promise<void> {
  try {
    const { data, error } = await supabaseAdmin
      .from("renewal_billing_config")
      .select("scope_rules")
      .eq("id", "default")
      .maybeSingle();

    if (error || !data || isMissingTableError(error) || isMissingColumnError(error)) {
      return;
    }

    const rules = normalizeScopeRules((data as Record<string, unknown>)["scope_rules"]);
    if (rules.length === 0) return;

    let changed = false;
    const nextRules = rules.map((rule) => {
      if (rule.customer_number !== customerNumber) return rule;
      const rulePlatform = normalizeRenewalPlatform(rule.platform);
      const matchingAdded = addedUnits.filter(
        (u) =>
          u.platform === rulePlatform &&
          (rule.service_type === "all" ||
            rule.service_type === normalizeRenewalServiceType(u.serviceType)),
      );
      if (matchingAdded.length === 0) return rule;

      if (rule.selected_units.length > 0) {
        const nextUnits = [...rule.selected_units];
        for (const u of matchingAdded) {
          const cleanImei = u.imei ? u.imei.replace(/\D/g, "") : "";
          const normName = normalizeText(u.name);
          const alreadyListed = nextUnits.some((existing) => {
            const eImei = existing.imei ? existing.imei.replace(/\D/g, "") : "";
            if (cleanImei && eImei && cleanImei === eImei) return true;
            return normName !== "" && normalizeText(existing.name) === normName;
          });
          if (!alreadyListed) {
            nextUnits.push({ id: null, name: u.name, imei: u.imei });
            changed = true;
          }
        }
        return {
          ...rule,
          selected_units: nextUnits,
          units_count: nextUnits.length,
        };
      }

      if (rule.units_count > 0) {
        changed = true;
        return {
          ...rule,
          units_count: rule.units_count + matchingAdded.length,
        };
      }

      return rule;
    });

    if (changed) {
      await supabaseAdmin
        .from("renewal_billing_config")
        .update({
          scope_rules: nextRules,
          updated_at: new Date().toISOString(),
        })
        .eq("id", "default");
    }
  } catch (err) {
    console.error("No se pudo actualizar scope_rules con el nuevo equipo", err);
  }
}

/** Compatibilidad directa con llamadas anteriores (tienda / CRM). */
export async function registerRenewals(
  supabaseAdmin: any,
  customer: RenewalCustomer,
  lines: RenewalSaleLine[],
  options?: { isPaid?: boolean; saleDateIso?: string },
): Promise<void> {
  const items = lines.map((line) => {
    const meta = renewalMeta(line.variantId);
    const qty = Math.max(1, line.quantity ?? 1);
    return {
      variantId: line.variantId,
      variantName: line.variantName,
      unitPrice: qty > 0 ? line.amount / qty : line.amount,
      quantity: qty,
      platform: meta?.platform ?? undefined,
      renewal: line.renewal ?? undefined,
    };
  });

  await syncRenewalsFromOrder(supabaseAdmin, {
    orderId: customer.orderId,
    customerNumber: customer.customerNumber ?? null,
    customerName: customer.customerName ?? null,
    customerEmail: customer.customerEmail ?? null,
    customerPhone: customer.customerPhone ?? null,
    saleDateIso: options?.saleDateIso ?? new Date().toISOString(),
    items,
    isPaid: options?.isPaid ?? true,
  });
}

export interface ConfirmRenewalPaymentResult {
  paidRenewalId: string;
  nextRenewalId: string | null;
  nextRenewalDate: string;
  period: BillingPeriod;
  periodLabel: string;
  alreadyScheduled: boolean;
}

/**
 * Confirma que se pagó una renovación:
 * 1. Marca el cron order actual como `pagada` (con `last_paid_at`).
 * 2. Crea automáticamente el siguiente cron order para el próximo ciclo
 *    (+1 mensual, +3 trimestral, +6 semestral o +12 anual) de forma idempotente.
 */
export async function confirmRenewalPaymentAndScheduleNext(
  supabaseAdmin: any,
  params: {
    renewalId: string;
    paidAt?: string | undefined;
    nextPeriod?: BillingPeriod | undefined;
  },
): Promise<ConfirmRenewalPaymentResult> {
  const { data: current, error: fetchErr } = await supabaseAdmin
    .from("renovaciones")
    .select("*")
    .eq("id", params.renewalId)
    .maybeSingle();

  if (fetchErr) throw new Error(fetchErr.message);
  if (!current) throw new Error("No se encontró la renovación.");

  const effectivePeriod = normalizeBillingPeriod(
    params.nextPeriod ?? current.renewal_period,
    "annual",
  );
  const nextDate = advanceRenewalDateByPeriod(String(current.renewal_date), effectivePeriod);
  const paidAtIso = params.paidAt || new Date().toISOString();
  const nowIso = new Date().toISOString();

  // Marcar la renovación actual como pagada (preservando historial)
  const { error: updErr } = await supabaseAdmin
    .from("renovaciones")
    .update({
      status: "pagada",
      last_paid_at: paidAtIso,
      updated_at: nowIso,
    })
    .eq("id", current.id);

  if (updErr) throw new Error(updErr.message);

  // Verificar de forma idempotente si ya existe el siguiente cron order
  let existingQuery = supabaseAdmin
    .from("renovaciones")
    .select("id")
    .eq("variant_id", current.variant_id)
    .eq("renewal_date", nextDate)
    .neq("status", "cancelada")
    .neq("status", "baja")
    .limit(1);

  if (current.imei) {
    existingQuery = existingQuery.eq("imei", current.imei);
  } else if (current.iccid) {
    existingQuery = existingQuery.eq("iccid", current.iccid);
  } else if (current.unit_name) {
    existingQuery = existingQuery.eq("unit_name", current.unit_name);
    if (current.customer_number !== null && current.customer_number !== undefined) {
      existingQuery = existingQuery.eq("customer_number", current.customer_number);
    }
  } else if (current.customer_number !== null && current.customer_number !== undefined) {
    existingQuery = existingQuery.eq("customer_number", current.customer_number);
  }

  const { data: existingNext } = await existingQuery;
  if (existingNext && existingNext.length > 0 && existingNext[0]?.id) {
    return {
      paidRenewalId: String(current.id),
      nextRenewalId: String(existingNext[0].id),
      nextRenewalDate: nextDate,
      period: effectivePeriod,
      periodLabel: formatBillingPeriodLabel(effectivePeriod),
      alreadyScheduled: true,
    };
  }

  const nextPayload = {
    customer_number: current.customer_number ?? null,
    customer_name: current.customer_name ?? null,
    customer_email: current.customer_email ?? null,
    customer_phone: current.customer_phone ?? null,
    variant_id: current.variant_id,
    variant_name: current.variant_name,
    platform: current.platform ?? null,
    renewal_kind: current.renewal_kind ?? "platform",
    renewal_period: effectivePeriod,
    unit_name: current.unit_name ?? null,
    imei: current.imei ?? null,
    iccid: current.iccid ?? null,
    sim_phone: current.sim_phone ?? null,
    amount: Number(current.amount ?? 0),
    renewal_date: nextDate,
    last_paid_at: null,
    status: "activa",
    last_order_id: current.last_order_id ?? null,
    notices: [],
    updated_at: nowIso,
  };

  const { data: insertedNext, error: insErr } = await supabaseAdmin
    .from("renovaciones")
    .insert(nextPayload)
    .select("id")
    .maybeSingle();

  if (insErr) throw new Error(insErr.message);

  return {
    paidRenewalId: String(current.id),
    nextRenewalId: insertedNext?.id ? String(insertedNext.id) : null,
    nextRenewalDate: nextDate,
    period: effectivePeriod,
    periodLabel: formatBillingPeriodLabel(effectivePeriod),
    alreadyScheduled: false,
  };
}
