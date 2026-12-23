import { findVariant, renewalMeta } from "@/data/catalog";
import {
  BILLING_PERIOD_MONTHS,
  computeInitialRenewalDateFromSale,
  extractMexicoYearMonth,
  type BillingPeriod,
} from "@/lib/billing-period";

export interface DerivedRenewalDraft {
  dedupeKey: string;
  orderId: string;
  saleDate: string; // YYYY-MM-DD
  orderStatus: string;
  customerNumber: number | null;
  customerName: string;
  customerEmail: string | null;
  customerPhone: string | null;
  variantId: string;
  variantName: string;
  platform: "ORB-LITE" | "ORB-FULL";
  renewalKind: "platform" | "sim" | "both";
  renewalPeriod: BillingPeriod;
  unitName: string | null;
  imei: string | null;
  iccid: string | null;
  simPhone: string | null;
  amount: number;
  renewalDate: string; // YYYY-MM-DD (siempre día 1)
  alreadyExists: boolean;
  sourceLabel: string;
}

export function normalizeText(raw: unknown): string {
  return String(raw ?? "")
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .toLowerCase()
    .trim();
}

export function computeRenewalDateFromSale(
  saleIso: string,
  period: BillingPeriod,
  advanceToUpcoming: boolean,
  now: Date = new Date(),
): string {
  const stepMonths = BILLING_PERIOD_MONTHS[period] ?? 12;
  const initialIso = computeInitialRenewalDateFromSale(saleIso || now, period);
  const initYm = extractMexicoYearMonth(initialIso);

  let candidate = new Date(Date.UTC(initYm.year, initYm.monthIndex, 1));

  if (advanceToUpcoming) {
    const nowYm = extractMexicoYearMonth(now);
    const minUpcoming = new Date(Date.UTC(nowYm.year, nowYm.monthIndex, 1));
    let guard = 0;
    while (candidate < minUpcoming && guard < 120) {
      candidate = new Date(
        Date.UTC(candidate.getUTCFullYear(), candidate.getUTCMonth() + stepMonths, 1),
      );
      guard += 1;
    }
  }

  return candidate.toISOString().slice(0, 10);
}

export interface InferredPlan {
  variantId: string;
  variantName: string;
  platform: "ORB-LITE" | "ORB-FULL";
  renewalKind: "platform" | "sim" | "both";
  renewalPeriod: BillingPeriod;
  amount: number;
  sourceLabel: string;
}

