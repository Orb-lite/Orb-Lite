import * as React from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useServerFn } from "@tanstack/react-start";
import {
  AlertTriangle,
  Ban,
  CheckCircle2,
  Download,
  ExternalLink,
  Mail,
  Plus,
  RefreshCw,
  ShieldCheck,
  Stamp,
  Trash2,
} from "lucide-react";
import { toast } from "sonner";
import { REGIMENES_FISCALES, USOS_CFDI } from "@/components/billing-form";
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
  buildInvoiceLinesFromOrder,
  findMatchingCustomerForOrder,
  mergeOrderAndCustomerBilling,
} from "@/lib/billing-prefill";
import {
  factyCancelInvoice,
  factyEmailInvoice,
  factyGetDownloadUrl,
  factyGetSatStatus,
  factyGetStatus,
  factyListInvoices,
  factyStampInvoice,
} from "@/lib/facty.functions";

interface FactyDraftLine {
  id: string;
  claveProdServ: string;
  claveUnidad: string;
  description: string;
  quantity: string;
  unitPrice: string;
  iva: "0.16" | "0.08" | "0";
}

const FORMAS_PAGO = [
  { code: "03", label: "03 — Transferencia electrónica de fondos" },
  { code: "01", label: "01 — Efectivo" },
  { code: "04", label: "04 — Tarjeta de crédito" },
  { code: "28", label: "28 — Tarjeta de débito" },
  { code: "02", label: "02 — Cheque nominativo" },
  { code: "99", label: "99 — Por definir (usar con PPD)" },
];

const MOTIVOS_CANCELACION = [
  { code: "02", label: "02 — Comprobante emitido con errores sin relación" },
  { code: "01", label: "01 — Comprobante emitido con errores con relación (requiere UUID sustituto)" },
  { code: "03", label: "03 — No se llevó a cabo la operación" },
  { code: "04", label: "04 — Operación nominativa relacionada en una factura global" },
] as const;

const CLAVE_PROD_PRESETS = [
  { code: "83111603", label: "Servicio de telecomunicación / rastreo satelital" },
  { code: "81112000", label: "Servicios de datos / plataforma" },
  { code: "43222600", label: "Equipo GPS / telecomunicaciones" },
  { code: "81111500", label: "Software / monitoreo en la nube" },
  { code: "72154000", label: "Servicio de instalación técnica" },
];

async function getCrmAccessToken(): Promise<string> {
  const { data } = await supabase.auth.getSession();
  const token = data.session?.access_token;
  if (!token) {
    throw new Error("Tu sesión del CRM expiró. Vuelve a iniciar sesión.");
  }
  return token;
}

function extractInvoicesList(payload: unknown): Array<Record<string, any>> {
  if (!payload) return [];
  if (Array.isArray(payload)) {
    return payload.filter((x) => x && typeof x === "object") as Array<Record<string, any>>;
  }
  if (typeof payload === "object") {
    const obj = payload as Record<string, any>;
    for (const k of ["invoices", "items", "data", "results"]) {
      if (Array.isArray(obj[k])) {
        return obj[k].filter((x: unknown) => x && typeof x === "object") as Array<
          Record<string, any>
        >;
      }
    }
  }
  return [];
}

