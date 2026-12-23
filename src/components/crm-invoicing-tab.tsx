import * as React from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useServerFn } from "@tanstack/react-start";
import {
  AlertTriangle,
  ArrowRightLeft,
  CalendarClock,
  CheckCircle2,
  CreditCard,
  FileKey2,
  FilePlus2,
  FileText,
  KeyRound,
  Mail,
  Plus,
  RefreshCw,
  ShieldCheck,
  Stamp,
  Trash2,
  Upload,
} from "lucide-react";
import { toast } from "sonner";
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
import { Textarea } from "@/components/ui/textarea";
import { supabase } from "@/integrations/supabase/client";
import {
  briskConvertQuoteToInvoice,
  briskCreateInvoice,
  briskCreateQuote,
  briskEmailInvoice,
  briskGetInvoice,
  briskGetStatus,
  briskListInvoices,
  briskListQuotes,
  briskRecordPayment,
} from "@/lib/brisk-invoicing.functions";
import { csdDelete, csdGetStatus, csdValidateAndSave } from "@/lib/csd.functions";
import {
  buildInvoiceLinesFromOrder,
  findMatchingCustomerForOrder,
  mergeOrderAndCustomerBilling,
} from "@/lib/billing-prefill";
import { crmListCustomers } from "@/lib/crm.functions";
import { CfdiOrbLitePdfPanel } from "@/components/crm-cfdi-pdf-panel";
import { CrmRenewalSchedulerPanel } from "@/components/crm-renewal-scheduler-panel";
import { FactyCfdiPanel } from "@/components/crm-facty-panel";
import { mxn } from "@/components/solicitud-card";

type SubTab = "facty" | "renovaciones" | "pdf" | "facturas" | "nueva" | "cotizaciones" | "csd";

interface DraftLine {
  id: string;
  name: string;
  quantity: string;
  unitPrice: string;
  taxName: string;
}

interface CsdDisplayMeta {
  configured: boolean;
  rfc: string | null;
  legalName: string | null;
  serialNumber: string;
  issuerDn: string | null;
  validFrom: string;
  validTo: string;
  isActive: boolean;
  daysLeft: number;
  fingerprintSha256: string;
  cerFileName: string;
  keyFileName: string;
  updatedAt: string;
  updatedBy: string;
}

async function getCrmAccessToken(): Promise<string> {
  const { data } = await supabase.auth.getSession();
  const token = data.session?.access_token;
  if (!token) {
    throw new Error("Tu sesión del CRM expiró. Vuelve a iniciar sesión.");
  }
  return token;
}

function fileToBase64(file: File): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onerror = () => reject(new Error(`No se pudo leer el archivo ${file.name}.`));
    reader.onload = () => {
      const result = reader.result;
      if (!(result instanceof ArrayBuffer)) {
        reject(new Error("Formato de lectura inválido."));
        return;
      }
      const bytes = new Uint8Array(result);
      let binary = "";
      for (let i = 0; i < bytes.byteLength; i++) {
        binary += String.fromCharCode(bytes[i]!);
      }
      resolve(btoa(binary));
    };
    reader.readAsArrayBuffer(file);
  });
}

function extractRecordsArray(payload: unknown): Array<Record<string, any>> {
  if (!payload) return [];
  if (Array.isArray(payload)) {
    return payload.filter((x) => x && typeof x === "object") as Array<Record<string, any>>;
  }
  if (typeof payload === "object") {
    const obj = payload as Record<string, any>;
    for (const k of ["invoices", "quotes", "customers", "taxes", "items", "data", "results"]) {
      if (Array.isArray(obj[k])) {
        return obj[k].filter((x: unknown) => x && typeof x === "object") as Array<
          Record<string, any>
        >;
      }
    }
  }
  return [];
}

function todayIso(): string {
  return new Date().toISOString().slice(0, 10);
}

function formatDateMx(iso: string | null | undefined): string {
  if (!iso) return "—";
  try {
    return new Date(iso).toLocaleString("es-MX", {
      timeZone: "America/Mexico_City",
      day: "2-digit",
      month: "short",
      year: "numeric",
    });
  } catch {
    return String(iso);
  }
}

