import { createServerFn } from "@tanstack/react-start";
import { z } from "zod";
import { requireSupabaseAuth } from "@/integrations/supabase/auth-middleware";
import {
  computeNextRunAt,
  evaluateRenewalNotice,
  fetchWialonUsersWithAssignedUnits,
  getMexicoCalendarContext,
  isMissingTableError,
  type RenewalPendingNotice,
} from "@/lib/scheduled-emails.server";
import { wialonCall, type WialonHost } from "@/lib/wialon.server";

const ALLOWED_CRM_EMAILS = ["ventas@orb-lite.com", "isaacgomezestrada60@gmail.com"];

function assertCrmUser(context: unknown) {
  const ctx = context as { claims?: Record<string, unknown> } | null | undefined;
  const email = String(ctx?.claims?.["email"] ?? "ventas@orb-lite.com").toLowerCase();
  if (!ALLOWED_CRM_EMAILS.includes(email)) {
    throw new Error("Acceso restringido al CRM");
  }
}

async function resolveWialonSid(host: WialonHost, providedSid?: string) {
  let activeSid = providedSid?.trim() || "";
  let userName = "";

  if (!activeSid) {
    const serverToken =
      (host === "full" ? process.env["WIALON_FULL_TOKEN"] : process.env["WIALON_LITE_TOKEN"]) ||
      process.env["WIALON_SERVICE_TOKEN"] ||
      "";
    if (serverToken) {
      try {
        const loginRes = await wialonCall<{ eid?: string; au?: string }>(host, "token/login", {
          token: serverToken,
          fl: 1,
        });
        activeSid = loginRes.eid ?? "";
        userName = loginRes.au ?? "";
      } catch {
        activeSid = "";
      }
    }
  }

  return { activeSid, userName };
}

const scheduleSchema = z.object({
  id: z.string().uuid().optional(),
  targetType: z.enum(["unit", "wialon_user"]).default("unit"),
  wialonUserId: z.number().int().positive().nullish(),
  wialonUsername: z.string().trim().min(1).default("crm-admin"),
  host: z.enum(["lite", "full"]),
  unitId: z.number().int().min(0),
  unitName: z.string().trim().min(1).max(160),
  templateResourceId: z.number().int().positive().nullish(),
  templateId: z.number().int().positive().nullish(),
  templateName: z.string().trim().max(160).nullish(),
  frequency: z.enum([
    "daily",
    "weekly",
    "monthly",
    "monthly_last_friday",
    "quarterly",
    "semiannual",
    "annual",
  ]),
  dayOfWeek: z.number().int().min(0).max(6).nullish(),
  dayOfMonth: z.number().int().min(1).max(28).nullish(),
  sendHour: z.number().int().min(0).max(23),
  sendMinute: z.number().int().min(0).max(59),
  lookbackHours: z.number().int().min(1).max(8760).default(24),
  recipients: z.array(z.string().trim().email()).min(1).max(20),
  includeSensors: z.boolean().default(true),
  includeCsv: z.boolean().default(true),
  includePdf: z.boolean().default(true),
  enabled: z.boolean().default(true),
});

export const getRenewalDispatchQueue = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .validator((input: unknown) => z.object({}).optional().parse(input))
  .handler(async ({ context }) => {
    assertCrmUser(context);
    const { supabaseAdmin } = await import("@/integrations/supabase/client.server");
    const { data, error } = await supabaseAdmin
      .from("renovaciones")
      .select("*")
      .neq("status", "baja")
      .order("renewal_date", { ascending: true });

    if (error) {
      throw new Error(error.message);
    }

    const today = new Date();
    const pending: RenewalPendingNotice[] = [];
    for (const row of data ?? []) {
      const evaluated = evaluateRenewalNotice(row, today);
      if (evaluated) pending.push(evaluated);
    }

    let logs: Array<{
      id: string;
      category?: string;
      subject: string;
      status: string;
      recipients?: string[];
      created_at?: string;
    }> = [];
    let logsTableMissing = false;
    const { data: logRows, error: logErr } = await supabaseAdmin
      .from("email_dispatch_logs")
      .select("*")
      .order("created_at", { ascending: false })
      .limit(30);

    if (isMissingTableError(logErr)) {
      logsTableMissing = true;
    } else if (!logErr && logRows) {
      logs = logRows;
    }

    return {
      dueNotices: pending.filter((p) => !p.alreadySent),
      sentNotices: pending.filter((p) => p.alreadySent),
      logs,
      logsTableMissing,
    };
  });

