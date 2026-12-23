import * as React from "react";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Textarea } from "@/components/ui/textarea";
import { extractInvoiceTagFromNotes } from "@/lib/billing-prefill";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";

export type SolicitudStatus = "pendiente" | "vendido" | "no_vendido";

export const STATUS_LABEL: Record<string, string> = {
  pendiente: "Pendiente",
  vendido: "Vendido",
  no_vendido: "No vendido",
};

export const mxn = (n: number) =>
  `$${(n ?? 0).toLocaleString("es-MX", { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;

export function summarizeItems(items: unknown): string {
  if (!Array.isArray(items)) return "";
  return items
    .map((raw) => {
      const it = raw as Record<string, any>;
      const qty = Number(it["quantity"] ?? 1);
      const name = String(it["title"] ?? it["variantName"] ?? "Producto");
      return `${qty} × ${name}`;
    })
    .join(" · ");
}

export function SolicitudCard({
  row,
  pending,
  onSave,
  onExpand,
  onInvoice,
}: {
  row: any;
  pending: boolean;
  onSave: (status: SolicitudStatus, notes: string) => void;
  onExpand?: () => void;
  onInvoice?: () => void;
}) {
  const [status, setStatus] = React.useState<SolicitudStatus>(row.status);
  const [notes, setNotes] = React.useState<string>(row.notes ?? "");
  const invoiceTag = extractInvoiceTagFromNotes(row.notes);

  React.useEffect(() => {
    setStatus(row.status);
    setNotes(row.notes ?? "");
  }, [row.status, row.notes]);

  const dirty = status !== row.status || notes !== (row.notes ?? "");

  return (
    <article className="space-y-3 rounded-xl border border-border bg-card p-5">
      <div className="flex flex-wrap items-start justify-between gap-2">
        <div>
          <div className="flex flex-wrap items-center gap-2">
            <p className="text-sm text-primary">
              Pedido #{row.order_id}
              {row.customer_number ? ` · Cliente #${row.customer_number}` : ""}
            </p>
            {invoiceTag ? (
              <Badge variant="secondary" className="text-[10px]">
                Facturada
              </Badge>
            ) : row.wants_invoice ? (
              <Badge variant="outline" className="text-[10px] border-primary/50 text-primary">
                Pidió factura
              </Badge>
            ) : null}
          </div>
          <p className="text-base text-foreground">
            {row.full_name || "Sin nombre"} · {row.phone || "Sin teléfono"}
          </p>
          {row.email ? <p className="text-sm text-muted-foreground">{row.email}</p> : null}
        </div>
        <div className="flex flex-col items-end gap-2">
          <p className="text-base font-semibold text-foreground">{mxn(Number(row.total ?? 0))}</p>
          <div className="flex flex-wrap justify-end gap-1.5">
            {onInvoice ? (
              <Button size="sm" variant="default" onClick={onInvoice}>
                {invoiceTag ? "Ver / Refacturar" : "Facturar (pagada)"}
              </Button>
            ) : null}
            {onExpand ? (
              <Button size="sm" variant="outline" onClick={onExpand}>
                Ver completo
              </Button>
            ) : null}
          </div>
        </div>
      </div>

      <p className="text-sm text-muted-foreground">{summarizeItems(row.items)}</p>
      <p className="text-sm text-muted-foreground">
        Entrega: {row.shipping_label || "Entrega local"} · Factura:{" "}
        {row.wants_invoice ? "Sí" : "No"} · Recibido:{" "}
        {new Date(row.created_at).toLocaleString("es-MX", { timeZone: "America/Mexico_City" })}
      </p>

      <div className="flex flex-wrap gap-2">
        {(["pendiente", "vendido", "no_vendido"] as const).map((s) => (
          <Button
            key={s}
            size="sm"
            variant={status === s ? "default" : "outline"}
            onClick={() => setStatus(s)}
          >
            {STATUS_LABEL[s]}
          </Button>
        ))}
      </div>

      <Textarea
        value={notes}
        onChange={(e) => setNotes(e.target.value)}
        placeholder="Notas internas (opcional)"
        rows={2}
      />

      <div className="flex items-center gap-3">
        <Button size="sm" disabled={!dirty || pending} onClick={() => onSave(status, notes)}>
          Guardar cambios
        </Button>
        {!dirty ? (
          <span className="text-xs text-muted-foreground">
            Estado actual: {STATUS_LABEL[row.status] ?? row.status}
          </span>
        ) : null}
      </div>
    </article>
  );
}