export function inferRenewalPlan(item: Record<string, any>): InferredPlan | null {
  const variantId = String(item["variantId"] ?? item["variant_id"] ?? "").trim();
  const title = String(item["title"] ?? item["name"] ?? "").trim();
  const variantName = String(item["variantName"] ?? item["variant_name"] ?? "").trim();
  const combined = normalizeText(`${variantId} ${title} ${variantName}`);
  const rawPrice = Number(item["unitPrice"] ?? item["unit_price"] ?? item["price"] ?? 0);
  const hasPrice = Number.isFinite(rawPrice) && rawPrice > 0;

  // 1) Variantes de renovación explícitas del catálogo
  if (variantId && variantId !== "__custom__") {
    const rMeta = renewalMeta(variantId);
    const found = findVariant(variantId);
    if (rMeta && found) {
      return {
        variantId,
        variantName: found.variant.name,
        platform: (rMeta.platform === "ORB-FULL" ? "ORB-FULL" : "ORB-LITE") as
          | "ORB-LITE"
          | "ORB-FULL",
        renewalKind: rMeta.kind,
        renewalPeriod: rMeta.period,
        amount: hasPrice ? rawPrice : found.variant.price,
        sourceLabel: "Renovación de catálogo",
      };
    }

    // 2) Kits con servicio incluido (el equipo se cobra en 1 exhibición; solo el servicio se renueva al aniversario)
    if (variantId === "kit-op1") {
      return {
        variantId: "renov-sim",
        variantName: "Renovación Anual de Chip / SIM 30MB",
        platform: "ORB-LITE",
        renewalKind: "sim",
        renewalPeriod: "annual",
        amount: 590,
        sourceLabel: "Kit Opción 1 (equipo 1 exhibición; SIM renueva en 12 meses)",
      };
    }
    if (variantId === "kit-op2" || variantId === "b2c-full") {
      return {
        variantId: "renov-completa",
        variantName: "Renovación Completa ORB-LITE (Plataforma + Chip)",
        platform: "ORB-LITE",
        renewalKind: "both",
        renewalPeriod: "annual",
        amount: 750,
        sourceLabel:
          variantId === "kit-op2"
            ? "Kit Completo ORB-LITE (equipo 1 exhibición; servicio renueva en 12 meses)"
            : "Servicio Completo Usuario Final (equipo 1 exhibición; servicio renueva en 12 meses)",
      };
    }
    if (variantId === "kit-op3") {
      // Solo hardware: 1 exhibición, no genera renovación automática
      return null;
    }
  }

  // 3) Líneas personalizadas / texto libre en ventas del CRM
  // La venta de equipos/hardware es en 1 sola exhibición y NO genera cron de renovación
  // salvo que la línea incluya explícitamente servicio o renovación recurrente (1, 3, 6 o 12 meses).
  const hasExplicitService =
    /renova|licencia|plataforma|wialon|orb.?full|orb.?lite|monitoreo|mensual|trimestral|semestral|anual|sim|chip|datos|m2m|\b(?:1|3|6|12)\s*mes(?:es)?\b|\b(?:1|3|6|12)m\b/.test(
      combined,
    );
  const isHardwareOnly =
    /solo equipo|solo hardware|equipo solo|sin servicio|sin plataforma|sin renovacion|1 exhibicion|una sola exhibicion|pago unico|ftc927.*sin/.test(
      combined,
    ) ||
    ((/venta de equipo|compra de equipo|equipo gps|hardware|ftc927|fmc920|fmb920|teltonika|rastreador/.test(
      combined,
    )) &&
      !hasExplicitService);
  if (isHardwareOnly) return null;

  if (!hasExplicitService) return null;

  const isSemiannual = /semestral|semiannual|semestre|6\s*mes|\b6m\b/.test(combined);
  const isQuarterly = /trimestral|quarterly|trimestre|3\s*mes|\b3m\b/.test(combined);
  const isMonthly =
    /mensual|monthly|\b1\s*mes|\bmes\b|\b1m\b/.test(combined) && !isSemiannual && !isQuarterly;
  const normalizedVar = normalizeText(`${variantId} ${variantName}`);
  const hasFullExplicit = /orb.?full|wialon full/.test(normalizedVar);
  const hasLiteExplicit = /orb.?lite|wialon lite/.test(normalizedVar);
  const isFull = hasFullExplicit
    ? !hasLiteExplicit
    : /orb.?full|wialon full|\bfull\b/.test(combined) && !/orb.?lite/.test(combined);
  const hasSim = /sim|chip|datos|m2m/.test(combined);
  const hasPlatform = /plataforma|licencia|wialon|monitoreo|orb|completa|servicio/.test(combined);

  const platform: "ORB-LITE" | "ORB-FULL" = isFull ? "ORB-FULL" : "ORB-LITE";
  const period: BillingPeriod = isSemiannual
    ? "semiannual"
    : isQuarterly
      ? "quarterly"
      : isMonthly
        ? "monthly"
        : "annual";
  const kind: "platform" | "sim" | "both" =
    hasSim && hasPlatform ? "both" : hasSim ? "sim" : "platform";

  let mappedVariantId = "renov-plataforma";
  let defaultAmount = 160;
  const mappedName = variantName || title || "Renovación de Plataforma ORB-LITE (anual)";

  if (platform === "ORB-FULL" && period === "monthly" && kind === "both") {
    mappedVariantId = "renov-orbfull-mensual-chip";
    defaultAmount = 870;
  } else if (platform === "ORB-FULL" && period === "monthly") {
    mappedVariantId = "renov-orbfull-mensual";
    defaultAmount = 290;
  } else if (platform === "ORB-FULL" && kind === "both") {
    mappedVariantId = "renov-orbfull-anual-chip";
    defaultAmount = 4020;
  } else if (platform === "ORB-FULL") {
    mappedVariantId = "renov-orbfull-anual";
    defaultAmount = 3450;
  } else if (kind === "both") {
    mappedVariantId = "renov-completa";
    defaultAmount = 750;
  } else if (kind === "sim") {
    mappedVariantId = "renov-sim";
    defaultAmount = 590;
  } else {
    mappedVariantId = "renov-plataforma";
    defaultAmount = 160;
  }

  // Si la venta fue de un kit caro (p. ej. $1,900 o $2,490), usar tarifa de renovación del catálogo
  const amount = hasPrice && rawPrice <= (period === "monthly" ? 1200 : 4500) ? rawPrice : defaultAmount;

  return {
    variantId: mappedVariantId,
    variantName: mappedName,
    platform,
    renewalKind: kind,
    renewalPeriod: period,
    amount,
    sourceLabel: "Inferido desde venta CRM",
  };
}