export const listReportSchedules = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .validator((input: unknown) =>
    z
      .object({
        host: z.enum(["lite", "full"]).optional(),
      })
      .optional()
      .parse(input),
  )
  .handler(async ({ data, context }) => {
    assertCrmUser(context);
    const { supabaseAdmin } = await import("@/integrations/supabase/client.server");
    let query = supabaseAdmin
      .from("scheduled_reports")
      .select("*")
      .order("created_at", { ascending: false });

    if (data?.host) {
      query = query.eq("host", data.host);
    }

    const { data: rows, error } = await query;

    if (isMissingTableError(error)) {
      return {
        schedules: [],
        logs: [],
        migrationRequired: true as const,
        calendarContext: getMexicoCalendarContext(),
      };
    }
    if (error) {
      throw new Error(error.message);
    }

    const { data: logs } = await supabaseAdmin
      .from("email_dispatch_logs")
      .select("*")
      .order("created_at", { ascending: false })
      .limit(30);

    return {
      schedules: rows ?? [],
      logs: logs ?? [],
      migrationRequired: false as const,
      calendarContext: getMexicoCalendarContext(),
    };
  });

export const saveReportSchedule = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .validator((input: unknown) => scheduleSchema.parse(input))
  .handler(async ({ data, context }) => {
    assertCrmUser(context);
    const { supabaseAdmin } = await import("@/integrations/supabase/client.server");
    const effectiveDayOfWeek = data.frequency === "weekly" ? (data.dayOfWeek ?? 5) : null;
    const nextRunAt = computeNextRunAt({
      frequency: data.frequency,
      dayOfWeek: effectiveDayOfWeek,
      dayOfMonth: data.dayOfMonth,
      sendHour: data.sendHour,
      sendMinute: data.sendMinute,
    });

    const payload = {
      target_type: data.targetType,
      wialon_user_id: data.wialonUserId ?? null,
      wialon_username: data.wialonUsername,
      host: data.host,
      unit_id: data.unitId,
      unit_name: data.unitName,
      template_resource_id: data.templateResourceId ?? null,
      template_id: data.templateId ?? null,
      template_name: data.templateName ?? null,
      frequency: data.frequency,
      day_of_week: effectiveDayOfWeek,
      day_of_month: data.dayOfMonth ?? null,
      send_hour: data.sendHour,
      send_minute: data.sendMinute,
      timezone: "America/Mexico_City",
      lookback_hours: data.lookbackHours,
      recipients: data.recipients,
      include_sensors: data.includeSensors,
      include_csv: data.includeCsv,
      include_pdf: data.includePdf,
      enabled: data.enabled,
      next_run_at: nextRunAt,
      updated_at: new Date().toISOString(),
    };

    if (data.id) {
      const { data: updated, error } = await supabaseAdmin
        .from("scheduled_reports")
        .update(payload)
        .eq("id", data.id)
        .select("*")
        .single();
      if (error) throw new Error(error.message);
      return { schedule: updated };
    }

    const { data: inserted, error } = await supabaseAdmin
      .from("scheduled_reports")
      .insert(payload)
      .select("*")
      .single();

    if (isMissingTableError(error)) {
      throw new Error(
        "Falta aplicar la migración SQL 20261215000000_scheduled_emails_and_crons.sql en Supabase.",
      );
    }
    if (error) throw new Error(error.message);
    return { schedule: inserted };
  });

/**
 * Crea o actualiza en un clic la cadencia completa de 3 periodos por unidad
 * (Diario 24h, Semanal cada Viernes 7d, Mensual último Viernes 30d) con PDF habilitado.
 */
