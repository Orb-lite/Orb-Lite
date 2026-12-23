import * as React from "react";
import { useMutation, useQueryClient } from "@tanstack/react-query";
import { useServerFn } from "@tanstack/react-start";
import { CheckCircle2, Database, Search, Sparkles } from "lucide-react";
import { toast } from "sonner";
import { mxn } from "@/components/solicitud-card";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { supabase } from "@/integrations/supabase/client";
import { formatBillingPeriodLabel } from "@/lib/billing-period";
import { normalizeText, type DerivedRenewalDraft } from "@/lib/renewal-backfill";
import {
  renewalApplyBackfillFromSales,
  renewalPreviewBackfillFromSales,
} from "@/lib/renewal-invoicing.functions";
import {
  formatRenewalServiceTypeLabel,
  type RenewalPlatformCode,
} from "@/lib/renewal-scope";

async function getCrmAccessToken(): Promise<string> {
  const { data } = await supabase.auth.getSession();
  const token = data.session?.access_token;
  if (!token) {
    throw new Error("Tu sesión del CRM expiró. Vuelve a iniciar sesión.");
  }
  return token;
}

function isIvanMaya(draft: DerivedRenewalDraft): boolean {
  const txt = normalizeText(`${draft.customerName} ${draft.customerEmail ?? ""}`);
  return txt.includes("ivan") && txt.includes("maya");
}

function autoOmitFirstTwoIvanMaya(drafts: DerivedRenewalDraft[]): Set<string> {
  const ivanPending = drafts
    .filter((d) => !d.alreadyExists && isIvanMaya(d))
    .sort((a, b) => a.saleDate.localeCompare(b.saleDate) || a.orderId.localeCompare(b.orderId));
  // Nunca omitir equipos de la factura consolidada de 4 unidades (#MAN-MXZE6ES3)
  const candidates = ivanPending.filter(
    (d) => !d.orderId.toUpperCase().includes("MAN-MXZE6ES3"),
  );
  if (ivanPending.length <= 4 && candidates.length === 0) {
    return new Set();
  }
  return new Set(candidates.slice(0, 2).map((d) => d.dedupeKey));
}

