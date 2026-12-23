import { normalizeBillingPeriod } from "@/lib/billing-period";
import { generateUnitReportPdfBytes, type ReportPeriodKey } from "@/lib/report-pdf.server";
import { wialonCall, type WialonHost } from "@/lib/wialon.server";

export type ScheduleFrequency =
  | "daily"
  | "weekly"
  | "monthly"
  | "monthly_last_friday"
  | "quarterly"
  | "semiannual"
  | "annual";

export interface ScheduleTiming {
  frequency: ScheduleFrequency;
  dayOfWeek?: number | null | undefined;
  dayOfMonth?: number | null | undefined;
  sendHour: number;
  sendMinute: number;
}

const MEXICO_UTC_OFFSET_HOURS = 6; // America/Mexico_City (UTC-6 permanente)

/** Devuelve el número de día del último viernes del mes (`month` es 0-indexed: 0..11). */
export function getLastFridayOfMonth(year: number, month: number): number {
  const lastDay = new Date(Date.UTC(year, month + 1, 0));
  const lastDate = lastDay.getUTCDate();
  const lastDow = lastDay.getUTCDay(); // 0=Dom .. 5=Vie .. 6=Sáb
  const back = (lastDow - 5 + 7) % 7;
  return lastDate - back;
}

export function getMexicoCalendarContext(from: Date = new Date()) {
  const localNow = new Date(from.getTime() - MEXICO_UTC_OFFSET_HOURS * 3_600_000);
  const year = localNow.getUTCFullYear();
  const month = localNow.getUTCMonth();
  const day = localNow.getUTCDate();
  const dow = localNow.getUTCDay();
  const lastFridayDay = getLastFridayOfMonth(year, month);
  return {
    year,
    month,
    day,
    isFriday: dow === 5,
    isLastFridayOfMonth: day === lastFridayDay,
    lastFridayDay,
  };
}

/** Calcula la próxima fecha de ejecución en UTC correspondiente a hora local de México. */
export function computeNextRunAt(timing: ScheduleTiming, from: Date = new Date()): string {
  const localNowMs = from.getTime() - MEXICO_UTC_OFFSET_HOURS * 3_600_000;
  const localNow = new Date(localNowMs);
  const year = localNow.getUTCFullYear();
  const month = localNow.getUTCMonth();
  const day = localNow.getUTCDate();

  const makeUtcFromLocal = (y: number, m: number, d: number) =>
    new Date(Date.UTC(y, m, d, timing.sendHour + MEXICO_UTC_OFFSET_HOURS, timing.sendMinute, 0, 0));

  let candidate = makeUtcFromLocal(year, month, day);

  if (timing.frequency === "daily") {
    if (candidate.getTime() <= from.getTime()) {
      candidate = makeUtcFromLocal(year, month, day + 1);
    }
    return candidate.toISOString();
  }

  if (timing.frequency === "weekly") {
    const targetDow = Math.max(0, Math.min(6, timing.dayOfWeek ?? 5)); // Viernes por defecto
    const currentDow = localNow.getUTCDay();
    let delta = (targetDow - currentDow + 7) % 7;
    candidate = makeUtcFromLocal(year, month, day + delta);
    if (candidate.getTime() <= from.getTime()) {
      delta += 7;
      candidate = makeUtcFromLocal(year, month, day + delta);
    }
    return candidate.toISOString();
  }

  if (timing.frequency === "monthly_last_friday") {
    const lastFri = getLastFridayOfMonth(year, month);
    candidate = makeUtcFromLocal(year, month, lastFri);
    if (candidate.getTime() <= from.getTime()) {
      const nextMonthRef = new Date(Date.UTC(year, month + 1, 1));
      const nextLastFri = getLastFridayOfMonth(
        nextMonthRef.getUTCFullYear(),
        nextMonthRef.getUTCMonth(),
      );
      candidate = makeUtcFromLocal(
        nextMonthRef.getUTCFullYear(),
        nextMonthRef.getUTCMonth(),
        nextLastFri,
      );
    }
    return candidate.toISOString();
  }

  const targetDom = Math.max(1, Math.min(28, timing.dayOfMonth ?? 1));
  const stepMonths =
    timing.frequency === "quarterly"
      ? 3
      : timing.frequency === "semiannual"
        ? 6
        : timing.frequency === "annual"
          ? 12
          : 1;
  candidate = makeUtcFromLocal(year, month, targetDom);
  if (candidate.getTime() <= from.getTime()) {
    candidate = makeUtcFromLocal(year, month + stepMonths, targetDom);
  }
  return candidate.toISOString();
}