export function deriveRenewalsFromOrders(options: {
  solicitudes: Array<Record<string, any>>;
  customers: Array<Record<string, any>>;
  existingRenovaciones: Array<Record<string, any>>;
  searchTerms?: string[];
  onlyPaid?: boolean;
  advanceToUpcoming?: boolean;
}): DerivedRenewalDraft[] {
  const {
    solicitudes,
    customers,
    existingRenovaciones,
    searchTerms = [],
    onlyPaid = false,
    advanceToUpcoming = true,
  } = options;

  const normalizedTerms = searchTerms.map(normalizeText).filter(Boolean);

  const custByNum = new Map<number, Record<string, any>>();
  for (const c of customers) {
    if (c["customer_number"] !== null && c["customer_number"] !== undefined) {
      custByNum.set(Number(c["customer_number"]), c);
    }
  }

  // Índice de renovaciones ya existentes para evitar duplicados sin ocultar
  // múltiples equipos distintos dentro de un mismo pedido/variante (ej. IZCA).
  const existingKeys = new Set<string>();
  const existingCoarseKeys = new Set<string>();
  const existingByImei = new Set<string>();
  const existingByIccid = new Set<string>();
  for (const r of existingRenovaciones) {
    const orderId = String(r["last_order_id"] ?? "").trim();
    const variantId = String(r["variant_id"] ?? "").trim();
    const unitName = normalizeText(r["unit_name"]);
    const imei = String(r["imei"] ?? "").trim();
    const iccid = String(r["iccid"] ?? "").trim();
    if (orderId && variantId) {
      if (unitName) {
        existingKeys.add(`${orderId}:${variantId}:${unitName}`);
      } else if (!imei && !iccid) {
        existingCoarseKeys.add(`${orderId}:${variantId}`);
      }
    }
    if (imei && variantId) existingByImei.add(`${imei}:${variantId}`);
    if (iccid && variantId) existingByIccid.add(`${iccid}:${variantId}`);
  }

  const drafts: DerivedRenewalDraft[] = [];

  for (const order of solicitudes) {
    const status = String(order["status"] ?? "").toLowerCase();
    if (status === "cancelada" || status === "cancelado" || status === "rechazada") {
      continue;
    }
    if (onlyPaid && !/pagad|entregad|completad|confirmad|activ/.test(status)) {
      continue;
    }

    const custNum =
      order["customer_number"] !== null && order["customer_number"] !== undefined
        ? Number(order["customer_number"])
        : null;
    const cust = custNum !== null ? custByNum.get(custNum) : undefined;
    const billing =
      order["billing"] && typeof order["billing"] === "object"
        ? (order["billing"] as Record<string, any>)
        : cust?.["billing"] && typeof cust["billing"] === "object"
          ? (cust["billing"] as Record<string, any>)
          : {};

    const haystack = normalizeText(
      [
        order["full_name"],
        order["email"],
        order["phone"],
        order["notes"],
        order["order_id"],
        billing["legalName"],
        billing["rfc"],
        billing["email"],
        cust?.["full_name"],
        cust?.["email"],
      ]
        .filter(Boolean)
        .join(" "),
    );

    if (normalizedTerms.length > 0 && !normalizedTerms.some((term) => haystack.includes(term))) {
      continue;
    }

    const orderId = String(order["order_id"] ?? order["id"] ?? "").trim();
    const saleIso = String(order["paid_at"] || order["created_at"] || new Date().toISOString());
    const saleDate = /^\d{4}-\d{2}-\d{2}$/.test(saleIso.trim())
      ? saleIso.trim()
      : (() => {
          const d = new Date(saleIso);
          if (Number.isNaN(d.getTime())) return saleIso.slice(0, 10);
          return new Intl.DateTimeFormat("en-CA", {
            timeZone: "America/Mexico_City",
            year: "numeric",
            month: "2-digit",
            day: "2-digit",
          }).format(d);
        })();
    const items = Array.isArray(order["items"]) ? (order["items"] as Array<Record<string, any>>) : [];

    for (const item of items) {
      const plan = inferRenewalPlan(item);
      if (!plan) continue;

      const qty = Math.max(1, Math.min(200, Math.floor(Number(item["quantity"] ?? 1) || 1)));
      const renObj =
        item["renewal"] && typeof item["renewal"] === "object"
          ? (item["renewal"] as Record<string, any>)
          : {};

      const baseUnitName = String(renObj["unitName"] ?? item["unitName"] ?? "").trim();
      const imei = qty === 1 ? String(renObj["imei"] ?? "").trim() || null : null;
      const iccid = qty === 1 ? String(renObj["iccid"] ?? "").trim() || null : null;
      const simPhone = qty === 1 ? String(renObj["simPhone"] ?? "").trim() || null : null;
      const renewalDate = computeRenewalDateFromSale(
        saleIso,
        plan.renewalPeriod,
        advanceToUpcoming,
      );

      for (let slot = 1; slot <= qty; slot++) {
        const slotUnitName =
          baseUnitName || (qty > 1 ? `Equipo ${slot}/${qty} (Pedido ${orderId})` : null);
        const normSlot = normalizeText(slotUnitName);
        const dedupeKey = `${orderId}:${plan.variantId}:${imei || normSlot || slot}`;

        const alreadyExists =
          (imei !== null && existingByImei.has(`${imei}:${plan.variantId}`)) ||
          (iccid !== null && existingByIccid.has(`${iccid}:${plan.variantId}`)) ||
          (normSlot !== "" && existingKeys.has(`${orderId}:${plan.variantId}:${normSlot}`)) ||
          (qty === 1 && !imei && !iccid && !normSlot && existingCoarseKeys.has(`${orderId}:${plan.variantId}`));

        drafts.push({
          dedupeKey,
          orderId,
          saleDate,
          orderStatus: status || "—",
          customerNumber: custNum,
          customerName: String(
            order["full_name"] || billing["legalName"] || cust?.["full_name"] || "Cliente",
          ).trim(),
          customerEmail:
            String(order["email"] || billing["email"] || cust?.["email"] || "").trim() || null,
          customerPhone: String(order["phone"] || cust?.["phone"] || "").trim() || null,
          variantId: plan.variantId,
          variantName: plan.variantName,
          platform: plan.platform,
          renewalKind: plan.renewalKind,
          renewalPeriod: plan.renewalPeriod,
          unitName: slotUnitName,
          imei,
          iccid,
          simPhone,
          amount: plan.amount,
          renewalDate,
          alreadyExists,
          sourceLabel: plan.sourceLabel,
        });
      }
    }
  }

  drafts.sort(
    (a, b) =>
      a.renewalDate.localeCompare(b.renewalDate) || a.customerName.localeCompare(b.customerName),
  );
  return drafts;
}