export function FactyCfdiPanel({
  solicitudes,
  customers = [],
  initialSolicitudId = null,
  onInitialOrderConsumed,
}: {
  solicitudes: any[];
  customers?: Array<Record<string, unknown>>;
  initialSolicitudId?: string | null;
  onInitialOrderConsumed?: () => void;
}) {
  const queryClient = useQueryClient();
  const fnStatus = useServerFn(factyGetStatus);
  const fnList = useServerFn(factyListInvoices);
  const fnStamp = useServerFn(factyStampInvoice);
  const fnDownload = useServerFn(factyGetDownloadUrl);
  const fnEmail = useServerFn(factyEmailInvoice);
  const fnSatStatus = useServerFn(factyGetSatStatus);
  const fnCancel = useServerFn(factyCancelInvoice);

  // Datos del receptor (CFDI 4.0)
  const [rfc, setRfc] = React.useState("");
  const [legalName, setLegalName] = React.useState("");
  const [cp, setCp] = React.useState("");
  const [regimenFiscal, setRegimenFiscal] = React.useState("601");
  const [usoCfdi, setUsoCfdi] = React.useState("G03");
  const [email, setEmail] = React.useState("");
  const [formaPago, setFormaPago] = React.useState("03");
  const [metodoPago, setMetodoPago] = React.useState<"PUE" | "PPD">("PUE");
  const [markOrderPaid, setMarkOrderPaid] = React.useState(true);
  const [linkedOrder, setLinkedOrder] = React.useState<{
    id: string;
    orderId: string;
    customerNumber: number | null;
    source: string;
  } | null>(null);
  const [idempotencyKey, setIdempotencyKey] = React.useState(
    () => `orb-lite:${Date.now()}:${crypto.randomUUID().slice(0, 8)}`,
  );
  const [lines, setLines] = React.useState<FactyDraftLine[]>([
    {
      id: crypto.randomUUID(),
      claveProdServ: "83111603",
      claveUnidad: "E48",
      description: "",
      quantity: "1",
      unitPrice: "",
      iva: "0.16",
    },
  ]);

  const [confirmStampOpen, setConfirmStampOpen] = React.useState(false);
  const [downloadLink, setDownloadLink] = React.useState<{
    label: string;
    url: string;
  } | null>(null);
  const [satInfo, setSatInfo] = React.useState<{ id: string; data: unknown } | null>(null);
  const [emailDialog, setEmailDialog] = React.useState<{ id: string; email: string } | null>(null);
  const [cancelDialog, setCancelDialog] = React.useState<{
    id: string;
    motivo: "01" | "02" | "03" | "04";
    folioSustitucion: string;
  } | null>(null);

  const statusQuery = useQuery({
    queryKey: ["facty-status"],
    queryFn: async () => {
      const accessToken = await getCrmAccessToken();
      return fnStatus({ data: { accessToken } });
    },
    staleTime: 5 * 60_000,
    retry: false,
    refetchOnWindowFocus: false,
  });

  const connected = Boolean(statusQuery.data?.connected);
  const env = statusQuery.data?.env ?? "production";

  const listQuery = useQuery({
    queryKey: ["facty-invoices"],
    enabled: connected,
    queryFn: async () => {
      const accessToken = await getCrmAccessToken();
      return fnList({ data: { accessToken } });
    },
    staleTime: 5 * 60_000,
    retry: false,
    refetchOnWindowFocus: false,
  });

  const prefillFromSolicitud = React.useCallback(
    (id: string) => {
      const row = solicitudes.find((s) => String(s.id) === id);
      if (!row) return;
      const matchedCustomer = findMatchingCustomerForOrder(row, customers);
      const merged = mergeOrderAndCustomerBilling(row, matchedCustomer);

      setRfc(merged.rfc);
      setLegalName(merged.legalName);
      setCp(merged.fiscalZip);
      if (merged.taxRegime) setRegimenFiscal(merged.taxRegime);
      if (merged.cfdiUse) setUsoCfdi(merged.cfdiUse);
      setEmail(merged.email);
      setMetodoPago("PUE");
      setMarkOrderPaid(true);
      setLinkedOrder({
        id: String(row.id),
        orderId: String(row.order_id ?? row.id),
        customerNumber: merged.customerNumber,
        source: merged.source,
      });
      setIdempotencyKey(`orb-lite:pedido:${row.order_id ?? row.id}`);

      const prefilledLines = buildInvoiceLinesFromOrder(row);
      if (prefilledLines.length > 0) {
        setLines(
          prefilledLines.map((it) => ({
            id: crypto.randomUUID(),
            claveProdServ: it.claveProdServ,
            claveUnidad: it.claveUnidad,
            description: it.description,
            quantity: String(it.quantity),
            unitPrice: it.unitPriceNet > 0 ? String(it.unitPriceNet) : "",
            iva: "0.16" as const,
          })),
        );
      }
      toast.success(
        `Datos fiscales precargados del pedido #${row.order_id}${
          merged.source === "cliente" || merged.source === "solicitud+cliente"
            ? " + perfil cliente CRM"
            : ""
        } (precios netos sin IVA, PUE pagada)`,
      );
    },
    [solicitudes, customers],
  );

  React.useEffect(() => {
    if (!initialSolicitudId) return;
    if (solicitudes.some((s) => String(s.id) === initialSolicitudId)) {
      prefillFromSolicitud(initialSolicitudId);
      onInitialOrderConsumed?.();
    }
  }, [initialSolicitudId, solicitudes, prefillFromSolicitud, onInitialOrderConsumed]);

  const parsedItems = lines
    .map((l) => ({
      claveProdServ: l.claveProdServ.trim(),
      claveUnidad: l.claveUnidad.trim().toUpperCase(),
      description: l.description.trim(),
      quantity: Number(l.quantity),
      unitPrice: Number(l.unitPrice),
      iva: Number(l.iva) as 0 | 0.08 | 0.16,
    }))
    .filter(
      (it) =>
        /^\d{8}$/.test(it.claveProdServ) &&
        it.claveUnidad &&
        it.description &&
        Number.isFinite(it.quantity) &&
        it.quantity > 0 &&
        Number.isFinite(it.unitPrice) &&
        it.unitPrice > 0,
    );

  const subtotal = parsedItems.reduce((s, it) => s + it.quantity * it.unitPrice, 0);
  const ivaTotal = parsedItems.reduce((s, it) => s + it.quantity * it.unitPrice * it.iva, 0);
  const total = subtotal + ivaTotal;

  const stampMutation = useMutation({
    mutationFn: async () => {
      const accessToken = await getCrmAccessToken();
      return fnStamp({
        data: {
          accessToken,
          rfc: rfc.trim(),
          legalName: legalName.trim(),
          cp: cp.trim(),
          regimenFiscal: regimenFiscal.trim(),
          usoCfdi: usoCfdi.trim(),
          email: email.trim() || undefined,
          formaPago,
          metodoPago,
          idempotencyKey,
          items: parsedItems,
          solicitudId: linkedOrder?.id,
          orderId: linkedOrder?.orderId,
          customerNumber: linkedOrder?.customerNumber ?? null,
          markOrderPaid,
        },
      });
    },
    onSuccess: (res) => {
      const uuid =
        res.invoice?.["uuid"] ??
        res.invoice?.["folioFiscal"] ??
        res.invoice?.["invoice"]?.["uuid"] ??
        "";
      toast.success(
        uuid
          ? `CFDI 4.0 pagado timbrado (UUID: ${uuid})${res.orderUpdated ? " · Pedido marcado como vendido" : ""}`
          : `CFDI 4.0 timbrado en Facty${res.orderUpdated ? " · Pedido marcado como vendido" : ""}`,
      );
      setConfirmStampOpen(false);
      setLinkedOrder(null);
      setIdempotencyKey(`orb-lite:${Date.now()}:${crypto.randomUUID().slice(0, 8)}`);
      queryClient.invalidateQueries({ queryKey: ["facty-invoices"] });
      queryClient.invalidateQueries({ queryKey: ["crm-solicitudes"] });
      queryClient.invalidateQueries({ queryKey: ["crm-customers"] });
    },
    onError: (e: unknown) => {
      const msg = e instanceof Error ? e.message : "No se pudo timbrar el CFDI 4.0";
      // No rotamos idempotencyKey en timeouts ni en rate limits (HTTP 429)
      const keepKey = /tiempo de espera|timeout|abort|429|rate.?limit|rate.?exceed/i.test(msg);
      if (!keepKey) {
        setIdempotencyKey(`orb-lite:${Date.now()}:${crypto.randomUUID().slice(0, 8)}`);
      }
      toast.error(msg);
    },
  });

  const downloadMutation = useMutation({
    mutationFn: async (vars: { invoiceId: string; format: "pdf" | "xml" }) => {
      const accessToken = await getCrmAccessToken();
      const res = await fnDownload({ data: { accessToken, ...vars } });
      return { format: vars.format, invoiceId: vars.invoiceId, url: res.url };
    },
    onSuccess: (res) => {
      setDownloadLink({
        label: `${res.format.toUpperCase()} listo (${res.invoiceId}) — enlace temporal por 5 min`,
        url: res.url,
      });
      toast.success(`Enlace seguro para ${res.format.toUpperCase()} generado`);
    },
    onError: (e: unknown) =>
      toast.error(e instanceof Error ? e.message : "No se pudo obtener el archivo"),
  });

  const emailMutation = useMutation({
    mutationFn: async () => {
      if (!emailDialog) throw new Error("Factura no seleccionada");
      const accessToken = await getCrmAccessToken();
      return fnEmail({
        data: {
          accessToken,
          invoiceId: emailDialog.id,
          email: emailDialog.email.trim() || undefined,
        },
      });
    },
    onSuccess: () => {
      toast.success("CFDI enviado por correo desde Facty");
      setEmailDialog(null);
    },
    onError: (e: unknown) =>
      toast.error(e instanceof Error ? e.message : "No se pudo enviar el correo"),
  });

  const satStatusMutation = useMutation({
    mutationFn: async (invoiceId: string) => {
      const accessToken = await getCrmAccessToken();
      const res = await fnSatStatus({ data: { accessToken, invoiceId } });
      return { id: invoiceId, data: res.data };
    },
    onSuccess: (res) => setSatInfo(res),
    onError: (e: unknown) =>
      toast.error(e instanceof Error ? e.message : "No se pudo consultar el estatus SAT"),
  });

  const cancelMutation = useMutation({
    mutationFn: async () => {
      if (!cancelDialog) throw new Error("Factura no seleccionada");
      const accessToken = await getCrmAccessToken();
      return fnCancel({
        data: {
          accessToken,
          invoiceId: cancelDialog.id,
          motivo: cancelDialog.motivo,
          folioSustitucion:
            cancelDialog.motivo === "01" ? cancelDialog.folioSustitucion.trim() : undefined,
        },
      });
    },
    onSuccess: () => {
      toast.success("Cancelación solicitada ante el SAT en Facty");
      setCancelDialog(null);
      queryClient.invalidateQueries({ queryKey: ["facty-invoices"] });
    },
    onError: (e: unknown) =>
      toast.error(e instanceof Error ? e.message : "No se pudo cancelar el CFDI"),
  });

  const sortedSolicitudes = React.useMemo(
    () =>
      [...solicitudes].sort(
        (a, b) => Number(Boolean(b.wants_invoice)) - Number(Boolean(a.wants_invoice)),
      ),
    [solicitudes],
  );

  const issuedRows = extractInvoicesList(listQuery.data?.data);

  return (
    <div className="space-y-5">
      {/* Estado de conexión con Facty */}
      <section className="rounded-xl border border-border bg-card p-5 space-y-3">
        <div className="flex flex-wrap items-start justify-between gap-3">
          <div className="space-y-1">
            <div className="flex flex-wrap items-center gap-2">
              <ShieldCheck className="h-4 w-4 text-primary" />
              <p className="text-xs font-semibold uppercase tracking-[0.16em] text-primary">
                Timbrado CFDI 4.0 · Facty
              </p>
              <Badge variant={env === "production" ? "destructive" : "outline"}>
                {env === "production" ? "PRODUCCIÓN (SAT real)" : "SANDBOX (pruebas gratis)"}
              </Badge>
            </div>
            <h3 className="font-display text-lg text-foreground">
              Emisión y cancelación directa de CFDI 4.0
            </h3>
            <p className="text-xs text-muted-foreground">
              Sin renta mensual (10 timbres gratis al registrarte en{" "}
              <span className="font-medium text-foreground">facty.mx</span>; bolsas de timbres sin
              caducidad). Sube tu `.cer` y `.key` también en tu panel de Facty para timbrar en
              producción.
            </p>
          </div>
          <Button
            size="sm"
            variant="outline"
            onClick={() => statusQuery.refetch()}
            disabled={statusQuery.isFetching}
            className="gap-1.5"
          >
            <RefreshCw className={`h-3.5 w-3.5 ${statusQuery.isFetching ? "animate-spin" : ""}`} />
            Verificar Facty
          </Button>
        </div>

        {statusQuery.isLoading ? (
          <p className="text-xs text-muted-foreground">Verificando conexión con Facty…</p>
        ) : statusQuery.isError ? (
          <div className="flex items-start gap-2 rounded-lg border border-destructive/40 bg-destructive/10 px-3 py-2 text-xs text-foreground">
            <AlertTriangle className="h-4 w-4 text-destructive shrink-0 mt-0.5" />
            <span>
              {statusQuery.error instanceof Error
                ? statusQuery.error.message
                : "No se pudo verificar el estado de Facty."}
            </span>
          </div>
        ) : statusQuery.data?.connected ? (
          <div className="flex flex-wrap items-center gap-2 rounded-lg border border-emerald-500/40 bg-emerald-500/10 px-3 py-2 text-xs text-foreground">
            <CheckCircle2 className="h-4 w-4 text-emerald-500 shrink-0" />
            <span>{statusQuery.data.message}</span>
            {statusQuery.data.balance !== null && statusQuery.data.balance !== undefined ? (
              <span className="text-muted-foreground">
                · Saldo:{" "}
                {typeof statusQuery.data.balance === "object"
                  ? String(
                      (statusQuery.data.balance as Record<string, any>)["balance"] ??
                        (statusQuery.data.balance as Record<string, any>)["available"] ??
                        (statusQuery.data.balance as Record<string, any>)["credits"] ??
                        JSON.stringify(statusQuery.data.balance),
                    )
                  : String(statusQuery.data.balance)}
              </span>
            ) : null}
          </div>
        ) : (
          <div className="flex items-start gap-2 rounded-lg border border-amber-500/40 bg-amber-500/10 px-3 py-2 text-xs text-foreground">
            <AlertTriangle className="h-4 w-4 text-amber-500 shrink-0 mt-0.5" />
            <div className="space-y-1">
              <p className="font-medium">
                {statusQuery.data?.message ||
                  "Configura FACTY_API_KEY en Settings → Secrets para activar Facty MCP."}
              </p>
              <p className="text-muted-foreground">
                Con <span className="font-mono">https://facty.mx/api/mcp</span> solo necesitas{" "}
                <span className="font-mono">FACTY_API_KEY</span> (empieza con{" "}
                <span className="font-mono">fk_</span>). Opcional:{" "}
                <span className="font-mono">FACTY_MCP_URL</span> si prefieres usar sandbox (
                <span className="font-mono">https://sandbox.facty.mx/api/mcp</span>).
              </p>
            </div>
          </div>
        )}
      </section>

      {/* Formulario para timbrar CFDI 4.0 */}
      <section className="rounded-xl border border-border bg-card p-5 space-y-4">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div className="flex items-center gap-2">
            <Stamp className="h-4 w-4 text-primary" />
            <h4 className="font-medium text-foreground">Timbrar nuevo CFDI 4.0 (Ingreso)</h4>
          </div>
          {sortedSolicitudes.length > 0 ? (
            <select
              value={linkedOrder?.id ?? ""}
              onChange={(e) => {
                if (e.target.value) prefillFromSolicitud(e.target.value);
              }}
              className="rounded-md border border-border bg-background px-3 py-1.5 text-xs text-foreground"
            >
              <option value="">Precargar desde una venta del carrito / CRM…</option>
              {sortedSolicitudes.slice(0, 60).map((s) => (
                <option key={s.id} value={s.id}>
                  #{s.order_id} · {s.full_name || "Cliente"}
                  {s.customer_number ? ` (Cte #${s.customer_number})` : ""}
                  {s.wants_invoice ? " · Pidió factura" : ""} · {mxn(Number(s.total ?? 0))}
                </option>
              ))}
            </select>
          ) : null}
        </div>

        {linkedOrder ? (
          <div className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-primary/40 bg-primary/5 px-3 py-2 text-xs">
            <div className="space-y-0.5">
              <p className="font-medium text-foreground">
                Vinculada al pedido #{linkedOrder.orderId}
                {linkedOrder.customerNumber ? ` · Cliente CRM #${linkedOrder.customerNumber}` : ""}
              </p>
              <p className="text-muted-foreground">
                Origen de datos fiscales:{" "}
                {linkedOrder.source === "solicitud+cliente"
                  ? "Pedido + perfil CRM (combinados)"
                  : linkedOrder.source === "cliente"
                    ? "Perfil fiscal del cliente en CRM"
                    : linkedOrder.source === "solicitud"
                      ? "Datos capturados en el carrito/pedido"
                      : "Sin datos fiscales previos (captúralos abajo)"}
              </p>
            </div>
            <label className="flex items-center gap-2 text-foreground">
              <input
                type="checkbox"
                checked={markOrderPaid}
                onChange={(e) => setMarkOrderPaid(e.target.checked)}
              />
              Marcar venta como pagada (PUE) al timbrar
            </label>
          </div>
        ) : null}

        <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
          <div className="space-y-1">
            <Label>RFC del receptor *</Label>
            <Input
              value={rfc}
              onChange={(e) => setRfc(e.target.value.toUpperCase())}
              placeholder="XAXX010101000"
              maxLength={13}
            />
          </div>
          <div className="space-y-1 sm:col-span-2">
            <Label>Razón social (exacta del SAT, sin régimen de capital) *</Label>
            <Input
              value={legalName}
              onChange={(e) => setLegalName(e.target.value.toUpperCase())}
              placeholder="Ej. TRANSPORTES DEL BAJIO"
            />
          </div>
          <div className="space-y-1">
            <Label>C.P. fiscal (5 dígitos) *</Label>
            <Input
              value={cp}
              onChange={(e) => setCp(e.target.value.replace(/\D/g, "").slice(0, 5))}
              placeholder="44100"
            />
          </div>
          <div className="space-y-1">
            <Label>Régimen fiscal *</Label>
            <select
              value={regimenFiscal}
              onChange={(e) => setRegimenFiscal(e.target.value)}
              className="w-full rounded-md border border-border bg-background px-3 py-2 text-sm text-foreground"
            >
              {REGIMENES_FISCALES.map((r) => {
                const code = r.slice(0, 3);
                return (
                  <option key={code} value={code}>
                    {r}
                  </option>
                );
              })}
            </select>
          </div>
          <div className="space-y-1">
            <Label>Uso de CFDI *</Label>
            <select
              value={usoCfdi}
              onChange={(e) => setUsoCfdi(e.target.value)}
              className="w-full rounded-md border border-border bg-background px-3 py-2 text-sm text-foreground"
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
            <Label>Forma de pago *</Label>
            <select
              value={formaPago}
              onChange={(e) => setFormaPago(e.target.value)}
              className="w-full rounded-md border border-border bg-background px-3 py-2 text-sm text-foreground"
            >
              {FORMAS_PAGO.map((f) => (
                <option key={f.code} value={f.code}>
                  {f.label}
                </option>
              ))}
            </select>
          </div>
          <div className="space-y-1">
            <Label>Método de pago *</Label>
            <select
              value={metodoPago}
              onChange={(e) => {
                const next = e.target.value === "PPD" ? "PPD" : "PUE";
                setMetodoPago(next);
                if (next === "PPD") setFormaPago("99");
              }}
              className="w-full rounded-md border border-border bg-background px-3 py-2 text-sm text-foreground"
            >
              <option value="PUE">PUE — Pago en una sola exhibición</option>
              <option value="PPD">PPD — Pago en parcialidades o diferido</option>
            </select>
          </div>
          <div className="space-y-1">
            <Label>Correo del receptor (opcional)</Label>
            <Input
              type="email"
              value={email}
              onChange={(e) => setEmail(e.target.value)}
              placeholder="facturas@cliente.com"
            />
          </div>
        </div>

        <div className="space-y-2">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <Label>Conceptos (precios unitarios SIN IVA) *</Label>
            <Button
              size="sm"
              variant="outline"
              onClick={() =>
                setLines((prev) => [
                  ...prev,
                  {
                    id: crypto.randomUUID(),
                    claveProdServ: "83111603",
                    claveUnidad: "E48",
                    description: "",
                    quantity: "1",
                    unitPrice: "",
                    iva: "0.16",
                  },
                ])
              }
              className="gap-1"
            >
              <Plus className="h-3.5 w-3.5" />
              Agregar concepto
            </Button>
          </div>

          <datalist id="facty-clave-prod-presets">
            {CLAVE_PROD_PRESETS.map((p) => (
              <option key={p.code} value={p.code}>
                {p.label}
              </option>
            ))}
          </datalist>

          <div className="space-y-2">
            {lines.map((line) => (
              <div key={line.id} className="grid gap-2 sm:grid-cols-12 items-center">
                <Input
                  className="sm:col-span-2 font-mono text-xs"
                  placeholder="ClaveProdServ"
                  list="facty-clave-prod-presets"
                  maxLength={8}
                  value={line.claveProdServ}
                  onChange={(e) =>
                    setLines((prev) =>
                      prev.map((x) =>
                        x.id === line.id
                          ? { ...x, claveProdServ: e.target.value.replace(/\D/g, "").slice(0, 8) }
                          : x,
                      ),
                    )
                  }
                />
                <Input
                  className="sm:col-span-1 font-mono text-xs"
                  placeholder="E48"
                  maxLength={5}
                  value={line.claveUnidad}
                  onChange={(e) =>
                    setLines((prev) =>
                      prev.map((x) =>
                        x.id === line.id ? { ...x, claveUnidad: e.target.value.toUpperCase() } : x,
                      ),
                    )
                  }
                />
                <Input
                  className="sm:col-span-3"
                  placeholder="Descripción del concepto"
                  value={line.description}
                  onChange={(e) =>
                    setLines((prev) =>
                      prev.map((x) =>
                        x.id === line.id ? { ...x, description: e.target.value } : x,
                      ),
                    )
                  }
                />
                <Input
                  className="sm:col-span-1"
                  type="number"
                  min="0.01"
                  step="1"
                  placeholder="Cant."
                  value={line.quantity}
                  onChange={(e) =>
                    setLines((prev) =>
                      prev.map((x) => (x.id === line.id ? { ...x, quantity: e.target.value } : x)),
                    )
                  }
                />
                <Input
                  className="sm:col-span-2"
                  type="number"
                  min="0.01"
                  step="0.01"
                  placeholder="Precio sin IVA"
                  value={line.unitPrice}
                  onChange={(e) =>
                    setLines((prev) =>
                      prev.map((x) => (x.id === line.id ? { ...x, unitPrice: e.target.value } : x)),
                    )
                  }
                />
                <select
                  className="sm:col-span-2 rounded-md border border-border bg-background px-2 py-2 text-xs text-foreground"
                  value={line.iva}
                  onChange={(e) =>
                    setLines((prev) =>
                      prev.map((x) =>
                        x.id === line.id
                          ? {
                              ...x,
                              iva: (e.target.value === "0" || e.target.value === "0.08"
                                ? e.target.value
                                : "0.16") as "0.16" | "0.08" | "0",
                            }
                          : x,
                      ),
                    )
                  }
                >
                  <option value="0.16">IVA 16%</option>
                  <option value="0.08">IVA 8%</option>
                  <option value="0">IVA 0%</option>
                </select>
                <Button
                  size="sm"
                  variant="ghost"
                  disabled={lines.length <= 1}
                  onClick={() => setLines((prev) => prev.filter((x) => x.id !== line.id))}
                  className="sm:col-span-1"
                >
                  <Trash2 className="h-4 w-4" />
                </Button>
              </div>
            ))}
          </div>
          <p className="text-[11px] text-muted-foreground">
            Sugerencias ClaveProdServ: <span className="font-mono">83111603</span> rastreo/datos ·{" "}
            <span className="font-mono">43222600</span> equipo GPS ·{" "}
            <span className="font-mono">72154000</span> instalación. Unidades:{" "}
            <span className="font-mono">E48</span> servicio, <span className="font-mono">H87</span>{" "}
            pieza.
          </p>
        </div>

        <div className="flex flex-wrap items-center justify-between gap-3 border-t border-border pt-4">
          <div className="flex flex-wrap gap-5 text-sm">
            <div>
              <p className="text-[11px] text-muted-foreground">Subtotal</p>
              <p className="font-medium text-foreground">{mxn(subtotal)}</p>
            </div>
            <div>
              <p className="text-[11px] text-muted-foreground">IVA</p>
              <p className="font-medium text-foreground">{mxn(ivaTotal)}</p>
            </div>
            <div>
              <p className="text-[11px] text-muted-foreground">Total estimado</p>
              <p className="text-lg font-semibold text-foreground">{mxn(total)}</p>
            </div>
          </div>
          <Button
            disabled={
              !connected ||
              !rfc.trim() ||
              !legalName.trim() ||
              cp.trim().length !== 5 ||
              parsedItems.length === 0
            }
            onClick={() => setConfirmStampOpen(true)}
            className="gap-1.5"
          >
            <Stamp className="h-4 w-4" />
            Revisar y timbrar ({env === "production" ? "SAT Real" : "Sandbox"})
          </Button>
        </div>
      </section>

      {downloadLink ? (
        <div className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-emerald-500/40 bg-emerald-500/10 px-4 py-3 text-xs">
          <span className="text-foreground">{downloadLink.label}</span>
          <a
            href={downloadLink.url}
            target="_blank"
            rel="noopener noreferrer"
            className="inline-flex items-center gap-1 font-medium text-primary underline"
          >
            Abrir archivo <ExternalLink className="h-3.5 w-3.5" />
          </a>
        </div>
      ) : null}

      {/* Lista de CFDIs emitidos en Facty */}
      <section className="rounded-xl border border-border bg-card p-5 space-y-3">
        <div className="flex items-center justify-between gap-2">
          <h4 className="font-medium text-foreground">CFDIs emitidos en Facty</h4>
          {connected ? (
            <Button
              size="sm"
              variant="ghost"
              onClick={() => listQuery.refetch()}
              disabled={listQuery.isFetching}
            >
              Actualizar
            </Button>
          ) : null}
        </div>

        {!connected ? (
          <p className="text-xs text-muted-foreground">
            Configura <span className="font-mono text-foreground">FACTY_API_KEY</span> en Settings
            → Secrets para consultar y administrar tus CFDIs 4.0 vía{" "}
            <span className="font-mono text-foreground">facty.mx/api/mcp</span>.
          </p>
        ) : listQuery.isLoading ? (
          <p className="text-xs text-muted-foreground">Cargando comprobantes…</p>
        ) : listQuery.isError ? (
          <p className="text-xs text-destructive">
            {listQuery.error instanceof Error
              ? listQuery.error.message
              : "No se pudieron listar los CFDIs."}
          </p>
        ) : issuedRows.length === 0 ? (
          <p className="text-xs text-muted-foreground">Aún no hay CFDIs emitidos en esta cuenta.</p>
        ) : (
          <div className="space-y-2.5">
            {issuedRows.map((inv, idx) => {
              const id = String(inv["id"] ?? inv["invoiceId"] ?? idx);
              const uuid = String(inv["uuid"] ?? inv["folioFiscal"] ?? "");
              const folio = String(
                inv["folio"] ?? inv["serie"] ? `${inv["serie"] ?? ""}${inv["folio"] ?? ""}` : id,
              );
              const receiver = String(
                inv["client"]?.["legalName"] ??
                  inv["receptorNombre"] ??
                  inv["legalName"] ??
                  inv["clientName"] ??
                  "Receptor",
              );
              const receiverRfc = String(inv["client"]?.["rfc"] ?? inv["rfc"] ?? "");
              const status = String(inv["status"] ?? inv["satStatus"] ?? "timbrado");
              const invTotal = Number(inv["total"] ?? NaN);
              const invEmail = String(inv["client"]?.["email"] ?? inv["email"] ?? "");

              return (
                <article
                  key={id}
                  className="flex flex-wrap items-center justify-between gap-3 rounded-lg border border-border bg-background/40 p-3.5"
                >
                  <div className="space-y-1">
                    <div className="flex flex-wrap items-center gap-2">
                      <span className="font-mono text-xs font-semibold text-primary">{folio}</span>
                      <Badge variant="outline">{status}</Badge>
                      {uuid ? (
                        <span className="font-mono text-[11px] text-muted-foreground">{uuid}</span>
                      ) : null}
                    </div>
                    <p className="text-sm text-foreground">
                      {receiver}
                      {receiverRfc ? ` · ${receiverRfc}` : ""}
                    </p>
                  </div>

                  <div className="flex flex-wrap items-center gap-1.5">
                    {Number.isFinite(invTotal) ? (
                      <span className="mr-2 text-sm font-semibold text-foreground">
                        {mxn(invTotal)}
                      </span>
                    ) : null}
                    <Button
                      size="sm"
                      variant="outline"
                      onClick={() => downloadMutation.mutate({ invoiceId: id, format: "pdf" })}
                      className="gap-1"
                    >
                      <Download className="h-3.5 w-3.5" />
                      PDF
                    </Button>
                    <Button
                      size="sm"
                      variant="outline"
                      onClick={() => downloadMutation.mutate({ invoiceId: id, format: "xml" })}
                      className="gap-1"
                    >
                      <Download className="h-3.5 w-3.5" />
                      XML
                    </Button>
                    <Button
                      size="sm"
                      variant="outline"
                      onClick={() => satStatusMutation.mutate(id)}
                    >
                      SAT
                    </Button>
                    <Button
                      size="sm"
                      variant="outline"
                      onClick={() => setEmailDialog({ id, email: invEmail })}
                      className="gap-1"
                    >
                      <Mail className="h-3.5 w-3.5" />
                      Enviar
                    </Button>
                    <Button
                      size="sm"
                      variant="destructive"
                      onClick={() =>
                        setCancelDialog({ id, motivo: "02", folioSustitucion: "" })
                      }
                      className="gap-1"
                    >
                      <Ban className="h-3.5 w-3.5" />
                      Cancelar
                    </Button>
                  </div>
                </article>
              );
            })}
          </div>
        )}
      </section>

      {/* Confirmación de timbrado */}
      <Dialog open={confirmStampOpen} onOpenChange={setConfirmStampOpen}>
        <DialogContent className="max-w-lg">
          <DialogHeader>
            <DialogTitle>
              Confirmar timbrado CFDI 4.0 ({env === "production" ? "PRODUCCIÓN" : "SANDBOX"})
            </DialogTitle>
            <DialogDescription>
              {env === "production"
                ? "Esta acción emitirá un CFDI real ante el SAT y consumirá 1 timbre de tu cuenta Facty."
                : "Modo pruebas: NO consume timbres reales ni tiene validez fiscal."}
            </DialogDescription>
          </DialogHeader>
          <div className="space-y-2 text-sm">
            <p>
              <span className="text-muted-foreground">Receptor:</span>{" "}
              <span className="font-medium text-foreground">
                {legalName} ({rfc})
              </span>
            </p>
            <p className="text-xs text-muted-foreground">
              C.P. {cp} · Régimen {regimenFiscal} · Uso {usoCfdi} · {metodoPago} · Forma{" "}
              {formaPago}
            </p>
            <div className="rounded-lg border border-border bg-muted/30 p-3 space-y-1 text-xs">
              {parsedItems.map((it, i) => (
                <div key={i} className="flex justify-between gap-2">
                  <span>
                    {it.quantity} × {it.description} ({it.claveProdServ})
                  </span>
                  <span className="font-medium">{mxn(it.quantity * it.unitPrice)}</span>
                </div>
              ))}
              <div className="flex justify-between border-t border-border pt-2 font-semibold text-sm">
                <span>Total (con IVA)</span>
                <span>{mxn(total)}</span>
              </div>
            </div>
            <div className="flex flex-wrap items-center justify-between gap-2">
              <p className="font-mono text-[10px] text-muted-foreground break-all">
                Idempotency-Key: {idempotencyKey}
              </p>
              <button
                type="button"
                onClick={() =>
                  setIdempotencyKey(`orb-lite:${Date.now()}:${crypto.randomUUID().slice(0, 8)}`)
                }
                className="text-[10px] text-primary underline hover:opacity-80"
              >
                Nueva llave de intento
              </button>
            </div>
          </div>
          <DialogFooter>
            <Button variant="outline" onClick={() => setConfirmStampOpen(false)}>
              Editar
            </Button>
            <Button onClick={() => stampMutation.mutate()} disabled={stampMutation.isPending}>
              {stampMutation.isPending ? "Timbrando…" : "Confirmar y timbrar"}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      {/* Estatus SAT */}
      <Dialog open={Boolean(satInfo)} onOpenChange={(o) => !o && setSatInfo(null)}>
        <DialogContent className="max-w-md">
          <DialogHeader>
            <DialogTitle>Estatus SAT · {satInfo?.id}</DialogTitle>
            <DialogDescription>Respuesta en tiempo real consultada vía Facty.</DialogDescription>
          </DialogHeader>
          <pre className="whitespace-pre-wrap rounded-lg border border-border bg-muted/40 p-3 text-xs text-foreground">
            {JSON.stringify(satInfo?.data ?? {}, null, 2)}
          </pre>
        </DialogContent>
      </Dialog>

      {/* Enviar correo */}
      <Dialog open={Boolean(emailDialog)} onOpenChange={(o) => !o && setEmailDialog(null)}>
        <DialogContent className="max-w-md">
          <DialogHeader>
            <DialogTitle>Enviar CFDI por correo</DialogTitle>
            <DialogDescription>
              Facty enviará el XML y PDF al correo indicado (deja vacío para usar el del cliente).
            </DialogDescription>
          </DialogHeader>
          <Input
            type="email"
            value={emailDialog?.email ?? ""}
            onChange={(e) =>
              setEmailDialog((prev) => (prev ? { ...prev, email: e.target.value } : null))
            }
            placeholder="cliente@empresa.com"
          />
          <DialogFooter>
            <Button variant="outline" onClick={() => setEmailDialog(null)}>
              Cancelar
            </Button>
            <Button onClick={() => emailMutation.mutate()} disabled={emailMutation.isPending}>
              {emailMutation.isPending ? "Enviando…" : "Enviar CFDI"}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      {/* Cancelar CFDI */}
      <Dialog open={Boolean(cancelDialog)} onOpenChange={(o) => !o && setCancelDialog(null)}>
        <DialogContent className="max-w-md">
          <DialogHeader>
            <DialogTitle>Cancelar CFDI ante el SAT</DialogTitle>
            <DialogDescription>
              Esta acción es irreversible y puede consumir 1 timbre en Facty.
            </DialogDescription>
          </DialogHeader>
          <div className="space-y-3">
            <div className="space-y-1">
              <Label>Motivo de cancelación (SAT)</Label>
              <select
                value={cancelDialog?.motivo ?? "02"}
                onChange={(e) =>
                  setCancelDialog((prev) =>
                    prev
                      ? { ...prev, motivo: e.target.value as "01" | "02" | "03" | "04" }
                      : null,
                  )
                }
                className="w-full rounded-md border border-border bg-background px-3 py-2 text-xs text-foreground"
              >
                {MOTIVOS_CANCELACION.map((m) => (
                  <option key={m.code} value={m.code}>
                    {m.label}
                  </option>
                ))}
              </select>
            </div>
            {cancelDialog?.motivo === "01" ? (
              <div className="space-y-1">
                <Label>UUID del CFDI sustituto *</Label>
                <Input
                  value={cancelDialog.folioSustitucion}
                  onChange={(e) =>
                    setCancelDialog((prev) =>
                      prev ? { ...prev, folioSustitucion: e.target.value } : null,
                    )
                  }
                  placeholder="XXXXXXXX-XXXX-XXXX-XXXX-XXXXXXXXXXXX"
                />
              </div>
            ) : null}
          </div>
          <DialogFooter>
            <Button variant="outline" onClick={() => setCancelDialog(null)}>
              Cerrar
            </Button>
            <Button
              variant="destructive"
              onClick={() => cancelMutation.mutate()}
              disabled={
                cancelMutation.isPending ||
                (cancelDialog?.motivo === "01" && !cancelDialog.folioSustitucion.trim())
              }
            >
              {cancelMutation.isPending ? "Cancelando…" : "Confirmar cancelación"}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </div>
  );
}