export function isMissingTableError(error: { code?: string; message?: string } | null | undefined) {
  if (!error) return false;
  const msg = error.message ?? "";
  return (
    error.code === "42P01" ||
    error.code === "PGRST205" ||
    msg.includes("does not exist") ||
    msg.includes("Could not find the table")
  );
}

export function daysBetweenUtc(from: Date, to: Date) {
  const a = Date.UTC(from.getUTCFullYear(), from.getUTCMonth(), from.getUTCDate());
  const b = Date.UTC(to.getUTCFullYear(), to.getUTCMonth(), to.getUTCDate());
  return Math.round((b - a) / 86_400_000);
}

export interface RenewalPendingNotice {
  renewalId: string;
  customerName: string | null;
  customerEmail: string | null;
  customerNumber: number | null;
  variantName: string;
  platform: string | null;
  period: string;
  renewalDate: string;
  amount: number;
  unitName: string | null;
  imei: string | null;
  iccid: string | null;
  simPhone: string | null;
  templateName: "aviso-renovacion" | "aviso-adeudo";
  noticeKey: string;
  stageLabel: string;
  daysLeft?: number | undefined;
  daysOverdue?: number | undefined;
  stage?: "bloqueo" | "segundo-mes" | "baja" | undefined;
  alreadySent: boolean;
  recipients: string[];
  subject: string;
}

const REMINDER_DAYS = [10, 5, 3, 1];
const VENTAS_EMAIL = "ventas@orb-lite.com";

export function evaluateRenewalNotice(
  row: Record<string, unknown>,
  today: Date = new Date(),
): RenewalPendingNotice | null {
  if (!row["renewal_date"] || row["status"] === "baja" || row["status"] === "cancelada") {
    return null;
  }
  const renewalDateStr = String(row["renewal_date"]).slice(0, 10);
  const renewalDate = new Date(`${renewalDateStr}T00:00:00Z`);
  if (Number.isNaN(renewalDate.getTime())) return null;

  const diff = daysBetweenUtc(today, renewalDate);
  const overdue = -diff;
  const notices: string[] = Array.isArray(row["notices"]) ? row["notices"] : [];

  let templateName: "aviso-renovacion" | "aviso-adeudo" | null = null;
  let noticeKey = "";
  let stageLabel = "";
  let daysLeft: number | undefined;
  let daysOverdue: number | undefined;
  let stage: "bloqueo" | "segundo-mes" | "baja" | undefined;
  let subject = "";
  const variantName = String(row["variant_name"] ?? "Renovación de servicio");

  if (diff > 0 && REMINDER_DAYS.includes(diff)) {
    templateName = "aviso-renovacion";
    noticeKey = `prev-${renewalDateStr}-${diff}`;
    daysLeft = diff;
    stageLabel = `Vence en ${diff} día(s)`;
    subject = `Renovación en ${diff} día(s) — ${variantName}`;
  } else if (diff === 0) {
    templateName = "aviso-renovacion";
    noticeKey = `due-${renewalDateStr}`;
    daysLeft = 0;
    stageLabel = "Vence hoy";
    subject = `Renovación vence hoy — ${variantName}`;
  } else if (overdue >= 60) {
    templateName = "aviso-adeudo";
    noticeKey = `baja-${renewalDateStr}`;
    stage = "baja";
    daysOverdue = overdue;
    stageLabel = `Baja (${overdue}d atraso)`;
    subject = `Servicio dado de baja — ${variantName}`;
  } else if (overdue >= 30) {
    templateName = "aviso-adeudo";
    noticeKey = `segundo-mes-${renewalDateStr}`;
    stage = "segundo-mes";
    daysOverdue = overdue;
    stageLabel = `2° mes adeudo (${overdue}d)`;
    subject = `Aviso de cancelación — segundo mes de adeudo — ${variantName}`;
  } else if (overdue >= 20) {
    templateName = "aviso-adeudo";
    noticeKey = `bloqueo-${renewalDateStr}`;
    stage = "bloqueo";
    daysOverdue = overdue;
    stageLabel = `Bloqueo (${overdue}d atraso)`;
    subject = `Acceso bloqueado por falta de pago — ${variantName}`;
  }

  if (!templateName) return null;

  const recipients = [VENTAS_EMAIL];
  const custEmail = typeof row["customer_email"] === "string" ? row["customer_email"].trim() : "";
  if (
    custEmail &&
    /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(custEmail) &&
    custEmail.toLowerCase() !== VENTAS_EMAIL
  ) {
    recipients.push(custEmail);
  }

  return {
    renewalId: String(row["id"]),
    customerName: (row["customer_name"] as string | null) ?? null,
    customerEmail: custEmail || null,
    customerNumber: (row["customer_number"] as number | null) ?? null,
    variantName,
    platform: (row["platform"] as string | null) ?? null,
    period: normalizeBillingPeriod(row["renewal_period"], "annual"),
    renewalDate: renewalDateStr,
    amount: Number(row["amount"] ?? 0),
    unitName: (row["unit_name"] as string | null) ?? null,
    imei: (row["imei"] as string | null) ?? null,
    iccid: (row["iccid"] as string | null) ?? null,
    simPhone: (row["sim_phone"] as string | null) ?? null,
    templateName,
    noticeKey,
    stageLabel,
    daysLeft,
    daysOverdue,
    stage,
    alreadySent: notices.includes(noticeKey),
    recipients,
    subject,
  };
}

