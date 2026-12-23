import * as React from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useServerFn } from "@tanstack/react-start";
import {
  AlertTriangle,
  CalendarClock,
  CheckCircle2,
  Clock,
  FileSpreadsheet,
  FileText,
  KeyRound,
  Layers,
  Mail,
  Pause,
  Play,
  Plus,
  RefreshCw,
  Save,
  Send,
  Sparkles,
  Trash2,
  Truck,
  Users,
} from "lucide-react";
import { toast } from "sonner";
import {
  GmailConfirmDialog,
  GmailConnectBar,
  type GmailConfirmItem,
} from "@/components/GmailConnectBar";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import { supabase } from "@/integrations/supabase/client";
import { useGmailAuth } from "@/lib/gmail-auth";
import type { ReportPeriodKey } from "@/lib/report-pdf.server";
import {
  crmAssignWialonUserEmail,
  crmGetWialonReportContext,
  crmListWialonUsersWithUnits,
  deleteReportSchedule,
  getRenewalDispatchQueue,
  listReportSchedules,
  saveReportSchedule,
  saveUnitCadenceBundle,
  toggleReportSchedule,
} from "@/lib/scheduled-emails.functions";
import type { RenewalPendingNotice, WialonUserReportTarget } from "@/lib/scheduled-emails.server";
import { useWialonSession } from "@/lib/wialon-session";
import { wialonLoginWithCredentials } from "@/lib/wialon.functions";

interface ScheduledReportRow {
  id: string;
  target_type?: "unit" | "wialon_user" | null;
  wialon_user_id?: number | null;
  wialon_username: string;
  host: "lite" | "full";
  unit_id: number;
  unit_name: string;
  template_resource_id: number | null;
  template_id: number | null;
  template_name: string | null;
  frequency:
    | "daily"
    | "weekly"
    | "monthly"
    | "monthly_last_friday"
    | "quarterly"
    | "semiannual"
    | "annual";
  day_of_week: number | null;
  day_of_month: number | null;
  send_hour: number;
  send_minute: number;
  lookback_hours: number;
  recipients: string[];
  include_sensors: boolean;
  include_csv: boolean;
  include_pdf?: boolean | null;
  enabled: boolean;
  next_run_at: string | null;
  last_sent_at: string | null;
  last_error: string | null;
}

interface DispatchLogRow {
  id: string;
  category?: string;
  subject: string;
  status: string;
  recipients?: string[];
  provider?: string;
  error_message?: string | null;
  created_at?: string;
}

interface TestResultRow {
  key: string;
  label: string;
  sent: boolean;
  id?: string | undefined;
  reason?: string | undefined;
}

const WEEKDAYS = [
  { value: "5", label: "Viernes (Semanal)" },
  { value: "1", label: "Lunes" },
  { value: "2", label: "Martes" },
  { value: "3", label: "Miércoles" },
  { value: "4", label: "Jueves" },
  { value: "6", label: "Sábado" },
  { value: "0", label: "Domingo" },
];

const FREQUENCY_LABEL: Record<ScheduledReportRow["frequency"], string> = {
  daily: "Diario",
  weekly: "Semanal (Viernes)",
  monthly_last_friday: "Mensual (Último viernes)",
  monthly: "Mensual (Día fijo)",
  quarterly: "Trimestral (3 meses)",
  semiannual: "Semestral (6 meses)",
  annual: "Anual (12 meses)",
};

function parseEmailList(raw: string): string[] {
  return Array.from(
    new Set(
      raw
        .split(/[\s,;]+/)
        .map((s) => s.trim().toLowerCase())
        .filter((s) => /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(s)),
    ),
  );
}

async function getCrmAccessToken(): Promise<string> {
  const { data } = await supabase.auth.getSession();
  const token = data.session?.access_token;
  if (!token) {
    throw new Error("Tu sesión del CRM expiró. Inicia sesión nuevamente.");
  }
  return token;
}

function formatCdmxDate(iso: string | null): string {
  if (!iso) return "—";
  try {
    return new Date(iso).toLocaleString("es-MX", {
      timeZone: "America/Mexico_City",
      day: "2-digit",
      month: "short",
      hour: "2-digit",
      minute: "2-digit",
    });
  } catch {
    return iso;
  }
}

