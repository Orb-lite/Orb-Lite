import * as React from "react";
import { useServerFn } from "@tanstack/react-start";
import { Layers, Plus, RefreshCw, Search, Server, Trash2, X } from "lucide-react";
import { toast } from "sonner";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { BILLING_PERIOD_OPTIONS, type BillingPeriod } from "@/lib/billing-period";
import { renewalListPlatformAccounts } from "@/lib/renewal-invoicing.functions";
import {
  formatRenewalServiceTypeLabel,
  RENEWAL_PLATFORM_OPTIONS,
  RENEWAL_SERVICE_TYPE_OPTIONS,
  type RenewalPlatformCode,
  type RenewalScopeRule,
  type RenewalScopeUnit,
  type RenewalServiceType,
} from "@/lib/renewal-scope";

interface LoadedAccount {
  accountId: string;
  accountName: string;
  username: string;
  email: string | null;
  units: RenewalScopeUnit[];
}

interface LoadedPlatformDirectory {
  source: "wialon" | "supabase";
  accounts: LoadedAccount[];
  allKnownUnits?: RenewalScopeUnit[];
}

function makeRuleId(): string {
  return `scope-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 7)}`;
}

function unitKey(u: RenewalScopeUnit): string {
  if (u.id) return `id:${u.id}`;
  if (u.imei) return `imei:${u.imei.replace(/\D/g, "")}`;
  return `name:${u.name.trim().toLowerCase()}`;
}