function haversineKm(lat1: number, lon1: number, lat2: number, lon2: number): number {
  const R = 6371;
  const toRad = (deg: number) => (deg * Math.PI) / 180;
  const dLat = toRad(lat2 - lat1);
  const dLon = toRad(lon2 - lon1);
  const a =
    Math.sin(dLat / 2) ** 2 +
    Math.cos(toRad(lat1)) * Math.cos(toRad(lat2)) * Math.sin(dLon / 2) ** 2;
  return 2 * R * Math.atan2(Math.sqrt(a), Math.sqrt(1 - a));
}

function computeTrackStats<
  T extends { time: number; lat: number | null; lon: number | null; speed: number | null },
>(rows: T[]) {
  let distanceKm = 0;
  let prev: T | null = null;
  for (const r of rows) {
    if (r.lat == null || r.lon == null || (r.lat === 0 && r.lon === 0)) continue;
    if (prev && prev.lat != null && prev.lon != null) {
      const d = haversineKm(prev.lat, prev.lon, r.lat, r.lon);
      // Filtrar saltos GPS imposibles (> 300 km en < 10 min)
      const dt = Math.max(1, r.time - prev.time);
      if (d < 300 || dt > 600) {
        distanceKm += d;
      }
    }
    prev = r;
  }
  const speeds = rows.map((r) => r.speed).filter((s): s is number => typeof s === "number");
  const maxSpeed = speeds.length > 0 ? Math.max(...speeds) : null;
  const avgSpeed =
    speeds.length > 0 ? Math.round(speeds.reduce((a, b) => a + b, 0) / speeds.length) : null;
  return {
    totalMessages: rows.length,
    distanceKm: Math.round(distanceKm * 10) / 10,
    maxSpeed,
    avgSpeed,
  };
}

