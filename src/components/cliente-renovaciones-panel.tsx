import * as React from "react";
import { useServerFn } from "@tanstack/react-start";
import { useMutation, useQueryClient } from "@tanstack/react-query";
import { toast } from "sonner";
import { CalendarDays, CheckCircle2, Mail, Pencil, Plus, Trash2, X } from "lucide-react";
import {
  crmConfirmRenewalPayment,
  crmDeleteRenovacion,
  crmSaveRenovacion,
} from "@/lib/crm.functions";
import { PRODUCTS } from "@/data/catalog";
import {
  BILLING_PERIOD_LABELS,
  BILLING_PERIOD_OPTIONS,
  computeInitialRenewalDateFromSale,
  formatBillingPeriodLabel,
  getNextRenewalDateForPeriod,
  normalizeBillingPeriod,
  type BillingPeriod,
} from "@/lib/billing-period";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { mxn } from "@/components/solicitud-card";

export type RenewalStatus = "activa" | "por_vencer" | "adeudo" | "pagada" | "cancelada";
export type RenewalKind = "platform" | "sim" | "both";
export type RenewalPlatform = "ORB-LITE" | "ORB-FULL";

export interface ClienteRow {
  id: string;
  customer_number: number;
  full_name?: string | null;
  phone?: string | null;
  email?: string | null;
  first_order_at?: string | null;
  created_at?: string | null;
  total_spent?: number | string | null;
  orders_count?: number | null;
  pending_count?: number | null;
  pending_total?: number | string | null;
  contact?: Record<string, unknown> | null;
  billing?: Record<string, unknown> | null;
}

export interface RenovacionRow {
  id: string;
  customer_number?: number | null;
  customer_name?: string | null;
  customer_email?: string | null;
  customer_phone?: string | null;
  variant_id?: string | null;
  variant_name?: string | null;
  platform?: string | null;
  renewal_kind?: string | null;
  renewal_period?: string | null;
  unit_name?: string | null;
  imei?: string | null;
  iccid?: string | null;
  sim_phone?: string | null;
  amount?: number | string | null;
  renewal_date?: string | null;
  last_paid_at?: string | null;
  status?: string | null;
  last_order_id?: string | null;
  created_at?: string | null;
}

export interface CustomerRenewalSummary {
  all: RenovacionRow[];
  active: RenovacionRow[];
  history: RenovacionRow[];
  nextRenewal: RenovacionRow | null;
  nextDate: string | null;
  nextPeriod: BillingPeriod | null;
  nextPeriodLabel: string;
  totalActiveAmount: number;
  targetEmail: string;
  hasMixedPeriods: boolean;
}

const RENOVATION_VARIANTS = PRODUCTS.find((p) => p.category === "RENOVATION")?.variants ?? [];

const STATUS_LABEL: Record<RenewalStatus, string> = {
  activa: "Activa",
  por_vencer: "Por vencer",
  adeudo: "Con adeudo",
  pagada: "Pagada",
  cancelada: "Cancelada",
};

const KIND_LABEL: Record<RenewalKind, string> = {
  platform: "Plataforma",
  sim: "Chip / SIM",
  both: "Plataforma + Chip",
};

function normalizeStatus(raw: unknown): RenewalStatus {
  if (
    raw === "activa" ||
    raw === "por_vencer" ||
    raw === "adeudo" ||
    raw === "pagada" ||
    raw === "cancelada"
  ) {
    return raw;
  }
  return "activa";
}

function normalizeKind(raw: unknown): RenewalKind {
  if (raw === "platform" || raw === "sim" || raw === "both") return raw;
  return "platform";
}

function normalizePlatform(raw: unknown): RenewalPlatform {
  return raw === "ORB-FULL" ? "ORB-FULL" : "ORB-LITE";
}

function normalizeEmail(raw: unknown): string {
  return typeof raw === "string" ? raw.trim().toLowerCase() : "";
}

function getPreferredCustomerEmail(customer: ClienteRow): string {
  const billingEmail =
    customer.billing && typeof customer.billing === "object"
      ? customer.billing["email"]
      : undefined;
  if (typeof billingEmail === "string" && billingEmail.trim().length > 0) {
    return billingEmail.trim();
  }
  if (typeof customer.email === "string" && customer.email.trim().length > 0) {
    return customer.email.trim();
  }
  return "";
}

function isActiveStatus(status: unknown): boolean {
  return status !== "pagada" && status !== "cancelada";
}

