export type BillingPeriod = "monthly" | "quarterly" | "semiannual" | "annual";

export const BILLING_PERIODS: BillingPeriod[] = [
  "monthly",
  "quarterly",
  "semiannual",
  "annual",
];

export const BILLING_PERIOD_MONTHS: Record<BillingPeriod, number> = {
  monthly: 1,
  quarterly: 3,
  semiannual: 6,
  annual: 12,
};

export const BILLING_PERIOD_LABELS: Record<BillingPeriod, string> = {
  monthly: "Mensual",
  quarterly: "Trimestral",
  semiannual: "Semestral",
  annual: "Anual",
};

export const BILLING_PERIOD_OPTIONS: Array<{
  value: BillingPeriod;
  label: string;
  shortLabel: string;
  months: number;
  description: string;
}> = [
  {
    value: "monthly",
    label: "Mensual (1 mes)",
    shortLabel: "Mensual",
    months: 1,
    description: "Agrupa renovaciones de 1 mes calendario.",
  },
  {
    value: "quarterly",
    label: "Trimestral (3 meses)",
    shortLabel: "Trimestral",
    months: 3,
    description: "Agrupa renovaciones de un trimestre completo (3 meses).",
  },
  {
    value: "semiannual",
    label: "Semestral (6 meses)",
    shortLabel: "Semestral",
    months: 6,
    description: "Agrupa renovaciones de un semestre completo (6 meses).",
  },
  {
    value: "annual",
    label: "Anual (12 meses)",
    shortLabel: "Anual",
    months: 12,
    description: "Agrupa renovaciones de un año completo (12 meses).",
  },
];

const SHORT_MONTHS_ES = [
  "Ene",
  "Feb",
  "Mar",
  "Abr",
  "May",
  "Jun",
  "Jul",
  "Ago",
  "Sep",
  "Oct",
  "Nov",
  "Dic",
];

export function isBillingPeriod(value: unknown): value is BillingPeriod {
  return (
    value === "monthly" ||
    value === "quarterly" ||
    value === "semiannual" ||
    value === "annual"
  );
}

export function normalizeBillingPeriod(
  raw: unknown,
  fallback: BillingPeriod = "monthly",
): BillingPeriod {
  const s = String(raw ?? "")
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .toLowerCase()
    .trim();

  if (s === "monthly" || s === "mensual" || s === "mes" || s === "1m" || /^1\s*mes(?:es)?$/.test(s)) {
    return "monthly";
  }
  if (
    s === "quarterly" ||
    s === "trimestral" ||
    s === "trimestre" ||
    s === "3m" ||
    /^3\s*mes(?:es)?$/.test(s)
  ) {
    return "quarterly";
  }
  if (
    s === "semiannual" ||
    s === "semestral" ||
    s === "semestre" ||
    s === "6m" ||
    /^6\s*mes(?:es)?$/.test(s)
  ) {
    return "semiannual";
  }
  if (
    s === "annual" ||
    s === "yearly" ||
    s === "anual" ||
    s === "ano" ||
    s === "12m" ||
    /^12\s*mes(?:es)?$/.test(s)
  ) {
    return "annual";
  }
  return fallback;
}

export function formatBillingPeriodLabel(raw: unknown): string {
  if (raw == null || raw === "") return "";
  return BILLING_PERIOD_LABELS[normalizeBillingPeriod(raw, "annual")];
}

const MEXICO_YMD_FORMATTER = new Intl.DateTimeFormat("en-CA", {
  timeZone: "America/Mexico_City",
  year: "numeric",
  month: "2-digit",
  day: "2-digit",
});

/**
 * Extrae `{ year, monthIndex, day }` (monthIndex 0..11) respetando:
 * - Fechas puras `YYYY-MM` o `YYYY-MM-DD` literalmente (sin desplazar por zona horaria).
 * - Timestamps ISO con hora o `Date` en horario de Ciudad de México (`America/Mexico_City`).
 */
export function extractMexicoDateParts(raw: string | Date): {
  year: number;
  monthIndex: number;
  day: number;
} {
  if (typeof raw === "string") {
    const trimmed = raw.trim();
    const dateOnlyMatch = trimmed.match(/^(\d{4})-(0[1-9]|1[0-2])(?:-(\d{2}))?$/);
    if (dateOnlyMatch) {
      return {
        year: Number(dateOnlyMatch[1]),
        monthIndex: Number(dateOnlyMatch[2]) - 1,
        day: dateOnlyMatch[3] ? Number(dateOnlyMatch[3]) : 1,
      };
    }
    const parsed = new Date(trimmed);
    const safe = Number.isNaN(parsed.getTime()) ? new Date() : parsed;
    const parts = MEXICO_YMD_FORMATTER.formatToParts(safe);
    const year = Number(parts.find((p) => p.type === "year")?.value ?? safe.getUTCFullYear());
    const month1 = Number(parts.find((p) => p.type === "month")?.value ?? safe.getUTCMonth() + 1);
    const day = Number(parts.find((p) => p.type === "day")?.value ?? safe.getUTCDate());
    return { year, monthIndex: month1 - 1, day };
  }

  const safe = Number.isNaN(raw.getTime()) ? new Date() : raw;
  const parts = MEXICO_YMD_FORMATTER.formatToParts(safe);
  const year = Number(parts.find((p) => p.type === "year")?.value ?? safe.getUTCFullYear());
  const month1 = Number(parts.find((p) => p.type === "month")?.value ?? safe.getUTCMonth() + 1);
  const day = Number(parts.find((p) => p.type === "day")?.value ?? safe.getUTCDate());
  return { year, monthIndex: month1 - 1, day };
}

