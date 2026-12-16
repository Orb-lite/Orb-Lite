import * as React from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useServerFn } from "@tanstack/react-start";
import { CalendarClock, CheckCircle2, Mail, Send, Sparkles } from "lucide-react";
import { toast } from "sonner";
import {
  GmailConfirmDialog,
  GmailConnectBar,
  type GmailConfirmItem,
} from "@/components/GmailConnectBar";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { supabase } from "@/integrations/supabase/client";
import { useGmailAuth } from "@/lib/gmail-auth";
import { getRenewalDispatchQueue } from "@/lib/scheduled-emails.functions";
import type { RenewalPendingNotice } from "@/lib/scheduled-emails.server";

export function RenewalGmailPanel() {
  const queryClient = useQueryClient();
  const gmail = useGmailAuth();
  const fetchQueue = useServerFn(getRenewalDispatchQueue);

  const [testEmail, setTestEmail] = React.useState("isaacgestrada94@gmail.com");
  const [confirmState, setConfirmState] = React.useState<{
    open: boolean;
    mode: "due" | "test-suite";
    title: string;
    description: string;
    items: GmailConfirmItem[];
  }>({
    open: false,
    mode: "due",
    title: "",
    description: "",
    items: [],
  });

  const queueQuery = useQuery({
    queryKey: ["renewal-dispatch-queue"],
    queryFn: () => fetchQueue({ data: {} }),
    refetchInterval: 30_000,
  });

  const dueNotices: RenewalPendingNotice[] = queueQuery.data?.dueNotices ?? [];
  const sentNotices: RenewalPendingNotice[] = queueQuery.data?.sentNotices ?? [];
  const logs = (queueQuery.data?.logs ?? []) as Array<{
    id: string;
    subject: string;
    status: string;
  }>;

  const sendDueMutation = useMutation({
    mutationFn: async () => {
      if (!gmail.token) throw new Error("Conecta primero tu cuenta de Gmail.");
      const { data: sessionData } = await supabase.auth.getSession();
      const sbToken = sessionData.session?.access_token;
      if (!sbToken) throw new Error("Tu sesión del CRM expiró. Inicia sesión nuevamente.");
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
      const data = (await res.json()) as {
        ok?: boolean;
        sentCount?: number;
        failedCount?: number;
        error?: string;
      };
      if (!res.ok || !data.ok) {
        throw new Error(data.error || "No se pudieron enviar los avisos.");
      }
      return data;
    },
    onSuccess: (res) => {
      toast.success(`Se enviaron ${res.sentCount ?? 0} correo(s) vía Gmail API.`);
      setConfirmState((s) => ({ ...s, open: false }));
      void queryClient.invalidateQueries({ queryKey: ["renewal-dispatch-queue"] });
      void queryClient.invalidateQueries({ queryKey: ["crm-renovaciones"] });
    },
    onError: (err) => {
      toast.error(err instanceof Error ? err.message : "Error al enviar por Gmail");
    },
  });

  const sendTestMutation = useMutation({
    mutationFn: async () => {
      if (!gmail.token) throw new Error("Conecta primero tu cuenta de Gmail.");
      const { data: sessionData } = await supabase.auth.getSession();
      const sbToken = sessionData.session?.access_token;
      if (!sbToken) throw new Error("Tu sesión del CRM expiró. Inicia sesión nuevamente.");
      const res = await fetch("/api/public/gmail/send-test-suite", {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          Authorization: `Bearer ${gmail.token}`,
          "x-supabase-token": sbToken,
        },
        body: JSON.stringify({
          recipientEmail: testEmail.trim(),
          includeAllTemplates: true,
          includeFirstUnitReport: false,
        }),
      });
      if (res.status === 401) {
        gmail.invalidateToken("Tu sesión de Gmail expiró. Vuelve a conectar Google.");
        throw new Error("Sesión de Gmail expirada.");
      }
      const data = (await res.json()) as {
        ok?: boolean;
        sentCount?: number;
        totalCount?: number;
        error?: string;
      };
      if (!res.ok || !data.ok) {
        throw new Error(data.error || "No se pudo completar el envío de prueba.");
      }
      return data;
    },
    onSuccess: (res) => {
      toast.success(
        `Prueba enviada: ${res.sentCount ?? 0} de ${res.totalCount ?? 0} plantillas enviadas a ${testEmail.trim()}.`,
      );
      setConfirmState((s) => ({ ...s, open: false }));
      void queryClient.invalidateQueries({ queryKey: ["renewal-dispatch-queue"] });
    },
    onError: (err) => {
      toast.error(err instanceof Error ? err.message : "Error enviando pruebas por Gmail");
    },
  });

  function openConfirmDue() {
    const items: GmailConfirmItem[] = dueNotices.flatMap((n) =>
      n.recipients.map((recipient) => ({
        recipient,
        label: `${n.customerName || "Cliente"} · ${n.variantName} (${n.stageLabel})`,
        subject: n.subject,
      })),
    );
    setConfirmState({
      open: true,
      mode: "due",
      title: "Confirmar envío de avisos de renovación",
      description:
        "Se enviarán estos avisos programados usando tu cuenta de Gmail conectada y las plantillas oficiales de ORB-LITE.",
      items,
    });
  }

  function openConfirmTestSuite() {
    const clean = testEmail.trim();
    if (!clean || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(clean)) {
      toast.error("Ingresa un correo destinatario válido para la prueba.");
      return;
    }
    setConfirmState({
      open: true,
      mode: "test-suite",
      title: "Confirmar envío de plantillas de prueba",
      description:
        "Se enviará un correo de prueba con cada diseño registrado en ORB-LITE (pedidos, comprobantes, renovaciones, adeudos, demo, visitas, alertas y reportes).",
      items: [
        {
          recipient: clean,
          label: "Todas las plantillas de correo ORB-LITE (11 diseños)",
          subject: "Suite completa de plantillas ORB-LITE",
        },
      ],
    });
  }

  return (
    <section className="space-y-4 rounded-xl border border-border bg-card/60 p-5">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="space-y-0.5">
          <div className="flex items-center gap-2">
            <CalendarClock className="size-4 text-primary" />
            <h2 className="text-base font-semibold text-foreground">
              Calendarización y envío por Gmail API
            </h2>
          </div>
          <p className="text-xs text-muted-foreground">
            Avisos programados a 10, 5, 3 y 1 día antes del corte (día 1) y seguimiento de adeudos a
            20, 30 y 60 días usando las plantillas ORB-LITE.
          </p>
        </div>
      </div>

      <GmailConnectBar
        isCheckingAuth={gmail.isCheckingAuth}
        needsAuth={gmail.needsAuth}
        user={gmail.user}
        isLoggingIn={gmail.isLoggingIn}
        authNotice={gmail.authNotice}
        purpose="Conecta tu cuenta de Google para enviar avisos de renovación, adeudos y correos de prueba directamente desde Gmail."
        onSignIn={() => void gmail.signIn()}
        onSignOut={() => void gmail.signOut()}
      />

      <div className="grid gap-4 lg:grid-cols-2">
        <div className="space-y-3 rounded-lg border border-border/70 bg-background/40 p-4">
          <div className="flex items-center justify-between gap-2">
            <div>
              <p className="text-sm font-semibold text-foreground">
                Cola de avisos pendientes ({dueNotices.length})
              </p>
              <p className="text-xs text-muted-foreground">
                Ya enviados en su ventana actual: {sentNotices.length}
              </p>
            </div>
            <Button
              size="sm"
              onClick={openConfirmDue}
              disabled={gmail.needsAuth || dueNotices.length === 0 || sendDueMutation.isPending}
            >
              <Send className="mr-1.5 size-3.5" />
              Enviar pendientes
            </Button>
          </div>

          {queueQuery.isLoading ? (
            <p className="text-xs text-muted-foreground">Evaluando fechas de renovación…</p>
          ) : dueNotices.length === 0 ? (
            <p className="flex items-center gap-1.5 text-xs text-muted-foreground">
              <CheckCircle2 className="size-3.5 text-emerald-400" />
              No hay renovaciones en ventana pendiente (10/5/3/1 días antes o 20/30/60 días de
              atraso) por enviar hoy.
            </p>
          ) : (
            <div className="max-h-48 space-y-2 overflow-y-auto pr-1">
              {dueNotices.map((item) => (
                <div
                  key={`${item.renewalId}-${item.noticeKey}`}
                  className="rounded-md border border-border/60 bg-card/80 px-3 py-2 text-xs"
                >
                  <div className="flex items-center justify-between gap-2">
                    <span className="font-semibold text-foreground">
                      {item.customerName || "Sin cliente"} · {item.variantName}
                    </span>
                    <span className="rounded bg-primary/15 px-1.5 py-0.5 font-medium text-primary">
                      {item.stageLabel}
                    </span>
                  </div>
                  <p className="mt-1 text-muted-foreground">
                    Destinatarios: {item.recipients.join(", ")}
                  </p>
                </div>
              ))}
            </div>
          )}
        </div>

        <div className="space-y-3 rounded-lg border border-border/70 bg-background/40 p-4">
          <div className="flex items-center gap-2">
            <Sparkles className="size-4 text-primary" />
            <p className="text-sm font-semibold text-foreground">
              Enviar correos de prueba (todas las plantillas)
            </p>
          </div>
          <p className="text-xs text-muted-foreground">
            Envía una muestra de cada plantilla del sistema (renovación, adeudo, pedidos,
            comprobante, demo, visitas, alertas y reportes) con su diseño ORB-LITE.
          </p>
          <div className="flex flex-wrap gap-2">
            <Input
              type="email"
              value={testEmail}
              onChange={(e) => setTestEmail(e.target.value)}
              placeholder="correo@ejemplo.com"
              className="min-w-[220px] flex-1"
            />
            <Button
              size="sm"
              variant="outline"
              onClick={openConfirmTestSuite}
              disabled={gmail.needsAuth || sendTestMutation.isPending}
            >
              <Mail className="mr-1.5 size-3.5" />
              Enviar pruebas
            </Button>
          </div>

          {logs.length > 0 ? (
            <div className="space-y-1 pt-2">
              <p className="text-[11px] font-semibold uppercase tracking-wide text-muted-foreground">
                Últimos envíos registrados
              </p>
              <div className="max-h-28 space-y-1 overflow-y-auto text-[11px]">
                {logs.slice(0, 6).map((log) => (
                  <div
                    key={log.id}
                    className="flex items-center justify-between gap-2 rounded bg-muted/30 px-2 py-1"
                  >
                    <span className="truncate text-foreground">{log.subject}</span>
                    <span
                      className={
                        log.status === "sent"
                          ? "shrink-0 text-emerald-400"
                          : "shrink-0 text-destructive"
                      }
                    >
                      {log.status === "sent" ? "Enviado" : "Error"}
                    </span>
                  </div>
                ))}
              </div>
            </div>
          ) : null}
        </div>
      </div>

      <GmailConfirmDialog
        open={confirmState.open}
        onOpenChange={(open) => setConfirmState((s) => ({ ...s, open }))}
        title={confirmState.title}
        description={confirmState.description}
        items={confirmState.items}
        sending={sendDueMutation.isPending || sendTestMutation.isPending}
        onConfirm={() => {
          if (confirmState.mode === "due") {
            sendDueMutation.mutate();
          } else {
            sendTestMutation.mutate();
          }
        }}
      />
    </section>
  );
}
