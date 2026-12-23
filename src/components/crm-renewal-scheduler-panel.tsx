import * as React from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useServerFn } from "@tanstack/react-start";
import {
  AlertTriangle,
  CalendarClock,
  CheckCircle2,
  ExternalLink,
  Mail,
  Play,
  RefreshCw,
  Save,
  Stamp,
} from "lucide-react";
import { toast } from "sonner";
import { USOS_CFDI } from "@/components/billing-form";
import { CrmRenewalBackfillCard } from "@/components/crm-renewal-backfill-card";
import { CrmRenewalScopeSection } from "@/components/crm-renewal-scope-section";
import { mxn } from "@/components/solicitud-card";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { supabase } from "@/integrations/supabase/client";
import {
  BILLING_PERIOD_OPTIONS,
  formatBillingPeriodLabel,
  normalizeBillingPeriod,
  type BillingPeriod,
} from "@/lib/billing-period";
import { crmConfirmRenewalPayment } from "@/lib/crm.functions";
import {
  renewalInvoicingGetOverview,
  renewalInvoicingRunNow,
  renewalInvoicingSaveConfig,
} from "@/lib/renewal-invoicing.functions";
import {
  formatRenewalServiceTypeLabel,
  normalizeScopeRules,
  type RenewalScopeRule,
} from "@/lib/renewal-scope";
import type {
  MonthlyRenewalGroup,
  RenewalBillingConfig,
  RunBatchResult,
} from "@/lib/renewal-invoicing.server";

interface RenewalOverviewData {
  config: RenewalBillingConfig;
  targetMonth: string;
  billingCycle: BillingPeriod;
  periodKey: string;
  periodLabel: string;
  periodStart: string;
  periodEnd: string;
  periodMonths: number;
  groups: MonthlyRenewalGroup[];
  migrationPending: boolean;
  envStatus: {
    supabaseServiceRoleConfigured?: boolean;
    factyConfigured: boolean;
    resendConfigured: boolean;
    cronSecretConfigured: boolean;
  };
}

const FORMAS_PAGO = [
  { code: "03", label: "03 — Transferencia electrónica" },
  { code: "01", label: "01 — Efectivo" },
  { code: "04", label: "04 — Tarjeta de crédito" },
  { code: "28", label: "28 — Tarjeta de débito" },
  { code: "99", label: "99 — Por definir (PPD)" },
];

async function getCrmAccessToken(): Promise<string> {
  const { data } = await supabase.auth.getSession();
  const token = data.session?.access_token;
  if (!token) {
    throw new Error("Tu sesión del CRM expiró. Vuelve a iniciar sesión.");
  }
  return token;
}

function nextMonthDefault(): string {
  const now = new Date();
  const d = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth() + 1, 1));
  return d.toISOString().slice(0, 7);
}