export function SolicitudDetailDialog({
  row,
  open,
  onOpenChange,
  onInvoice,
  onSendWelcome,
  sendingWelcome,
}: {
  row: any;
  open: boolean;
  onOpenChange: (open: boolean) => void;
  onInvoice?: (() => void) | undefined;
  onSendWelcome?: (() => void) | undefined;
  sendingWelcome?: boolean | undefined;
}) {
  if (!row) return null;

  const items = Array.isArray(row.items) ? row.items : [];
  const contact = typeof row.contact === "object" && row.contact ? row.contact : {};
  const billing = typeof row.billing === "object" && row.billing ? row.billing : {};

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="max-w-2xl max-h-[90vh] overflow-y-auto">
        <DialogHeader>
          <DialogTitle>Pedido #{row.order_id}</DialogTitle>
          <DialogDescription>Información completa · {formatDate(row.created_at)}</DialogDescription>
        </DialogHeader>

        <div className="space-y-5 text-sm">
          <DetailSection title="Estado y totales">
            <Row label="Estado" value={STATUS_LABEL[row.status] ?? row.status} />
            <Row label="Total" value={mxn(Number(row.total ?? 0))} />
            {row.customer_number ? (
              <Row label="Número de cliente" value={`#${row.customer_number}`} />
            ) : null}
          </DetailSection>

          <DetailSection title="Contacto">
            <Row label="Nombre" value={row.full_name || "—"} />
            <Row label="Teléfono" value={row.phone || "—"} />
            <Row label="Correo" value={row.email || "—"} />
            {Object.entries(contact).map(([k, v]) => (
              <Row key={k} label={k} value={String(v ?? "")} />
            ))}
          </DetailSection>

          <DetailSection title="Entrega">
            <Row label="Tipo de entrega" value={row.shipping_label || "Entrega local"} />
            <Row label="Requiere factura" value={row.wants_invoice ? "Sí" : "No"} />
          </DetailSection>

          {row.wants_invoice || Object.keys(billing).length > 0 ? (
            <DetailSection title="Datos de facturación (CFDI 4.0)">
              <BillingRows billing={billing} />
            </DetailSection>
          ) : null}

          {items.length > 0 && (
            <DetailSection title="Productos">
              <ul className="list-disc pl-4 space-y-1">
                {items.map((it: any, i: number) => (
                  <li key={i}>
                    {Number(it.quantity ?? 1)} × {String(it.title ?? it.variantName ?? "Producto")}
                    {it.price ? ` · ${mxn(Number(it.price))}` : ""}
                    {it.renewal ? (
                      <span className="block text-xs text-muted-foreground">
                        {[
                          it.renewal.fullName ? `Titular: ${it.renewal.fullName}` : null,
                          it.renewal.unitName ? `Equipo: ${it.renewal.unitName}` : null,
                          it.renewal.imei ? `IMEI: ${it.renewal.imei}` : null,
                          it.renewal.iccid ? `ICCID: ${it.renewal.iccid}` : null,
                          it.renewal.simPhone ? `Tel. chip: ${it.renewal.simPhone}` : null,
                        ]
                          .filter(Boolean)
                          .join(" · ")}
                      </span>
                    ) : null}
                  </li>
                ))}
              </ul>
            </DetailSection>
          )}

          {row.notes ? (
            <div className="rounded-md border border-border bg-muted/40 p-3">
              <p className="text-xs uppercase tracking-wide text-muted-foreground mb-1">
                Notas internas
              </p>
              <p className="text-foreground whitespace-pre-wrap">{row.notes}</p>
            </div>
          ) : null}
        </div>

        <DialogFooter className="gap-2 flex-wrap">
          {onSendWelcome ? (
            <Button variant="outline" disabled={sendingWelcome} onClick={onSendWelcome}>
              {sendingWelcome ? "Enviando…" : "Enviar correo de bienvenida"}
            </Button>
          ) : null}
          {onInvoice ? (
            <Button
              variant="outline"
              onClick={() => {
                onOpenChange(false);
                onInvoice();
              }}
            >
              Facturar (pagada)
            </Button>
          ) : null}
          <Button onClick={() => onOpenChange(false)}>Cerrar</Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

function DetailSection({ title, children }: { title: string; children: React.ReactNode }) {
  return (
    <div className="space-y-2">
      <p className="text-xs uppercase tracking-wide text-primary">{title}</p>
      <div className="grid gap-2">{children}</div>
    </div>
  );
}

function Row({ label, value }: { label: string; value: string }) {
  return (
    <div className="flex flex-wrap justify-between gap-2 border-b border-border pb-1 last:border-0 last:pb-0">
      <span className="text-muted-foreground capitalize">{label.replace(/_/g, " ")}</span>
      <span className="text-foreground text-right">{value || "—"}</span>
    </div>
  );
}

function formatDate(iso: string) {
  return new Date(iso).toLocaleString("es-MX", { timeZone: "America/Mexico_City" });
}

export const BILLING_LABELS: Record<string, string> = {
  legalName: "Razón social / Nombre fiscal",
  rfc: "RFC",
  taxRegime: "Régimen fiscal",
  cfdiUse: "Uso del CFDI",
  fiscalZip: "Código postal fiscal",
  email: "Correo para facturación",
  phone: "Teléfono",
  address: "Dirección fiscal",
  fiscalAddress: "Dirección fiscal",
  constanciaFileName: "Constancia de Situación Fiscal",
  constanciaUrl: "Enlace a la constancia (30 días)",
};

const BILLING_ORDER = [
  "legalName",
  "rfc",
  "taxRegime",
  "cfdiUse",
  "fiscalZip",
  "address",
  "fiscalAddress",
  "email",
  "phone",
  "constanciaFileName",
  "constanciaUrl",
];

export function BillingRows({
  billing,
  emptyText = "No se capturaron datos fiscales.",
}: {
  billing: Record<string, any>;
  emptyText?: string;
}) {
  const keys = Object.keys(billing ?? {});
  if (keys.length === 0) {
    return <p className="text-sm text-muted-foreground">{emptyText}</p>;
  }
  const ordered = [
    ...BILLING_ORDER.filter((k) => keys.includes(k)),
    ...keys.filter((k) => !BILLING_ORDER.includes(k)),
  ];
  return (
    <>
      {ordered.map((k) => (
        <Row key={k} label={BILLING_LABELS[k] ?? k} value={String(billing[k] ?? "")} />
      ))}
    </>
  );
}

export function DetailRow({ label, value }: { label: string; value: string }) {
  return <Row label={label} value={value} />;
}

export { DetailSection };