/** Relaciona renovaciones con un cliente por número de cliente o, si no tiene, por correo. */
export function getCustomerRenewals(
  customer: ClienteRow,
  allRenewals: RenovacionRow[],
): RenovacionRow[] {
  const cNum = Number(customer.customer_number);
  const emails = new Set<string>();
  const primaryEmail = normalizeEmail(customer.email);
  const billingEmail =
    customer.billing && typeof customer.billing === "object"
      ? normalizeEmail(customer.billing["email"])
      : "";
  if (primaryEmail) emails.add(primaryEmail);
  if (billingEmail) emails.add(billingEmail);

  const matched = allRenewals.filter((r) => {
    if (r.customer_number != null && Number.isFinite(Number(r.customer_number))) {
      return Number(r.customer_number) === cNum;
    }
    const rEmail = normalizeEmail(r.customer_email);
    return Boolean(rEmail && emails.has(rEmail));
  });

  return matched.sort((a, b) =>
    String(a.renewal_date ?? "9999-12-31").localeCompare(String(b.renewal_date ?? "9999-12-31")),
  );
}

/** Resume las renovaciones vigentes y la próxima fecha programada de un cliente. */
export function summarizeCustomerRenewals(
  customer: ClienteRow,
  renewals: RenovacionRow[],
): CustomerRenewalSummary {
  const active = renewals.filter((r) => isActiveStatus(r.status));
  const history = renewals.filter((r) => !isActiveStatus(r.status));
  const nextRenewal = active[0] ?? null;
  const nextDate = nextRenewal?.renewal_date ? String(nextRenewal.renewal_date).slice(0, 10) : null;
  const nextPeriod = nextRenewal
    ? normalizeBillingPeriod(nextRenewal.renewal_period, "annual")
    : null;

  const uniquePeriods = new Set(
    active.map((r) => normalizeBillingPeriod(r.renewal_period, "annual")),
  );
  const totalActiveAmount = active.reduce((sum, r) => sum + Number(r.amount ?? 0), 0);
  const renewalEmail =
    nextRenewal && typeof nextRenewal.customer_email === "string"
      ? nextRenewal.customer_email.trim()
      : "";

  return {
    all: renewals,
    active,
    history,
    nextRenewal,
    nextDate,
    nextPeriod,
    nextPeriodLabel: nextPeriod ? BILLING_PERIOD_LABELS[nextPeriod] : "",
    totalActiveAmount,
    targetEmail: renewalEmail || getPreferredCustomerEmail(customer),
    hasMixedPeriods: uniquePeriods.size > 1,
  };
}

export function formatRenewalDateEs(dateStr: string | null | undefined): string {
  if (!dateStr) return "—";
  const match = String(dateStr)
    .trim()
    .match(/^(\d{4})-(\d{2})-(\d{2})/);
  if (match) {
    const dt = new Date(Date.UTC(Number(match[1]), Number(match[2]) - 1, Number(match[3]), 12, 0));
    return dt.toLocaleDateString("es-MX", {
      timeZone: "UTC",
      day: "2-digit",
      month: "short",
      year: "numeric",
    });
  }
  const dt = new Date(String(dateStr));
  if (Number.isNaN(dt.getTime())) return String(dateStr);
  return dt.toLocaleDateString("es-MX", {
    timeZone: "America/Mexico_City",
    day: "2-digit",
    month: "short",
    year: "numeric",
  });
}

function normalizeToFirstOfMonth(dateStr: string): string {
  const match = dateStr.trim().match(/^(\d{4})-(\d{2})/);
  if (match) return `${match[1]}-${match[2]}-01`;
  return getNextRenewalDateForPeriod("annual");
}

function statusBadgeClass(status: RenewalStatus): string {
  if (status === "adeudo") return "border-destructive/50 bg-destructive/10 text-destructive";
  if (status === "por_vencer") return "border-amber-400/50 bg-amber-400/10 text-amber-300";
  if (status === "pagada") return "border-emerald-400/40 bg-emerald-400/10 text-emerald-300";
  if (status === "cancelada") return "border-border bg-muted/40 text-muted-foreground";
  return "border-primary/40 bg-primary/10 text-primary";
}

interface FormState {
  id: string | null;
  variantId: string;
  variantName: string;
  platform: RenewalPlatform;
  renewalKind: RenewalKind;
  renewalPeriod: BillingPeriod;
  renewalDate: string;
  customerEmail: string;
  unitName: string;
  imei: string;
  iccid: string;
  simPhone: string;
  amount: string;
  status: RenewalStatus;
}