export const saveUnitCadenceBundle = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .validator((input: unknown) =>
    z
      .object({
        host: z.enum(["lite", "full"]),
        wialonUsername: z.string().trim().min(1).default("crm-admin"),
        units: z
          .array(
            z.object({
              id: z.number().int().positive(),
              name: z.string().trim().min(1).max(160),
            }),
          )
          .min(1)
          .max(300),
        templateResourceId: z.number().int().positive().nullish(),
        templateId: z.number().int().positive().nullish(),
        templateName: z.string().trim().max(160).nullish(),
        sendHour: z.number().int().min(0).max(23).default(8),
        sendMinute: z.number().int().min(0).max(59).default(0),
        recipients: z.array(z.string().trim().email()).min(1).max(20),
        includeSensors: z.boolean().default(true),
        includeCsv: z.boolean().default(true),
      })
      .parse(input),
  )
  .handler(async ({ data, context }) => {
    assertCrmUser(context);
    const { supabaseAdmin } = await import("@/integrations/supabase/client.server");

    const { data: existingRows, error: fetchErr } = await supabaseAdmin
      .from("scheduled_reports")
      .select("id, unit_id, frequency, target_type")
      .eq("host", data.host)
      .eq("target_type", "unit");

    if (isMissingTableError(fetchErr)) {
      throw new Error(
        "Falta aplicar la migración SQL 20261215000000_scheduled_emails_and_crons.sql en Supabase.",
      );
    }
    if (fetchErr) throw new Error(fetchErr.message);

    const existingMap = new Map<string, string>();
    for (const r of existingRows ?? []) {
      existingMap.set(`${r.unit_id}:${r.frequency}`, r.id);
    }

    const cadenceDefs: Array<{
      frequency: "daily" | "weekly" | "monthly_last_friday";
      dayOfWeek: number | null;
      lookbackHours: number;
    }> = [
      { frequency: "daily", dayOfWeek: null, lookbackHours: 24 },
      { frequency: "weekly", dayOfWeek: 5, lookbackHours: 168 },
      { frequency: "monthly_last_friday", dayOfWeek: null, lookbackHours: 720 },
    ];

    let createdCount = 0;
    let updatedCount = 0;

    for (const unit of data.units) {
      for (const cadence of cadenceDefs) {
        const nextRunAt = computeNextRunAt({
          frequency: cadence.frequency,
          dayOfWeek: cadence.dayOfWeek,
          dayOfMonth: null,
          sendHour: data.sendHour,
          sendMinute: data.sendMinute,
        });

        const payload = {
          target_type: "unit",
          wialon_user_id: null,
          wialon_username: data.wialonUsername,
          host: data.host,
          unit_id: unit.id,
          unit_name: unit.name,
          template_resource_id: data.templateResourceId ?? null,
          template_id: data.templateId ?? null,
          template_name: data.templateName ?? null,
          frequency: cadence.frequency,
          day_of_week: cadence.dayOfWeek,
          day_of_month: null,
          send_hour: data.sendHour,
          send_minute: data.sendMinute,
          timezone: "America/Mexico_City",
          lookback_hours: cadence.lookbackHours,
          recipients: data.recipients,
          include_sensors: data.includeSensors,
          include_csv: data.includeCsv,
          include_pdf: true,
          enabled: true,
          next_run_at: nextRunAt,
          updated_at: new Date().toISOString(),
        };

        const existingId = existingMap.get(`${unit.id}:${cadence.frequency}`);
        if (existingId) {
          await supabaseAdmin.from("scheduled_reports").update(payload).eq("id", existingId);
          updatedCount += 1;
        } else {
          await supabaseAdmin.from("scheduled_reports").insert(payload);
          createdCount += 1;
        }
      }
    }

    return { ok: true as const, createdCount, updatedCount, unitsCount: data.units.length };
  });

export const toggleReportSchedule = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .validator((input: unknown) =>
    z.object({ id: z.string().uuid(), enabled: z.boolean() }).parse(input),
  )
  .handler(async ({ data, context }) => {
    assertCrmUser(context);
    const { supabaseAdmin } = await import("@/integrations/supabase/client.server");
    const { data: updated, error } = await supabaseAdmin
      .from("scheduled_reports")
      .update({ enabled: data.enabled, updated_at: new Date().toISOString() })
      .eq("id", data.id)
      .select("*")
      .single();
    if (error) throw new Error(error.message);
    return { schedule: updated };
  });

export const deleteReportSchedule = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .validator((input: unknown) => z.object({ id: z.string().uuid() }).parse(input))
  .handler(async ({ data, context }) => {
    assertCrmUser(context);
    const { supabaseAdmin } = await import("@/integrations/supabase/client.server");
    const { error } = await supabaseAdmin.from("scheduled_reports").delete().eq("id", data.id);
    if (error) throw new Error(error.message);
    return { ok: true as const };
  });