export function CrmRenewalSchedulerPanel() {
  const queryClient = useQueryClient();
  const fnOverview = useServerFn(renewalInvoicingGetOverview);
  const fnSave = useServerFn(renewalInvoicingSaveConfig);
  const fnRun = useServerFn(renewalInvoicingRunNow);
  const fnConfirmPaid = useServerFn(crmConfirmRenewalPayment);

  const [targetMonth, setTargetMonth] = React.useState<string>(() => nextMonthDefault());
  const [billingCycle, setBillingCycle] = React.useState<BillingPeriod>("monthly");
  const [cycleInitialized, setCycleInitialized] = React.useState(false);
  const [confirmBatch, setConfirmBatch] = React.useState<{
    groupKeys?: string[];
    label: string;
    invoicesCount: number;
    unitsCount: number;
    totalAmount: number;
  } | null>(null);
  const [lastRunResult, setLastRunResult] = React.useState<RunBatchResult | null>(null);

  const overviewQuery = useQuery<RenewalOverviewData>({
    queryKey: ["renewal-invoicing-overview", targetMonth, billingCycle],
    queryFn: async () => {
      const accessToken = await getCrmAccessToken();
      const res = (await fnOverview({
        data: { accessToken, targetMonth, billingCycle },
      })) as RenewalOverviewData | null | undefined;
      if (!res || typeof res !== "object" || !res.config || !Array.isArray(res.groups)) {
        throw new Error(
          "El servidor no devolvió los datos de Supabase (respuesta inválida del backend /_serverFn). Verifica que el backend esté desplegado y conectado.",
        );
      }
      return res;
    },
    staleTime: 60_000,
    retry: false,
    refetchOnWindowFocus: false,
  });

  const [form, setForm] = React.useState({
    enabled: false,
    auto_stamp_enabled: false,
    send_email_enabled: true,
    copy_internal_email: true,
    billing_cycle: "monthly" as BillingPeriod,
    days_before_renewal: 5,
    send_hour: 9,
    prices_include_iva: true,
    default_forma_pago: "03",
    default_metodo_pago: "PUE" as "PUE" | "PPD",
    default_uso_cfdi: "G03",
    default_clave_prod_serv: "83111603",
    default_clave_unidad: "E48",
    scope_rules: [] as RenewalScopeRule[],
  });

  React.useEffect(() => {
    const cfg = overviewQuery.data?.config;
    if (!cfg) return;
    const resolvedCycle = normalizeBillingPeriod(cfg.billing_cycle, "monthly");
    setForm({
      enabled: Boolean(cfg.enabled),
      auto_stamp_enabled: Boolean(cfg.auto_stamp_enabled),
      send_email_enabled: Boolean(cfg.send_email_enabled),
      copy_internal_email: Boolean(cfg.copy_internal_email),
      billing_cycle: resolvedCycle,
      days_before_renewal: Number(cfg.days_before_renewal ?? 5),
      send_hour: Number(cfg.send_hour ?? 9),
      prices_include_iva: Boolean(cfg.prices_include_iva),
      default_forma_pago: String(cfg.default_forma_pago || "03"),
      default_metodo_pago: cfg.default_metodo_pago === "PPD" ? "PPD" : "PUE",
      default_uso_cfdi: String(cfg.default_uso_cfdi || "G03"),
      default_clave_prod_serv: String(cfg.default_clave_prod_serv || "83111603"),
      default_clave_unidad: String(cfg.default_clave_unidad || "E48"),
      scope_rules: normalizeScopeRules(cfg.scope_rules),
    });
    if (!cycleInitialized) {
      setBillingCycle(resolvedCycle);
      setCycleInitialized(true);
    }
  }, [overviewQuery.data?.config, overviewQuery.dataUpdatedAt, cycleInitialized]);

  const saveMutation = useMutation({
    mutationFn: async () => {
      const accessToken = await getCrmAccessToken();
      const res = (await fnSave({
        data: {
          accessToken,
          ...form,
          days_before_renewal: Number(form.days_before_renewal),
          send_hour: Number(form.send_hour),
        },
      })) as { config: RenewalBillingConfig; warning?: string } | null | undefined;
      if (!res || typeof res !== "object" || !res.config) {
        throw new Error(
          "El servidor no confirmó el guardado en Supabase (respuesta inválida del backend /_serverFn).",
        );
      }
      return res;
    },
    onSuccess: (res) => {
      setBillingCycle(form.billing_cycle);
      queryClient.setQueryData<RenewalOverviewData>(
        ["renewal-invoicing-overview", targetMonth, form.billing_cycle],
        (prev) => (prev ? { ...prev, config: res.config } : prev),
      );
      if (res?.warning) {
        toast.warning(res.warning);
      } else {
        toast.success("Programación de renovaciones guardada");
      }
      queryClient.invalidateQueries({ queryKey: ["renewal-invoicing-overview"] });
    },
    onError: (e: unknown) =>
      toast.error(e instanceof Error ? e.message : "No se pudo guardar la programación"),
  });

  const runMutation = useMutation<
    RunBatchResult,
    unknown,
    { dryRun: boolean; groupKeys?: string[] | undefined }
  >({
    mutationFn: async (vars) => {
      const accessToken = await getCrmAccessToken();
      return (await fnRun({
        data: {
          accessToken,
          targetMonth,
          billingCycle,
          dryRun: vars.dryRun,
          ...(vars.groupKeys ? { groupKeys: vars.groupKeys } : {}),
        },
      })) as RunBatchResult;
    },
    onSuccess: (res) => {
      setLastRunResult(res);
      setConfirmBatch(null);
      if (res.dryRun) {
        toast.success(
          `Simulación lista: ${res.totalGroups} cliente(s), ${res.missingFiscalCount} con datos faltantes`,
        );
      } else {
        toast.success(
          `Proceso terminado: ${res.stampedCount} timbrada(s), ${res.emailedCount} correo(s) enviado(s)`,
        );
        queryClient.invalidateQueries({ queryKey: ["renewal-invoicing-overview"] });
        queryClient.invalidateQueries({ queryKey: ["facty-invoices"] });
      }
    },
    onError: (e: unknown) =>
      toast.error(e instanceof Error ? e.message : "Error ejecutando facturación"),
  });

  const confirmPaidMutation = useMutation({
    mutationFn: async (renewalIds: string[]) =>
      fnConfirmPaid({
        data: { renewalIds },
      }),
    onSuccess: (res) => {
      const nextDate = res.results?.[0]?.nextRenewalDate ?? "";
      toast.success(
        `Pago confirmado en ${res.confirmedCount} equipo(s). ${res.scheduledCount} siguiente(s) cron order(s) creado(s)${nextDate ? ` para ${nextDate}` : ""}.`,
      );
      queryClient.invalidateQueries({ queryKey: ["renewal-invoicing-overview"] });
      queryClient.invalidateQueries({ queryKey: ["crm-renovaciones"] });
    },
    onError: (e: unknown) =>
      toast.error(e instanceof Error ? e.message : "No se pudo confirmar el pago"),
  });

  const data = overviewQuery.data;
  const groups = data?.groups ?? [];
  const totalUnits = groups.reduce((s, g) => s + g.unitsCount, 0);
  const totalMonthAmount = groups.reduce((s, g) => s + g.total, 0);
  const pendingReadyGroups = groups.filter(
    (g) =>
      g.readyToStamp &&
      !(g.existingRun?.facty_invoice_id && (g.existingRun.email_sent || !form.send_email_enabled)),
  );
  const missingFiscalGroups = groups.filter((g) => !g.readyToStamp);

  return (
    <div className="space-y-5">
      {/* Encabezado y estado del entorno */}
      <section className="rounded-xl border border-border bg-card p-5 space-y-4">
        <div className="flex flex-wrap items-start justify-between gap-3">
          <div className="space-y-1">
            <div className="flex items-center gap-2 text-primary">
              <CalendarClock className="h-4 w-4" />
              <p className="text-xs font-semibold uppercase tracking-[0.16em]">
                Automatización · Renovaciones Consolidadas
              </p>
            </div>
            <h3 className="font-display text-lg text-foreground">
              Facturación y envío automático ({formatBillingPeriodLabel(billingCycle).toLowerCase()})
            </h3>
            <p className="text-xs text-muted-foreground max-w-2xl">
              Agrupa automáticamente todos los equipos de cada cliente que se renuevan en el mismo
              periodo (<strong>mensual, trimestral, semestral o anual</strong>) en{" "}
              <strong>una sola factura</strong> por el monto total, la timbra en Facty y la envía al
              correo del cliente sin duplicar cobros.
            </p>
          </div>
          <Button
            size="sm"
            variant="outline"
            onClick={() => overviewQuery.refetch()}
            disabled={overviewQuery.isFetching}
            className="gap-1.5"
          >
            <RefreshCw className={`h-3.5 w-3.5 ${overviewQuery.isFetching ? "animate-spin" : ""}`} />
            Actualizar
          </Button>
        </div>

        {data?.migrationPending ? (
          <div className="flex items-start gap-2 rounded-lg border border-amber-500/40 bg-amber-500/10 px-3 py-2 text-xs text-foreground">
            <AlertTriangle className="h-4 w-4 text-amber-500 shrink-0 mt-0.5" />
            <p>
              Ya puedes revisar la vista previa consolidada de abajo. Para guardar la programación y
              evitar facturas duplicadas, aplica la migración{" "}
              <span className="font-mono">20261222010000_renewal_auto_invoicing.sql</span> en
              Supabase.
            </p>
          </div>
        ) : null}

        {data?.envStatus ? (
          <div className="flex flex-wrap gap-2 text-xs">
            {data.envStatus.supabaseServiceRoleConfigured === false ? (
              <Badge variant="destructive">
                Supabase admin: Falta SUPABASE_SERVICE_ROLE_KEY (RLS oculta reglas)
              </Badge>
            ) : null}
            <Badge variant={data.envStatus.factyConfigured ? "default" : "destructive"}>
              Facty CFDI: {data.envStatus.factyConfigured ? "Listo" : "Falta FACTY_API_KEY"}
            </Badge>
            <Badge variant={data.envStatus.resendConfigured ? "default" : "secondary"}>
              Correo auto (Resend):{" "}
              {data.envStatus.resendConfigured ? "Listo" : "Falta RESEND_API_KEY"}
            </Badge>
            <Badge variant={data.envStatus.cronSecretConfigured ? "default" : "secondary"}>
              Seguridad cron:{" "}
              {data.envStatus.cronSecretConfigured ? "Configurada" : "Falta CRON_SECRET"}
            </Badge>
          </div>
        ) : null}

        {data?.envStatus?.supabaseServiceRoleConfigured === false ? (
          <div className="flex items-start gap-2 rounded-lg border border-destructive/40 bg-destructive/10 px-3 py-2 text-xs text-foreground">
            <AlertTriangle className="h-4 w-4 text-destructive shrink-0 mt-0.5" />
            <p>
              El servidor no tiene configurada la clave{" "}
              <span className="font-mono">SUPABASE_SERVICE_ROLE_KEY</span>. Por seguridad (RLS),
              Supabase oculta <span className="font-mono">renewal_billing_config</span> y las
              ejecuciones del cron hasta configurarla en el entorno del backend.
            </p>
          </div>
        ) : null}
      </section>

      {/* Sincronización desde ventas históricas (Iván Maya, Cermeño, etc.) */}
      <CrmRenewalBackfillCard />

      {/* Configuración del cron */}
      <section className="rounded-xl border border-border bg-card p-5 space-y-4">
        <h4 className="font-medium text-foreground">Reglas de programación automática</h4>

        <div className="grid gap-3 sm:grid-cols-2">
          <label className="flex items-start gap-2.5 rounded-lg border border-border bg-background/40 p-3 text-xs cursor-pointer">
            <input
              type="checkbox"
              checked={form.enabled}
              onChange={(e) => setForm((f) => ({ ...f, enabled: e.target.checked }))}
              className="mt-0.5"
            />
            <span>
              <strong className="text-foreground block">Activar ejecución automática (cron)</strong>
              <span className="text-muted-foreground">
                Permite que el reloj del servidor revise cada mes las renovaciones próximas.
              </span>
            </span>
          </label>

          <label className="flex items-start gap-2.5 rounded-lg border border-amber-500/40 bg-amber-500/5 p-3 text-xs cursor-pointer">
            <input
              type="checkbox"
              checked={form.auto_stamp_enabled}
              onChange={(e) => setForm((f) => ({ ...f, auto_stamp_enabled: e.target.checked }))}
              className="mt-0.5"
            />
            <span>
              <strong className="text-foreground block">Timbrar CFDI reales automáticamente</strong>
              <span className="text-muted-foreground">
                Si está desactivado, el cron solo simula sin gastar timbres ni enviar correos.
              </span>
            </span>
          </label>

          <label className="flex items-start gap-2.5 rounded-lg border border-border bg-background/40 p-3 text-xs cursor-pointer">
            <input
              type="checkbox"
              checked={form.send_email_enabled}
              onChange={(e) => setForm((f) => ({ ...f, send_email_enabled: e.target.checked }))}
              className="mt-0.5"
            />
            <span>
              <strong className="text-foreground block">Enviar factura al correo del cliente</strong>
              <span className="text-muted-foreground">
                Envía el resumen de equipos consolidados con enlaces HTTPS de PDF y XML.
              </span>
            </span>
          </label>

          <label className="flex items-start gap-2.5 rounded-lg border border-border bg-background/40 p-3 text-xs cursor-pointer">
            <input
              type="checkbox"
              checked={form.copy_internal_email}
              onChange={(e) => setForm((f) => ({ ...f, copy_internal_email: e.target.checked }))}
              className="mt-0.5"
            />
            <span>
              <strong className="text-foreground block">Copia a ventas@orb-lite.com</strong>
              <span className="text-muted-foreground">
                Te llega una copia de control por cada factura consolidada enviada.
              </span>
            </span>
          </label>
        </div>

        <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
          <div className="space-y-1">
            <Label className="text-xs">Periodicidad del cron</Label>
            <select
              value={form.billing_cycle}
              onChange={(e) => {
                const next = e.target.value as BillingPeriod;
                setForm((f) => ({ ...f, billing_cycle: next }));
                setBillingCycle(next);
              }}
              className="w-full rounded-md border border-border bg-background px-3 py-2 text-xs text-foreground"
            >
              {BILLING_PERIOD_OPTIONS.map((opt) => (
                <option key={opt.value} value={opt.value}>
                  {opt.label}
                </option>
              ))}
            </select>
          </div>
          <div className="space-y-1">
            <Label className="text-xs">Días antes del corte de renovación</Label>
            <Input
              type="number"
              min={0}
              max={28}
              value={form.days_before_renewal}
              onChange={(e) =>
                setForm((f) => ({
                  ...f,
                  days_before_renewal: Math.max(0, Math.min(28, Number(e.target.value || 0))),
                }))
              }
            />
          </div>
          <div className="space-y-1">
            <Label className="text-xs">Hora de envío (CDMX, 0–23)</Label>
            <Input
              type="number"
              min={0}
              max={23}
              value={form.send_hour}
              onChange={(e) =>
                setForm((f) => ({
                  ...f,
                  send_hour: Math.max(0, Math.min(23, Number(e.target.value || 0))),
                }))
              }
            />
          </div>
          <div className="space-y-1">
            <Label className="text-xs">Forma de pago</Label>
            <select
              value={form.default_forma_pago}
              onChange={(e) => setForm((f) => ({ ...f, default_forma_pago: e.target.value }))}
              className="w-full rounded-md border border-border bg-background px-3 py-2 text-xs text-foreground"
            >
              {FORMAS_PAGO.map((fp) => (
                <option key={fp.code} value={fp.code}>
                  {fp.label}
                </option>
              ))}
            </select>
          </div>
          <div className="space-y-1">
            <Label className="text-xs">Método de pago</Label>
            <select
              value={form.default_metodo_pago}
              onChange={(e) =>
                setForm((f) => ({
                  ...f,
                  default_metodo_pago: e.target.value === "PPD" ? "PPD" : "PUE",
                  ...(e.target.value === "PPD" ? { default_forma_pago: "99" } : {}),
                }))
              }
              className="w-full rounded-md border border-border bg-background px-3 py-2 text-xs text-foreground"
            >
              <option value="PUE">PUE — Una sola exhibición</option>
              <option value="PPD">PPD — Parcialidades o diferido</option>
            </select>
          </div>
          <div className="space-y-1">
            <Label className="text-xs">Uso de CFDI por defecto</Label>
            <select
              value={form.default_uso_cfdi}
              onChange={(e) => setForm((f) => ({ ...f, default_uso_cfdi: e.target.value }))}
              className="w-full rounded-md border border-border bg-background px-3 py-2 text-xs text-foreground"
            >
              {USOS_CFDI.map((u) => {
                const code = u.slice(0, 3);
                return (
                  <option key={code} value={code}>
                    {u}
                  </option>
                );
              })}
            </select>
          </div>
          <div className="space-y-1">
            <Label className="text-xs">ClaveProdServ SAT</Label>
            <Input
              className="font-mono text-xs"
              maxLength={8}
              value={form.default_clave_prod_serv}
              onChange={(e) =>
                setForm((f) => ({
                  ...f,
                  default_clave_prod_serv: e.target.value.replace(/\D/g, "").slice(0, 8),
                }))
              }
            />
          </div>
          <div className="space-y-1">
            <Label className="text-xs">ClaveUnidad SAT</Label>
            <Input
              className="font-mono text-xs"
              maxLength={5}
              value={form.default_clave_unidad}
              onChange={(e) =>
                setForm((f) => ({ ...f, default_clave_unidad: e.target.value.toUpperCase() }))
              }
            />
          </div>
          <label className="flex items-center gap-2 pt-5 text-xs text-foreground cursor-pointer">
            <input
              type="checkbox"
              checked={form.prices_include_iva}
              onChange={(e) => setForm((f) => ({ ...f, prices_include_iva: e.target.checked }))}
            />
            Importes ya incluyen IVA 16%
          </label>
        </div>

        <CrmRenewalScopeSection
          rules={form.scope_rules}
          onChange={(next) => setForm((f) => ({ ...f, scope_rules: next }))}
          getAccessToken={getCrmAccessToken}
        />

        <div className="flex flex-wrap items-center justify-between gap-3 border-t border-border pt-3">
          <p className="text-[11px] text-muted-foreground">
            Endpoint Cron:{" "}
            <span className="font-mono text-foreground">
              POST /api/public/cron/facturar-renovaciones?cycle={form.billing_cycle}
            </span>{" "}
            con encabezado <span className="font-mono">x-cron-secret</span> o{" "}
            <span className="font-mono">Authorization: Bearer</span>.
          </p>
          <Button
            size="sm"
            onClick={() => saveMutation.mutate()}
            disabled={saveMutation.isPending || Boolean(data?.migrationPending)}
            className="gap-1.5"
          >
            <Save className="h-3.5 w-3.5" />
            {saveMutation.isPending ? "Guardando…" : "Guardar programación"}
          </Button>
        </div>
      </section>

      {/* Vista previa agrupada del periodo */}
      <section className="rounded-xl border border-border bg-card p-5 space-y-4">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div className="flex flex-wrap items-end gap-4">
            <div className="flex flex-col gap-1">
              <Label className="text-xs text-muted-foreground">Mes inicial</Label>
              <Input
                type="month"
                value={targetMonth}
                onChange={(e) => {
                  if (e.target.value) setTargetMonth(e.target.value);
                }}
                className="w-52 shrink-0"
              />
            </div>
            <div className="flex flex-col gap-1">
              <Label className="text-xs text-muted-foreground">Rango a agrupar</Label>
              <select
                value={billingCycle}
                onChange={(e) => setBillingCycle(e.target.value as BillingPeriod)}
                className="h-9 min-w-[165px] rounded-md border border-border bg-background px-3 py-1.5 text-xs text-foreground"
              >
                {BILLING_PERIOD_OPTIONS.map((opt) => (
                  <option key={opt.value} value={opt.value}>
                    {opt.label}
                  </option>
                ))}
              </select>
            </div>
            {data?.periodLabel ? (
              <div className="pb-1.5 text-xs text-muted-foreground">
                <span className="font-medium text-foreground">{data.periodLabel}</span> ·{" "}
                <span className="font-mono">
                  {data.periodStart} → {data.periodEnd}
                </span>
              </div>
            ) : null}
          </div>

          <div className="flex flex-wrap gap-2">
            <Button
              size="sm"
              variant="outline"
              disabled={runMutation.isPending || groups.length === 0}
              onClick={() => runMutation.mutate({ dryRun: true })}
              className="gap-1.5"
            >
              <Play className="h-3.5 w-3.5" />
              Simular periodo (sin timbrar)
            </Button>
            <Button
              size="sm"
              disabled={
                runMutation.isPending ||
                pendingReadyGroups.length === 0 ||
                Boolean(data?.migrationPending)
              }
              onClick={() =>
                setConfirmBatch({
                  label: `Facturar y enviar ${pendingReadyGroups.length} cliente(s) listo(s) de ${data?.periodLabel ?? targetMonth}`,
                  invoicesCount: pendingReadyGroups.length,
                  unitsCount: pendingReadyGroups.reduce((s, g) => s + g.unitsCount, 0),
                  totalAmount: pendingReadyGroups.reduce((s, g) => s + g.total, 0),
                })
              }
              className="gap-1.5"
            >
              <Stamp className="h-3.5 w-3.5" />
              Facturar y enviar ({pendingReadyGroups.length})
            </Button>
          </div>
        </div>

        <div className="grid gap-3 sm:grid-cols-4">
          <MiniStat label="Facturas del periodo" value={String(groups.length)} />
          <MiniStat label="Equipos consolidados" value={String(totalUnits)} />
          <MiniStat label="Monto total periodo" value={mxn(totalMonthAmount)} />
          <MiniStat label="Faltan datos fiscales" value={String(missingFiscalGroups.length)} />
        </div>

        {lastRunResult ? (
          <div className="rounded-lg border border-border bg-muted/30 p-3 text-xs space-y-1">
            <p className="font-medium text-foreground">
              {lastRunResult.dryRun ? "Resultado de simulación" : "Resultado de ejecución"} ·{" "}
              {lastRunResult.periodLabel || lastRunResult.targetMonth}
            </p>
            <p className="text-muted-foreground">
              Timbradas: {lastRunResult.stampedCount} · Correos enviados:{" "}
              {lastRunResult.emailedCount} · Omitidas: {lastRunResult.skippedCount} · Faltan datos:{" "}
              {lastRunResult.missingFiscalCount} · Errores: {lastRunResult.failedCount}
              {lastRunResult.rateLimited ? " · Pausado por límite temporal de Facty" : ""}
            </p>
          </div>
        ) : null}

        {overviewQuery.isLoading ? (
          <p className="text-sm text-muted-foreground">Agrupando renovaciones del periodo…</p>
        ) : overviewQuery.isError ? (
          <p className="text-sm text-destructive">
            {overviewQuery.error instanceof Error
              ? overviewQuery.error.message
              : "No se pudieron cargar las renovaciones."}
          </p>
        ) : groups.length === 0 ? (
          <p className="text-sm text-muted-foreground">
            No hay equipos programados para renovar en {data?.periodLabel ?? targetMonth}.
          </p>
        ) : (
          <div className="space-y-3">
            {groups.map((g) => {
              const done =
                Boolean(g.existingRun?.facty_invoice_id) &&
                (Boolean(g.existingRun?.email_sent) || !form.send_email_enabled);

              return (
                <article
                  key={g.groupKey}
                  className="rounded-xl border border-border bg-background/40 p-4 space-y-3"
                >
                  <div className="flex flex-wrap items-start justify-between gap-3">
                    <div className="space-y-1">
                      <div className="flex flex-wrap items-center gap-2">
                        <span className="font-medium text-foreground">{g.customerName}</span>
                        <Badge variant={g.unitsCount > 1 ? "default" : "outline"}>
                          {g.unitsCount} equipo{g.unitsCount === 1 ? "" : "s"} consolidado
                          {g.unitsCount === 1 ? "" : "s"}
                        </Badge>
                        {g.isSupplemental ? (
                          <Badge variant="secondary" className="text-[10px]">
                            Complemento (equipo nuevo)
                          </Badge>
                        ) : null}
                        {done ? (
                          <Badge variant="outline" className="border-emerald-500/50 text-emerald-600">
                            <CheckCircle2 className="mr-1 h-3 w-3" />
                            Facturada y enviada
                          </Badge>
                        ) : g.existingRun?.facty_invoice_id ? (
                          <Badge variant="secondary">Timbrada · correo pendiente</Badge>
                        ) : g.readyToStamp ? (
                          <Badge variant="outline">Lista para facturar</Badge>
                        ) : (
                          <Badge variant="destructive">Faltan datos fiscales</Badge>
                        )}
                      </div>
                      <p className="text-xs text-muted-foreground">
                        {g.rfc ? `RFC: ${g.rfc}` : "Sin RFC"} ·{" "}
                        {g.fiscalZip ? `C.P. ${g.fiscalZip}` : "Sin C.P."} ·{" "}
                        {g.customerEmail || "Sin correo"}
                      </p>
                    </div>

                    <div className="text-right">
                      <p className="text-base font-semibold text-foreground">{mxn(g.total)}</p>
                      <p className="text-[11px] text-muted-foreground">
                        Subtotal {mxn(g.subtotal)} + IVA {mxn(g.iva)}
                      </p>
                    </div>
                  </div>

                  <div className="rounded-lg border border-border/70 bg-card p-3 space-y-1.5 text-xs">
                    {g.items.map((it) => (
                      <div key={it.renewalId} className="flex flex-wrap justify-between gap-2">
                        <span className="text-foreground">
                          {it.label}
                          {it.unitName ? ` · ${it.unitName}` : ""}
                          {it.imei ? ` · IMEI ${it.imei}` : ""}
                          <span className="text-muted-foreground">
                            {" "}
                            ({it.platform} · {it.serviceTypeLabel || formatRenewalServiceTypeLabel(it.serviceType)}
                            {it.platformAccountId ? ` · Cuenta ID ${it.platformAccountId}` : ""})
                          </span>
                        </span>
                        <span className="font-medium text-foreground">{mxn(it.lineTotal)}</span>
                      </div>
                    ))}
                  </div>

                  {!done && g.missingFields.length > 0 ? (
                    <p className="text-xs text-amber-600 dark:text-amber-400">
                      Completa en el panel de Clientes/Renovaciones: {g.missingFields.join(", ")}.
                    </p>
                  ) : null}

                  {g.existingRun?.error_message && !done ? (
                    <p className="text-xs text-destructive">{g.existingRun.error_message}</p>
                  ) : null}

                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <div className="flex flex-wrap items-center gap-3 text-xs">
                      {g.existingRun?.cfdi_uuid ? (
                        <span className="font-mono text-muted-foreground">
                          UUID: {g.existingRun.cfdi_uuid}
                        </span>
                      ) : null}
                      {g.existingRun?.pdf_url ? (
                        <a
                          href={g.existingRun.pdf_url}
                          target="_blank"
                          rel="noopener noreferrer"
                          className="inline-flex items-center gap-1 text-primary underline"
                        >
                          PDF <ExternalLink className="h-3 w-3" />
                        </a>
                      ) : null}
                      {g.existingRun?.xml_url ? (
                        <a
                          href={g.existingRun.xml_url}
                          target="_blank"
                          rel="noopener noreferrer"
                          className="inline-flex items-center gap-1 text-primary underline"
                        >
                          XML <ExternalLink className="h-3 w-3" />
                        </a>
                      ) : null}
                    </div>

                    <div className="flex flex-wrap items-center gap-2">
                      {g.renewalIds.length > 0 ? (
                        <Button
                          size="sm"
                          variant="outline"
                          disabled={confirmPaidMutation.isPending}
                          onClick={() => confirmPaidMutation.mutate(g.renewalIds)}
                          className="gap-1.5"
                        >
                          <CheckCircle2 className="h-3.5 w-3.5 text-emerald-500" />
                          Confirmar pago → siguiente ciclo
                        </Button>
                      ) : null}

                      {!done && g.readyToStamp && !data?.migrationPending ? (
                        <Button
                          size="sm"
                          variant="outline"
                          disabled={runMutation.isPending}
                          onClick={() =>
                            setConfirmBatch({
                              groupKeys: [g.groupKey],
                              label: `Facturar y enviar a ${g.customerName} (${g.unitsCount} equipo(s))`,
                              invoicesCount: 1,
                              unitsCount: g.unitsCount,
                              totalAmount: g.total,
                            })
                          }
                          className="gap-1.5"
                        >
                          <Mail className="h-3.5 w-3.5" />
                          {g.existingRun?.facty_invoice_id
                            ? "Reenviar correo"
                            : "Timbrar y enviar"}
                        </Button>
                      ) : null}
                    </div>
                  </div>
                </article>
              );
            })}
          </div>
        )}
      </section>

      {/* Diálogo de confirmación antes de timbrar */}
      <Dialog open={Boolean(confirmBatch)} onOpenChange={(o) => !o && setConfirmBatch(null)}>
        <DialogContent className="max-w-md">
          <DialogHeader>
            <DialogTitle>Confirmar facturación consolidada</DialogTitle>
            <DialogDescription>
              Esta acción timbrará CFDI 4.0 reales en Facty (1 timbre por factura pendiente) y
              enviará los correos correspondientes.
            </DialogDescription>
          </DialogHeader>
          {confirmBatch ? (
            <div className="space-y-1.5 rounded-lg border border-border bg-muted/30 p-3 text-sm">
              <p className="font-medium text-foreground">{confirmBatch.label}</p>
              <p className="text-xs text-muted-foreground">
                Facturas: {confirmBatch.invoicesCount} · Equipos consolidados:{" "}
                {confirmBatch.unitsCount}
              </p>
              <p className="text-base font-semibold text-foreground">
                Total: {mxn(confirmBatch.totalAmount)} MXN
              </p>
            </div>
          ) : null}
          <DialogFooter>
            <Button variant="outline" onClick={() => setConfirmBatch(null)}>
              Cancelar
            </Button>
            <Button
              disabled={runMutation.isPending}
              onClick={() =>
                confirmBatch &&
                runMutation.mutate({
                  dryRun: false,
                  ...(confirmBatch.groupKeys ? { groupKeys: confirmBatch.groupKeys } : {}),
                })
              }
            >
              {runMutation.isPending ? "Procesando…" : "Sí, facturar y enviar"}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </div>
  );
}

function MiniStat({ label, value }: { label: string; value: string }) {
  return (
    <div className="rounded-lg border border-border bg-background/40 p-3">
      <p className="text-[11px] uppercase tracking-wide text-muted-foreground">{label}</p>
      <p className="font-display text-lg text-foreground">{value}</p>
    </div>
  );
}
