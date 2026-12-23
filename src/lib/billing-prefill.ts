export interface MergedBillingProfile {
  rfc: string;
  legalName: string;
  fiscalZip: string;
  taxRegime: string;
  cfdiUse: string;
  email: string;
  phone: string;
  fiscalAddress: string;
  customerNumber: number | null;
  source: "solicitud+cliente" | "solicitud" | "cliente" | "ninguno";
}

export interface PrefilledInvoiceLine {
  claveProdServ: string;
  claveUnidad: string;
  description: string;
  quantity: number;
  unitPriceNet: number; // Precio unitario SIN IVA
  ivaRate: 0.16;
}

function round2(n: number): number {
  return Math.round((n + Number.EPSILON) * 100) / 100;
}

function cleanStr(v: unknown): string {
  return typeof v === "string" ? v.trim() : v == null ? "" : String(v).trim();
}

export function extractSatDigits(raw: unknown, digits: 3 | 4): string {
  const str = cleanStr(raw).toUpperCase();
  const m = str.match(digits === 3 ? /\b(\d{3})\b/ : /\b([A-Z0-9]{3,4})\b/);
  return m?.[1] ?? "";
}

/**
 * Combina los datos fiscales de la venta (`solicitudes.billing`) con el perfil
 * del cliente en el CRM (`public.customers.billing`), dando prioridad a los datos
 * capturados en la venta y rellenando huecos con el perfil guardado en Supabase.
 */
export function mergeOrderAndCustomerBilling(
  order: Record<string, unknown> | null | undefined,
  customer: Record<string, unknown> | null | undefined,
): MergedBillingProfile {
  const ob =
    order?.["billing"] && typeof order["billing"] === "object"
      ? (order["billing"] as Record<string, unknown>)
      : {};
  const cb =
    customer?.["billing"] && typeof customer["billing"] === "object"
      ? (customer["billing"] as Record<string, unknown>)
      : {};

  const pick = (keys: string[]): string => {
    for (const k of keys) {
      const ov = cleanStr(ob[k]);
      if (ov) return ov;
    }
    for (const k of keys) {
      const cv = cleanStr(cb[k]);
      if (cv) return cv;
    }
    return "";
  };

  const hasOrderBilling = Object.values(ob).some((v) => cleanStr(v) !== "");
  const hasCustomerBilling = Object.values(cb).some((v) => cleanStr(v) !== "");

  const source: MergedBillingProfile["source"] =
    hasOrderBilling && hasCustomerBilling
      ? "solicitud+cliente"
      : hasOrderBilling
        ? "solicitud"
        : hasCustomerBilling
          ? "cliente"
          : "ninguno";

  const rawCustNum = order?.["customer_number"] ?? customer?.["customer_number"];
  const customerNumber =
    rawCustNum !== null && rawCustNum !== undefined && Number.isFinite(Number(rawCustNum))
      ? Number(rawCustNum)
      : null;

  return {
    rfc: pick(["rfc"]).toUpperCase(),
    legalName: (
      pick(["legalName", "razonSocial"]) ||
      cleanStr(order?.["full_name"]) ||
      cleanStr(customer?.["full_name"])
    ).toUpperCase(),
    fiscalZip: pick(["fiscalZip", "cp", "postalCode"]).replace(/\D/g, "").slice(0, 5),
    taxRegime: extractSatDigits(pick(["taxRegime", "regimenFiscal"]), 3) || "601",
    cfdiUse: extractSatDigits(pick(["cfdiUse", "usoCfdi"]), 4) || "G03",
    email:
      pick(["email"]) || cleanStr(order?.["email"]) || cleanStr(customer?.["email"]),
    phone:
      pick(["phone"]) || cleanStr(order?.["phone"]) || cleanStr(customer?.["phone"]),
    fiscalAddress: pick(["fiscalAddress", "address"]),
    customerNumber,
    source,
  };
}

/**
 * Encuentra el perfil de cliente en el CRM para una venta del carrito o manual:
 * primero por `customer_number`, y si no trae número, por correo o teléfono.
 */