/**
 * Resuelve unidades y plantillas Wialon desde el CRM.
 */
export const crmGetWialonReportContext = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .validator((input: unknown) =>
    z
      .object({
        host: z.enum(["lite", "full"]),
        sid: z.string().optional(),
      })
      .parse(input),
  )
  .handler(async ({ data, context }) => {
    assertCrmUser(context);
    const host = data.host as WialonHost;
    const { activeSid, userName } = await resolveWialonSid(host, data.sid);

    if (!activeSid) {
      return {
        connected: false as const,
        host,
        sid: "",
        userName: "",
        units: [] as Array<{ id: number; name: string }>,
        templates: [] as Array<{
          resourceId: number;
          resourceName: string;
          templateId: number;
          name: string;
        }>,
      };
    }

    const unitsRes = await wialonCall<{ items?: Array<{ id: number; nm?: string }> }>(
      host,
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
        to: 300,
      },
      activeSid,
    );

    const units = (unitsRes.items ?? []).map((u) => ({
      id: u.id,
      name: u.nm ?? `Unidad ${u.id}`,
    }));

    type ResourceItem = {
      id: number;
      nm?: string;
      rep?:
        | Record<string, { id: number; n?: string; ct?: string }>
        | Array<{ id: number; n?: string; ct?: string }>
        | null;
    };

    const resItems = await wialonCall<{ items?: ResourceItem[] }>(
      host,
      "core/search_items",
      {
        spec: {
          itemsType: "avl_resource",
          propName: "sys_name",
          propValueMask: "*",
          sortType: "sys_name",
        },
        force: 1,
        flags: 1 + 256 + 8192,
        from: 0,
        to: 200,
      },
      activeSid,
    ).catch(() => ({ items: [] as ResourceItem[] }));

    const templates: Array<{
      resourceId: number;
      resourceName: string;
      templateId: number;
      name: string;
    }> = [];
    for (const r of resItems.items ?? []) {
      const list = Array.isArray(r.rep) ? r.rep : Object.values(r.rep ?? {});
      for (const tpl of list) {
        if (!tpl || typeof tpl.id !== "number") continue;
        if (tpl.ct && tpl.ct !== "avl_unit" && tpl.ct !== "avl_unit_group") continue;
        templates.push({
          resourceId: r.id,
          resourceName: r.nm ?? `Recurso ${r.id}`,
          templateId: tpl.id,
          name: tpl.n ?? `Reporte ${tpl.id}`,
        });
      }
    }

    return {
      connected: true as const,
      host,
      sid: activeSid,
      userName,
      units,
      templates,
    };
  });

/**
 * Lista todos los usuarios Wialon con su correo asignado y sus unidades asignadas en Wialon.
 */
export const crmListWialonUsersWithUnits = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .validator((input: unknown) =>
    z
      .object({
        host: z.enum(["lite", "full"]),
        sid: z.string().optional(),
      })
      .parse(input),
  )
  .handler(async ({ data, context }) => {
    assertCrmUser(context);
    const host = data.host as WialonHost;
    const { activeSid } = await resolveWialonSid(host, data.sid);
    if (!activeSid) {
      return { connected: false as const, users: [] };
    }
    const users = await fetchWialonUsersWithAssignedUnits({ host, sid: activeSid });
    return { connected: true as const, users };
  });

/**
 * Asigna/guarda un correo al usuario de Wialon (en Supabase `platform_users` y campo personalizado Wialon)
 * y opcionalmente programa su cadencia de PDFs separados por unidad (Diario, Viernes, Último Viernes).
 */