export function CrmRenewalBackfillCard() {
  const queryClient = useQueryClient();
  const fnPreview = useServerFn(renewalPreviewBackfillFromSales);
  const fnApply = useServerFn(renewalApplyBackfillFromSales);

  const [searchQuery, setSearchQuery] = React.useState("ivan maya, cermeno");
  const [onlyPaid, setOnlyPaid] = React.useState(false);
  const [advanceToUpcoming, setAdvanceToUpcoming] = React.useState(true);
  const [omitIvanFirstTwo, setOmitIvanFirstTwo] = React.useState(true);
  const [drafts, setDrafts] = React.useState<DerivedRenewalDraft[] | null>(null);
  const [scannedOrders, setScannedOrders] = React.useState(0);
  const [selectedKeys, setSelectedKeys] = React.useState<Set<string>>(new Set());
  const [omittedByRuleKeys, setOmittedByRuleKeys] = React.useState<Set<string>>(new Set());

  const previewMutation = useMutation({
    mutationFn: async (overrideQuery?: string) => {
      const accessToken = await getCrmAccessToken();
      const q = overrideQuery !== undefined ? overrideQuery : searchQuery;
      return fnPreview({
        data: {
          accessToken,
          searchQuery: q.trim() || undefined,
          onlyPaid,
          advanceToUpcoming,
        },
      });
    },
    onSuccess: (res) => {
      if (!res || !Array.isArray(res.drafts)) {
        setDrafts(null);
        toast.error(
          "El servidor no devolvió las ventas de Supabase (respuesta inválida de /_serverFn). Verifica que el backend esté desplegado.",
        );
        return;
      }
      setDrafts(res.drafts);
      setScannedOrders(Number(res.scannedOrders ?? 0));
      const omitted = omitIvanFirstTwo ? autoOmitFirstTwoIvanMaya(res.drafts) : new Set<string>();
      setOmittedByRuleKeys(omitted);
      const nextSelected = new Set<string>();
      for (const d of res.drafts) {
        if (!d.alreadyExists && !omitted.has(d.dedupeKey)) {
          nextSelected.add(d.dedupeKey);
        }
      }
      setSelectedKeys(nextSelected);
      if (res.drafts.length === 0) {
        toast.info("No se encontraron ventas que coincidan con esa búsqueda.");
      } else {
        toast.success(
          `Encontrados ${res.drafts.length} registro(s) en ${Number(res.scannedOrders ?? 0)} pedido(s) de Supabase`,
        );
      }
    },
    onError: (e: unknown) =>
      toast.error(e instanceof Error ? e.message : "No se pudieron consultar las ventas."),
  });

  const applyMutation = useMutation({
    mutationFn: async () => {
      if (!drafts) throw new Error("Primero busca las ventas.");
      const entries = drafts
        .filter((d) => selectedKeys.has(d.dedupeKey) && !d.alreadyExists)
        .map((d) => ({
          orderId: d.orderId,
          customerNumber: d.customerNumber,
          customerName: d.customerName,
          customerEmail: d.customerEmail,
          customerPhone: d.customerPhone,
          variantId: d.variantId,
          variantName: d.variantName,
          platform: d.platform,
          renewalKind: d.renewalKind,
          renewalPeriod: d.renewalPeriod,
          unitName: d.unitName,
          imei: d.imei,
          iccid: d.iccid,
          simPhone: d.simPhone,
          amount: d.amount,
          renewalDate: d.renewalDate,
          saleDate: d.saleDate,
        }));
      if (entries.length === 0) {
        throw new Error("Selecciona al menos una cronometría para crear.");
      }
      const accessToken = await getCrmAccessToken();
      return fnApply({ data: { accessToken, entries } });
    },
    onSuccess: (res) => {
      toast.success(
        `Cronometrías creadas: ${res.insertedCount}${res.skippedCount > 0 ? ` (${res.skippedCount} ya existían)` : ""}`,
      );
      queryClient.invalidateQueries({ queryKey: ["renewal-invoicing-overview"] });
      queryClient.invalidateQueries({ queryKey: ["crm-renovaciones"] });
      // Volver a consultar para actualizar el estado "Ya registrada"
      previewMutation.mutate(undefined);
    },
    onError: (e: unknown) =>
      toast.error(e instanceof Error ? e.message : "No se pudieron guardar las cronometrías."),
  });

  const toggleKey = (key: string) => {
    setSelectedKeys((prev) => {
      const next = new Set(prev);
      if (next.has(key)) next.delete(key);
      else next.add(key);
      return next;
    });
  };

  const updateDraft = (key: string, patch: Partial<DerivedRenewalDraft>) => {
    setDrafts((prev) =>
      prev ? prev.map((d) => (d.dedupeKey === key ? { ...d, ...patch } : d)) : prev,
    );
  };

  const toggleOmitIvan = (checked: boolean) => {
    setOmitIvanFirstTwo(checked);
    if (!drafts) return;
    const omitted = checked ? autoOmitFirstTwoIvanMaya(drafts) : new Set<string>();
    setOmittedByRuleKeys(omitted);
    setSelectedKeys((prev) => {
      const next = new Set(prev);
      const prevOmitted = autoOmitFirstTwoIvanMaya(drafts);
      for (const k of prevOmitted) {
        if (checked) next.delete(k);
        else next.add(k);
      }
      return next;
    });
  };

  const selectedCount = drafts
    ? drafts.filter((d) => !d.alreadyExists && selectedKeys.has(d.dedupeKey)).length
    : 0;

  return (
    <section className="rounded-xl border border-primary/40 bg-card p-5 space-y-4">
      <div className="space-y-1">
        <div className="flex items-center gap-2 text-primary">
          <Database className="h-4 w-4" />
          <p className="text-xs font-semibold uppercase tracking-[0.16em]">
            Sincronizar desde ventas reales (Supabase)
          </p>
        </div>
        <h3 className="font-display text-lg text-foreground">
          Generar cronometrías de renovación desde la fecha de venta
        </h3>
        <p className="text-xs text-muted-foreground max-w-2xl">
          Lee las ventas registradas en <span className="font-mono text-foreground">solicitudes</span>{" "}
          (kits, plataformas y renovaciones), calcula el mes exacto de renovación según cuándo se
          vendieron y te deja omitir las <strong>primeras 2 de Iván Maya</strong> (reembolsadas /
          consolidadas en la factura de 4) antes de guardarlas.
        </p>
      </div>

      <div className="flex flex-wrap gap-2">
        {[
          { label: "Iván Maya y Cermeño", value: "ivan maya, cermeno" },
          { label: "Solo Iván Maya", value: "ivan maya" },
          { label: "Solo Cermeño", value: "cermeno" },
          { label: "Todos los clientes", value: "" },
        ].map((chip) => (
          <Button
            key={chip.label}
            size="sm"
            variant={searchQuery === chip.value ? "default" : "outline"}
            onClick={() => {
              setSearchQuery(chip.value);
              previewMutation.mutate(chip.value);
            }}
            disabled={previewMutation.isPending}
          >
            {chip.label}
          </Button>
        ))}
      </div>

      <div className="flex flex-wrap items-center gap-2">
        <Input
          value={searchQuery}
          onChange={(e) => setSearchQuery(e.target.value)}
          placeholder="Buscar cliente(s) separados por coma…"
          className="max-w-sm"
          onKeyDown={(e) => {
            if (e.key === "Enter") previewMutation.mutate(undefined);
          }}
        />
        <Button
          size="sm"
          onClick={() => previewMutation.mutate(undefined)}
          disabled={previewMutation.isPending}
          className="gap-1.5"
        >
          <Search className="h-3.5 w-3.5" />
          {previewMutation.isPending ? "Buscando…" : "Buscar en Supabase"}
        </Button>
      </div>

      <div className="flex flex-wrap gap-x-5 gap-y-2 text-xs text-muted-foreground">
        <label className="flex items-center gap-2 cursor-pointer text-foreground">
          <input
            type="checkbox"
            checked={omitIvanFirstTwo}
            onChange={(e) => toggleOmitIvan(e.target.checked)}
          />
          Omitir automáticamente las primeras 2 de Iván Maya ($500 devueltos / consolidadas)
        </label>
        <label className="flex items-center gap-2 cursor-pointer">
          <input
            type="checkbox"
            checked={advanceToUpcoming}
            onChange={(e) => setAdvanceToUpcoming(e.target.checked)}
          />
          Avanzar fechas pasadas al próximo ciclo
        </label>
        <label className="flex items-center gap-2 cursor-pointer">
          <input
            type="checkbox"
            checked={onlyPaid}
            onChange={(e) => setOnlyPaid(e.target.checked)}
          />
          Solo pedidos pagados / entregados
        </label>
      </div>

      {drafts !== null ? (
        <div className="space-y-3 border-t border-border pt-4">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <p className="text-xs text-muted-foreground">
              {drafts.length} registro(s) encontrado(s) en {scannedOrders} pedido(s) ·{" "}
              <strong className="text-foreground">{selectedCount}</strong> seleccionado(s) para
              crear.
            </p>
            <Button
              size="sm"
              disabled={selectedCount === 0 || applyMutation.isPending}
              onClick={() => applyMutation.mutate()}
              className="gap-1.5"
            >
              <Sparkles className="h-3.5 w-3.5" />
              {applyMutation.isPending
                ? "Guardando…"
                : `Crear cronometrías (${selectedCount})`}
            </Button>
          </div>

          {drafts.length === 0 ? (
            <p className="text-sm text-muted-foreground">
              No se encontraron ventas de servicio/kit para esa búsqueda en Supabase.
            </p>
          ) : (
            <div className="max-h-96 space-y-2 overflow-y-auto pr-1">
              {drafts.map((d) => {
                const isOmittedRule = omittedByRuleKeys.has(d.dedupeKey);
                const checked = !d.alreadyExists && selectedKeys.has(d.dedupeKey);
                return (
                  <label
                    key={d.dedupeKey}
                    className={`flex flex-wrap items-start justify-between gap-3 rounded-lg border p-3 text-xs transition-colors ${
                      d.alreadyExists
                        ? "border-border/50 bg-muted/20 opacity-70"
                        : isOmittedRule && !checked
                          ? "border-amber-500/40 bg-amber-500/5"
                          : checked
                            ? "border-primary/40 bg-background/60 cursor-pointer"
                            : "border-border bg-background/30 cursor-pointer"
                    }`}
                  >
                    <div className="flex items-start gap-2.5">
                      <input
                        type="checkbox"
                        checked={checked}
                        disabled={d.alreadyExists}
                        onChange={() => toggleKey(d.dedupeKey)}
                        className="mt-0.5"
                      />
                      <div className="space-y-0.5">
                        <div className="flex flex-wrap items-center gap-1.5">
                          <span className="font-medium text-foreground">{d.customerName}</span>
                          <Badge variant="outline">{d.platform}</Badge>
                          <Badge variant="outline">
                            {formatRenewalServiceTypeLabel(d.renewalKind)}
                          </Badge>
                          <Badge variant="secondary">
                            {formatBillingPeriodLabel(d.renewalPeriod)}
                          </Badge>
                          {d.alreadyExists ? (
                            <Badge variant="outline" className="border-emerald-500/40 text-emerald-600">
                              <CheckCircle2 className="mr-1 h-3 w-3" />
                              Ya registrada
                            </Badge>
                          ) : isOmittedRule && !checked ? (
                            <Badge variant="destructive">
                              Omitida (primeras 2 Iván Maya)
                            </Badge>
                          ) : null}
                        </div>
                        <p className="text-foreground">
                          {d.variantName}
                          {d.unitName ? ` · ${d.unitName}` : ""}
                          {d.imei ? (
                            <span className="font-mono text-muted-foreground"> · IMEI {d.imei}</span>
                          ) : null}
                        </p>
                        <p className="text-muted-foreground">
                          Venta #{d.orderId} ({d.saleDate}, {d.orderStatus}) · {d.sourceLabel}
                          {d.customerEmail ? ` · ${d.customerEmail}` : " · Sin correo"}
                        </p>
                      </div>
                    </div>

                    <div className="flex flex-col items-end gap-1.5">
                      <p className="font-semibold text-foreground">{mxn(d.amount)}</p>
                      {d.alreadyExists ? (
                        <p className="font-mono text-[11px] text-primary">
                          Renueva: {d.renewalDate}
                        </p>
                      ) : (
                        <div className="flex flex-wrap items-center justify-end gap-1.5">
                          <select
                            aria-label="Plataforma"
                            value={d.platform}
                            onClick={(e) => e.stopPropagation()}
                            onChange={(e) =>
                              updateDraft(d.dedupeKey, {
                                platform: e.target.value as RenewalPlatformCode,
                              })
                            }
                            className="h-7 rounded border border-border bg-background px-2 text-[11px] text-foreground"
                          >
                            <option value="ORB-LITE">ORB-LITE</option>
                            <option value="ORB-FULL">ORB-FULL</option>
                          </select>
                          <select
                            aria-label="Tipo de servicio"
                            value={d.renewalKind}
                            onClick={(e) => e.stopPropagation()}
                            onChange={(e) =>
                              updateDraft(d.dedupeKey, {
                                renewalKind: e.target.value as "platform" | "sim" | "both",
                              })
                            }
                            className="h-7 rounded border border-border bg-background px-2 text-[11px] text-foreground"
                          >
                            <option value="platform">Plataforma</option>
                            <option value="sim">Chip / SIM</option>
                            <option value="both">Plataforma + Chip</option>
                          </select>
                          <input
                            type="month"
                            aria-label="Mes de renovación"
                            value={d.renewalDate.slice(0, 7)}
                            onClick={(e) => e.stopPropagation()}
                            onChange={(e) => {
                              if (/^\d{4}-(0[1-9]|1[0-2])$/.test(e.target.value)) {
                                updateDraft(d.dedupeKey, {
                                  renewalDate: `${e.target.value}-01`,
                                });
                              }
                            }}
                            className="h-7 rounded border border-border bg-background px-2 font-mono text-[11px] text-primary"
                          />
                        </div>
                      )}
                    </div>
                  </label>
                );
              })}
            </div>
          )}
        </div>
      ) : null}
    </section>
  );
}