/**
 * Extrae `{ year, monthIndex }` (0..11) respetando horario de Ciudad de México.
 */
export function extractMexicoYearMonth(raw: string | Date): {
  year: number;
  monthIndex: number;
} {
  const { year, monthIndex } = extractMexicoDateParts(raw);
  return { year, monthIndex };
}

/**
 * Calcula la fecha del PRIMER cobro de renovación desde una venta (siempre día 1 en hora CDMX):
 * - Mensual (`1 mes`):
 *   - Si la compra se hizo del día 1 al 15: se cobra el 1ero del mes siguiente (+1 mes).
 *   - Si pasó del día 15 (16 al 31): se brinca al 1ero del 2do mes siguiente (+2 meses).
 *     Ej.: compra el 16 de enero → primer cobro el 1ero de marzo.
 * - Trimestral (3), Semestral (6) y Anual (12): siempre +3, +6 o +12 meses (día 1).
 */
export function computeInitialRenewalDateFromSale(
  saleDate: string | Date,
  period: BillingPeriod,
): string {
  const { year, monthIndex, day } = extractMexicoDateParts(saleDate);
  const monthsToAdd =
    period === "monthly" ? (day > 15 ? 2 : 1) : (BILLING_PERIOD_MONTHS[period] ?? 12);
  const next = new Date(Date.UTC(year, monthIndex + monthsToAdd, 1));
  return next.toISOString().slice(0, 10);
}

/** Calcula la próxima fecha de renovación desde una compra/alta (siempre el día 1 en hora CDMX). */
export function getNextRenewalDateForPeriod(
  period: BillingPeriod,
  from: Date = new Date(),
): string {
  return computeInitialRenewalDateFromSale(from, period);
}

export interface BillingCycleBounds {
  cycle: BillingPeriod;
  months: number;
  startMonth: string; // YYYY-MM
  start: string; // YYYY-MM-01
  end: string; // YYYY-MM-DD (último día del ciclo)
  periodKey: string; // clave idempotente para renewal_invoice_runs.target_month / group_key
  label: string; // ej. "Ene–Mar 2027 (Trimestral)"
}

/**
 * Calcula el rango exacto de fechas y la clave idempotente de un ciclo de facturación
 * (`monthly`, `quarterly`, `semiannual` o `annual`) a partir del mes inicial (`YYYY-MM`).
 */
export function getBillingCycleBounds(
  startMonth: string,
  cycle: BillingPeriod = "monthly",
): BillingCycleBounds {
  const match = startMonth.trim().match(/^(\d{4})-(0[1-9]|1[0-2])$/);
  if (!match) {
    throw new Error("Mes inicial inválido. Usa el formato YYYY-MM.");
  }

  const year = Number(match[1]);
  const month1 = Number(match[2]); // 1..12
  const months = BILLING_PERIOD_MONTHS[cycle] ?? 1;

  const startDate = new Date(Date.UTC(year, month1 - 1, 1));
  const endMonthDate = new Date(Date.UTC(year, month1 - 1 + months, 0)); // último día del mes final

  const startStr = startDate.toISOString().slice(0, 10);
  const endStr = endMonthDate.toISOString().slice(0, 10);

  const startMonthLabel = SHORT_MONTHS_ES[startDate.getUTCMonth()] ?? "";
  const endMonthLabel = SHORT_MONTHS_ES[endMonthDate.getUTCMonth()] ?? "";
  const startYear = startDate.getUTCFullYear();
  const endYear = endMonthDate.getUTCFullYear();

  let periodKey: string;
  let label: string;

  if (cycle === "monthly") {
    // Mantiene compatibilidad exacta con registros existentes YYYY-MM
    periodKey = `${startYear}-${String(month1).padStart(2, "0")}`;
    label = `${startMonthLabel} ${startYear} (Mensual)`;
  } else if (cycle === "quarterly") {
    if (month1 === 1 || month1 === 4 || month1 === 7 || month1 === 10) {
      const q = Math.floor((month1 - 1) / 3) + 1;
      periodKey = `${startYear}-Q${q}`;
    } else {
      periodKey = `${startYear}-${String(month1).padStart(2, "0")}_3m`;
    }
    label =
      startYear === endYear
        ? `${startMonthLabel}–${endMonthLabel} ${startYear} (Trimestral)`
        : `${startMonthLabel} ${startYear}–${endMonthLabel} ${endYear} (Trimestral)`;
  } else if (cycle === "semiannual") {
    if (month1 === 1 || month1 === 7) {
      const s = month1 === 1 ? 1 : 2;
      periodKey = `${startYear}-S${s}`;
    } else {
      periodKey = `${startYear}-${String(month1).padStart(2, "0")}_6m`;
    }
    label =
      startYear === endYear
        ? `${startMonthLabel}–${endMonthLabel} ${startYear} (Semestral)`
        : `${startMonthLabel} ${startYear}–${endMonthLabel} ${endYear} (Semestral)`;
  } else {
    if (month1 === 1) {
      periodKey = `${startYear}`;
    } else {
      periodKey = `${startYear}-${String(month1).padStart(2, "0")}_12m`;
    }
    label =
      startYear === endYear
        ? `${startYear} (Anual)`
        : `${startMonthLabel} ${startYear}–${endMonthLabel} ${endYear} (Anual)`;
  }

  return {
    cycle,
    months,
    startMonth: `${startYear}-${String(month1).padStart(2, "0")}`,
    start: startStr,
    end: endStr,
    periodKey,
    label,
  };
}