export const crmAssignWialonUserEmail = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .validator((input: unknown) =>
    z
      .object({
        host: z.enum(["lite", "full"]),
        sid: z.string().optional(),
        wialonUserId: z.number().int().positive(),
        wialonUsername: z.string().trim().min(1),
        fullName: z.string().trim().max(160).nullish(),
        email: z.string().trim().email("Correo inválido"),
        scheduleCadence: z.boolean().default(true),
        sendHour: z.number().int().min(0).max(23).default(8),
        sendMinute: z.number().int().min(0).max(59).default(0),
      })
      .parse(input),
  )
  .handler(async ({ data, context }) => {
    assertCrmUser(context);
    const { supabaseAdmin } = await import("@/integrations/supabase/client.server");
    const cleanEmail = data.email.trim().toLowerCase();

    // 1. Guardar o actualizar correo en `platform_users`
    const { data: existingUser } = await supabaseAdmin
      .from("platform_users")
      .select("id")
      .eq("host", data.host)
      .eq("wialon_user_id", data.wialonUserId)
      .maybeSingle();

    if (existingUser?.id) {
      await supabaseAdmin
        .from("platform_users")
        .update({
          email: cleanEmail,
          wialon_username: data.wialonUsername,
          ...(data.fullName ? { full_name: data.fullName } : {}),
          updated_at: new Date().toISOString(),
        })
        .eq("id", existingUser.id);
    } else {
      await supabaseAdmin.from("platform_users").insert({
        wialon_user_id: data.wialonUserId,
        wialon_username: data.wialonUsername,
        host: data.host,
        email: cleanEmail,
        full_name: data.fullName ?? data.wialonUsername,
        role: "cliente",
      });
    }

    // 2. Intentar sincronizar campo personalizado `correo` en Wialon (no bloqueante)
    const { activeSid } = await resolveWialonSid(data.host as WialonHost, data.sid);
    if (activeSid) {
      await wialonCall(
        data.host as WialonHost,
        "item/update_custom_field",
        {
          itemId: data.wialonUserId,
          id: 0,
          callMode: "create",
          n: "correo",
          v: cleanEmail,
        },
        activeSid,
      ).catch(() => {});
    }

    // 3. Programar cadencia completa (Diario + Viernes + Último Viernes) con PDF separado por unidad asignada
    let scheduledCount = 0;
    if (data.scheduleCadence) {
      const { data: existingSchedules, error: schedErr } = await supabaseAdmin
        .from("scheduled_reports")
        .select("id, frequency")
        .eq("host", data.host)
        .eq("target_type", "wialon_user")
        .eq("wialon_user_id", data.wialonUserId);

      if (isMissingTableError(schedErr)) {
        throw new Error(
          "Correo guardado, pero falta aplicar la migración SQL 20261215000000_scheduled_emails_and_crons.sql para activar la calendarización.",
        );
      }

      const existingByFreq = new Map<string, string>();
      for (const s of existingSchedules ?? []) {
        existingByFreq.set(s.frequency, s.id);
      }

      const cadences: Array<{
        frequency: "daily" | "weekly" | "monthly_last_friday";
        dayOfWeek: number | null;
        lookbackHours: number;
      }> = [
        { frequency: "daily", dayOfWeek: null, lookbackHours: 24 },
        { frequency: "weekly", dayOfWeek: 5, lookbackHours: 168 },
        { frequency: "monthly_last_friday", dayOfWeek: null, lookbackHours: 720 },
      ];

      for (const c of cadences) {
        const nextRunAt = computeNextRunAt({
          frequency: c.frequency,
          dayOfWeek: c.dayOfWeek,
          dayOfMonth: null,
          sendHour: data.sendHour,
          sendMinute: data.sendMinute,
        });

        const rowPayload = {
          target_type: "wialon_user",
          wialon_user_id: data.wialonUserId,
          wialon_username: data.wialonUsername,
          host: data.host,
          unit_id: 0,
          unit_name: `Unidades asignadas (${data.wialonUsername})`,
          frequency: c.frequency,
          day_of_week: c.dayOfWeek,
          day_of_month: null,
          send_hour: data.sendHour,
          send_minute: data.sendMinute,
          timezone: "America/Mexico_City",
          lookback_hours: c.lookbackHours,
          recipients: [cleanEmail],
          include_sensors: data.host === "full",
          include_csv: false,
          include_pdf: true,
          enabled: true,
          next_run_at: nextRunAt,
          updated_at: new Date().toISOString(),
        };

        const existingId = existingByFreq.get(c.frequency);
        if (existingId) {
          await supabaseAdmin.from("scheduled_reports").update(rowPayload).eq("id", existingId);
        } else {
          await supabaseAdmin.from("scheduled_reports").insert(rowPayload);
        }
        scheduledCount += 1;
      }
    }

    return { ok: true as const, email: cleanEmail, scheduledCount };
  });