function createEmptyForm(
  customer: ClienteRow,
  defaults?: { email?: string; period?: BillingPeriod; date?: string },
): FormState {
  const period = defaults?.period ?? "annual";
  const firstVariant =
    RENOVATION_VARIANTS.find(
      (v) => v.renewal_period === period && (v.platform ?? "ORB-LITE") === "ORB-LITE",
    ) ?? RENOVATION_VARIANTS[0];

  return {
    id: null,
    variantId: firstVariant?.id ?? "renov-completa",
    variantName: firstVariant?.name ?? "Renovación de servicio",
    platform: normalizePlatform(firstVariant?.platform),
    renewalKind: normalizeKind(firstVariant?.renewal_kind),
    renewalPeriod: period,
    renewalDate: defaults?.date
      ? normalizeToFirstOfMonth(defaults.date)
      : getNextRenewalDateForPeriod(period),
    customerEmail: defaults?.email ?? getPreferredCustomerEmail(customer),
    unitName: "",
    imei: "",
    iccid: "",
    simPhone: "",
    amount: String(firstVariant?.price ?? 0),
    status: "activa",
  };
}

function formFromRow(row: RenovacionRow, customer: ClienteRow): FormState {
  const period = normalizeBillingPeriod(row.renewal_period, "annual");
  const variantId = row.variant_id || RENOVATION_VARIANTS[0]?.id || "renov-completa";
  const matchedVariant = RENOVATION_VARIANTS.find((v) => v.id === variantId);

  return {
    id: row.id,
    variantId,
    variantName: row.variant_name || matchedVariant?.name || variantId,
    platform: normalizePlatform(row.platform ?? matchedVariant?.platform),
    renewalKind: normalizeKind(row.renewal_kind ?? matchedVariant?.renewal_kind),
    renewalPeriod: period,
    renewalDate: row.renewal_date
      ? normalizeToFirstOfMonth(String(row.renewal_date))
      : getNextRenewalDateForPeriod(period),
    customerEmail:
      typeof row.customer_email === "string" && row.customer_email.trim().length > 0
        ? row.customer_email.trim()
        : getPreferredCustomerEmail(customer),
    unitName: row.unit_name ?? "",
    imei: row.imei ?? "",
    iccid: row.iccid ?? "",
    simPhone: row.sim_phone ?? "",
    amount: String(Number(row.amount ?? 0)),
    status: normalizeStatus(row.status),
  };
}