export function CrmInvoicingTab({
  solicitudes,
  initialSubTab = "facty",
  initialSolicitudId = null,
  onInitialOrderConsumed,
}: {
  solicitudes: any[];
  initialSubTab?: SubTab;
  initialSolicitudId?: string | null;
  onInitialOrderConsumed?: () => void;
}) {
  const [subTab, setSubTab] = React.useState<SubTab>(initialSubTab);

  React.useEffect(() => {
    if (initialSolicitudId) {
      setSubTab("facty");
    }
  }, [initialSolicitudId]);

  const fnStatus = useServerFn(briskGetStatus);
  const fnListCustomers = useServerFn(crmListCustomers);
  const statusQuery = useQuery({
    queryKey: ["brisk-status"],
    queryFn: async () => {
      const accessToken = await getCrmAccessToken();
      return fnStatus({ data: { accessToken } });
    },
    staleTime: 60_000,
    retry: 1,
  });

  const customersQuery = useQuery({
    queryKey: ["crm-customers"],
    queryFn: () => fnListCustomers({ data: undefined as any }),
    staleTime: 60_000,
  });
  const customers = (customersQuery.data?.rows ?? []) as Array<Record<string, unknown>>;

  const taxOptions = React.useMemo(() => {
    const rows = extractRecordsArray(statusQuery.data?.taxes);
    return rows
      .map((t) => String(t["name"] ?? t["tax_name"] ?? "").trim())
      .filter(Boolean);
  }, [statusQuery.data?.taxes]);

  return (
    <div className="space-y-5">
      <section className="rounded-xl border border-border bg-card p-5 space-y-3">
        <div className="flex flex-wrap items-start justify-between gap-3">
          <div className="space-y-1">
            <p className="text-xs uppercase tracking-[0.18em] text-primary">Facturación & CFDI</p>
            <h2 className="font-display text-xl text-foreground">
              Brisk Invoicing & Bóveda CSD (SAT)
            </h2>
            <p className="text-sm text-muted-foreground">
              Emite facturas comerciales, cotizaciones y PDFs desde Brisk Invoicing, y resguarda
              cifrados tus archivos <span className="font-medium text-foreground">.cer / .key</span>{" "}
              del CSD para el timbrado CFDI 4.0.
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
            Verificar conexión
          </Button>
        </div>

        {statusQuery.isLoading ? (
          <p className="text-xs text-muted-foreground">Verificando conexión con Brisk…</p>
        ) : statusQuery.data?.connected ? (
          <div className="flex flex-wrap items-center gap-2 rounded-lg border border-emerald-500/40 bg-emerald-500/10 px-3 py-2 text-xs text-foreground">
            <CheckCircle2 className="h-4 w-4 text-emerald-500 shrink-0" />
            <span>Brisk Invoicing MCP conectado en el servidor.</span>
            {taxOptions.length > 0 ? (
              <span className="text-muted-foreground">
                · Impuestos detectados: {taxOptions.join(", ")}
              </span>
            ) : null}
          </div>
        ) : statusQuery.isError ? (
          <div className="flex items-start gap-2 rounded-lg border border-destructive/40 bg-destructive/10 px-3 py-2 text-xs text-foreground">
            <AlertTriangle className="h-4 w-4 text-destructive shrink-0 mt-0.5" />
            <div className="space-y-0.5">
              <p className="font-medium">
                {statusQuery.error instanceof Error
                  ? statusQuery.error.message
                  : "No se pudo verificar el estado de Brisk Invoicing."}
              </p>
              <p className="text-muted-foreground">
                Recarga la página o vuelve a iniciar sesión si el problema continúa.
              </p>
            </div>
          </div>
        ) : (
          <div className="flex items-start gap-2 rounded-lg border border-amber-500/40 bg-amber-500/10 px-3 py-2 text-xs text-foreground">
            <AlertTriangle className="h-4 w-4 text-amber-500 shrink-0 mt-0.5" />
            <div className="space-y-0.5">
              <p className="font-medium">
                {statusQuery.data?.message ||
                  "Configura BRISK_INVOICING_API_KEY en Settings → Secrets para activar Brisk Invoicing."}
              </p>
              <p className="text-muted-foreground">
                La credencial nunca se captura en pantalla ni se expone en el navegador; vive
                únicamente como variable de servidor.
              </p>
            </div>
          </div>
        )}
      </section>

      <div className="flex flex-wrap gap-2">
        <Button
          size="sm"
          variant={subTab === "facty" ? "default" : "outline"}
          onClick={() => setSubTab("facty")}
          className="gap-1.5"
        >
          <Stamp className="h-3.5 w-3.5" />
          Timbrar CFDI 4.0 (Facty)
        </Button>
        <Button
          size="sm"
          variant={subTab === "renovaciones" ? "default" : "outline"}
          onClick={() => setSubTab("renovaciones")}
          className="gap-1.5"
        >
          <CalendarClock className="h-3.5 w-3.5" />
          Renovaciones auto
        </Button>
        <Button
          size="sm"
          variant={subTab === "pdf" ? "default" : "outline"}
          onClick={() => setSubTab("pdf")}
          className="gap-1.5"
        >
          <FileText className="h-3.5 w-3.5" />
          PDF ORB-LITE
        </Button>
        <Button
          size="sm"
          variant={subTab === "csd" ? "default" : "outline"}
          onClick={() => setSubTab("csd")}
          className="gap-1.5"
        >
          <FileKey2 className="h-3.5 w-3.5" />
          CSD (.cer / .key)
        </Button>
        <Button
          size="sm"
          variant={subTab === "facturas" ? "default" : "outline"}
          onClick={() => setSubTab("facturas")}
          className="gap-1.5"
        >
          <FileText className="h-3.5 w-3.5" />
          Brisk · Facturas
        </Button>
        <Button
          size="sm"
          variant={subTab === "nueva" ? "default" : "outline"}
          onClick={() => setSubTab("nueva")}
          className="gap-1.5"
        >
          <FilePlus2 className="h-3.5 w-3.5" />
          Brisk · Nueva
        </Button>
        <Button
          size="sm"
          variant={subTab === "cotizaciones" ? "default" : "outline"}
          onClick={() => setSubTab("cotizaciones")}
          className="gap-1.5"
        >
          <ArrowRightLeft className="h-3.5 w-3.5" />
          Brisk · Cotizaciones
        </Button>
      </div>

      {subTab === "facty" ? (
        <FactyCfdiPanel
          solicitudes={solicitudes}
          customers={customers}
          initialSolicitudId={initialSolicitudId}
          onInitialOrderConsumed={onInitialOrderConsumed}
        />
      ) : subTab === "renovaciones" ? (
        <CrmRenewalSchedulerPanel />
      ) : subTab === "pdf" ? (
        <CfdiOrbLitePdfPanel />
      ) : subTab === "facturas" ? (
        <InvoicesPanel connected={Boolean(statusQuery.data?.connected)} />
      ) : subTab === "nueva" ? (
        <NewDocumentPanel
          connected={Boolean(statusQuery.data?.connected)}
          solicitudes={solicitudes}
          customers={customers}
          taxOptions={taxOptions}
          onCreated={() => setSubTab("facturas")}
        />
      ) : subTab === "cotizaciones" ? (
        <QuotesPanel connected={Boolean(statusQuery.data?.connected)} />
      ) : (
        <CsdVaultPanel />
      )}
    </div>
  );
}