export function CrmEmailSchedulerTab() {
  const queryClient = useQueryClient();
  const gmail = useGmailAuth();
  const portalWialonSession = useWialonSession();

  const fnGetContext = useServerFn(crmGetWialonReportContext);
  const fnListUsers = useServerFn(crmListWialonUsersWithUnits);
  const fnAssignUserEmail = useServerFn(crmAssignWialonUserEmail);
  const fnWialonLogin = useServerFn(wialonLoginWithCredentials);
  const fnListSchedules = useServerFn(listReportSchedules);
  const fnSaveSchedule = useServerFn(saveReportSchedule);
  const fnSaveCadenceBundle = useServerFn(saveUnitCadenceBundle);
  const fnToggleSchedule = useServerFn(toggleReportSchedule);
  const fnDeleteSchedule = useServerFn(deleteReportSchedule);
  const fnRenewalQueue = useServerFn(getRenewalDispatchQueue);

  const [host, setHost] = React.useState<"lite" | "full">("full");
  const [crmWialonAuth, setCrmWialonAuth] = React.useState<{
    host: "lite" | "full";
    sid: string;
    userName: string;
  } | null>(null);
  const [wialonUserInput, setWialonUserInput] = React.useState("");
  const [wialonPassInput, setWialonPassInput] = React.useState("");

  React.useEffect(() => {
    if (portalWialonSession?.host) {
      setHost(portalWialonSession.host);
    }
  }, [portalWialonSession?.host]);

  const activeSid = React.useMemo(() => {
    if (crmWialonAuth && crmWialonAuth.host === host) return crmWialonAuth.sid;
    if (portalWialonSession && portalWialonSession.host === host) return portalWialonSession.sid;
    return "";
  }, [crmWialonAuth, portalWialonSession, host]);

  const wialonCtxQuery = useQuery({
    queryKey: ["crm-wialon-report-context", host, activeSid],
    queryFn: () =>
      fnGetContext({
        data: {
          host,
          ...(activeSid ? { sid: activeSid } : {}),
        },
      }),
    staleTime: 60_000,
  });

  const resolvedSid = wialonCtxQuery.data?.sid || activeSid;
  const units = React.useMemo(() => wialonCtxQuery.data?.units ?? [], [wialonCtxQuery.data?.units]);
  const templates = wialonCtxQuery.data?.templates ?? [];

  const wialonUsersQuery = useQuery({
    queryKey: ["crm-wialon-users-units", host, resolvedSid],
    queryFn: () =>
      fnListUsers({
        data: {
          host,
          ...(resolvedSid ? { sid: resolvedSid } : {}),
        },
      }),
    enabled: Boolean(wialonCtxQuery.data?.connected),
    staleTime: 60_000,
  });

  const wialonUsers = React.useMemo(
    () => (wialonUsersQuery.data?.users ?? []) as WialonUserReportTarget[],
    [wialonUsersQuery.data?.users],
  );
  const [userEmailsDraft, setUserEmailsDraft] = React.useState<Record<number, string>>({});

  React.useEffect(() => {
    if (wialonUsers.length === 0) return;
    setUserEmailsDraft((prev) => {
      const next = { ...prev };
      for (const u of wialonUsers) {
        if (next[u.wialonUserId] === undefined) {
          next[u.wialonUserId] = u.email ?? "";
        }
      }
      return next;
    });
  }, [wialonUsers]);

  // Schedule form state
  const [selectedUnitId, setSelectedUnitId] = React.useState<string>("");
  const [selectedTemplateKey, setSelectedTemplateKey] = React.useState<string>("none");
  const [frequency, setFrequency] = React.useState<ScheduledReportRow["frequency"]>("daily");
  const [dayOfWeek, setDayOfWeek] = React.useState("5"); // Viernes por defecto
  const [dayOfMonth, setDayOfMonth] = React.useState("1");
  const [sendTime, setSendTime] = React.useState("08:00");
  const [lookbackHours, setLookbackHours] = React.useState("24");
  const [recipientsInput, setRecipientsInput] = React.useState("isaacgestrada94@gmail.com");
  const [includeSensors, setIncludeSensors] = React.useState(true);
  const [includePdf, setIncludePdf] = React.useState(true);
  const [includeCsv, setIncludeCsv] = React.useState(true);

  React.useEffect(() => {
    if (units.length > 0 && !units.some((u) => String(u.id) === selectedUnitId)) {
      setSelectedUnitId(String(units[0]!.id));
    }
  }, [units, selectedUnitId]);

  function handleFrequencyChange(nextFreq: ScheduledReportRow["frequency"]) {
    setFrequency(nextFreq);
    if (nextFreq === "daily") setLookbackHours("24");
    else if (nextFreq === "weekly") {
      setDayOfWeek("5");
      setLookbackHours("168");
    } else if (nextFreq === "quarterly") {
      setLookbackHours("2160");
    } else if (nextFreq === "semiannual") {
      setLookbackHours("4320");
    } else if (nextFreq === "annual") {
      setLookbackHours("8760");
    } else {
      setLookbackHours("720");
    }
  }

  const schedulesQuery = useQuery({
    queryKey: ["crm-scheduled-reports"],
    queryFn: () => fnListSchedules({ data: {} }),
    refetchInterval: 30_000,
  });

  const renewalQueueQuery = useQuery({
    queryKey: ["renewal-dispatch-queue"],
    queryFn: () => fnRenewalQueue({ data: {} }),
    refetchInterval: 30_000,
  });

  // Test suite state
  const [testRecipient, setTestRecipient] = React.useState("isaacgestrada94@gmail.com");
  const [lastTestResults, setLastTestResults] = React.useState<TestResultRow[]>([]);

  type DispatchConfirmAction =
    | { type: "send-report"; schedule: ScheduledReportRow; overridePeriods?: ReportPeriodKey[] }
    | {
        type: "send-user-assigned";
        user: WialonUserReportTarget;
        email: string;
        periods: ReportPeriodKey[];
      }
    | { type: "send-renewals" }
    | { type: "test-suite"; includeAllTemplates: boolean; includeFirstUnitReport: boolean };

  const [confirmState, setConfirmState] = React.useState<{
    open: boolean;
    title: string;
    description: string;
    items: GmailConfirmItem[];
    action: DispatchConfirmAction | null;
  }>({
    open: false,
    title: "",
    description: "",
    items: [],
    action: null,
  });

  const wialonConnectMutation = useMutation({
    mutationFn: async () => {
      const res = await fnWialonLogin({
        data: {
          host,
          user: wialonUserInput.trim(),
          password: wialonPassInput,
        },
      });
      return res;
    },
    onSuccess: (res) => {
      setCrmWialonAuth({
        host: res.host,
        sid: res.sid,
        userName: res.userName,
      });
      setHost(res.host);
      setWialonPassInput("");
      toast.success(`Sesión Wialon conectada en CRM (${res.userName}).`);
      void queryClient.invalidateQueries({ queryKey: ["crm-wialon-report-context"] });
      void queryClient.invalidateQueries({ queryKey: ["crm-wialon-users-units"] });
    },
    onError: (err) => {
      toast.error(err instanceof Error ? err.message : "No se pudo conectar la cuenta Wialon.");
    },
  });

  const createScheduleMutation = useMutation({
    mutationFn: async () => {
      const unit = units.find((u) => String(u.id) === selectedUnitId);
      if (!unit) throw new Error("Selecciona una unidad de Wialon.");
      const recipients = parseEmailList(recipientsInput);
      if (recipients.length === 0) {
        throw new Error("Captura al menos un correo destinatario válido.");
      }

      const [hh, mm] = sendTime.split(":");
      const sendHour = Math.min(23, Math.max(0, Number(hh) || 8));
      const sendMinute = Math.min(59, Math.max(0, Number(mm) || 0));

      const tplMatch =
        selectedTemplateKey !== "none"
          ? templates.find((t) => `${t.resourceId}:${t.templateId}` === selectedTemplateKey)
          : undefined;

      return fnSaveSchedule({
        data: {
          targetType: "unit",
          wialonUsername:
            wialonCtxQuery.data?.userName ||
            crmWialonAuth?.userName ||
            portalWialonSession?.userName ||
            "crm-admin",
          host,
          unitId: unit.id,
          unitName: unit.name,
          templateResourceId: tplMatch?.resourceId ?? null,
          templateId: tplMatch?.templateId ?? null,
          templateName: tplMatch?.name ?? null,
          frequency,
          dayOfWeek: frequency === "weekly" ? Number(dayOfWeek) : null,
          dayOfMonth:
            frequency === "monthly" ||
            frequency === "quarterly" ||
            frequency === "semiannual" ||
            frequency === "annual"
              ? Number(dayOfMonth)
              : null,
          sendHour,
          sendMinute,
          lookbackHours: Number(lookbackHours) || 24,
          recipients,
          includeSensors,
          includeCsv,
          includePdf,
          enabled: true,
        },
      });
    },
    onSuccess: () => {
      toast.success("Reporte calendarizado guardado.");
      void queryClient.invalidateQueries({ queryKey: ["crm-scheduled-reports"] });
    },
    onError: (err) => {
      toast.error(err instanceof Error ? err.message : "No se pudo guardar el calendario.");
    },
  });

  const saveBundleMutation = useMutation({
    mutationFn: async (applyAllUnits: boolean) => {
      const targetUnits = applyAllUnits
        ? units
        : units.filter((u) => String(u.id) === selectedUnitId);
      if (targetUnits.length === 0) {
        throw new Error("No hay unidades seleccionadas para programar.");
      }
      const recipients = parseEmailList(recipientsInput);
      if (recipients.length === 0) {
        throw new Error("Captura al menos un correo destinatario válido.");
      }

      const [hh, mm] = sendTime.split(":");
      const sendHour = Math.min(23, Math.max(0, Number(hh) || 8));
      const sendMinute = Math.min(59, Math.max(0, Number(mm) || 0));

      const tplMatch =
        selectedTemplateKey !== "none"
          ? templates.find((t) => `${t.resourceId}:${t.templateId}` === selectedTemplateKey)
          : undefined;

      return fnSaveCadenceBundle({
        data: {
          host,
          wialonUsername:
            wialonCtxQuery.data?.userName ||
            crmWialonAuth?.userName ||
            portalWialonSession?.userName ||
            "crm-admin",
          units: targetUnits,
          templateResourceId: tplMatch?.resourceId ?? null,
          templateId: tplMatch?.templateId ?? null,
          templateName: tplMatch?.name ?? null,
          sendHour,
          sendMinute,
          recipients,
          includeSensors,
          includeCsv,
        },
      });
    },
    onSuccess: (res) => {
      toast.success(
        `Cadencia completa (Diario, Viernes, Último Viernes + PDF) aplicada a ${res.unitsCount} unidad(es): ${res.createdCount} creadas, ${res.updatedCount} actualizadas.`,
      );
      void queryClient.invalidateQueries({ queryKey: ["crm-scheduled-reports"] });
    },
    onError: (err) => {
      toast.error(err instanceof Error ? err.message : "No se pudo programar la cadencia.");
    },
  });

  const assignUserEmailMutation = useMutation({
    mutationFn: async (vars: {
      user: WialonUserReportTarget;
      email: string;
      scheduleCadence: boolean;
    }) => {
      const clean = vars.email.trim();
      if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(clean)) {
        throw new Error(`Correo inválido para ${vars.user.wialonUsername}.`);
      }
      const [hh, mm] = sendTime.split(":");
      return fnAssignUserEmail({
        data: {
          host,
          ...(resolvedSid ? { sid: resolvedSid } : {}),
          wialonUserId: vars.user.wialonUserId,
          wialonUsername: vars.user.wialonUsername,
          fullName: vars.user.fullName,
          email: clean,
          scheduleCadence: vars.scheduleCadence,
          sendHour: Math.min(23, Math.max(0, Number(hh) || 8)),
          sendMinute: Math.min(59, Math.max(0, Number(mm) || 0)),
        },
      });
    },
    onSuccess: (res, vars) => {
      toast.success(
        vars.scheduleCadence
          ? `Correo ${res.email} asignado a ${vars.user.wialonUsername} y programado (Día, Viernes y Último Viernes con PDF separado por unidad).`
          : `Correo ${res.email} asignado a ${vars.user.wialonUsername}.`,
      );
      void queryClient.invalidateQueries({ queryKey: ["crm-wialon-users-units"] });
      void queryClient.invalidateQueries({ queryKey: ["crm-scheduled-reports"] });
    },
    onError: (err) => {
      toast.error(err instanceof Error ? err.message : "No se pudo asignar el correo.");
    },
  });

  const toggleMutation = useMutation({
    mutationFn: (vars: { id: string; enabled: boolean }) => fnToggleSchedule({ data: vars }),
    onSuccess: () => {
      void queryClient.invalidateQueries({ queryKey: ["crm-scheduled-reports"] });
    },
    onError: (err) => {
      toast.error(err instanceof Error ? err.message : "Error actualizando programación.");
    },
  });

  const deleteMutation = useMutation({
    mutationFn: (id: string) => fnDeleteSchedule({ data: { id } }),
    onSuccess: () => {
      toast.success("Programación eliminada.");
      void queryClient.invalidateQueries({ queryKey: ["crm-scheduled-reports"] });
    },
    onError: (err) => {
      toast.error(err instanceof Error ? err.message : "Error eliminando programación.");
    },
  });

  const dispatchMutation = useMutation({
    mutationFn: async (action: DispatchConfirmAction) => {
      if (!gmail.token) throw new Error("Conecta primero tu cuenta de Gmail.");
      const sbToken = await getCrmAccessToken();

      if (action.type === "send-report") {
        const s = action.schedule;
        const res = await fetch("/api/public/gmail/send-report", {
          method: "POST",
          headers: {
            "Content-Type": "application/json",
            Authorization: `Bearer ${gmail.token}`,
            "x-supabase-token": sbToken,
          },
          body: JSON.stringify({
            scheduleId: s.id,
            targetType: s.target_type ?? "unit",
            wialonUserId: s.wialon_user_id,
            wialonUsername: s.wialon_username,
            host: s.host,
            ...(resolvedSid && s.host === host ? { sid: resolvedSid } : {}),
            unitId: s.unit_id,
            unitName: s.unit_name,
            resourceId: s.template_resource_id,
            templateId: s.template_id,
            lookbackHours: s.lookback_hours,
            ...(action.overridePeriods ? { periods: action.overridePeriods } : {}),
            frequencyLabel: FREQUENCY_LABEL[s.frequency],
            recipients: s.recipients,
            includeSensors: s.include_sensors,
            includeCsv: s.include_csv,
            includePdf: s.include_pdf ?? true,
          }),
        });
        if (res.status === 401) {
          gmail.invalidateToken("Tu sesión de Gmail expiró. Vuelve a conectar Google.");
          throw new Error("Sesión de Gmail expirada.");
        }
        const json = (await res.json()) as {
          ok?: boolean;
          sentCount?: number;
          attachmentCount?: number;
          unitName?: string;
          error?: string;
        };
        if (!res.ok || !json.ok) {
          throw new Error(json.error || "Error al enviar el reporte.");
        }
        return {
          message: `Reporte de ${json.unitName ?? s.unit_name} (${json.attachmentCount ?? 0} adjunto(s)) enviado a ${json.sentCount ?? 0} destinatario(s).`,
        };
      }

      if (action.type === "send-user-assigned") {
        const res = await fetch("/api/public/gmail/send-report", {
          method: "POST",
          headers: {
            "Content-Type": "application/json",
            Authorization: `Bearer ${gmail.token}`,
            "x-supabase-token": sbToken,
          },
          body: JSON.stringify({
            targetType: "wialon_user",
            wialonUserId: action.user.wialonUserId,
            wialonUsername: action.user.wialonUsername,
            host,
            ...(resolvedSid ? { sid: resolvedSid } : {}),
            periods: action.periods,
            frequencyLabel:
              action.periods.length > 1
                ? "Día · Semana · Mes"
                : action.periods[0] === "monthly"
                  ? "Mensual"
                  : action.periods[0] === "weekly"
                    ? "Semanal"
                    : "Diario",
            recipients: [action.email],
            includeSensors: host === "full",
            includeCsv: false,
            includePdf: true,
          }),
        });
        if (res.status === 401) {
          gmail.invalidateToken("Tu sesión de Gmail expiró. Vuelve a conectar Google.");
          throw new Error("Sesión de Gmail expirada.");
        }
        const json = (await res.json()) as {
          ok?: boolean;
          attachmentCount?: number;
          error?: string;
        };
        if (!res.ok || !json.ok) {
          throw new Error(json.error || "No se pudo enviar el paquete al usuario Wialon.");
        }
        return {
          message: `Enviado a ${action.email} con ${json.attachmentCount ?? 0} PDF(s) separados por unidad asignada.`,
        };
      }

      if (action.type === "send-renewals") {
        const res = await fetch("/api/public/gmail/renewals", {
          method: "POST",
          headers: {
            "Content-Type": "application/json",
            Authorization: `Bearer ${gmail.token}`,
            "x-supabase-token": sbToken,
          },
          body: JSON.stringify({ mode: "due" }),
        });
        if (res.status === 401) {
          gmail.invalidateToken("Tu sesión de Gmail expiró. Vuelve a conectar Google.");
          throw new Error("Sesión de Gmail expirada.");
        }
        const json = (await res.json()) as {
          ok?: boolean;
          sentCount?: number;
          error?: string;
        };
        if (!res.ok || !json.ok) {
          throw new Error(json.error || "No se pudieron enviar los avisos de renovación.");
        }
        return {
          message: `Se enviaron ${json.sentCount ?? 0} aviso(s) de renovación/adeudo.`,
        };
      }

      const res = await fetch("/api/public/gmail/send-test-suite", {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          Authorization: `Bearer ${gmail.token}`,
          "x-supabase-token": sbToken,
        },
        body: JSON.stringify({
          recipientEmail: testRecipient.trim(),
          host,
          ...(resolvedSid ? { sid: resolvedSid } : {}),
          includeAllTemplates: action.includeAllTemplates,
          includeFirstUnitReport: action.includeFirstUnitReport,
        }),
      });
      if (res.status === 401) {
        gmail.invalidateToken("Tu sesión de Gmail expiró. Vuelve a conectar Google.");
        throw new Error("Sesión de Gmail expirada.");
      }
      const json = (await res.json()) as {
        ok?: boolean;
        sentCount?: number;
        totalCount?: number;
        results?: TestResultRow[];
        error?: string;
      };
      if (!res.ok || !json.ok) {
        throw new Error(json.error || "No se pudo completar el envío de prueba.");
      }
      setLastTestResults(json.results ?? []);
      return {
        message: `Prueba completada: ${json.sentCount ?? 0} de ${json.totalCount ?? 0} envíos exitosos a ${testRecipient.trim()}.`,
      };
    },
    onSuccess: (res) => {
      toast.success(res.message);
      setConfirmState((s) => ({ ...s, open: false, action: null }));
      void queryClient.invalidateQueries({ queryKey: ["crm-scheduled-reports"] });
      void queryClient.invalidateQueries({ queryKey: ["renewal-dispatch-queue"] });
    },
    onError: (err) => {
      toast.error(err instanceof Error ? err.message : "Error enviando por Gmail");
    },
  });

  const schedules = (schedulesQuery.data?.schedules ?? []) as ScheduledReportRow[];
  const calendarContext = schedulesQuery.data?.calendarContext;
  const dueNotices: RenewalPendingNotice[] = renewalQueueQuery.data?.dueNotices ?? [];
  const sentNotices: RenewalPendingNotice[] = renewalQueueQuery.data?.sentNotices ?? [];
  const logs = ((schedulesQuery.data?.logs?.length
    ? schedulesQuery.data.logs
    : renewalQueueQuery.data?.logs) ?? []) as DispatchLogRow[];
  const migrationRequired =
    schedulesQuery.data?.migrationRequired || renewalQueueQuery.data?.logsTableMissing;

  function openConfirmSendSchedule(
    schedule: ScheduledReportRow,
    overridePeriods?: ReportPeriodKey[],
  ) {
    const isMulti = overridePeriods && overridePeriods.length > 1;
    setConfirmState({
      open: true,
      title: isMulti
        ? "Confirmar envío multi-periodo (3 PDFs: Día, Semana, Mes)"
        : "Confirmar envío inmediato de reporte",
      description:
        schedule.target_type === "wialon_user"
          ? `Se consultarán todas las unidades asignadas en Wialon a '${schedule.wialon_username}' y se adjuntará un PDF separado por cada unidad.`
          : `Se consultará la telemetría de ${schedule.unit_name} en Wialon y se enviará su PDF ${isMulti ? "(Diario, Semanal y Mensual)" : ""} vía Gmail API.`,
      items: schedule.recipients.map((recipient) => ({
        recipient,
        label: `${schedule.unit_name} (${schedule.host.toUpperCase()})`,
        subject: isMulti
          ? `Reporte Día · Semana · Mes — ${schedule.unit_name}`
          : `Reporte ${FREQUENCY_LABEL[schedule.frequency]} — ${schedule.unit_name}`,
      })),
      action: { type: "send-report", schedule, ...(overridePeriods ? { overridePeriods } : {}) },
    });
  }

  function openConfirmSendUserAssigned(user: WialonUserReportTarget, periods: ReportPeriodKey[]) {
    const cleanEmail = (userEmailsDraft[user.wialonUserId] ?? user.email ?? "").trim();
    if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(cleanEmail)) {
      toast.error(`Captura primero un correo válido para ${user.wialonUsername}.`);
      return;
    }
    if (user.assignedUnits.length === 0) {
      toast.error(`${user.wialonUsername} no tiene unidades asignadas en Wialon.`);
      return;
    }
    const periodDesc =
      periods.length > 1
        ? "Día + Semana + Mes (3 PDFs por unidad)"
        : "Periodo Diario (1 PDF por unidad)";
    setConfirmState({
      open: true,
      title: `Enviar reportes por unidad asignada a ${user.wialonUsername}`,
      description: `Se generará un PDF separado por cada una de las ${user.assignedUnits.length} unidades asignadas (${periodDesc}) y se enviarán a ${cleanEmail}.`,
      items: user.assignedUnits.map((u) => ({
        recipient: cleanEmail,
        label: `PDF separado: ${u.name}`,
        subject: `${user.wialonUsername} · ${periodDesc}`,
      })),
      action: { type: "send-user-assigned", user, email: cleanEmail, periods },
    });
  }

  function openConfirmRenewals() {
    setConfirmState({
      open: true,
      title: "Confirmar avisos de renovación y adeudo",
      description:
        "Se enviarán los avisos vencidos o próximos a vencer desde tu cuenta de Gmail usando las plantillas ORB-LITE.",
      items: dueNotices.flatMap((n) =>
        n.recipients.map((recipient) => ({
          recipient,
          label: `${n.customerName || "Cliente"} · ${n.variantName} (${n.stageLabel})`,
          subject: n.subject,
        })),
      ),
      action: { type: "send-renewals" },
    });
  }

  function openConfirmTestSuite(includeAllTemplates: boolean, includeFirstUnitReport: boolean) {
    const clean = testRecipient.trim();
    if (!clean || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(clean)) {
      toast.error("Ingresa un correo destinatario válido para las pruebas.");
      return;
    }

    const items: GmailConfirmItem[] = [];
    if (includeAllTemplates) {
      items.push({
        recipient: clean,
        label: "Todas las plantillas registradas en ORB-LITE (11 diseños)",
        subject: "Muestra completa de correos ORB-LITE",
      });
    }
    if (includeFirstUnitReport) {
      const firstUnitName = units[0]?.name || "Primera unidad Wialon";
      items.push({
        recipient: clean,
        label: `3 PDFs (Diario, Semanal, Mensual) + CSV de ${firstUnitName}`,
        subject: `Reporte Prueba 1ra Unidad — ${firstUnitName} (Día, Semana y Mes)`,
      });
    }

    setConfirmState({
      open: true,
      title: "Confirmar envío de correos de prueba",
      description:
        "El CRM ejecutará el envío de prueba seleccionado mediante Gmail API hacia la dirección indicada.",
      items,
      action: { type: "test-suite", includeAllTemplates, includeFirstUnitReport },
    });
  }

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-start justify-between gap-3 rounded-xl border border-border bg-card/70 p-4">
        <div className="space-y-1">
          <div className="flex flex-wrap items-center gap-2">
            <CalendarClock className="size-4 text-primary" />
            <h2 className="text-base font-semibold text-foreground">
              Centro de Control de Correos y Reportes PDF (Solo CRM)
            </h2>
            {calendarContext?.isLastFridayOfMonth ? (
              <Badge>Hoy es Último Viernes del Mes (Corte Mensual + Semanal)</Badge>
            ) : calendarContext?.isFriday ? (
              <Badge variant="secondary">Hoy es Viernes (Corte Semanal)</Badge>
            ) : calendarContext ? (
              <Badge variant="outline">
                Próximo corte mensual: Viernes {calendarContext.lastFridayDay}
              </Badge>
            ) : null}
          </div>
          <p className="text-xs text-muted-foreground">
            Cada unidad genera su reporte con PDF independiente por periodo: Diario cada día,
            Semanal cada viernes y Mensual el último viernes del mes. Cada usuario Wialon recibe un
            PDF separado por cada unidad que tenga asignada.
          </p>
        </div>
        <Button
          size="sm"
          variant="outline"
          onClick={() => {
            void queryClient.invalidateQueries({ queryKey: ["crm-scheduled-reports"] });
            void queryClient.invalidateQueries({ queryKey: ["renewal-dispatch-queue"] });
            void wialonCtxQuery.refetch();
            void wialonUsersQuery.refetch();
          }}
        >
          <RefreshCw className="mr-1.5 size-3.5" />
          Actualizar estado
        </Button>
      </div>

      {migrationRequired ? (
        <div className="flex items-start gap-2 rounded-lg border border-amber-500/40 bg-amber-500/10 p-3 text-xs text-amber-200">
          <AlertTriangle className="mt-0.5 size-4 shrink-0 text-amber-400" />
          <div>
            <p className="font-semibold">Migración SQL pendiente en Supabase</p>
            <p className="text-amber-200/80">
              Aplica{" "}
              <code className="font-mono">
                supabase/migrations/20261215000000_scheduled_emails_and_crons.sql
              </code>{" "}
              para habilitar el guardado de reportes calendarizados, correos por usuario Wialon y
              bitácora.
            </p>
          </div>
        </div>
      ) : null}

      <GmailConnectBar
        isCheckingAuth={gmail.isCheckingAuth}
        needsAuth={gmail.needsAuth}
        user={gmail.user}
        isLoggingIn={gmail.isLoggingIn}
        authNotice={gmail.authNotice}
        purpose="Conecta tu cuenta de Google en el CRM para autorizar el envío de avisos de renovación, PDFs por unidad y pruebas."
        onSignIn={() => void gmail.signIn()}
        onSignOut={() => void gmail.signOut()}
      />

      {/* Wialon CRM Session Card */}
      <section className="space-y-3 rounded-xl border border-border bg-card/60 p-4">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="flex items-center gap-2">
            <Truck className="size-4 text-primary" />
            <h3 className="text-sm font-semibold text-foreground">
              Conexión Wialon para Unidades y Usuarios desde CRM
            </h3>
          </div>
          <div className="flex items-center gap-2">
            <Button
              size="sm"
              variant={host === "full" ? "default" : "outline"}
              onClick={() => setHost("full")}
            >
              ORB-FULL
            </Button>
            <Button
              size="sm"
              variant={host === "lite" ? "default" : "outline"}
              onClick={() => setHost("lite")}
            >
              ORB-LITE
            </Button>
          </div>
        </div>

        {wialonCtxQuery.isLoading ? (
          <p className="text-xs text-muted-foreground">Verificando sesión Wialon…</p>
        ) : wialonCtxQuery.data?.connected ? (
          <div className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-emerald-500/30 bg-emerald-500/5 px-3 py-2 text-xs">
            <div className="flex flex-wrap items-center gap-2">
              <CheckCircle2 className="size-4 text-emerald-400" />
              <span className="font-medium text-foreground">
                Conectado a {host === "full" ? "ORB-FULL" : "ORB-LITE"}
                {wialonCtxQuery.data.userName ? ` (${wialonCtxQuery.data.userName})` : ""}
              </span>
              <Badge variant="outline">{units.length} unidades</Badge>
              <Badge variant="outline">{wialonUsers.length} usuarios Wialon</Badge>
              <Badge variant="outline">{templates.length} plantillas</Badge>
            </div>
            {crmWialonAuth ? (
              <Button
                size="sm"
                variant="ghost"
                onClick={() => setCrmWialonAuth(null)}
                className="h-7 text-xs"
              >
                Cambiar cuenta Wialon
              </Button>
            ) : null}
          </div>
        ) : (
          <div className="space-y-2 rounded-lg border border-border/70 bg-background/40 p-3">
            <p className="flex items-center gap-1.5 text-xs text-muted-foreground">
              <KeyRound className="size-3.5 text-primary" />
              Inicia sesión con una cuenta Wialon en {host === "full"
                ? "ORB-FULL"
                : "ORB-LITE"}{" "}
              para listar unidades, usuarios asignados y generar los PDFs desde el CRM.
            </p>
            <div className="flex flex-wrap gap-2">
              <Input
                value={wialonUserInput}
                onChange={(e) => setWialonUserInput(e.target.value)}
                placeholder="Usuario Wialon"
                className="min-w-[180px] flex-1"
              />
              <Input
                type="password"
                value={wialonPassInput}
                onChange={(e) => setWialonPassInput(e.target.value)}
                placeholder="Contraseña Wialon"
                className="min-w-[180px] flex-1"
              />
              <Button
                size="sm"
                onClick={() => wialonConnectMutation.mutate()}
                disabled={
                  !wialonUserInput.trim() || !wialonPassInput || wialonConnectMutation.isPending
                }
              >
                {wialonConnectMutation.isPending ? "Conectando…" : "Conectar Wialon"}
              </Button>
            </div>
          </div>
        )}
      </section>

      {/* Wialon Users -> Assigned Units -> Separate PDF per Unit */}
      {wialonCtxQuery.data?.connected ? (
        <section className="space-y-3 rounded-xl border border-border bg-card/60 p-4">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div>
              <div className="flex items-center gap-2">
                <Users className="size-4 text-primary" />
                <h3 className="text-sm font-semibold text-foreground">
                  Usuarios Wialon, Correos y PDF Separado por Unidad Asignada
                </h3>
              </div>
              <p className="text-xs text-muted-foreground">
                Asigna un correo a cada usuario de Wialon para que reciba automáticamente su reporte
                (Diario, cada Viernes y último Viernes del mes) con un PDF separado por cada unidad
                asignada.
              </p>
            </div>
          </div>

          {wialonUsersQuery.isLoading ? (
            <p className="text-xs text-muted-foreground">
              Consultando usuarios Wialon y sus unidades asignadas…
            </p>
          ) : wialonUsers.length === 0 ? (
            <p className="text-xs text-muted-foreground">
              No se detectaron subusuarios/usuarios en esta sesión de Wialon.
            </p>
          ) : (
            <div className="max-h-72 space-y-2 overflow-y-auto pr-1">
              {wialonUsers.map((u) => {
                const draftEmail = userEmailsDraft[u.wialonUserId] ?? u.email ?? "";
                const unitNamesPreview = u.assignedUnits
                  .slice(0, 4)
                  .map((item) => item.name)
                  .join(", ");
                return (
                  <div
                    key={u.wialonUserId}
                    className="flex flex-wrap items-center justify-between gap-3 rounded-lg border border-border/70 bg-background/40 p-3 text-xs"
                  >
                    <div className="min-w-[200px] flex-1 space-y-1">
                      <div className="flex flex-wrap items-center gap-2">
                        <span className="font-semibold text-foreground">{u.wialonUsername}</span>
                        <Badge variant="outline">
                          {u.assignedUnits.length} unidad(es) asignada(s)
                        </Badge>
                        {u.emailSource === "wialon" ? (
                          <Badge variant="secondary">Leído de Wialon</Badge>
                        ) : u.emailSource === "crm" ? (
                          <Badge variant="secondary">Asignado en CRM</Badge>
                        ) : null}
                      </div>
                      <p className="truncate text-[11px] text-muted-foreground">
                        {u.assignedUnits.length > 0
                          ? `Unidades: ${unitNamesPreview}${u.assignedUnits.length > 4 ? ` y ${u.assignedUnits.length - 4} más` : ""}`
                          : "Sin unidades asignadas en Wialon."}
                      </p>
                    </div>

                    <div className="flex flex-wrap items-center gap-2">
                      <Input
                        type="email"
                        value={draftEmail}
                        onChange={(e) =>
                          setUserEmailsDraft((prev) => ({
                            ...prev,
                            [u.wialonUserId]: e.target.value,
                          }))
                        }
                        placeholder="correo-usuario@empresa.com"
                        className="h-8 w-56 text-xs"
                      />
                      <Button
                        size="sm"
                        variant="outline"
                        onClick={() =>
                          assignUserEmailMutation.mutate({
                            user: u,
                            email: draftEmail,
                            scheduleCadence: true,
                          })
                        }
                        disabled={assignUserEmailMutation.isPending || !draftEmail.trim()}
                        title="Guardar correo y programar Diario, Viernes y Último Viernes"
                      >
                        <Save className="mr-1 size-3" />
                        Asignar y Programar
                      </Button>
                      <Button
                        size="sm"
                        onClick={() =>
                          openConfirmSendUserAssigned(u, ["daily", "weekly", "monthly"])
                        }
                        disabled={
                          gmail.needsAuth ||
                          dispatchMutation.isPending ||
                          u.assignedUnits.length === 0 ||
                          !draftEmail.trim()
                        }
                        title="Enviar ahora con 1 PDF separado por unidad asignada"
                      >
                        <Send className="mr-1 size-3" />
                        Enviar PDFs ahora
                      </Button>
                    </div>
                  </div>
                );
              })}
            </div>
          )}
        </section>
      ) : null}

      {/* Main 2-column control grid */}
      <div className="grid gap-4 lg:grid-cols-2">
        {/* Left: Schedule Builder */}
        <section className="space-y-3 rounded-xl border border-border bg-card/60 p-4">
          <div className="flex items-center gap-2">
            <Plus className="size-4 text-primary" />
            <h3 className="text-sm font-semibold text-foreground">
              Programar Reportes con PDF por Unidad
            </h3>
          </div>

          <div className="grid gap-3 sm:grid-cols-2">
            <div className="space-y-1 sm:col-span-2">
              <Label className="text-xs">Unidad Wialon</Label>
              <Select
                value={selectedUnitId}
                onValueChange={setSelectedUnitId}
                disabled={units.length === 0}
              >
                <SelectTrigger>
                  <SelectValue
                    placeholder={
                      units.length === 0
                        ? "Conecta Wialon para listar unidades"
                        : "Selecciona unidad"
                    }
                  />
                </SelectTrigger>
                <SelectContent>
                  {units.map((u) => (
                    <SelectItem key={u.id} value={String(u.id)}>
                      {u.name}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </div>

            <div className="space-y-1 sm:col-span-2">
              <Label className="text-xs">Plantilla de reporte Wialon (opcional)</Label>
              <Select value={selectedTemplateKey} onValueChange={setSelectedTemplateKey}>
                <SelectTrigger>
                  <SelectValue placeholder="Solo resumen GPS y PDF/CSV" />
                </SelectTrigger>
                <SelectContent>
                  <SelectItem value="none">Resumen GPS estándar + PDF del periodo + CSV</SelectItem>
                  {templates.map((t) => (
                    <SelectItem
                      key={`${t.resourceId}:${t.templateId}`}
                      value={`${t.resourceId}:${t.templateId}`}
                    >
                      {t.name} ({t.resourceName})
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </div>

            <div className="space-y-1">
              <Label className="text-xs">Frecuencia individual</Label>
              <Select
                value={frequency}
                onValueChange={(v) => handleFrequencyChange(v as ScheduledReportRow["frequency"])}
              >
                <SelectTrigger>
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  <SelectItem value="daily">Diario (Cada día · 24h)</SelectItem>
                  <SelectItem value="weekly">Semanal (Cada viernes · 7d)</SelectItem>
                  <SelectItem value="monthly_last_friday">
                    Mensual (Último viernes del mes · 30d)
                  </SelectItem>
                  <SelectItem value="monthly">Mensual (Día fijo · 30d)</SelectItem>
                  <SelectItem value="quarterly">Trimestral (Cada 3 meses · 90d)</SelectItem>
                  <SelectItem value="semiannual">Semestral (Cada 6 meses · 180d)</SelectItem>
                  <SelectItem value="annual">Anual (Cada 12 meses · 365d)</SelectItem>
                </SelectContent>
              </Select>
            </div>

            {frequency === "weekly" ? (
              <div className="space-y-1">
                <Label className="text-xs">Día de la semana</Label>
                <Select value={dayOfWeek} onValueChange={setDayOfWeek}>
                  <SelectTrigger>
                    <SelectValue />
                  </SelectTrigger>
                  <SelectContent>
                    {WEEKDAYS.map((d) => (
                      <SelectItem key={d.value} value={d.value}>
                        {d.label}
                      </SelectItem>
                    ))}
                  </SelectContent>
                </Select>
              </div>
            ) : frequency === "monthly" ||
              frequency === "quarterly" ||
              frequency === "semiannual" ||
              frequency === "annual" ? (
              <div className="space-y-1">
                <Label className="text-xs">Día de corte (1–28)</Label>
                <Input
                  type="number"
                  min={1}
                  max={28}
                  value={dayOfMonth}
                  onChange={(e) => setDayOfMonth(e.target.value)}
                />
              </div>
            ) : (
              <div className="space-y-1">
                <Label className="text-xs">Ventana del periodo</Label>
                <Select value={lookbackHours} onValueChange={setLookbackHours}>
                  <SelectTrigger>
                    <SelectValue />
                  </SelectTrigger>
                  <SelectContent>
                    <SelectItem value="24">Día (Últimas 24 horas)</SelectItem>
                    <SelectItem value="168">Semana (Últimos 7 días)</SelectItem>
                    <SelectItem value="720">Mes (Últimos 30 días)</SelectItem>
                    <SelectItem value="2160">Trimestre (Últimos 90 días)</SelectItem>
                    <SelectItem value="4320">Semestre (Últimos 180 días)</SelectItem>
                    <SelectItem value="8760">Año (Últimos 365 días)</SelectItem>
                  </SelectContent>
                </Select>
              </div>
            )}

            <div className="space-y-1">
              <Label className="text-xs">Hora envío (CDMX)</Label>
              <Input type="time" value={sendTime} onChange={(e) => setSendTime(e.target.value)} />
            </div>

            {frequency === "weekly" ||
            frequency === "monthly" ||
            frequency === "quarterly" ||
            frequency === "semiannual" ||
            frequency === "annual" ? (
              <div className="space-y-1">
                <Label className="text-xs">Ventana del periodo</Label>
                <Select value={lookbackHours} onValueChange={setLookbackHours}>
                  <SelectTrigger>
                    <SelectValue />
                  </SelectTrigger>
                  <SelectContent>
                    <SelectItem value="24">Día (Últimas 24 horas)</SelectItem>
                    <SelectItem value="168">Semana (Últimos 7 días)</SelectItem>
                    <SelectItem value="720">Mes (Últimos 30 días)</SelectItem>
                    <SelectItem value="2160">Trimestre (Últimos 90 días)</SelectItem>
                    <SelectItem value="4320">Semestre (Últimos 180 días)</SelectItem>
                    <SelectItem value="8760">Año (Últimos 365 días)</SelectItem>
                  </SelectContent>
                </Select>
              </div>
            ) : null}

            <div className="space-y-1 sm:col-span-2">
              <Label className="text-xs">Destinatarios (separados por coma)</Label>
              <Input
                value={recipientsInput}
                onChange={(e) => setRecipientsInput(e.target.value)}
                placeholder="cliente@empresa.com, operaciones@empresa.com"
              />
            </div>
          </div>

          <div className="flex flex-wrap items-center gap-4 text-xs text-muted-foreground">
            <label className="flex cursor-pointer items-center gap-1.5">
              <input
                type="checkbox"
                checked={includePdf}
                onChange={(e) => setIncludePdf(e.target.checked)}
                className="accent-primary"
              />
              Adjuntar PDF del periodo
            </label>
            <label className="flex cursor-pointer items-center gap-1.5">
              <input
                type="checkbox"
                checked={includeSensors}
                onChange={(e) => setIncludeSensors(e.target.checked)}
                className="accent-primary"
              />
              Incluir sensores
            </label>
            <label className="flex cursor-pointer items-center gap-1.5">
              <input
                type="checkbox"
                checked={includeCsv}
                onChange={(e) => setIncludeCsv(e.target.checked)}
                className="accent-primary"
              />
              Adjuntar CSV
            </label>
          </div>

          <div className="space-y-2 pt-1">
            <Button
              size="sm"
              onClick={() => createScheduleMutation.mutate()}
              disabled={units.length === 0 || createScheduleMutation.isPending}
              className="w-full"
            >
              <CalendarClock className="mr-1.5 size-3.5" />
              {createScheduleMutation.isPending ? "Guardando…" : "Guardar programación individual"}
            </Button>

            <div className="grid gap-2 sm:grid-cols-2">
              <Button
                size="sm"
                variant="outline"
                onClick={() => saveBundleMutation.mutate(false)}
                disabled={units.length === 0 || saveBundleMutation.isPending}
              >
                <Layers className="mr-1.5 size-3.5" />
                Día + Viernes + Últ. Viernes (esta unidad)
              </Button>
              <Button
                size="sm"
                variant="secondary"
                onClick={() => saveBundleMutation.mutate(true)}
                disabled={units.length === 0 || saveBundleMutation.isPending}
              >
                <FileText className="mr-1.5 size-3.5" />
                Aplicar 3 periodos a todas ({units.length})
              </Button>
            </div>
          </div>
        </section>

        {/* Right: Renewal Queue + CRM Test Suite */}
        <div className="space-y-4">
          <section className="space-y-3 rounded-xl border border-border bg-card/60 p-4">
            <div className="flex items-center justify-between gap-2">
              <div>
                <h3 className="text-sm font-semibold text-foreground">
                  Avisos de Renovación y Adeudos ({dueNotices.length})
                </h3>
                <p className="text-xs text-muted-foreground">
                  Ventanas 10/5/3/1 días antes y 20/30/60 días vencidos · Enviados:{" "}
                  {sentNotices.length}
                </p>
              </div>
              <Button
                size="sm"
                onClick={openConfirmRenewals}
                disabled={gmail.needsAuth || dueNotices.length === 0 || dispatchMutation.isPending}
              >
                <Send className="mr-1.5 size-3.5" />
                Enviar avisos
              </Button>
            </div>

            {dueNotices.length === 0 ? (
              <p className="flex items-center gap-1.5 text-xs text-muted-foreground">
                <CheckCircle2 className="size-3.5 text-emerald-400" />
                No hay avisos de renovación pendientes por enviar hoy.
              </p>
            ) : (
              <div className="max-h-36 space-y-1.5 overflow-y-auto pr-1">
                {dueNotices.map((item) => (
                  <div
                    key={`${item.renewalId}-${item.noticeKey}`}
                    className="flex items-center justify-between gap-2 rounded-md border border-border/60 bg-background/50 px-2.5 py-1.5 text-xs"
                  >
                    <div className="min-w-0">
                      <p className="truncate font-medium text-foreground">
                        {item.customerName || "Sin cliente"} · {item.variantName}
                      </p>
                      <p className="truncate text-[11px] text-muted-foreground">
                        {item.recipients.join(", ")}
                      </p>
                    </div>
                    <Badge variant="outline" className="shrink-0">
                      {item.stageLabel}
                    </Badge>
                  </div>
                ))}
              </div>
            )}
          </section>

          <section className="space-y-3 rounded-xl border border-primary/30 bg-primary/5 p-4">
            <div className="flex items-center gap-2">
              <Sparkles className="size-4 text-primary" />
              <h3 className="text-sm font-semibold text-foreground">
                Pruebas de Correo y Reporte de 1ra Unidad (3 PDFs + CSV)
              </h3>
            </div>
            <p className="text-xs text-muted-foreground">
              Envía desde el CRM una prueba de cada plantilla ORB-LITE (11 diseños) y el reporte en
              vivo de la 1ra unidad con sus 3 PDFs (Diario, Semanal y Mensual) + CSV.
            </p>
            <Input
              type="email"
              value={testRecipient}
              onChange={(e) => setTestRecipient(e.target.value)}
              placeholder="isaacgestrada94@gmail.com"
            />
            <div className="flex flex-wrap gap-2">
              <Button
                size="sm"
                variant="outline"
                onClick={() => openConfirmTestSuite(false, true)}
                disabled={gmail.needsAuth || dispatchMutation.isPending}
              >
                <FileSpreadsheet className="mr-1.5 size-3.5" />
                Probar 1ra unidad (3 PDFs + CSV)
              </Button>
              <Button
                size="sm"
                onClick={() => openConfirmTestSuite(true, true)}
                disabled={gmail.needsAuth || dispatchMutation.isPending}
              >
                <Mail className="mr-1.5 size-3.5" />
                Enviar todas las pruebas + 3 PDFs 1ra unidad
              </Button>
            </div>

            {lastTestResults.length > 0 ? (
              <div className="max-h-40 space-y-1 overflow-y-auto rounded-md border border-border/60 bg-background/60 p-2 text-[11px]">
                {lastTestResults.map((r) => (
                  <div key={r.key} className="flex items-center justify-between gap-2">
                    <span className="truncate text-foreground">{r.label}</span>
                    {r.sent ? (
                      <span className="shrink-0 text-emerald-400">Enviado</span>
                    ) : (
                      <span className="shrink-0 text-destructive" title={r.reason}>
                        Error: {r.reason || "falló"}
                      </span>
                    )}
                  </div>
                ))}
              </div>
            ) : null}
          </section>
        </div>
      </div>

      {/* Scheduled Reports List */}
      <section className="space-y-3 rounded-xl border border-border bg-card/60 p-4">
        <div className="flex items-center justify-between gap-2">
          <div className="flex items-center gap-2">
            <Clock className="size-4 text-primary" />
            <h3 className="text-sm font-semibold text-foreground">
              Reportes Calendarizados Activos ({schedules.length})
            </h3>
          </div>
        </div>

        {schedulesQuery.isLoading ? (
          <p className="text-xs text-muted-foreground">Cargando programaciones…</p>
        ) : schedules.length === 0 ? (
          <p className="text-xs text-muted-foreground">
            Aún no hay reportes calendarizados desde el CRM.
          </p>
        ) : (
          <div className="space-y-2">
            {schedules.map((s) => (
              <div
                key={s.id}
                className="flex flex-wrap items-center justify-between gap-3 rounded-lg border border-border/70 bg-background/40 p-3 text-xs"
              >
                <div className="min-w-0 space-y-1">
                  <div className="flex flex-wrap items-center gap-2">
                    <span className="font-semibold text-foreground">{s.unit_name}</span>
                    <Badge variant="outline">{s.host.toUpperCase()}</Badge>
                    {s.target_type === "wialon_user" ? (
                      <Badge variant="secondary">PDF por unidad asignada</Badge>
                    ) : null}
                    {s.include_pdf !== false ? <Badge variant="outline">PDF</Badge> : null}
                    <Badge variant={s.enabled ? "default" : "secondary"}>
                      {s.enabled ? "Activo" : "Pausado"}
                    </Badge>
                    <span className="text-muted-foreground">
                      {FREQUENCY_LABEL[s.frequency] ?? s.frequency} ·{" "}
                      {String(s.send_hour).padStart(2, "0")}:
                      {String(s.send_minute).padStart(2, "0")} CDMX
                    </span>
                  </div>
                  <p className="text-muted-foreground">
                    Destinatarios: {s.recipients.join(", ")} · Próximo envío:{" "}
                    {formatCdmxDate(s.next_run_at)}
                    {s.template_name ? ` · Plantilla: ${s.template_name}` : ""}
                  </p>
                  {s.last_error ? (
                    <p className="text-destructive">Último error: {s.last_error}</p>
                  ) : null}
                </div>

                <div className="flex flex-wrap items-center gap-1.5">
                  <Button
                    size="sm"
                    variant="outline"
                    onClick={() => openConfirmSendSchedule(s)}
                    disabled={gmail.needsAuth || dispatchMutation.isPending}
                  >
                    <Send className="mr-1 size-3" />
                    Enviar ahora
                  </Button>
                  <Button
                    size="sm"
                    variant="ghost"
                    onClick={() => openConfirmSendSchedule(s, ["daily", "weekly", "monthly"])}
                    disabled={gmail.needsAuth || dispatchMutation.isPending}
                    title="Enviar hoy los 3 periodos (Diario + Semanal + Mensual)"
                  >
                    <FileText className="mr-1 size-3" />3 PDFs
                  </Button>
                  <Button
                    size="sm"
                    variant="ghost"
                    onClick={() => toggleMutation.mutate({ id: s.id, enabled: !s.enabled })}
                    disabled={toggleMutation.isPending}
                    title={s.enabled ? "Pausar" : "Activar"}
                  >
                    {s.enabled ? <Pause className="size-3.5" /> : <Play className="size-3.5" />}
                  </Button>
                  <Button
                    size="sm"
                    variant="ghost"
                    onClick={() => deleteMutation.mutate(s.id)}
                    disabled={deleteMutation.isPending}
                    title="Eliminar"
                  >
                    <Trash2 className="size-3.5 text-destructive" />
                  </Button>
                </div>
              </div>
            ))}
          </div>
        )}
      </section>

      {/* Unified Logs */}
      {logs.length > 0 ? (
        <section className="space-y-2 rounded-xl border border-border bg-card/60 p-4">
          <p className="text-xs font-semibold uppercase tracking-wide text-muted-foreground">
            Bitácora unificada de envíos recientes
          </p>
          <div className="max-h-48 space-y-1 overflow-y-auto text-xs">
            {logs.slice(0, 20).map((log) => (
              <div
                key={log.id}
                className="flex flex-wrap items-center justify-between gap-2 rounded bg-background/50 px-2.5 py-1.5"
              >
                <div className="min-w-0 flex-1">
                  <span className="truncate font-medium text-foreground">{log.subject}</span>
                  {log.recipients?.length ? (
                    <span className="ml-2 text-[11px] text-muted-foreground">
                      → {log.recipients.join(", ")}
                    </span>
                  ) : null}
                </div>
                <span
                  className={
                    log.status === "sent"
                      ? "shrink-0 font-medium text-emerald-400"
                      : "shrink-0 font-medium text-destructive"
                  }
                >
                  {log.status === "sent" ? "Enviado" : "Error"}
                </span>
              </div>
            ))}
          </div>
        </section>
      ) : null}

      <GmailConfirmDialog
        open={confirmState.open}
        onOpenChange={(open) => setConfirmState((s) => ({ ...s, open }))}
        title={confirmState.title}
        description={confirmState.description}
        items={confirmState.items}
        sending={dispatchMutation.isPending}
        onConfirm={() => {
          if (confirmState.action) {
            dispatchMutation.mutate(confirmState.action);
          }
        }}
      />
    </div>
  );
}