export function CrmRenewalScopeSection({
  rules,
  onChange,
  getAccessToken,
}: {
  rules: RenewalScopeRule[];
  onChange: (next: RenewalScopeRule[]) => void;
  getAccessToken: () => Promise<string>;
}) {
  const fnListAccounts = useServerFn(renewalListPlatformAccounts);
  const [directoryByPlatform, setDirectoryByPlatform] = React.useState<
    Partial<Record<RenewalPlatformCode, LoadedPlatformDirectory>>
  >({});
  const [loadingPlatform, setLoadingPlatform] = React.useState<RenewalPlatformCode | null>(null);
  const [unitSearchByRule, setUnitSearchByRule] = React.useState<Record<string, string>>({});
  const [manualUnitDraft, setManualUnitDraft] = React.useState<
    Record<string, { name: string; imei: string }>
  >({});

  const loadAccountsForPlatform = async (platform: RenewalPlatformCode) => {
    setLoadingPlatform(platform);
    try {
      const accessToken = await getAccessToken();
      const res = (await fnListAccounts({
        data: { accessToken, platform },
      })) as LoadedPlatformDirectory;
      setDirectoryByPlatform((prev) => ({ ...prev, [platform]: res }));
      if (res.accounts.length === 0) {
        toast.info(
          res.source === "wialon"
            ? `No se encontraron cuentas en ${platform}.`
            : `Sin token de servidor Wialon; no hay cuentas registradas aún en Supabase para ${platform}. Puedes ingresar el ID y equipos manualmente.`,
        );
      } else {
        toast.success(
          `${res.accounts.length} cuenta(s) cargada(s) de ${res.source === "wialon" ? platform : "Supabase"}`,
        );
      }
    } catch (err) {
      toast.error(
        err instanceof Error ? err.message : `No se pudieron cargar las cuentas de ${platform}`,
      );
    } finally {
      setLoadingPlatform(null);
    }
  };

  const addRule = () => {
    onChange([
      ...rules,
      {
        id: makeRuleId(),
        platform: "ORB-LITE",
        platform_account_id: "",
        platform_account_name: "",
        service_type: "all",
        selected_units: [],
        units_count: 0,
        billing_cycle: null,
        notes: null,
      },
    ]);
  };

  const updateRule = (id: string, patch: Partial<RenewalScopeRule>) => {
    onChange(rules.map((r) => (r.id === id ? { ...r, ...patch } : r)));
  };

  const removeRule = (id: string) => {
    onChange(rules.filter((r) => r.id !== id));
  };

  const toggleUnit = (rule: RenewalScopeRule, unit: RenewalScopeUnit) => {
    const key = unitKey(unit);
    const exists = rule.selected_units.some((u) => unitKey(u) === key);
    const nextUnits = exists
      ? rule.selected_units.filter((u) => unitKey(u) !== key)
      : [...rule.selected_units, unit];
    updateRule(rule.id, {
      selected_units: nextUnits,
      units_count: nextUnits.length,
    });
  };

  const addManualUnit = (rule: RenewalScopeRule) => {
    const draft = manualUnitDraft[rule.id] ?? { name: "", imei: "" };
    const cleanName = draft.name.trim();
    const cleanImei = draft.imei.trim().replace(/\D/g, "");
    if (!cleanName && !cleanImei) {
      toast.error("Escribe el nombre del equipo o su IMEI.");
      return;
    }
    const newUnit: RenewalScopeUnit = {
      id: null,
      name: cleanName || `IMEI ${cleanImei}`,
      imei: cleanImei || null,
    };
    const key = unitKey(newUnit);
    if (rule.selected_units.some((u) => unitKey(u) === key)) {
      toast.info("Ese equipo ya está en la lista.");
      return;
    }
    const nextUnits = [...rule.selected_units, newUnit];
    updateRule(rule.id, {
      selected_units: nextUnits,
      units_count: nextUnits.length,
    });
    setManualUnitDraft((prev) => ({ ...prev, [rule.id]: { name: "", imei: "" } }));
  };

  const totalConfiguredUnits = rules.reduce(
    (sum, r) => sum + (r.selected_units.length > 0 ? r.selected_units.length : r.units_count),
    0,
  );
  const serviceSummary = Array.from(
    new Set(rules.map((r) => formatRenewalServiceTypeLabel(r.service_type))),
  );

  return (
    <div className="rounded-lg border border-border bg-background/30 p-4 space-y-4">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div className="space-y-1">
          <div className="flex flex-wrap items-center gap-2">
            <Server className="h-4 w-4 text-primary" />
            <h5 className="text-sm font-medium text-foreground">
              Cuenta de plataforma, equipos y tipo de servicio a renovar
            </h5>
            {rules.length === 0 ? (
              <Badge variant="outline" className="text-[10px]">
                Sin filtro (incluye todos)
              </Badge>
            ) : (
              <Badge variant="default" className="text-[10px]">
                {rules.length} cuenta{rules.length === 1 ? "" : "s"} · {totalConfiguredUnits} equipo
                {totalConfiguredUnits === 1 ? "" : "s"}
              </Badge>
            )}
          </div>
          <p className="text-xs text-muted-foreground max-w-2xl">
            Define exactamente qué cuenta de plataforma (ID), qué equipos, cuántos y qué tipo de
            servicio (plataforma, chip/SIM o ambos) renovará este cron. Si lo dejas vacío, incluirá
            automáticamente todas las renovaciones activas del periodo.
          </p>
        </div>

        <Button type="button" size="sm" variant="outline" onClick={addRule} className="gap-1.5">
          <Plus className="h-3.5 w-3.5" />
          Agregar cuenta a renovar
        </Button>
      </div>

      {rules.length === 0 ? (
        <div className="rounded-lg border border-dashed border-border px-4 py-3 text-xs text-muted-foreground">
          No hay cuentas específicas restringidas. Pulsa{" "}
          <strong className="text-foreground">Agregar cuenta a renovar</strong> si deseas indicar el
          ID de cuenta de plataforma, los equipos exactos, la cantidad y el tipo de servicio.
        </div>
      ) : (
        <div className="space-y-3">
          {rules.map((rule, idx) => {
            const directory = directoryByPlatform[rule.platform];
            const matchedAccount = directory?.accounts.find(
              (a) =>
                (rule.platform_account_id && a.accountId === rule.platform_account_id) ||
                (rule.platform_account_name &&
                  a.username.toLowerCase() === rule.platform_account_name.toLowerCase()),
            );
            const availableUnits: RenewalScopeUnit[] =
              matchedAccount?.units ?? directory?.allKnownUnits ?? [];
            const searchTerm = (unitSearchByRule[rule.id] ?? "").trim().toLowerCase();
            const filteredUnits = searchTerm
              ? availableUnits.filter(
                  (u) =>
                    u.name.toLowerCase().includes(searchTerm) ||
                    String(u.id ?? "").includes(searchTerm) ||
                    String(u.imei ?? "").includes(searchTerm),
                )
              : availableUnits;
            const draft = manualUnitDraft[rule.id] ?? { name: "", imei: "" };
            const effectiveCount =
              rule.selected_units.length > 0 ? rule.selected_units.length : rule.units_count;

            return (
              <div
                key={rule.id}
                className="rounded-lg border border-border bg-card/70 p-4 space-y-3"
              >
                <div className="flex flex-wrap items-center justify-between gap-2 border-b border-border/60 pb-2.5">
                  <div className="flex flex-wrap items-center gap-2">
                    <Badge variant="secondary" className="font-mono text-[10px]">
                      Cuenta #{idx + 1}
                    </Badge>
                    <span className="text-xs font-medium text-foreground">
                      {rule.platform_account_name || rule.platform_account_id || "Sin cuenta asignada"}
                    </span>
                    <Badge variant="outline" className="text-[10px]">
                      {rule.platform}
                    </Badge>
                    <Badge variant="outline" className="text-[10px]">
                      <Layers className="mr-1 h-2.5 w-2.5" />
                      {formatRenewalServiceTypeLabel(rule.service_type)}
                    </Badge>
                    <Badge variant="outline" className="text-[10px]">
                      {effectiveCount > 0 ? `${effectiveCount} equipo(s)` : "Todos los equipos"}
                    </Badge>
                  </div>

                  <div className="flex items-center gap-1.5">
                    <Button
                      type="button"
                      size="sm"
                      variant="outline"
                      disabled={loadingPlatform === rule.platform}
                      onClick={() => loadAccountsForPlatform(rule.platform)}
                      className="h-7 gap-1 px-2.5 text-[11px]"
                    >
                      <RefreshCw
                        className={`h-3 w-3 ${loadingPlatform === rule.platform ? "animate-spin" : ""}`}
                      />
                      Cargar cuentas y equipos
                    </Button>
                    <Button
                      type="button"
                      size="sm"
                      variant="ghost"
                      onClick={() => removeRule(rule.id)}
                      className="h-7 w-7 p-0 text-muted-foreground hover:text-destructive"
                      aria-label="Eliminar cuenta"
                    >
                      <Trash2 className="h-3.5 w-3.5" />
                    </Button>
                  </div>
                </div>

                <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
                  <div className="space-y-1">
                    <Label className="text-xs">Plataforma</Label>
                    <select
                      value={rule.platform}
                      onChange={(e) =>
                        updateRule(rule.id, {
                          platform: e.target.value as RenewalPlatformCode,
                          selected_units: [],
                          units_count: 0,
                        })
                      }
                      className="w-full rounded-md border border-border bg-background px-3 py-2 text-xs text-foreground"
                    >
                      {RENEWAL_PLATFORM_OPTIONS.map((opt) => (
                        <option key={opt.value} value={opt.value}>
                          {opt.label}
                        </option>
                      ))}
                    </select>
                  </div>

                  <div className="space-y-1">
                    <Label className="text-xs">ID de cuenta en plataforma</Label>
                    <Input
                      className="font-mono text-xs"
                      placeholder="Ej. 28491032"
                      value={rule.platform_account_id}
                      onChange={(e) =>
                        updateRule(rule.id, { platform_account_id: e.target.value.trim() })
                      }
                    />
                  </div>

                  <div className="space-y-1">
                    <Label className="text-xs">Nombre / usuario de cuenta</Label>
                    <Input
                      className="text-xs"
                      placeholder="Ej. flotilla_norte"
                      value={rule.platform_account_name}
                      onChange={(e) =>
                        updateRule(rule.id, { platform_account_name: e.target.value })
                      }
                    />
                  </div>

                  <div className="space-y-1">
                    <Label className="text-xs">Tipo de servicio</Label>
                    <select
                      value={rule.service_type}
                      onChange={(e) =>
                        updateRule(rule.id, {
                          service_type: e.target.value as RenewalServiceType,
                        })
                      }
                      className="w-full rounded-md border border-border bg-background px-3 py-2 text-xs text-foreground"
                    >
                      {RENEWAL_SERVICE_TYPE_OPTIONS.map((opt) => (
                        <option key={opt.value} value={opt.value}>
                          {opt.label}
                        </option>
                      ))}
                    </select>
                  </div>

                  <div className="space-y-1">
                    <Label className="text-xs">Cantidad de equipos a renovar</Label>
                    <Input
                      type="number"
                      min={0}
                      max={5000}
                      disabled={rule.selected_units.length > 0}
                      value={effectiveCount}
                      onChange={(e) =>
                        updateRule(rule.id, {
                          units_count: Math.max(0, Math.min(5000, Number(e.target.value || 0))),
                        })
                      }
                      className="text-xs"
                    />
                    <p className="text-[10px] text-muted-foreground">
                      {rule.selected_units.length > 0
                        ? "Se calcula según los equipos seleccionados abajo."
                        : "0 = todos los equipos que coincidan."}
                    </p>
                  </div>

                  <div className="space-y-1">
                    <Label className="text-xs">Periodicidad (opcional)</Label>
                    <select
                      value={rule.billing_cycle ?? ""}
                      onChange={(e) =>
                        updateRule(rule.id, {
                          billing_cycle: e.target.value
                            ? (e.target.value as BillingPeriod)
                            : null,
                        })
                      }
                      className="w-full rounded-md border border-border bg-background px-3 py-2 text-xs text-foreground"
                    >
                      <option value="">Usar periodicidad global del cron</option>
                      {BILLING_PERIOD_OPTIONS.map((opt) => (
                        <option key={opt.value} value={opt.value}>
                          {opt.label}
                        </option>
                      ))}
                    </select>
                  </div>

                  <div className="space-y-1 sm:col-span-2">
                    <Label className="text-xs">Notas / referencia interna (opcional)</Label>
                    <Input
                      className="text-xs"
                      placeholder="Ej. Renovar solo unidades activas en ruta Guadalajara"
                      value={rule.notes ?? ""}
                      onChange={(e) => updateRule(rule.id, { notes: e.target.value || null })}
                    />
                  </div>
                </div>

                {/* Selector rápido de cuentas cargadas desde Wialon / Supabase */}
                {directory && directory.accounts.length > 0 ? (
                  <div className="space-y-1 rounded-md border border-border/60 bg-background/40 p-2.5">
                    <Label className="text-[11px] text-muted-foreground">
                      Seleccionar cuenta detectada ({directory.source === "wialon" ? "Wialon en vivo" : "Supabase"})
                    </Label>
                    <select
                      value={matchedAccount?.accountId ?? ""}
                      onChange={(e) => {
                        const acc = directory.accounts.find((a) => a.accountId === e.target.value);
                        if (!acc) return;
                        updateRule(rule.id, {
                          platform_account_id: acc.accountId,
                          platform_account_name: acc.accountName || acc.username,
                        });
                      }}
                      className="w-full rounded-md border border-border bg-background px-3 py-1.5 text-xs text-foreground"
                    >
                      <option value="">— Elige una cuenta para llenar ID y ver sus equipos —</option>
                      {directory.accounts.map((acc) => (
                        <option key={`${acc.accountId}-${acc.username}`} value={acc.accountId}>
                          {acc.accountName} ({acc.username}) · ID {acc.accountId} ·{" "}
                          {acc.units.length} equipo(s)
                        </option>
                      ))}
                    </select>
                  </div>
                ) : null}

                {/* Equipos a renovar */}
                <div className="space-y-2 rounded-md border border-border/60 bg-background/40 p-3">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <Label className="text-xs font-medium text-foreground">
                      Equipos de la plataforma a renovar ({rule.selected_units.length})
                    </Label>
                    {availableUnits.length > 0 ? (
                      <div className="flex flex-wrap items-center gap-1.5">
                        <Button
                          type="button"
                          size="sm"
                          variant="ghost"
                          onClick={() =>
                            updateRule(rule.id, {
                              selected_units: availableUnits,
                              units_count: availableUnits.length,
                            })
                          }
                          className="h-6 px-2 text-[11px]"
                        >
                          Seleccionar todos ({availableUnits.length})
                        </Button>
                        {rule.selected_units.length > 0 ? (
                          <Button
                            type="button"
                            size="sm"
                            variant="ghost"
                            onClick={() =>
                              updateRule(rule.id, {
                                selected_units: [],
                                units_count: 0,
                              })
                            }
                            className="h-6 px-2 text-[11px] text-muted-foreground"
                          >
                            Limpiar
                          </Button>
                        ) : null}
                      </div>
                    ) : null}
                  </div>

                  {/* Equipos ya seleccionados */}
                  {rule.selected_units.length > 0 ? (
                    <div className="flex flex-wrap gap-1.5">
                      {rule.selected_units.map((u) => {
                        const k = unitKey(u);
                        return (
                          <span
                            key={k}
                            className="inline-flex items-center gap-1 rounded-md border border-primary/30 bg-primary/10 px-2 py-0.5 text-[11px] text-foreground"
                          >
                            <span className="font-medium">{u.name}</span>
                            {u.id ? (
                              <span className="font-mono text-[10px] text-muted-foreground">
                                #{u.id}
                              </span>
                            ) : u.imei ? (
                              <span className="font-mono text-[10px] text-muted-foreground">
                                {u.imei}
                              </span>
                            ) : null}
                            <button
                              type="button"
                              onClick={() => toggleUnit(rule, u)}
                              className="ml-0.5 text-muted-foreground hover:text-destructive"
                              aria-label={`Quitar ${u.name}`}
                            >
                              <X className="h-3 w-3" />
                            </button>
                          </span>
                        );
                      })}
                    </div>
                  ) : (
                    <p className="text-[11px] text-muted-foreground">
                      Sin equipos específicos marcados: renovará{" "}
                      {rule.units_count > 0
                        ? `hasta ${rule.units_count} equipo(s)`
                        : "todos los equipos"}{" "}
                      que coincidan con la plataforma y tipo de servicio.
                    </p>
                  )}

                  {/* Lista interactiva de equipos cargados */}
                  {availableUnits.length > 0 ? (
                    <div className="space-y-2 pt-1">
                      <div className="relative">
                        <Search className="pointer-events-none absolute left-2.5 top-2 h-3.5 w-3.5 text-muted-foreground" />
                        <Input
                          className="h-8 pl-8 text-xs"
                          placeholder="Filtrar equipos por nombre, ID o IMEI…"
                          value={unitSearchByRule[rule.id] ?? ""}
                          onChange={(e) =>
                            setUnitSearchByRule((prev) => ({
                              ...prev,
                              [rule.id]: e.target.value,
                            }))
                          }
                        />
                      </div>
                      <div className="grid max-h-44 gap-1.5 overflow-y-auto pr-1 sm:grid-cols-2 lg:grid-cols-3">
                        {filteredUnits.map((u) => {
                          const k = unitKey(u);
                          const checked = rule.selected_units.some((sel) => unitKey(sel) === k);
                          return (
                            <label
                              key={k}
                              className={`flex cursor-pointer items-center gap-2 rounded-md border px-2.5 py-1.5 text-[11px] transition-colors ${
                                checked
                                  ? "border-primary/50 bg-primary/10 text-foreground"
                                  : "border-border/60 bg-background/60 text-muted-foreground hover:text-foreground"
                              }`}
                            >
                              <input
                                type="checkbox"
                                checked={checked}
                                onChange={() => toggleUnit(rule, u)}
                              />
                              <span className="truncate font-medium">{u.name}</span>
                              {u.id ? (
                                <span className="ml-auto shrink-0 font-mono text-[10px] opacity-70">
                                  {u.id}
                                </span>
                              ) : null}
                            </label>
                          );
                        })}
                      </div>
                    </div>
                  ) : null}

                  {/* Alta manual de equipo */}
                  <div className="flex flex-wrap items-center gap-2 border-t border-border/50 pt-2">
                    <Input
                      className="h-8 flex-1 min-w-[160px] text-xs"
                      placeholder="Nombre de equipo en plataforma"
                      value={draft.name}
                      onChange={(e) =>
                        setManualUnitDraft((prev) => ({
                          ...prev,
                          [rule.id]: { ...draft, name: e.target.value },
                        }))
                      }
                    />
                    <Input
                      className="h-8 w-44 font-mono text-xs"
                      placeholder="IMEI (opcional)"
                      value={draft.imei}
                      onChange={(e) =>
                        setManualUnitDraft((prev) => ({
                          ...prev,
                          [rule.id]: { ...draft, imei: e.target.value },
                        }))
                      }
                    />
                    <Button
                      type="button"
                      size="sm"
                      variant="outline"
                      onClick={() => addManualUnit(rule)}
                      className="h-8 gap-1 text-xs"
                    >
                      <Plus className="h-3 w-3" />
                      Agregar equipo
                    </Button>
                  </div>
                </div>
              </div>
            );
          })}

          <div className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-border/70 bg-muted/20 px-3 py-2 text-xs text-muted-foreground">
            <span>
              Resumen de alcance:{" "}
              <strong className="text-foreground">{rules.length}</strong> cuenta(s) ·{" "}
              <strong className="text-foreground">{totalConfiguredUnits}</strong> equipo(s)
              {totalConfiguredUnits === 0 ? " (sin tope fijo)" : ""}
            </span>
            <span>
              Servicios:{" "}
              <strong className="text-foreground">{serviceSummary.join(", ")}</strong>
            </span>
          </div>
        </div>
      )}
    </div>
  );
}