function InvoicesPanel({ connected }: { connected: boolean }) {
  const queryClient = useQueryClient();
  const fnList = useServerFn(briskListInvoices);
  const fnGet = useServerFn(briskGetInvoice);
  const fnPay = useServerFn(briskRecordPayment);
  const fnEmail = useServerFn(briskEmailInvoice);

  const [keyword, setKeyword] = React.useState("");
  const [searchTerm, setSearchTerm] = React.useState("");
  const [detailNumber, setDetailNumber] = React.useState<string | null>(null);
  const [payTarget, setPayTarget] = React.useState<string | null>(null);
  const [payAmount, setPayAmount] = React.useState("");
  const [payMethod, setPayMethod] = React.useState("Transferencia SPEI");
  const [payRef, setPayRef] = React.useState("");

  const [emailTarget, setEmailTarget] = React.useState<string | null>(null);
  const [emailTo, setEmailTo] = React.useState("");
  const [emailMsg, setEmailMsg] = React.useState("");

  const listQuery = useQuery({
    queryKey: ["brisk-invoices", searchTerm],
    enabled: connected,
    queryFn: async () => {
      const accessToken = await getCrmAccessToken();
      return fnList({
        data: { accessToken, keyword: searchTerm || undefined, page: 1 },
      });
    },
  });

  const detailQuery = useQuery({
    queryKey: ["brisk-invoice-detail", detailNumber],
    enabled: Boolean(connected && detailNumber),
    queryFn: async () => {
      const accessToken = await getCrmAccessToken();
      return fnGet({
        data: { accessToken, invoice_number: detailNumber! },
      });
    },
  });

  const payMutation = useMutation({
    mutationFn: async () => {
      const amount = Number(payAmount);
      if (!payTarget || !Number.isFinite(amount) || amount <= 0) {
        throw new Error("Ingresa un monto válido mayor a cero.");
      }
      const accessToken = await getCrmAccessToken();
      return fnPay({
        data: {
          accessToken,
          invoice_number: payTarget,
          amount,
          payment_method: payMethod.trim() || undefined,
          reference: payRef.trim() || undefined,
        },
      });
    },
    onSuccess: () => {
      toast.success(`Pago registrado en la factura ${payTarget}`);
      setPayTarget(null);
      setPayAmount("");
      setPayRef("");
      queryClient.invalidateQueries({ queryKey: ["brisk-invoices"] });
    },
    onError: (e: unknown) =>
      toast.error(e instanceof Error ? e.message : "No se pudo registrar el pago"),
  });

  const emailMutation = useMutation({
    mutationFn: async () => {
      if (!emailTarget) throw new Error("Factura no seleccionada");
      const accessToken = await getCrmAccessToken();
      return fnEmail({
        data: {
          accessToken,
          invoice_number: emailTarget,
          email: emailTo.trim() || undefined,
          message: emailMsg.trim() || undefined,
        },
      });
    },
    onSuccess: () => {
      toast.success(`Factura ${emailTarget} enviada por correo`);
      setEmailTarget(null);
      setEmailTo("");
      setEmailMsg("");
    },
    onError: (e: unknown) =>
      toast.error(e instanceof Error ? e.message : "No se pudo enviar la factura"),
  });

  if (!connected) {
    return (
      <div className="rounded-xl border border-border bg-card p-6 text-sm text-muted-foreground">
        Activa la variable <span className="font-mono text-foreground">BRISK_INVOICING_API_KEY</span>{" "}
        en Settings → Secrets para consultar y administrar tus facturas de Brisk Invoicing.
      </div>
    );
  }

  const rows = extractRecordsArray(listQuery.data?.data);

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap gap-2">
        <Input
          value={keyword}
          onChange={(e) => setKeyword(e.target.value)}
          placeholder="Buscar factura por folio o cliente…"
          className="max-w-sm"
          onKeyDown={(e) => {
            if (e.key === "Enter") setSearchTerm(keyword.trim());
          }}
        />
        <Button size="sm" variant="outline" onClick={() => setSearchTerm(keyword.trim())}>
          Buscar
        </Button>
        <Button
          size="sm"
          variant="ghost"
          onClick={() => listQuery.refetch()}
          disabled={listQuery.isFetching}
        >
          Actualizar
        </Button>
      </div>

      {listQuery.isLoading ? (
        <p className="text-sm text-muted-foreground">Cargando facturas de Brisk…</p>
      ) : listQuery.isError ? (
        <p className="text-sm text-destructive">
          {listQuery.error instanceof Error
            ? listQuery.error.message
            : "Error al listar facturas."}
        </p>
      ) : rows.length === 0 ? (
        <div className="rounded-xl border border-border bg-card p-5 space-y-2 text-sm text-muted-foreground">
          <p>No se encontraron facturas en Brisk Invoicing.</p>
          {listQuery.data?.rawText && listQuery.data.rawText.length < 1500 ? (
            <pre className="whitespace-pre-wrap rounded-md bg-muted/40 p-3 text-xs text-foreground">
              {listQuery.data.rawText}
            </pre>
          ) : null}
        </div>
      ) : (
        <div className="space-y-3">
          {rows.map((inv, idx) => {
            const num = String(inv["invoice_number"] ?? inv["number"] ?? inv["id"] ?? `#${idx + 1}`);
            const customer = String(inv["customer_name"] ?? inv["customer"] ?? "Cliente");
            const date = String(inv["date"] ?? inv["invoice_date"] ?? "");
            const status = String(inv["status"] ?? inv["payment_status"] ?? "—");
            const totalVal = Number(inv["total"] ?? inv["amount"] ?? NaN);
            const balanceVal = Number(inv["balance"] ?? inv["balance_due"] ?? NaN);
            const email = String(inv["customer_email"] ?? inv["email"] ?? "");

            return (
              <article
                key={num}
                className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-border bg-card p-4"
              >
                <div className="space-y-1">
                  <div className="flex flex-wrap items-center gap-2">
                    <span className="font-mono text-sm font-semibold text-primary">{num}</span>
                    <Badge variant="outline">{status}</Badge>
                  </div>
                  <p className="text-sm font-medium text-foreground">{customer}</p>
                  <p className="text-xs text-muted-foreground">
                    Fecha: {date || "—"}
                    {Number.isFinite(balanceVal) ? ` · Saldo: ${mxn(balanceVal)}` : ""}
                  </p>
                </div>

                <div className="flex flex-col items-end gap-2">
                  {Number.isFinite(totalVal) ? (
                    <p className="text-base font-semibold text-foreground">{mxn(totalVal)}</p>
                  ) : null}
                  <div className="flex flex-wrap gap-1.5">
                    <Button size="sm" variant="outline" onClick={() => setDetailNumber(num)}>
                      Detalle
                    </Button>
                    <Button
                      size="sm"
                      variant="outline"
                      onClick={() => {
                        setPayTarget(num);
                        setPayAmount(
                          Number.isFinite(balanceVal) && balanceVal > 0
                            ? String(balanceVal)
                            : Number.isFinite(totalVal) && totalVal > 0
                              ? String(totalVal)
                              : "",
                        );
                      }}
                      className="gap-1"
                    >
                      <CreditCard className="h-3.5 w-3.5" />
                      Pago
                    </Button>
                    <Button
                      size="sm"
                      variant="outline"
                      onClick={() => {
                        setEmailTarget(num);
                        setEmailTo(email);
                      }}
                      className="gap-1"
                    >
                      <Mail className="h-3.5 w-3.5" />
                      Enviar PDF
                    </Button>
                  </div>
                </div>
              </article>
            );
          })}
        </div>
      )}

      <Dialog open={Boolean(detailNumber)} onOpenChange={(o) => !o && setDetailNumber(null)}>
        <DialogContent className="max-w-xl max-h-[85vh] overflow-y-auto">
          <DialogHeader>
            <DialogTitle>Factura {detailNumber}</DialogTitle>
            <DialogDescription>Información registrada en Brisk Invoicing.</DialogDescription>
          </DialogHeader>
          {detailQuery.isLoading ? (
            <p className="text-sm text-muted-foreground">Cargando detalle…</p>
          ) : (
            <pre className="whitespace-pre-wrap rounded-lg border border-border bg-muted/40 p-3 text-xs text-foreground">
              {detailQuery.data?.rawText ||
                JSON.stringify(detailQuery.data?.data ?? {}, null, 2)}
            </pre>
          )}
        </DialogContent>
      </Dialog>

      <Dialog open={Boolean(payTarget)} onOpenChange={(o) => !o && setPayTarget(null)}>
        <DialogContent className="max-w-md">
          <DialogHeader>
            <DialogTitle>Registrar pago · {payTarget}</DialogTitle>
            <DialogDescription>
              Confirma los datos antes de actualizar el saldo real en Brisk Invoicing.
            </DialogDescription>
          </DialogHeader>
          <div className="space-y-3">
            <div className="space-y-1">
              <Label>Monto pagado</Label>
              <Input
                type="number"
                step="0.01"
                value={payAmount}
                onChange={(e) => setPayAmount(e.target.value)}
                placeholder="0.00"
              />
            </div>
            <div className="space-y-1">
              <Label>Método de pago</Label>
              <Input
                value={payMethod}
                onChange={(e) => setPayMethod(e.target.value)}
                placeholder="Transferencia SPEI / Efectivo / Tarjeta"
              />
            </div>
            <div className="space-y-1">
              <Label>Referencia (opcional)</Label>
              <Input
                value={payRef}
                onChange={(e) => setPayRef(e.target.value)}
                placeholder="Folio SPEI o comprobante"
              />
            </div>
          </div>
          <DialogFooter>
            <Button variant="outline" onClick={() => setPayTarget(null)}>
              Cancelar
            </Button>
            <Button onClick={() => payMutation.mutate()} disabled={payMutation.isPending}>
              {payMutation.isPending ? "Guardando…" : "Confirmar pago"}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      <Dialog open={Boolean(emailTarget)} onOpenChange={(o) => !o && setEmailTarget(null)}>
        <DialogContent className="max-w-md">
          <DialogHeader>
            <DialogTitle>Enviar factura {emailTarget} en PDF</DialogTitle>
            <DialogDescription>
              Brisk enviará el PDF comercial al correo indicado.
            </DialogDescription>
          </DialogHeader>
          <div className="space-y-3">
            <div className="space-y-1">
              <Label>Correo destino (deja vacío para usar el registrado)</Label>
              <Input
                type="email"
                value={emailTo}
                onChange={(e) => setEmailTo(e.target.value)}
                placeholder="cliente@empresa.com"
              />
            </div>
            <div className="space-y-1">
              <Label>Mensaje (opcional)</Label>
              <Textarea
                rows={3}
                value={emailMsg}
                onChange={(e) => setEmailMsg(e.target.value)}
                placeholder="Adjuntamos tu factura de ORB-LITE."
              />
            </div>
          </div>
          <DialogFooter>
            <Button variant="outline" onClick={() => setEmailTarget(null)}>
              Cancelar
            </Button>
            <Button onClick={() => emailMutation.mutate()} disabled={emailMutation.isPending}>
              {emailMutation.isPending ? "Enviando…" : "Confirmar y enviar"}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </div>
  );
}