export function findMatchingCustomerForOrder(
  order: Record<string, unknown> | null | undefined,
  customers: Array<Record<string, unknown>>,
): Record<string, unknown> | null {
  if (!order || !Array.isArray(customers) || customers.length === 0) return null;

  const orderCustNum = order["customer_number"];
  if (orderCustNum !== null && orderCustNum !== undefined) {
    const targetNum = Number(orderCustNum);
    const byNum = customers.find((c) => Number(c["customer_number"]) === targetNum);
    if (byNum) return byNum;
  }

  const ob =
    order["billing"] && typeof order["billing"] === "object"
      ? (order["billing"] as Record<string, unknown>)
      : {};
  const emailTarget = cleanStr(order["email"] ?? ob["email"]).toLowerCase();
  if (emailTarget) {
    const byEmail = customers.find((c) => {
      const cb =
        c["billing"] && typeof c["billing"] === "object"
          ? (c["billing"] as Record<string, unknown>)
          : {};
      return (
        cleanStr(c["email"]).toLowerCase() === emailTarget ||
        cleanStr(cb["email"]).toLowerCase() === emailTarget
      );
    });
    if (byEmail) return byEmail;
  }

  const phoneDigits = cleanStr(order["phone"] ?? ob["phone"]).replace(/\D/g, "");
  if (phoneDigits.length >= 10) {
    const last10 = phoneDigits.slice(-10);
    const byPhone = customers.find((c) => {
      const cDigits = cleanStr(c["phone"]).replace(/\D/g, "");
      return cDigits.length >= 10 && cDigits.slice(-10) === last10;
    });
    if (byPhone) return byPhone;
  }

  return null;
}

/**
 * Convierte los conceptos de un pedido (tienda/carrito o manual CRM) en conceptos
 * con precio unitario SIN IVA listo para Facty (CFDI 4.0) o Brisk Invoicing.
 * - Detecta si el pedido se capturó con "IVA agregado (16%)" (precios ya netos) o
 *   con IVA incluido (precios de tienda/catálogo) para evitar cobrar doble IVA.
 * - Agrega la línea de envío cuando el total del pedido incluye envío foráneo.
 */
export function buildInvoiceLinesFromOrder(
  order: Record<string, unknown> | null | undefined,
): PrefilledInvoiceLine[] {
  if (!order) return [];
  const rawItems = Array.isArray(order["items"])
    ? (order["items"] as Array<Record<string, unknown>>)
    : [];
  if (rawItems.length === 0) return [];

  const notes = cleanStr(order["notes"]);
  const pricesAreNet = /iva agregado\s*\(16%\)/i.test(notes);

  let rawProductsSum = 0;
  const lines: PrefilledInvoiceLine[] = [];

  for (const it of rawItems) {
    const variantId = cleanStr(it["variant_id"] ?? it["variantId"]).toLowerCase();
    const title = cleanStr(it["variantName"] ?? it["title"] ?? "Servicio / Equipo GPS");
    const qty = Math.max(1, Number(it["quantity"] ?? 1) || 1);
    const rawUnit = Number(it["unitPrice"] ?? it["unit_price"] ?? it["price"] ?? 0);
    const lineAddOns = Array.isArray(it["addOns"])
      ? (it["addOns"] as Array<Record<string, unknown>>)
      : [];
    const addOnsUnit = lineAddOns.reduce((s, a) => s + (Number(a["price"] ?? 0) || 0), 0);

    const isHardware =
      variantId === "kit-op3" ||
      (/equipo|gps|ftc927|fmc920|fmb920|teltonika|sensor|relevador|camara|cámara|rastreador|kit/i.test(
        title,
      ) &&
        !/renovaci|licencia|plataforma|sim|chip|datos|mensual|trimestral|semestral|anual/i.test(
          title,
        ));

    const effectiveRawUnit = rawUnit > 0 ? rawUnit + addOnsUnit : 0;
    const lineAmount = effectiveRawUnit * qty;
    rawProductsSum += pricesAreNet ? lineAmount * 1.16 : lineAmount;

    const unitPriceNet =
      effectiveRawUnit > 0
        ? pricesAreNet
          ? round2(effectiveRawUnit)
          : round2(effectiveRawUnit / 1.16)
        : 0;

    lines.push({
      claveProdServ: isHardware ? "43222600" : "83111603",
      claveUnidad: isHardware ? "H87" : "E48",
      description: title || (isHardware ? "Equipo rastreador GPS" : "Servicio de rastreo satelital"),
      quantity: qty,
      unitPriceNet,
      ivaRate: 0.16,
    });
  }

  // Si el total del pedido incluye envío (ej. Envío Foráneo $450), agregarlo para que cuadre el CFDI.
  const orderTotal = Number(order["total"] ?? 0);
  if (Number.isFinite(orderTotal) && orderTotal > rawProductsSum + 1) {
    const shippingWithIva = round2(orderTotal - rawProductsSum);
    if (shippingWithIva >= 10) {
      lines.push({
        claveProdServ: "78102200",
        claveUnidad: "E48",
        description: cleanStr(order["shipping_label"]) || "Servicio de envío",
        quantity: 1,
        unitPriceNet: round2(shippingWithIva / 1.16),
        ivaRate: 0.16,
      });
    }
  }

  return lines;
}

/** Detecta si las notas de una solicitud ya registran una factura timbrada/pagada. */
export function extractInvoiceTagFromNotes(notes: unknown): string | null {
  const s = cleanStr(notes);
  if (!s) return null;
  const cfdiMatch = s.match(/\[(CFDI pagado[^\]]+|Factura[^\]]+)\]/i);
  return cfdiMatch?.[1] ?? null;
}