export async function generateWialonScheduledReportPayload(params: {
  host: WialonHost;
  sid: string;
  unitId: number;
  unitName?: string | undefined;
  lookbackHours: number;
  includeSensors: boolean;
  includeCsv: boolean;
  resourceId?: number | null | undefined;
  templateId?: number | null | undefined;
  maxMessages?: number | undefined;
}) {
  const timeTo = Math.floor(Date.now() / 1000);
  const timeFrom = timeTo - Math.max(1, params.lookbackHours) * 3600;
  const withSensors = params.includeSensors && params.host === "full";
  const maxLoad = Math.min(5000, Math.max(500, params.maxMessages ?? 3000));

  type RawSensor = { id: number; n?: string; p?: string; m?: string };
  type RawMsg = {
    t?: number;
    pos?: { y?: number; x?: number; s?: number; c?: number } | null;
    p?: Record<string, unknown> | null;
  };

  const unit = await wialonCall<{
    item?: { nm?: string; sens?: Record<string, RawSensor> };
  }>(
    params.host,
    "core/search_item",
    { id: params.unitId, flags: 1 + 1024 + (withSensors ? 4096 : 0) },
    params.sid,
  );

  const unitName = unit.item?.nm || params.unitName || `Unidad ${params.unitId}`;
  const sensors = Object.values(unit.item?.sens ?? {}).filter((s) => s && s.n && s.p);

  const interval = await wialonCall<{ count?: number }>(
    params.host,
    "messages/load_interval",
    {
      itemId: params.unitId,
      timeFrom,
      timeTo,
      flags: 0,
      flagsMask: 0,
      loadCount: maxLoad,
    },
    params.sid,
  );

  const count = Math.min(interval.count ?? 0, maxLoad);
  const rows: Array<{
    time: number;
    timeLabel: string;
    lat: number | null;
    lon: number | null;
    speed: number | null;
    course: number | null;
    sensors: Record<string, number>;
  }> = [];

  if (count > 0) {
    const raw = await wialonCall<RawMsg[]>(
      params.host,
      "messages/get_messages",
      { indexFrom: 0, indexTo: count - 1 },
      params.sid,
    );

    for (const m of (Array.isArray(raw) ? raw : []).filter(
      (msg) => msg && msg.pos && msg.pos.y != null && msg.pos.x != null,
    )) {
      const t = m.t ?? 0;
      const msgSensors: Record<string, number> = {};
      const mParams = m.p ?? {};
      if (withSensors) {
        for (const s of sensors) {
          const val = Number(mParams[s.p as string]);
          if (Number.isFinite(val)) msgSensors[s.n as string] = val;
        }
      }
      rows.push({
        time: t,
        timeLabel: new Date(t * 1000).toLocaleString("es-MX", {
          timeZone: "America/Mexico_City",
          day: "2-digit",
          month: "2-digit",
          hour: "2-digit",
          minute: "2-digit",
        }),
        lat: m.pos?.y ?? null,
        lon: m.pos?.x ?? null,
        speed: m.pos?.s ?? null,
        course: m.pos?.c ?? null,
        sensors: msgSensors,
      });
    }
    rows.sort((a, b) => a.time - b.time);
  }

  try {
    await wialonCall(params.host, "messages/unload", {}, params.sid);
  } catch {
    // sin sesión activa
  }

  const tables: Array<{ label: string; header: string[]; rows: string[][] }> = [];
  if (params.resourceId && params.templateId) {
    try {
      await wialonCall(params.host, "report/cleanup_result", {}, params.sid).catch(() => {});
      const exec = await wialonCall<{
        reportResult?: {
          tables?: Array<{ label?: string; rows?: number; header?: string[] }>;
        };
      }>(
        params.host,
        "report/exec_report",
        {
          reportResourceId: params.resourceId,
          reportTemplateId: params.templateId,
          reportObjectId: params.unitId,
          reportObjectSecId: 0,
          interval: { from: timeFrom, to: timeTo, flags: 0 },
        },
        params.sid,
      );

      const rawTables = exec.reportResult?.tables ?? [];
      for (let i = 0; i < rawTables.length; i++) {
        const tbl = rawTables[i]!;
        const rowCount = Math.min(tbl.rows ?? 0, 200);
        if (rowCount === 0) continue;
        const resultRows = await wialonCall<
          Array<{ c?: Array<string | { t?: string } | number | null> }>
        >(
          params.host,
          "report/get_result_rows",
          { tableIndex: i, indexFrom: 0, indexTo: rowCount - 1 },
          params.sid,
        );
        const parsedRows = (Array.isArray(resultRows) ? resultRows : []).map((r) =>
          (r.c ?? []).map((cell) => {
            if (cell == null) return "";
            if (typeof cell === "object") return String(cell.t ?? "");
            return String(cell);
          }),
        );
        tables.push({
          label: tbl.label || `Tabla ${i + 1}`,
          header: tbl.header ?? [],
          rows: parsedRows,
        });
      }
      await wialonCall(params.host, "report/cleanup_result", {}, params.sid).catch(() => {});
    } catch (err) {
      console.warn("[ScheduledReport] No se pudo ejecutar plantilla Wialon:", err);
    }
  }

  const stats = computeTrackStats(rows);
  const sensorNames = withSensors
    ? Array.from(new Set(rows.flatMap((r) => Object.keys(r.sensors)))).slice(0, 8)
    : [];

  let csvContent: string | undefined;
  if (params.includeCsv) {
    const csvEscape = (v: unknown) => {
      const s = v == null ? "" : String(v);
      return /[",\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
    };
    const header = ["Hora", "Latitud", "Longitud", "Velocidad (km/h)", "Rumbo", ...sensorNames];
    const csvLines = [
      header.map(csvEscape).join(","),
      ...rows.map((r) =>
        [
          r.timeLabel,
          r.lat ?? "",
          r.lon ?? "",
          r.speed ?? "",
          r.course ?? "",
          ...sensorNames.map((n) => r.sensors[n] ?? ""),
        ]
          .map(csvEscape)
          .join(","),
      ),
    ];
    csvContent = `\uFEFF${csvLines.join("\r\n")}`;
  }

  return {
    timeTo,
    unitName,
    totalMessages: stats.totalMessages,
    distanceKm: stats.distanceKm,
    maxSpeed: stats.maxSpeed,
    avgSpeed: stats.avgSpeed,
    sensorNames,
    rows,
    sampleRows: rows.slice(-10).reverse(),
    tables,
    csvContent,
  };
}

const PERIOD_HOURS: Record<ReportPeriodKey, number> = {
  daily: 24,
  weekly: 168,
  monthly: 720,
  quarterly: 2160,
  semiannual: 4320,
  annual: 8760,
};

const PERIOD_META: Record<ReportPeriodKey, { label: string; periodLabel: string; slug: string }> = {
  daily: { label: "Diario", periodLabel: "Últimas 24 horas (Día)", slug: "diario" },
  weekly: { label: "Semanal", periodLabel: "Últimos 7 días (Semana)", slug: "semanal" },
  monthly: { label: "Mensual", periodLabel: "Últimos 30 días (Mes)", slug: "mensual" },
  quarterly: {
    label: "Trimestral",
    periodLabel: "Últimos 90 días (Trimestre)",
    slug: "trimestral",
  },
  semiannual: {
    label: "Semestral",
    periodLabel: "Últimos 180 días (Semestre)",
    slug: "semestral",
  },
  annual: { label: "Anual", periodLabel: "Últimos 365 días (Año)", slug: "anual" },
};

export interface PeriodSummaryItem {
  key: ReportPeriodKey;
  label: string;
  periodLabel: string;
  totalMessages: number;
  distanceKm: number;
  maxSpeed: number | null;
  avgSpeed: number | null;
}

/**
 * Carga el rango máximo solicitado una sola vez en Wialon y genera los PDFs correspondientes
 * por cada periodo solicitado (`daily`, `weekly`, `monthly`) + CSV opcional.
 */
export async function generateMultiPeriodUnitReport(params: {
  host: WialonHost;
  sid: string;
  unitId: number;
  unitName?: string | undefined;
  periods: ReportPeriodKey[];
  includeSensors: boolean;
  includeCsv: boolean;
  includePdf: boolean;
  resourceId?: number | null | undefined;
  templateId?: number | null | undefined;
}) {
  const uniquePeriods: ReportPeriodKey[] =
    params.periods.length > 0 ? Array.from(new Set(params.periods)) : ["daily"];
  const maxHours = Math.max(...uniquePeriods.map((p) => PERIOD_HOURS[p]));

  const basePayload = await generateWialonScheduledReportPayload({
    host: params.host,
    sid: params.sid,
    unitId: params.unitId,
    unitName: params.unitName,
    lookbackHours: maxHours,
    includeSensors: params.includeSensors,
    includeCsv: params.includeCsv,
    resourceId: params.resourceId,
    templateId: params.templateId,
    maxMessages: maxHours >= 720 ? 5000 : 3000,
  });

  const generatedAt = new Date().toLocaleString("es-MX", {
    timeZone: "America/Mexico_City",
    dateStyle: "medium",
    timeStyle: "short",
  });
  const dateTag = new Date().toISOString().slice(0, 10);
  const safeUnitFile =
    basePayload.unitName.replace(/[^a-zA-Z0-9_-]+/g, "-").slice(0, 40) || "unidad";
  const platform: "ORB-LITE" | "ORB-FULL" = params.host === "full" ? "ORB-FULL" : "ORB-LITE";

  const periodSummaries: PeriodSummaryItem[] = [];
  const attachments: Array<{
    filename: string;
    contentType: string;
    content: string | Uint8Array;
  }> = [];

  for (const periodKey of uniquePeriods) {
    const cutoff = basePayload.timeTo - PERIOD_HOURS[periodKey] * 3600;
    const slicedRows =
      PERIOD_HOURS[periodKey] === maxHours
        ? basePayload.rows
        : basePayload.rows.filter((r) => r.time >= cutoff);

    const stats = computeTrackStats(slicedRows);
    const meta = PERIOD_META[periodKey];
    periodSummaries.push({
      key: periodKey,
      label: meta.label,
      periodLabel: meta.periodLabel,
      totalMessages: stats.totalMessages,
      distanceKm: stats.distanceKm,
      maxSpeed: stats.maxSpeed,
      avgSpeed: stats.avgSpeed,
    });

    if (params.includePdf) {
      const pdfBytes = generateUnitReportPdfBytes({
        unitName: basePayload.unitName,
        platform,
        periodKey,
        periodLabel: meta.periodLabel,
        frequencyLabel: meta.label,
        generatedAt,
        totalMessages: stats.totalMessages,
        distanceKm: stats.distanceKm,
        maxSpeed: stats.maxSpeed,
        avgSpeed: stats.avgSpeed,
        sensorNames: basePayload.sensorNames,
        rows: slicedRows,
        tables: periodKey === uniquePeriods[uniquePeriods.length - 1] ? basePayload.tables : [],
      });
      attachments.push({
        filename: `reporte-${meta.slug}-${safeUnitFile}-${dateTag}.pdf`,
        contentType: "application/pdf",
        content: pdfBytes,
      });
    }
  }

  if (params.includeCsv && basePayload.csvContent) {
    attachments.push({
      filename: `reporte-datos-${safeUnitFile}-${dateTag}.csv`,
      contentType: "text/csv; charset=utf-8",
      content: basePayload.csvContent,
    });
  }

  const primarySummary = periodSummaries[0] ?? {
    key: "daily" as ReportPeriodKey,
    label: "Diario",
    periodLabel: "Últimas 24 horas",
    totalMessages: basePayload.totalMessages,
    distanceKm: basePayload.distanceKm,
    maxSpeed: basePayload.maxSpeed,
    avgSpeed: basePayload.avgSpeed,
  };

  return {
    unitName: basePayload.unitName,
    platform,
    generatedAt,
    periodSummaries,
    primarySummary,
    sensorNames: basePayload.sensorNames,
    sampleRows: basePayload.sampleRows,
    tables: basePayload.tables,
    attachments,
  };
}

export interface WialonAssignedUnit {
  id: number;
  name: string;
}

export interface WialonUserReportTarget {
  wialonUserId: number;
  wialonUsername: string;
  fullName: string | null;
  email: string | null;
  emailSource: "crm" | "wialon" | "none";
  assignedUnits: WialonAssignedUnit[];
}

function extractEmailFromWialonUser(raw: {
  prp?: Record<string, unknown> | null;
  flds?: Record<string, { n?: string; v?: string }> | Array<{ n?: string; v?: string }> | null;
}): string | null {
  const emailRegex = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
  const prp = raw.prp ?? {};
  for (const key of ["email", "mail", "e_mail", "correo"]) {
    const val = prp[key];
    if (typeof val === "string" && emailRegex.test(val.trim())) {
      return val.trim().toLowerCase();
    }
  }
  const fldsList = Array.isArray(raw.flds) ? raw.flds : Object.values(raw.flds ?? {});
  for (const fld of fldsList) {
    const val = typeof fld?.v === "string" ? fld.v.trim() : "";
    if (emailRegex.test(val)) {
      return val.toLowerCase();
    }
  }
  return null;
}

export async function resolveUserAssignedUnits(params: {
  host: WialonHost;
  sid: string;
  wialonUserId: number;
  unitMap?: Map<number, string> | undefined;
}): Promise<WialonAssignedUnit[]> {
  let unitMap = params.unitMap;
  if (!unitMap) {
    const unitsRes = await wialonCall<{ items?: Array<{ id: number; nm?: string }> }>(
      params.host,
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
        to: 500,
      },
      params.sid,
    );
    unitMap = new Map<number, string>();
    for (const u of unitsRes.items ?? []) {
      unitMap.set(u.id, u.nm ?? `Unidad ${u.id}`);
    }
  }

  try {
    const accessMap = await wialonCall<Record<string, number>>(
      params.host,
      "user/get_items_access",
      {
        userId: params.wialonUserId,
        itemSuperclass: "avl_unit",
        directAccess: false,
        flags: 1,
      },
      params.sid,
    );

    const assigned: WialonAssignedUnit[] = [];
    for (const [idStr, mask] of Object.entries(accessMap ?? {})) {
      const uid = Number(idStr);
      if (!Number.isFinite(uid) || Number(mask) <= 0) continue;
      const name = unitMap.get(uid);
      if (name) assigned.push({ id: uid, name });
    }
    assigned.sort((a, b) => a.name.localeCompare(b.name, "es"));
    return assigned;
  } catch {
    return [];
  }
}