function QuotesPanel({ connected }: { connected: boolean }) {
  const queryClient = useQueryClient();
  const fnList = useServerFn(briskListQuotes);
  const fnConvert = useServerFn(briskConvertQuoteToInvoice);
  const [confirmQuote, setConfirmQuote] = React.useState<string | null>(null);

  const listQuery = useQuery({
    queryKey: ["brisk-quotes"],
    enabled: connected,
    queryFn: async () => {
      const accessToken = await getCrmAccessToken();
      return fnList({ data: { accessToken, page: 1 } });
    },
  });

  const convertMutation = useMutation({
    mutationFn: async (quoteNumber: string) => {
      const accessToken = await getCrmAccessToken();
      return fnConvert({ data: { accessToken, quote_number: quoteNumber } });
    },
    onSuccess: (_, quoteNumber) => {
      toast.success(`Cotización ${quoteNumber} convertida a factura`);
      setConfirmQuote(null);
      queryClient.invalidateQueries({ queryKey: ["brisk-quotes"] });
      queryClient.invalidateQueries({ queryKey: ["brisk-invoices"] });
    },
    onError: (e: unknown) =>
      toast.error(e instanceof Error ? e.message : "No se pudo convertir la cotización"),
  });

  if (!connected) {
    return (
      <div className="rounded-xl border border-border bg-card p-6 text-sm text-muted-foreground">
        Activa <span className="font-mono text-foreground">BRISK_INVOICING_API_KEY</span> en
        Settings → Secrets para ver y convertir tus cotizaciones.
      </div>
    );
  }

  const rows = extractRecordsArray(listQuery.data?.data);

  return (
    <div className="space-y-3">
      {listQuery.isLoading ? (
        <p className="text-sm text-muted-foreground">Cargando cotizaciones…</p>
      ) : listQuery.isError ? (
        <p className="text-sm text-destructive">
          {listQuery.error instanceof Error ? listQuery.error.message : "Error al cargar."}
        </p>
      ) : rows.length === 0 ? (
        <div className="rounded-xl border border-border bg-card p-5 text-sm text-muted-foreground">
          No hay cotizaciones registradas en Brisk Invoicing.
        </div>
      ) : (
        rows.map((q, idx) => {
          const num = String(q["quote_number"] ?? q["number"] ?? q["id"] ?? `#${idx + 1}`);
          const customer = String(q["customer_name"] ?? q["customer"] ?? "Cliente");
          const totalVal = Number(q["total"] ?? q["amount"] ?? NaN);
          return (
            <article
              key={num}
              className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-border bg-card p-4"
            >
              <div>
                <p className="font-mono text-sm font-semibold text-primary">{num}</p>
                <p className="text-sm text-foreground">{customer}</p>
                <p className="text-xs text-muted-foreground">
                  {String(q["date"] ?? "")} {String(q["status"] ?? "")}
                </p>
              </div>
              <div className="flex items-center gap-3">
                {Number.isFinite(totalVal) ? (
                  <p className="text-sm font-semibold text-foreground">{mxn(totalVal)}</p>
                ) : null}
                <Button size="sm" variant="outline" onClick={() => setConfirmQuote(num)}>
                  Convertir a factura
                </Button>
              </div>
            </article>
          );
        })
      )}

      <Dialog open={Boolean(confirmQuote)} onOpenChange={(o) => !o && setConfirmQuote(null)}>
        <DialogContent className="max-w-md">
          <DialogHeader>
            <DialogTitle>Convertir cotización {confirmQuote}</DialogTitle>
            <DialogDescription>
              Se generará una factura real en Brisk Invoicing a partir de esta cotización.
            </DialogDescription>
          </DialogHeader>
          <DialogFooter>
            <Button variant="outline" onClick={() => setConfirmQuote(null)}>
              Cancelar
            </Button>
            <Button
              onClick={() => confirmQuote && convertMutation.mutate(confirmQuote)}
              disabled={convertMutation.isPending}
            >
              {convertMutation.isPending ? "Convirtiendo…" : "Confirmar conversión"}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </div>
  );
}