export function ClienteRenovacionesPanel({
  customer,
  renewals,
}: {
  customer: ClienteRow;
  renewals: RenovacionRow[];
}) {
  const queryClient = useQueryClient();
  const saveRenovacion = useServerFn(crmSaveRenovacion);
  const deleteRenovacion = useServerFn(crmDeleteRenovacion);
  const confirmPayment = useServerFn(crmConfirmRenewalPayment);

  const summary = React.useMemo(
    () => summarizeCustomerRenewals(customer, renewals),
    [customer, renewals],
  );

  // Estado del formulario inline (alta o edición por unidad)
  const [formOpen, setFormOpen] = React.useState(false);
  const [form, setForm] = React.useState<FormState>(() =>
    createEmptyForm(customer, {
      email: summary.targetEmail,
      period: summary.nextPeriod ?? "annual",
      ...(summary.nextDate ? { date: summary.nextDate } : {}),
    }),
  );

  // Estado del bloque rápido para programar fecha, periodo y correo a todas las vigentes
  const [bulkDate, setBulkDate] = React.useState(
    summary.nextDate ?? getNextRenewalDateForPeriod(summary.nextPeriod ?? "annual"),
  );
  const [bulkPeriod, setBulkPeriod] = React.useState<BillingPeriod>(summary.nextPeriod ?? "annual");
  const [bulkEmail, setBulkEmail] = React.useState(summary.targetEmail);

  const [confirmDeleteId, setConfirmDeleteId] = React.useState<string | null>(null);
  const [showHistory, setShowHistory] = React.useState(false);

  React.useEffect(() => {
    setBulkDate(summary.nextDate ?? getNextRenewalDateForPeriod(summary.nextPeriod ?? "annual"));
    setBulkPeriod(summary.nextPeriod ?? "annual");
    setBulkEmail(summary.targetEmail);
  }, [customer.id, summary.nextDate, summary.nextPeriod, summary.targetEmail]);

  async function invalidateAll() {
    await Promise.all([
      queryClient.invalidateQueries({ queryKey: ["crm-renovaciones"] }),
      queryClient.invalidateQueries({ queryKey: ["crm-customers"] }),
      queryClient.invalidateQueries({ queryKey: ["renewal-invoicing-overview"] }),
    ]);
  }

  const saveMutation = useMutation({
    mutationFn: async (current: FormState) => {
      const normalizedDate = normalizeToFirstOfMonth(current.renewalDate);
      const emailTrimmed = current.customerEmail.trim();
      const amountVal = Number(current.amount || 0);
      if (!Number.isFinite(amountVal) || amountVal < 0) {
        throw new Error("El monto debe ser un número válido mayor o igual a 0.");
      }

      return await saveRenovacion({
        data: {
          id: current.id,
          customerNumber: Number(customer.customer_number),
          customerName: customer.full_name?.trim() || null,
          customerEmail: emailTrimmed,
          customerPhone: customer.phone?.trim() || null,
          variantId: current.variantId,
          variantName: current.variantName,
          platform: current.platform,
          renewalKind: current.renewalKind,
          renewalPeriod: current.renewalPeriod,
          unitName: current.unitName.trim() || null,
          imei: current.imei.trim() || null,
          iccid: current.iccid.trim() || null,
          simPhone: current.simPhone.trim() || null,
          amount: amountVal,
          renewalDate: normalizedDate,
          status: current.status,
        },
      });
    },
    onSuccess: async (res) => {
      toast.success(
        res.created ? "Renovación agregada al cliente." : "Renovación actualizada correctamente.",
      );
      setFormOpen(false);
      await invalidateAll();
    },
    onError: (err: Error) => {
      toast.error(err.message || "No se pudo guardar la renovación.");
    },
  });

  const bulkScheduleMutation = useMutation({
    mutationFn: async () => {
      if (summary.active.length === 0) {
        throw new Error("Este cliente no tiene renovaciones vigentes para actualizar.");
      }
      const normalizedDate = normalizeToFirstOfMonth(bulkDate);
      const emailTrimmed = bulkEmail.trim();

      for (const row of summary.active) {
        const variantId = row.variant_id || RENOVATION_VARIANTS[0]?.id || "renov-completa";
        const variantName =
          row.variant_name ||
          RENOVATION_VARIANTS.find((v) => v.id === variantId)?.name ||
          variantId;
        await saveRenovacion({
          data: {
            id: row.id,
            customerNumber: Number(customer.customer_number),
            customerName: row.customer_name?.trim() || customer.full_name?.trim() || null,
            customerEmail: emailTrimmed,
            customerPhone: row.customer_phone?.trim() || customer.phone?.trim() || null,
            variantId,
            variantName,
            platform:
              row.platform === "ORB-FULL" || row.platform === "ORB-LITE" ? row.platform : null,
            renewalKind: normalizeKind(row.renewal_kind),
            renewalPeriod: bulkPeriod,
            unitName: row.unit_name?.trim() || null,
            imei: row.imei?.trim() || null,
            iccid: row.iccid?.trim() || null,
            simPhone: row.sim_phone?.trim() || null,
            amount: Number(row.amount ?? 0),
            renewalDate: normalizedDate,
            status: normalizeStatus(row.status),
          },
        });
      }
      return { count: summary.active.length };
    },
    onSuccess: async (res) => {
      toast.success(
        `Se programaron ${res.count} renovación(es) vigente(s) para ${formatRenewalDateEs(normalizeToFirstOfMonth(bulkDate))}.`,
      );
      await invalidateAll();
    },
    onError: (err: Error) => {
      toast.error(err.message || "No se pudo actualizar la programación.");
    },
  });

  const confirmPaymentMutation = useMutation({
    mutationFn: async (row: RenovacionRow) => {
      return await confirmPayment({
        data: {
          renewalIds: [row.id],
          nextPeriod: normalizeBillingPeriod(row.renewal_period, "annual"),
        },
      });
    },
    onSuccess: async () => {
      toast.success("Pago registrado y siguiente periodo programado automáticamente.");
      await invalidateAll();
    },
    onError: (err: Error) => {
      toast.error(err.message || "No se pudo confirmar el pago.");
    },
  });

  const deleteMutation = useMutation({
    mutationFn: async (id: string) => {
      return await deleteRenovacion({ data: { id } });
    },
    onSuccess: async () => {
      toast.success("Renovación eliminada.");
      setConfirmDeleteId(null);
      await invalidateAll();
    },
    onError: (err: Error) => {
      toast.error(err.message || "No se pudo eliminar la renovación.");
    },
  });

  function openNewForm() {
    setForm(
      createEmptyForm(customer, {
        email: bulkEmail || summary.targetEmail,
        period: bulkPeriod,
        ...(bulkDate ? { date: bulkDate } : {}),
      }),
    );
    setFormOpen(true);
  }

  function openEditForm(row: RenovacionRow) {
    setForm(formFromRow(row, customer));
    setFormOpen(true);
  }

  function handleVariantChange(variantId: string) {
    const v = RENOVATION_VARIANTS.find((item) => item.id === variantId);
    if (!v) return;
    const nextPeriod = normalizeBillingPeriod(v.renewal_period, form.renewalPeriod);
    setForm((prev) => ({
      ...prev,
      variantId: v.id,
      variantName: v.name,
      platform: normalizePlatform(v.platform),
      renewalKind: normalizeKind(v.renewal_kind),
      renewalPeriod: nextPeriod,
      amount: String(v.price ?? 0),
    }));
  }

  const isBusy =
    saveMutation.isPending ||
    bulkScheduleMutation.isPending ||
    confirmPaymentMutation.isPending ||
    deleteMutation.isPending;

  return (
    <div className="mt-6 space-y-5 border-t border-border pt-5">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="space-y-0.5">
          <p className="text-xs uppercase tracking-wide text-primary">
            Renovaciones y programación del cliente
          </p>
          <p className="text-xs text-muted-foreground">
            {summary.active.length > 0
              ? `${summary.active.length} vigente(s) · ${mxn(summary.totalActiveAmount)} · Siguiente: ${formatRenewalDateEs(summary.nextDate)}${summary.nextPeriodLabel ? ` (${summary.nextPeriodLabel})` : ""}`
              : "Sin renovaciones vigentes registradas para este cliente."}
          </p>
        </div>
        <Button
          size="sm"
          variant={formOpen && !form.id ? "outline" : "default"}
          onClick={openNewForm}
        >
          <Plus className="mr-1.5 h-3.5 w-3.5" />
          Agregar renovación
        </Button>
      </div>

      {/* Programación rápida para todas las renovaciones vigentes de este cliente */}
      {summary.active.length > 0 ? (
        <div className="rounded-lg border border-border bg-card/70 p-4 space-y-3">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <p className="text-xs font-medium text-foreground">
              Programación general ({summary.active.length} vigente
              {summary.active.length === 1 ? "" : "s"})
            </p>
            <span className="text-[11px] text-muted-foreground">
              Las renovaciones siempre se guardan en día 1 del mes seleccionado.
            </span>
          </div>
          <div className="grid gap-3 md:grid-cols-[170px_180px_1fr_auto] md:items-end">
            <div className="space-y-1">
              <Label htmlFor={`bulk-date-${customer.id}`} className="text-xs text-muted-foreground">
                Siguiente fecha
              </Label>
              <Input
                id={`bulk-date-${customer.id}`}
                type="date"
                value={bulkDate}
                onChange={(e) => setBulkDate(e.target.value)}
                className="h-9 bg-background text-xs"
              />
            </div>
            <div className="space-y-1">
              <Label
                htmlFor={`bulk-period-${customer.id}`}
                className="text-xs text-muted-foreground"
              >
                Periodo
              </Label>
              <select
                id={`bulk-period-${customer.id}`}
                value={bulkPeriod}
                onChange={(e) => setBulkPeriod(normalizeBillingPeriod(e.target.value, "annual"))}
                className="h-9 w-full rounded-md border border-input bg-background px-2.5 text-xs text-foreground"
              >
                {BILLING_PERIOD_OPTIONS.map((opt) => (
                  <option key={opt.value} value={opt.value}>
                    {opt.label}
                  </option>
                ))}
              </select>
            </div>
            <div className="space-y-1">
              <Label
                htmlFor={`bulk-email-${customer.id}`}
                className="text-xs text-muted-foreground"
              >
                Correo para aviso / factura
              </Label>
              <Input
                id={`bulk-email-${customer.id}`}
                type="email"
                value={bulkEmail}
                onChange={(e) => setBulkEmail(e.target.value)}
                placeholder="cliente@empresa.com"
                className="h-9 bg-background text-xs"
              />
            </div>
            <Button
              size="sm"
              variant="outline"
              className="h-9 border-primary/50 text-primary hover:bg-primary/10"
              disabled={isBusy || !bulkDate}
              onClick={() => bulkScheduleMutation.mutate()}
            >
              {bulkScheduleMutation.isPending ? "Guardando…" : "Aplicar a vigentes"}
            </Button>
          </div>
        </div>
      ) : null}

      {/* Formulario inline para alta o edición por unidad */}
      {formOpen ? (
        <form
          onSubmit={(e) => {
            e.preventDefault();
            saveMutation.mutate(form);
          }}
          className="rounded-lg border border-primary/40 bg-card p-4 space-y-4"
        >
          <div className="flex items-center justify-between gap-2">
            <p className="text-xs font-medium uppercase tracking-wide text-primary">
              {form.id
                ? "Editar renovación y unidad"
                : `Nueva renovación para #${customer.customer_number}`}
            </p>
            <Button
              type="button"
              size="sm"
              variant="ghost"
              className="h-7 px-2 text-muted-foreground"
              onClick={() => setFormOpen(false)}
            >
              <X className="h-4 w-4" />
            </Button>
          </div>

          <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
            <div className="space-y-1">
              <Label className="text-xs text-muted-foreground">Siguiente fecha (día 1)</Label>
              <div className="flex gap-1.5">
                <Input
                  type="date"
                  required
                  value={form.renewalDate}
                  onChange={(e) => setForm((p) => ({ ...p, renewalDate: e.target.value }))}
                  className="h-9 bg-background text-xs"
                />
                <Button
                  type="button"
                  size="sm"
                  variant="outline"
                  className="h-9 shrink-0 px-2 text-[11px]"
                  title="Calcular próximo día 1 desde hoy según el periodo"
                  onClick={() =>
                    setForm((p) => ({
                      ...p,
                      renewalDate: computeInitialRenewalDateFromSale(new Date(), p.renewalPeriod),
                    }))
                  }
                >
                  Auto
                </Button>
              </div>
            </div>

            <div className="space-y-1">
              <Label className="text-xs text-muted-foreground">Periodo</Label>
              <select
                value={form.renewalPeriod}
                onChange={(e) =>
                  setForm((p) => ({
                    ...p,
                    renewalPeriod: normalizeBillingPeriod(e.target.value, "annual"),
                  }))
                }
                className="h-9 w-full rounded-md border border-input bg-background px-2.5 text-xs text-foreground"
              >
                {BILLING_PERIOD_OPTIONS.map((opt) => (
                  <option key={opt.value} value={opt.value}>
                    {opt.label}
                  </option>
                ))}
              </select>
            </div>

            <div className="space-y-1 sm:col-span-2 lg:col-span-1">
              <Label className="text-xs text-muted-foreground">Correo de aviso / factura</Label>
              <Input
                type="email"
                value={form.customerEmail}
                onChange={(e) => setForm((p) => ({ ...p, customerEmail: e.target.value }))}
                placeholder="correo@empresa.com"
                className="h-9 bg-background text-xs"
              />
            </div>

            <div className="space-y-1">
              <Label className="text-xs text-muted-foreground">Estado</Label>
              <select
                value={form.status}
                onChange={(e) =>
                  setForm((p) => ({ ...p, status: normalizeStatus(e.target.value) }))
                }
                className="h-9 w-full rounded-md border border-input bg-background px-2.5 text-xs text-foreground"
              >
                {(Object.keys(STATUS_LABEL) as RenewalStatus[]).map((st) => (
                  <option key={st} value={st}>
                    {STATUS_LABEL[st]}
                  </option>
                ))}
              </select>
            </div>
          </div>

          <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
            <div className="space-y-1 sm:col-span-2">
              <Label className="text-xs text-muted-foreground">Plan / servicio</Label>
              <select
                value={form.variantId}
                onChange={(e) => handleVariantChange(e.target.value)}
                className="h-9 w-full rounded-md border border-input bg-background px-2.5 text-xs text-foreground"
              >
                {RENOVATION_VARIANTS.map((v) => (
                  <option key={v.id} value={v.id}>
                    {v.name} — {mxn(Number(v.price ?? 0))}
                  </option>
                ))}
                {!RENOVATION_VARIANTS.some((v) => v.id === form.variantId) ? (
                  <option value={form.variantId}>{form.variantName}</option>
                ) : null}
              </select>
            </div>

            <div className="space-y-1">
              <Label className="text-xs text-muted-foreground">Plataforma</Label>
              <select
                value={form.platform}
                onChange={(e) =>
                  setForm((p) => ({ ...p, platform: normalizePlatform(e.target.value) }))
                }
                className="h-9 w-full rounded-md border border-input bg-background px-2.5 text-xs text-foreground"
              >
                <option value="ORB-LITE">ORB-LITE</option>
                <option value="ORB-FULL">ORB-FULL</option>
              </select>
            </div>

            <div className="space-y-1">
              <Label className="text-xs text-muted-foreground">Tipo y monto (MXN)</Label>
              <div className="flex gap-1.5">
                <select
                  value={form.renewalKind}
                  onChange={(e) =>
                    setForm((p) => ({ ...p, renewalKind: normalizeKind(e.target.value) }))
                  }
                  className="h-9 w-[125px] shrink-0 rounded-md border border-input bg-background px-2 text-xs text-foreground"
                >
                  <option value="platform">Plataforma</option>
                  <option value="sim">Chip / SIM</option>
                  <option value="both">Ambos</option>
                </select>
                <Input
                  type="number"
                  min={0}
                  step="0.01"
                  value={form.amount}
                  onChange={(e) => setForm((p) => ({ ...p, amount: e.target.value }))}
                  className="h-9 bg-background text-xs"
                />
              </div>
            </div>
          </div>

          <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
            <div className="space-y-1">
              <Label className="text-xs text-muted-foreground">Unidad</Label>
              <Input
                value={form.unitName}
                onChange={(e) => setForm((p) => ({ ...p, unitName: e.target.value }))}
                placeholder="Ej. Hilux 2021"
                className="h-9 bg-background text-xs"
              />
            </div>
            <div className="space-y-1">
              <Label className="text-xs text-muted-foreground">IMEI</Label>
              <Input
                value={form.imei}
                onChange={(e) => setForm((p) => ({ ...p, imei: e.target.value }))}
                placeholder="0950195050"
                className="h-9 bg-background text-xs font-mono"
              />
            </div>
            <div className="space-y-1">
              <Label className="text-xs text-muted-foreground">ICCID</Label>
              <Input
                value={form.iccid}
                onChange={(e) => setForm((p) => ({ ...p, iccid: e.target.value }))}
                placeholder="8952..."
                className="h-9 bg-background text-xs font-mono"
              />
            </div>
            <div className="space-y-1">
              <Label className="text-xs text-muted-foreground">Teléfono SIM</Label>
              <Input
                value={form.simPhone}
                onChange={(e) => setForm((p) => ({ ...p, simPhone: e.target.value }))}
                placeholder="+52..."
                className="h-9 bg-background text-xs font-mono"
              />
            </div>
          </div>

          <div className="flex flex-wrap items-center justify-end gap-2 pt-1">
            <Button type="button" size="sm" variant="outline" onClick={() => setFormOpen(false)}>
              Cancelar
            </Button>
            <Button type="submit" size="sm" disabled={saveMutation.isPending}>
              {saveMutation.isPending
                ? "Guardando…"
                : form.id
                  ? "Guardar cambios"
                  : "Guardar renovación"}
            </Button>
          </div>
        </form>
      ) : null}

      {/* Lista de renovaciones vigentes */}
      {summary.active.length > 0 ? (
        <div className="space-y-2">
          {summary.active.map((r) => {
            const st = normalizeStatus(r.status);
            const periodLabel = formatBillingPeriodLabel(r.renewal_period) || "Anual";
            const kindLabel = KIND_LABEL[normalizeKind(r.renewal_kind)];
            const platformLabel = normalizePlatform(r.platform);
            const unitLabel = r.unit_name?.trim() || r.variant_name?.trim() || "Unidad sin nombre";
            const isConfirmingDelete = confirmDeleteId === r.id;

            return (
              <div
                key={r.id}
                className="rounded-lg border border-border bg-background/60 px-3.5 py-3 transition-colors hover:border-border/80"
              >
                <div className="flex flex-wrap items-start justify-between gap-3">
                  <div className="min-w-[220px] flex-1 space-y-1">
                    <div className="flex flex-wrap items-center gap-2">
                      <span className="font-medium text-foreground">{unitLabel}</span>
                      <span className="rounded border border-border px-1.5 py-0.5 text-[10px] uppercase tracking-wide text-muted-foreground">
                        {platformLabel} · {kindLabel}
                      </span>
                      <span
                        className={`rounded border px-1.5 py-0.5 text-[10px] uppercase tracking-wide ${statusBadgeClass(st)}`}
                      >
                        {STATUS_LABEL[st]}
                      </span>
                    </div>

                    <div className="flex flex-wrap gap-x-4 gap-y-1 text-xs text-muted-foreground">
                      <span className="inline-flex items-center gap-1 text-foreground">
                        <CalendarDays className="h-3 w-3 text-primary" />
                        {formatRenewalDateEs(r.renewal_date)} · {periodLabel}
                      </span>
                      <span className="inline-flex items-center gap-1">
                        <Mail className="h-3 w-3 text-muted-foreground" />
                        {r.customer_email || getPreferredCustomerEmail(customer) || "Sin correo"}
                      </span>
                      <span className="font-medium text-foreground">
                        {mxn(Number(r.amount ?? 0))}
                      </span>
                    </div>

                    {r.imei || r.iccid || r.sim_phone ? (
                      <div className="flex flex-wrap gap-x-4 gap-y-0.5 font-mono text-[11px] text-muted-foreground">
                        {r.imei ? <span>IMEI: {r.imei}</span> : null}
                        {r.iccid ? <span>ICCID: {r.iccid}</span> : null}
                        {r.sim_phone ? <span>SIM: {r.sim_phone}</span> : null}
                      </div>
                    ) : null}
                  </div>

                  <div className="flex flex-wrap items-center gap-1.5">
                    <Button
                      type="button"
                      size="sm"
                      variant="outline"
                      className="h-8 text-xs"
                      disabled={isBusy}
                      onClick={() => openEditForm(r)}
                    >
                      <Pencil className="mr-1 h-3 w-3" />
                      Editar
                    </Button>
                    <Button
                      type="button"
                      size="sm"
                      variant="outline"
                      className="h-8 border-emerald-500/40 text-xs text-emerald-300 hover:bg-emerald-500/10"
                      disabled={isBusy}
                      onClick={() => confirmPaymentMutation.mutate(r)}
                    >
                      <CheckCircle2 className="mr-1 h-3 w-3" />
                      Pago recibido
                    </Button>
                    {isConfirmingDelete ? (
                      <div className="flex items-center gap-1">
                        <Button
                          type="button"
                          size="sm"
                          variant="destructive"
                          className="h-8 px-2 text-xs"
                          disabled={deleteMutation.isPending}
                          onClick={() => deleteMutation.mutate(r.id)}
                        >
                          Confirmar
                        </Button>
                        <Button
                          type="button"
                          size="sm"
                          variant="ghost"
                          className="h-8 px-2 text-xs"
                          onClick={() => setConfirmDeleteId(null)}
                        >
                          No
                        </Button>
                      </div>
                    ) : (
                      <Button
                        type="button"
                        size="sm"
                        variant="ghost"
                        className="h-8 px-2 text-muted-foreground hover:text-destructive"
                        disabled={isBusy}
                        onClick={() => setConfirmDeleteId(r.id)}
                        title="Eliminar renovación"
                      >
                        <Trash2 className="h-3.5 w-3.5" />
                      </Button>
                    )}
                  </div>
                </div>
              </div>
            );
          })}
        </div>
      ) : !formOpen ? (
        <div className="rounded-lg border border-dashed border-border bg-background/40 px-4 py-4 text-xs text-muted-foreground">
          Aún no hay renovaciones vigentes ligadas al cliente #{customer.customer_number}. Usa{" "}
          <span className="text-foreground">Agregar renovación</span> para definir su próxima fecha,
          periodo, correo y datos de la unidad.
        </div>
      ) : null}

      {/* Historial de pagadas/canceladas */}
      {summary.history.length > 0 ? (
        <div className="space-y-2">
          <button
            type="button"
            onClick={() => setShowHistory((v) => !v)}
            className="text-xs text-muted-foreground underline-offset-4 hover:text-foreground hover:underline"
          >
            {showHistory
              ? `Ocultar historial (${summary.history.length})`
              : `Ver historial pagadas / canceladas (${summary.history.length})`}
          </button>
          {showHistory ? (
            <div className="space-y-1.5">
              {summary.history.map((r) => {
                const st = normalizeStatus(r.status);
                return (
                  <div
                    key={r.id}
                    className="flex flex-wrap items-center justify-between gap-2 rounded border border-border/60 bg-background/30 px-3 py-2 text-xs text-muted-foreground"
                  >
                    <div className="flex flex-wrap items-center gap-2">
                      <span className="text-foreground/80">
                        {r.unit_name || r.variant_name || "Renovación"}
                      </span>
                      <span>
                        {formatRenewalDateEs(r.renewal_date)} ·{" "}
                        {formatBillingPeriodLabel(r.renewal_period)}
                      </span>
                      {r.imei ? <span className="font-mono">{r.imei}</span> : null}
                      <span>{mxn(Number(r.amount ?? 0))}</span>
                      <span
                        className={`rounded border px-1.5 py-0.5 text-[10px] uppercase ${statusBadgeClass(st)}`}
                      >
                        {STATUS_LABEL[st]}
                      </span>
                    </div>
                    <Button
                      type="button"
                      size="sm"
                      variant="ghost"
                      className="h-7 px-2 text-xs"
                      onClick={() => openEditForm(r)}
                    >
                      Editar
                    </Button>
                  </div>
                );
              })}
            </div>
          ) : null}
        </div>
      ) : null}
    </div>
  );
}