export async function fetchWialonUsersWithAssignedUnits(params: {
  host: WialonHost;
  sid: string;
}): Promise<WialonUserReportTarget[]> {
  type RawUserItem = {
    id: number;
    nm?: string;
    crt?: number;
    prp?: Record<string, unknown> | null;
    flds?: Record<string, { n?: string; v?: string }> | Array<{ n?: string; v?: string }> | null;
  };

  const [usersRes, unitsRes] = await Promise.all([
    wialonCall<{ items?: RawUserItem[] }>(
      params.host,
      "core/search_items",
      {
        spec: {
          itemsType: "user",
          propName: "sys_name",
          propValueMask: "*",
          sortType: "sys_name",
        },
        force: 1,
        flags: 1 + 2 + 4 + 8,
        from: 0,
        to: 100,
      },
      params.sid,
    ),
    wialonCall<{ items?: Array<{ id: number; nm?: string }> }>(
      params.host,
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
        to: 500,
      },
      params.sid,
    ),
  ]);

  const unitMap = new Map<number, string>();
  for (const u of unitsRes.items ?? []) {
    unitMap.set(u.id, u.nm ?? `Unidad ${u.id}`);
  }

  const { supabaseAdmin } = await import("@/integrations/supabase/client.server");
  const { data: platformRows } = await supabaseAdmin
    .from("platform_users")
    .select("wialon_user_id, wialon_username, full_name, email")
    .eq("host", params.host);

  const byUserId = new Map<number, { email: string | null; fullName: string | null }>();
  const byUsername = new Map<string, { email: string | null; fullName: string | null }>();
  for (const row of platformRows ?? []) {
    const cleanEmail =
      typeof row.email === "string" && /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(row.email.trim())
        ? row.email.trim().toLowerCase()
        : null;
    const info = { email: cleanEmail, fullName: row.full_name ?? null };
    if (row.wialon_user_id) byUserId.set(Number(row.wialon_user_id), info);
    if (row.wialon_username) byUsername.set(row.wialon_username.toLowerCase(), info);
  }

  const users = (usersRes.items ?? []).slice(0, 60);
  const results: WialonUserReportTarget[] = [];

  for (let i = 0; i < users.length; i += 5) {
    const batch = users.slice(i, i + 5);
    const resolvedBatch = await Promise.all(
      batch.map(async (u): Promise<WialonUserReportTarget> => {
        const wialonUsername = u.nm ?? `usuario_${u.id}`;
        const dbInfo = byUserId.get(u.id) ?? byUsername.get(wialonUsername.toLowerCase());
        const wialonEmail = extractEmailFromWialonUser(u);
        const email = dbInfo?.email ?? wialonEmail ?? null;
        const emailSource: "crm" | "wialon" | "none" = dbInfo?.email
          ? "crm"
          : wialonEmail
            ? "wialon"
            : "none";
        const assignedUnits = await resolveUserAssignedUnits({
          host: params.host,
          sid: params.sid,
          wialonUserId: u.id,
          unitMap,
        });
        return {
          wialonUserId: u.id,
          wialonUsername,
          fullName: dbInfo?.fullName ?? null,
          email,
          emailSource,
          assignedUnits,
        };
      }),
    );
    results.push(...resolvedBatch);
  }

  return results;
}