function NewDocumentPanel({
  connected,
  solicitudes,
  customers,
  taxOptions,
  onCreated,
}: {
  connected: boolean;
  solicitudes: any[];
  customers: Array<Record<string, unknown>>;
  taxOptions: string[];
  onCreated: () => void;
}) {
  const queryClient = useQueryClient();
  const fnCreateInvoice = useServerFn(briskCreateInvoice);
  const fnCreateQuote = useServerFn(briskCreateQuote);

  const [docType, setDocType] = React.useState<"invoice" | "quote">("invoice");
  const [customerName, setCustomerName] = React.useState("");
  const [customerEmail, setCustomerEmail] = React.useState("");
  const [customerPhone, setCustomerPhone] = React.useState("");
  const [billingAddress, setBillingAddress] = React.useState("");
  const [saveCustomerFirst, setSaveCustomerFirst] = React.useState(true);
  const [markAsPaid, setMarkAsPaid] = React.useState(true);
  const [linkedOrder, setLinkedOrder] = React.useState<{
    id: string;
    orderId: string;
    customerNumber: number | null;
    total: number;
  } | null>(null);
  const [date, setDate] = React.useState(todayIso());
  const [poNumber, setPoNumber] = React.useState("");
  const [termsDays, setTermsDays] = React.useState("0");
  const [commentPublic, setCommentPublic] = React.useState("");
  const [lines, setLines] = React.useState<DraftLine[]>([
    { id: crypto.randomUUID(), name: "", quantity: "1", unitPrice: "", taxName: "" },
  ]);
  const [confirmOpen, setConfirmOpen] = React.useState(false);

  const prefillFromSolicitud = (id: string) => {
    const row = solicitudes.find((s) => String(s.id) === id);
    if (!row) return;
    const matchedCustomer = findMatchingCustomerForOrder(row, customers);
    const merged = mergeOrderAndCustomerBilling(row, matchedCustomer);

    setCustomerName(merged.legalName || String(row.full_name || ""));
    setCustomerEmail(merged.email || String(row.email || ""));
    setCustomerPhone(merged.phone || String(row.phone || ""));
    setPoNumber(row.order_id ? `PED-${row.order_id}` : "");
    setLinkedOrder({
      id: String(row.id),
      orderId: String(row.order_id ?? row.id),
      customerNumber: merged.customerNumber,
      total: Number(row.total ?? 0),
    });
    setMarkAsPaid(true);

    const addrParts = [
      merged.fiscalAddress,
      merged.fiscalZip ? `C.P. ${merged.fiscalZip}` : "",
      merged.rfc ? `RFC: ${merged.rfc}` : "",
      merged.taxRegime ? `Régimen: ${merged.taxRegime}` : "",
      merged.cfdiUse ? `Uso CFDI: ${merged.cfdiUse}` : "",
    ].filter(Boolean);
    setBillingAddress(addrParts.join(" · "));

    const notes = [
      row.order_id ? `Pedido CRM #${row.order_id}` : "",
      merged.rfc ? `RFC: ${merged.rfc}` : "",
      merged.cfdiUse ? `Uso CFDI: ${merged.cfdiUse}` : "",
      "Pagada (una sola exhibición)",
    ]
      .filter(Boolean)
      .join(" | ");
    setCommentPublic(notes);

    const prefilledLines = buildInvoiceLinesFromOrder(row);
    if (prefilledLines.length > 0) {
      setLines(
        prefilledLines.map((it) => ({
          id: crypto.randomUUID(),
          name: it.description,
          quantity: String(it.quantity),
          unitPrice: it.unitPriceNet > 0 ? String(it.unitPriceNet) : "",
          taxName: taxOptions[0] ?? "",
        })),
      );
    }
    toast.success(
      `Datos precargados del pedido #${row.order_id}${
        merged.source === "cliente" || merged.source === "solicitud+cliente"
          ? " + perfil fiscal del cliente CRM"
          : ""
      }`,
    );
  };

  const parsedLines = lines
    .map((l) => ({
      name: l.name.trim(),
      quantity: Number(l.quantity),
      unitPrice: Number(l.unitPrice),
      taxName: l.taxName.trim() || undefined,
    }))
    .filter((l) => l.name && Number.isFinite(l.quantity) && l.quantity > 0 && Number.isFinite(l.unitPrice) && l.unitPrice >= 0);

  const estimatedSubtotal = parsedLines.reduce((sum, l) => sum + l.quantity * l.unitPrice, 0);

  const submitMutation = useMutation({
    mutationFn: async () => {
      const accessToken = await getCrmAccessToken();
      if (docType === "invoice") {
        return fnCreateInvoice({
          data: {
            accessToken,
            customer_name: customerName.trim(),
            customer_email: customerEmail.trim() || undefined,
            customer_phone: customerPhone.trim() || undefined,
            billing_address: billingAddress.trim() || undefined,
            save_customer_first: saveCustomerFirst,
            po_number: poNumber.trim() || undefined,
            date,
            payment_terms_days: Number(termsDays) || 0,
            comment_public: commentPublic.trim() || undefined,
            items: parsedLines,
            mark_as_paid: markAsPaid,
            paid_amount:
              linkedOrder && linkedOrder.total > 0
                ? linkedOrder.total
                : Math.round(estimatedSubtotal * 1.16 * 100) / 100,
            payment_method: "Transferencia SPEI",
            solicitud_id: linkedOrder?.id,
            order_id: linkedOrder?.orderId,
            customer_number: linkedOrder?.customerNumber ?? null,
          },
        });
      }
      return fnCreateQuote({
        data: {
          accessToken,
          customer_name: customerName.trim(),
          customer_email: customerEmail.trim() || undefined,
          customer_phone: customerPhone.trim() || undefined,
          billing_address: billingAddress.trim() || undefined,
          save_customer_first: saveCustomerFirst,
          date,
          comment_public: commentPublic.trim() || undefined,
          items: parsedLines,
        },
      });
    },
    onSuccess: (res: any) => {
      toast.success(
        docType === "invoice"
          ? res?.markedPaid
            ? "Factura creada en Brisk y marcada como PAGADA"
            : "Factura creada en Brisk Invoicing"
          : "Cotización creada en Brisk Invoicing",
      );
      setConfirmOpen(false);
      setLinkedOrder(null);
      queryClient.invalidateQueries({ queryKey: ["brisk-invoices"] });
      queryClient.invalidateQueries({ queryKey: ["brisk-quotes"] });
      queryClient.invalidateQueries({ queryKey: ["crm-solicitudes"] });
      onCreated();
    },
    onError: (e: unknown) =>
      toast.error(e instanceof Error ? e.message : "No se pudo crear el documento"),
  });

  const sortedSolicitudes = React.useMemo(
    () =>
      [...solicitudes].sort((a, b) => Number(Boolean(b.wants_invoice)) - Number(Boolean(a.wants_invoice))),
    [solicitudes],
  );

  return (
    <div className="space-y-4 rounded-xl border border-border bg-card p-5">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="flex gap-2">
          <Button
            size="sm"
            variant={docType === "invoice" ? "default" : "outline"}
            onClick={() => setDocType("invoice")}
          >
            Factura comercial
          </Button>
          <Button
            size="sm"
            variant={docType === "quote" ? "default" : "outline"}
            onClick={() => setDocType("quote")}
          >
            Cotización
          </Button>
        </div>

        {sortedSolicitudes.length > 0 ? (
          <select
            defaultValue=""
            onChange={(e) => {
              if (e.target.value) prefillFromSolicitud(e.target.value);
            }}
            className="rounded-md border border-border bg-background px-3 py-1.5 text-xs text-foreground"
          >
            <option value="">Precargar desde un pedido del CRM…</option>
            {sortedSolicitudes.slice(0, 60).map((s) => (
              <option key={s.id} value={s.id}>
                #{s.order_id} · {s.full_name || "Cliente"}
                {s.wants_invoice ? " (Pidió factura)" : ""} · {mxn(Number(s.total ?? 0))}
              </option>
            ))}
          </select>
        ) : null}
      </div>

      <div className="grid gap-3 sm:grid-cols-2">
        <div className="space-y-1 sm:col-span-2">
          <Label>Cliente / Razón social *</Label>
          <Input
            value={customerName}
            onChange={(e) => setCustomerName(e.target.value)}
            placeholder="Ej. Transportes del Bajío S.A. de C.V."
          />
        </div>
        <div className="space-y-1">
          <Label>Correo</Label>
          <Input
            type="email"
            value={customerEmail}
            onChange={(e) => setCustomerEmail(e.target.value)}
            placeholder="facturacion@cliente.com"
          />
        </div>
        <div className="space-y-1">
          <Label>Teléfono</Label>
          <Input
            value={customerPhone}
            onChange={(e) => setCustomerPhone(e.target.value)}
            placeholder="3312345678"
          />
        </div>
        <div className="space-y-1 sm:col-span-2">
          <Label>Dirección / Datos fiscales (RFC, C.P., Régimen, Uso CFDI)</Label>
          <Input
            value={billingAddress}
            onChange={(e) => setBillingAddress(e.target.value)}
            placeholder="Calle, C.P. 44100 · RFC: XXX010101XXX · Régimen 601 · Uso G03"
          />
        </div>
        <div className="space-y-1">
          <Label>Fecha</Label>
          <Input type="date" value={date} onChange={(e) => setDate(e.target.value)} />
        </div>
        {docType === "invoice" ? (
          <div className="grid grid-cols-2 gap-2">
            <div className="space-y-1">
              <Label>Orden / Ref.</Label>
              <Input value={poNumber} onChange={(e) => setPoNumber(e.target.value)} placeholder="PED-123" />
            </div>
            <div className="space-y-1">
              <Label>Días crédito</Label>
              <Input
                type="number"
                min="0"
                value={termsDays}
                onChange={(e) => setTermsDays(e.target.value)}
              />
            </div>
          </div>
        ) : null}
      </div>

      <div className="flex flex-wrap gap-4">
        <label className="flex items-center gap-2 text-xs text-muted-foreground">
          <input
            type="checkbox"
            checked={saveCustomerFirst}
            onChange={(e) => setSaveCustomerFirst(e.target.checked)}
          />
          Crear o actualizar este cliente en Brisk antes de emitir el documento
        </label>
        {docType === "invoice" ? (
          <label className="flex items-center gap-2 text-xs font-medium text-foreground">
            <input
              type="checkbox"
              checked={markAsPaid}
              onChange={(e) => setMarkAsPaid(e.target.checked)}
            />
            Generar factura ya marcada como pagada
          </label>
        ) : null}
      </div>

      <div className="space-y-2">
        <div className="flex items-center justify-between">
          <Label>Conceptos *</Label>
          <Button
            size="sm"
            variant="outline"
            onClick={() =>
              setLines((prev) => [
                ...prev,
                {
                  id: crypto.randomUUID(),
                  name: "",
                  quantity: "1",
                  unitPrice: "",
                  taxName: taxOptions[0] ?? "",
                },
              ])
            }
            className="gap-1"
          >
            <Plus className="h-3.5 w-3.5" />
            Agregar línea
          </Button>
        </div>

        <div className="space-y-2">
          {lines.map((line) => (
            <div key={line.id} className="grid gap-2 sm:grid-cols-12 items-center">
              <Input
                className="sm:col-span-5"
                placeholder="Descripción (ej. Rastreador GPS + instalación)"
                value={line.name}
                onChange={(e) =>
                  setLines((prev) =>
                    prev.map((x) => (x.id === line.id ? { ...x, name: e.target.value } : x)),
                  )
                }
              />
              <Input
                className="sm:col-span-2"
                type="number"
                step="1"
                min="1"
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
                step="0.01"
                min="0"
                placeholder="Precio"
                value={line.unitPrice}
                onChange={(e) =>
                  setLines((prev) =>
                    prev.map((x) => (x.id === line.id ? { ...x, unitPrice: e.target.value } : x)),
                  )
                }
              />
              <Input
                className="sm:col-span-2"
                placeholder="Impuesto (ej. IVA)"
                value={line.taxName}
                list="brisk-tax-options"
                onChange={(e) =>
                  setLines((prev) =>
                    prev.map((x) => (x.id === line.id ? { ...x, taxName: e.target.value } : x)),
                  )
                }
              />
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
          <datalist id="brisk-tax-options">
            {taxOptions.map((t) => (
              <option key={t} value={t} />
            ))}
          </datalist>
        </div>
      </div>

      <div className="space-y-1">
        <Label>Notas visibles en el PDF</Label>
        <Textarea
          rows={2}
          value={commentPublic}
          onChange={(e) => setCommentPublic(e.target.value)}
          placeholder="RFC, uso de CFDI, datos de pago o referencias del pedido."
        />
      </div>

      <div className="flex flex-wrap items-center justify-between gap-3 border-t border-border pt-4">
        <div>
          <p className="text-xs text-muted-foreground">Subtotal estimado (sin impuestos)</p>
          <p className="text-lg font-semibold text-foreground">{mxn(estimatedSubtotal)}</p>
        </div>
        <Button
          disabled={!connected || !customerName.trim() || parsedLines.length === 0}
          onClick={() => setConfirmOpen(true)}
        >
          Revisar y {docType === "invoice" ? "crear factura" : "crear cotización"}
        </Button>
      </div>

      <Dialog open={confirmOpen} onOpenChange={setConfirmOpen}>
        <DialogContent className="max-w-lg">
          <DialogHeader>
            <DialogTitle>
              Confirmar {docType === "invoice" ? "factura" : "cotización"} en Brisk Invoicing
            </DialogTitle>
            <DialogDescription>
              Verifica los datos antes de guardar este registro contable real.
            </DialogDescription>
          </DialogHeader>
          <div className="space-y-2 text-sm">
            <p>
              <span className="text-muted-foreground">Cliente:</span>{" "}
              <span className="font-medium text-foreground">{customerName}</span>
            </p>
            <p>
              <span className="text-muted-foreground">Fecha:</span> {date}
            </p>
            <div className="rounded-lg border border-border bg-muted/30 p-3 space-y-1">
              {parsedLines.map((l, i) => (
                <div key={i} className="flex justify-between gap-2 text-xs">
                  <span>
                    {l.quantity} × {l.name}
                    {l.taxName ? ` (${l.taxName})` : ""}
                  </span>
                  <span className="font-medium">{mxn(l.quantity * l.unitPrice)}</span>
                </div>
              ))}
              <div className="flex justify-between border-t border-border pt-2 font-semibold">
                <span>Subtotal (el total e impuestos los calcula Brisk)</span>
                <span>{mxn(estimatedSubtotal)}</span>
              </div>
            </div>
          </div>
          <DialogFooter>
            <Button variant="outline" onClick={() => setConfirmOpen(false)}>
              Editar
            </Button>
            <Button onClick={() => submitMutation.mutate()} disabled={submitMutation.isPending}>
              {submitMutation.isPending ? "Guardando…" : "Sí, confirmar y emitir"}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </div>
  );
}

function CsdVaultPanel() {
  const queryClient = useQueryClient();
  const fnGetStatus = useServerFn(csdGetStatus);
  const fnSave = useServerFn(csdValidateAndSave);
  const fnDelete = useServerFn(csdDelete);

  const [cerFile, setCerFile] = React.useState<File | null>(null);
  const [keyFile, setKeyFile] = React.useState<File | null>(null);
  const [password, setPassword] = React.useState("");
  const [previewMeta, setPreviewMeta] = React.useState<CsdDisplayMeta | null>(null);
  const [lastWarning, setLastWarning] = React.useState<string | null>(null);
  const [confirmDeleteOpen, setConfirmDeleteOpen] = React.useState(false);

  const statusQuery = useQuery({
    queryKey: ["sat-csd-status"],
    queryFn: async () => {
      const accessToken = await getCrmAccessToken();
      return fnGetStatus({ data: { accessToken } });
    },
    staleTime: 30_000,
  });

  const handleFilePick = (
    e: React.ChangeEvent<HTMLInputElement>,
    ext: ".cer" | ".key",
    setter: (f: File | null) => void,
  ) => {
    const file = e.target.files?.[0] ?? null;
    if (!file) {
      setter(null);
      return;
    }
    if (!file.name.toLowerCase().endsWith(ext)) {
      toast.error(`Selecciona un archivo con extensión ${ext}`);
      e.target.value = "";
      return;
    }
    if (file.size > 64 * 1024) {
      toast.error(`El archivo ${ext} supera 64 KB (los CSD del SAT pesan ~1–3 KB).`);
      e.target.value = "";
      return;
    }
    setter(file);
    setLastWarning(null);
  };

  const uploadMutation = useMutation({
    mutationFn: async (mode: "validate_only" | "save") => {
      if (!cerFile || !keyFile) {
        throw new Error("Selecciona ambos archivos: .cer y .key.");
      }
      if (!password.trim()) {
        throw new Error("Ingresa la contraseña de la llave privada (.key).");
      }
      const [cerBase64, keyBase64, accessToken] = await Promise.all([
        fileToBase64(cerFile),
        fileToBase64(keyFile),
        getCrmAccessToken(),
      ]);
      return fnSave({
        data: {
          accessToken,
          cerFileName: cerFile.name,
          cerBase64,
          keyFileName: keyFile.name,
          keyBase64,
          password,
          mode,
        },
      });
    },
    onSuccess: (res) => {
      setPreviewMeta(res.metadata as CsdDisplayMeta);
      setLastWarning(res.warning ?? null);
      // Limpiar la contraseña en memoria del navegador tras enviar
      setPassword("");
      if (res.saved) {
        toast.success("CSD validado y guardado cifrado con AES-256-GCM");
        setCerFile(null);
        setKeyFile(null);
        queryClient.invalidateQueries({ queryKey: ["sat-csd-status"] });
      } else if (res.warning) {
        toast.warning("Par .cer/.key válido, pero aún no se persistió en la bóveda");
      } else {
        toast.success("Par .cer/.key y contraseña verificados correctamente");
      }
    },
    onError: (e: unknown) => {
      toast.error(e instanceof Error ? e.message : "No se pudo validar el CSD");
    },
  });

  const deleteMutation = useMutation({
    mutationFn: async () => {
      const accessToken = await getCrmAccessToken();
      return fnDelete({ data: { accessToken } });
    },
    onSuccess: () => {
      toast.success("CSD eliminado de la bóveda");
      setConfirmDeleteOpen(false);
      setPreviewMeta(null);
      setLastWarning(null);
      queryClient.invalidateQueries({ queryKey: ["sat-csd-status"] });
    },
    onError: (e: unknown) =>
      toast.error(e instanceof Error ? e.message : "No se pudo eliminar el CSD"),
  });

  const storedMeta = (statusQuery.data?.metadata as CsdDisplayMeta | null) ?? null;
  const shownMeta = storedMeta ?? previewMeta;

  return (
    <div className="space-y-4">
      <section className="rounded-xl border border-border bg-card p-5 space-y-2 text-sm">
        <div className="flex items-center gap-2 text-primary">
          <ShieldCheck className="h-4 w-4" />
          <p className="text-xs font-semibold uppercase tracking-[0.16em]">
            Timbrado CFDI 4.0 (SAT) · Aclaración importante
          </p>
        </div>
        <p className="text-muted-foreground">
          <span className="font-medium text-foreground">Brisk Invoicing</span> genera facturas
          comerciales, cotizaciones, PDFs y control de pagos, pero{" "}
          <span className="font-medium text-foreground">no timbra CFDI 4.0 ante el SAT</span>. Para
          timbrar con sello digital, carga aquí tu <span className="font-medium text-foreground">.cer</span>,{" "}
          <span className="font-medium text-foreground">.key</span> y contraseña del CSD; luego
          podremos conectarlo a un <span className="font-medium text-foreground">PAC mexicano</span>{" "}
          (Facturama, SW Sapien, Finkok o Timbrát).
        </p>
      </section>

      <section className="rounded-xl border border-border bg-card p-5 space-y-4">
        <div className="flex flex-wrap items-start justify-between gap-2">
          <div className="space-y-1">
            <h3 className="font-display text-lg text-foreground">
              Cargar Certificado de Sello Digital (CSD)
            </h3>
            <p className="text-xs text-muted-foreground">
              Usa tu <span className="font-medium text-foreground">CSD</span> (no la e.firma/FIEL).
              Validamos en el servidor que el .cer y el .key coincidan matemáticamente y los
              ciframos con AES-256-GCM antes de guardarlos.
            </p>
          </div>
          {storedMeta ? (
            <Badge variant={storedMeta.isActive ? "default" : "destructive"}>
              {storedMeta.isActive ? "CSD cifrado y vigente" : "CSD vencido"}
            </Badge>
          ) : (
            <Badge variant="outline">Sin CSD guardado</Badge>
          )}
        </div>

        {statusQuery.isError ? (
          <div className="flex items-start gap-2 rounded-lg border border-destructive/40 bg-destructive/10 px-3 py-2 text-xs text-foreground">
            <AlertTriangle className="h-4 w-4 text-destructive shrink-0 mt-0.5" />
            <span>
              {statusQuery.error instanceof Error
                ? statusQuery.error.message
                : "No se pudo consultar el estado de la bóveda CSD."}
            </span>
          </div>
        ) : !statusQuery.isLoading && statusQuery.data && !statusQuery.data.vaultEncryptionReady ? (
          <div className="flex items-start gap-2 rounded-lg border border-amber-500/40 bg-amber-500/10 px-3 py-2 text-xs text-foreground">
            <AlertTriangle className="h-4 w-4 text-amber-500 shrink-0 mt-0.5" />
            <span>
              Para guardar el CSD de forma persistente y cifrada, agrega{" "}
              <span className="font-mono">CSD_ENCRYPTION_KEY</span> en Settings → Secrets (mín. 16
              caracteres aleatorios). Mientras tanto, ya puedes validar tu par .cer/.key y su
              contraseña en memoria.
            </span>
          </div>
        ) : !statusQuery.isLoading && statusQuery.data && !statusQuery.data.tableReady ? (
          <div className="flex items-start gap-2 rounded-lg border border-amber-500/40 bg-amber-500/10 px-3 py-2 text-xs text-foreground">
            <AlertTriangle className="h-4 w-4 text-amber-500 shrink-0 mt-0.5" />
            <span>{statusQuery.data.message}</span>
          </div>
        ) : null}

        {lastWarning ? (
          <div className="flex items-start gap-2 rounded-lg border border-amber-500/40 bg-amber-500/10 px-3 py-2 text-xs text-foreground">
            <AlertTriangle className="h-4 w-4 text-amber-500 shrink-0 mt-0.5" />
            <span>{lastWarning}</span>
          </div>
        ) : null}

        <div className="grid gap-4 sm:grid-cols-2">
          <label className="space-y-2 rounded-lg border border-dashed border-border bg-background/50 p-4 cursor-pointer hover:border-primary/60 transition-colors">
            <div className="flex items-center gap-2 text-sm font-medium text-foreground">
              <Upload className="h-4 w-4 text-primary" />
              Archivo .cer (Certificado público)
            </div>
            <input
              type="file"
              accept=".cer"
              className="block w-full text-xs text-muted-foreground file:mr-3 file:rounded-md file:border-0 file:bg-primary/15 file:px-3 file:py-1.5 file:text-xs file:font-medium file:text-primary"
              onChange={(e) => handleFilePick(e, ".cer", setCerFile)}
            />
            {cerFile ? (
              <p className="text-xs text-emerald-500">
                Seleccionado: {cerFile.name} ({cerFile.size} bytes)
              </p>
            ) : (
              <p className="text-[11px] text-muted-foreground">Máximo 64 KB (formato DER o PEM)</p>
            )}
          </label>

          <label className="space-y-2 rounded-lg border border-dashed border-border bg-background/50 p-4 cursor-pointer hover:border-primary/60 transition-colors">
            <div className="flex items-center gap-2 text-sm font-medium text-foreground">
              <KeyRound className="h-4 w-4 text-primary" />
              Archivo .key (Llave privada cifrada)
            </div>
            <input
              type="file"
              accept=".key"
              className="block w-full text-xs text-muted-foreground file:mr-3 file:rounded-md file:border-0 file:bg-primary/15 file:px-3 file:py-1.5 file:text-xs file:font-medium file:text-primary"
              onChange={(e) => handleFilePick(e, ".key", setKeyFile)}
            />
            {keyFile ? (
              <p className="text-xs text-emerald-500">
                Seleccionado: {keyFile.name} ({keyFile.size} bytes)
              </p>
            ) : (
              <p className="text-[11px] text-muted-foreground">
                Máximo 64 KB (PKCS#8 cifrada del SAT)
              </p>
            )}
          </label>
        </div>

        <div className="space-y-1 max-w-md">
          <Label htmlFor="csd-password">Contraseña de la llave privada (.key)</Label>
          <Input
            id="csd-password"
            type="password"
            autoComplete="new-password"
            value={password}
            onChange={(e) => setPassword(e.target.value)}
            placeholder="Escribe la contraseña de tu CSD"
          />
          <p className="text-[11px] text-muted-foreground">
            La contraseña nunca se guarda en el navegador ni se vuelve a mostrar.
          </p>
        </div>

        <div className="flex flex-wrap gap-2">
          <Button
            variant="outline"
            disabled={!cerFile || !keyFile || !password || uploadMutation.isPending}
            onClick={() => uploadMutation.mutate("validate_only")}
          >
            {uploadMutation.isPending ? "Verificando…" : "Validar par (.cer / .key)"}
          </Button>
          <Button
            disabled={!cerFile || !keyFile || !password || uploadMutation.isPending}
            onClick={() => uploadMutation.mutate("save")}
          >
            {uploadMutation.isPending ? "Guardando cifrado…" : "Validar y guardar cifrado"}
          </Button>
        </div>
      </section>

      {shownMeta ? (
        <section className="rounded-xl border border-border bg-card p-5 space-y-3">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="flex items-center gap-2">
              <CheckCircle2
                className={`h-4 w-4 ${shownMeta.isActive ? "text-emerald-500" : "text-destructive"}`}
              />
              <h4 className="font-medium text-foreground">
                {storedMeta ? "CSD registrado en la bóveda" : "Resultado de validación (sin guardar aún)"}
              </h4>
            </div>
            {storedMeta ? (
              <Button
                size="sm"
                variant="destructive"
                onClick={() => setConfirmDeleteOpen(true)}
                className="gap-1"
              >
                <Trash2 className="h-3.5 w-3.5" />
                Eliminar CSD
              </Button>
            ) : null}
          </div>

          <div className="grid gap-3 sm:grid-cols-2 text-sm">
            <div>
              <p className="text-xs text-muted-foreground">RFC detectado</p>
              <p className="font-mono font-medium text-foreground">{shownMeta.rfc || "No encontrado en DN"}</p>
            </div>
            <div>
              <p className="text-xs text-muted-foreground">No. de certificado (SAT)</p>
              <p className="font-mono text-foreground">{shownMeta.serialNumber}</p>
            </div>
            <div className="sm:col-span-2">
              <p className="text-xs text-muted-foreground">Razón social / Titular</p>
              <p className="text-foreground">{shownMeta.legalName || "—"}</p>
            </div>
            <div>
              <p className="text-xs text-muted-foreground">Vigencia</p>
              <p className="text-foreground">
                {formatDateMx(shownMeta.validFrom)} → {formatDateMx(shownMeta.validTo)}{" "}
                <span
                  className={
                    shownMeta.isActive ? "text-xs text-emerald-500" : "text-xs text-destructive"
                  }
                >
                  ({shownMeta.isActive ? `${shownMeta.daysLeft} días restantes` : "Vencido / inactivo"})
                </span>
              </p>
            </div>
            <div>
              <p className="text-xs text-muted-foreground">Archivos</p>
              <p className="text-xs text-foreground">
                {shownMeta.cerFileName} · {shownMeta.keyFileName}
              </p>
            </div>
            <div className="sm:col-span-2">
              <p className="text-xs text-muted-foreground">Huella SHA-256</p>
              <p className="font-mono text-[11px] break-all text-muted-foreground">
                {shownMeta.fingerprintSha256}
              </p>
            </div>
          </div>
          {storedMeta ? (
            <p className="text-[11px] text-muted-foreground">
              Última actualización: {formatDateMx(storedMeta.updatedAt)} por {storedMeta.updatedBy}
            </p>
          ) : null}
        </section>
      ) : null}

      <Dialog open={confirmDeleteOpen} onOpenChange={setConfirmDeleteOpen}>
        <DialogContent className="max-w-md">
          <DialogHeader>
            <DialogTitle>Eliminar CSD guardado</DialogTitle>
            <DialogDescription>
              Se borrarán los archivos cifrados .cer, .key y la contraseña de la bóveda del servidor.
            </DialogDescription>
          </DialogHeader>
          <DialogFooter>
            <Button variant="outline" onClick={() => setConfirmDeleteOpen(false)}>
              Cancelar
            </Button>
            <Button
              variant="destructive"
              onClick={() => deleteMutation.mutate()}
              disabled={deleteMutation.isPending}
            >
              {deleteMutation.isPending ? "Eliminando…" : "Sí, eliminar"}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </div>
  );
}