/**
 * Genera 1 PDF separado POR CADA unidad asignada a un usuario Wialon
 * para los periodos solicitados (`daily`, `weekly`, `monthly`).
 */
export async function generateAssignedUnitsReportBundle(params: {
  host: WialonHost;
  sid: string;
  wialonUserId: number;
  wialonUsername: string;
  periods: ReportPeriodKey[];
  includeSensors: boolean;
  includePdf: boolean;
  resourceId?: number | null | undefined;
  templateId?: number | null | undefined;
}) {
  const assignedUnits = await resolveUserAssignedUnits({
    host: params.host,
    sid: params.sid,
    wialonUserId: params.wialonUserId,
  });

  if (assignedUnits.length === 0) {
    throw new Error(
      `El usuario Wialon '${params.wialonUsername}' no tiene unidades asignadas en esta plataforma.`,
    );
  }

  const generatedAt = new Date().toLocaleString("es-MX", {
    timeZone: "America/Mexico_City",
    dateStyle: "medium",
    timeStyle: "short",
  });

  const attachments: Array<{
    filename: string;
    contentType: string;
    content: string | Uint8Array;
  }> = [];
  const unitSummaries: Array<{
    unitName: string;
    totalMessages: number;
    distanceKm: number;
    maxSpeed: number | null;
    avgSpeed: number | null;
    pdfFileName?: string | undefined;
  }> = [];

  for (const unit of assignedUnits) {
    const unitBundle = await generateMultiPeriodUnitReport({
      host: params.host,
      sid: params.sid,
      unitId: unit.id,
      unitName: unit.name,
      periods: params.periods,
      includeSensors: params.includeSensors,
      includeCsv: false,
      includePdf: params.includePdf,
      resourceId: params.resourceId,
      templateId: params.templateId,
    });

    attachments.push(...unitBundle.attachments);
    const pdfNames = unitBundle.attachments
      .filter((a) => a.contentType === "application/pdf")
      .map((a) => a.filename);

    unitSummaries.push({
      unitName: unitBundle.unitName,
      totalMessages: unitBundle.primarySummary.totalMessages,
      distanceKm: unitBundle.primarySummary.distanceKm,
      maxSpeed: unitBundle.primarySummary.maxSpeed,
      avgSpeed: unitBundle.primarySummary.avgSpeed,
      ...(pdfNames.length > 0 ? { pdfFileName: pdfNames.join(", ") } : {}),
    });
  }

  const totalMessages = unitSummaries.reduce((acc, u) => acc + u.totalMessages, 0);
  const totalDistanceKm =
    Math.round(unitSummaries.reduce((acc, u) => acc + u.distanceKm, 0) * 10) / 10;
  const maxSpeeds = unitSummaries
    .map((u) => u.maxSpeed)
    .filter((v): v is number => typeof v === "number");
  const avgSpeeds = unitSummaries
    .map((u) => u.avgSpeed)
    .filter((v): v is number => typeof v === "number");

  return {
    assignedUnits,
    unitSummaries,
    attachments,
    generatedAt,
    totalMessages,
    totalDistanceKm,
    maxSpeed: maxSpeeds.length > 0 ? Math.max(...maxSpeeds) : null,
    avgSpeed:
      avgSpeeds.length > 0
        ? Math.round(avgSpeeds.reduce((a, b) => a + b, 0) / avgSpeeds.length)
        : null,
  };
}
