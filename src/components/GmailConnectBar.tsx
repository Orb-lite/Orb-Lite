import * as React from "react";
import { LoaderCircle, LogOut, Mail, ShieldCheck } from "lucide-react";
import type { User } from "firebase/auth";
import { Button } from "@/components/ui/button";
import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
} from "@/components/ui/alert-dialog";

export function GoogleSignInButton({
  onClick,
  disabled,
  label = "Sign in with Google",
}: {
  onClick: () => void;
  disabled?: boolean | undefined;
  label?: string | undefined;
}) {
  return (
    <button type="button" onClick={onClick} disabled={disabled} className="gsi-material-button">
      <div className="gsi-material-button-state" />
      <div className="gsi-material-button-content-wrapper">
        <div className="gsi-material-button-icon">
          <svg
            version="1.1"
            xmlns="http://www.w3.org/2000/svg"
            viewBox="0 0 48 48"
            className="block h-full w-full"
          >
            <path
              fill="#EA4335"
              d="M24 9.5c3.54 0 6.71 1.22 9.21 3.6l6.85-6.85C35.9 2.38 30.47 0 24 0 14.62 0 6.51 5.38 2.56 13.22l7.98 6.19C12.43 13.72 17.74 9.5 24 9.5z"
            />
            <path
              fill="#4285F4"
              d="M46.98 24.55c0-1.57-.15-3.09-.38-4.55H24v9.02h12.94c-.58 2.96-2.26 5.48-4.78 7.18l7.73 6c4.51-4.18 7.09-10.36 7.09-17.65z"
            />
            <path
              fill="#FBBC05"
              d="M10.53 28.59c-.48-1.45-.76-2.99-.76-4.59s.27-3.14.76-4.59l-7.98-6.19C.92 16.46 0 20.12 0 24c0 3.88.92 7.54 2.56 10.78l7.97-6.19z"
            />
            <path
              fill="#34A853"
              d="M24 48c6.48 0 11.93-2.13 15.89-5.81l-7.73-6c-2.15 1.45-4.92 2.3-8.16 2.3-6.26 0-11.57-4.22-13.47-9.91l-7.98 6.19C6.51 42.62 14.62 48 24 48z"
            />
            <path fill="none" d="M0 0h48v48H0z" />
          </svg>
        </div>
        <span className="gsi-material-button-contents">{label}</span>
        <span className="hidden">{label}</span>
      </div>
    </button>
  );
}

export function GmailConnectBar({
  isCheckingAuth,
  needsAuth,
  user,
  isLoggingIn,
  authNotice,
  purpose,
  onSignIn,
  onSignOut,
}: {
  isCheckingAuth: boolean;
  needsAuth: boolean;
  user: User | null;
  isLoggingIn: boolean;
  authNotice: string | null;
  purpose: string;
  onSignIn: () => void;
  onSignOut: () => void;
}) {
  if (isCheckingAuth) {
    return (
      <div className="flex items-center gap-2 rounded-xl border border-border bg-card/60 px-4 py-3 text-sm text-muted-foreground">
        <LoaderCircle className="size-4 animate-spin text-primary" />
        <span>Verificando conexión con Gmail…</span>
      </div>
    );
  }

  if (needsAuth || !user) {
    return (
      <div className="flex flex-wrap items-center justify-between gap-4 rounded-xl border border-primary/30 bg-card/80 p-4">
        <div className="space-y-1">
          <div className="flex items-center gap-2 text-sm font-semibold text-foreground">
            <Mail className="size-4 text-primary" />
            <span>Conectar Gmail para envíos programados</span>
          </div>
          <p className="text-xs text-muted-foreground">{purpose}</p>
          {authNotice ? <p className="text-xs text-destructive">{authNotice}</p> : null}
        </div>
        <GoogleSignInButton onClick={onSignIn} disabled={isLoggingIn} />
      </div>
    );
  }

  return (
    <div className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-emerald-500/30 bg-emerald-500/5 px-4 py-3">
      <div className="flex items-center gap-2.5 text-sm">
        <ShieldCheck className="size-4 shrink-0 text-emerald-400" />
        <div>
          <span className="font-semibold text-foreground">Gmail conectado</span>
          <span className="mx-1.5 text-muted-foreground">·</span>
          <span className="font-mono text-xs text-emerald-400">
            {user.email || user.displayName || "Cuenta Google"}
          </span>
        </div>
      </div>
      <Button
        size="sm"
        variant="ghost"
        onClick={onSignOut}
        className="text-xs text-muted-foreground"
      >
        <LogOut className="mr-1.5 size-3.5" />
        Desconectar Gmail
      </Button>
    </div>
  );
}

export interface GmailConfirmItem {
  recipient: string;
  label: string;
  subject?: string | undefined;
}

export function GmailConfirmDialog({
  open,
  onOpenChange,
  title,
  description,
  items,
  sending,
  onConfirm,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  title: string;
  description: string;
  items: GmailConfirmItem[];
  sending: boolean;
  onConfirm: () => void;
}) {
  return (
    <AlertDialog open={open} onOpenChange={onOpenChange}>
      <AlertDialogContent>
        <AlertDialogHeader>
          <AlertDialogTitle>{title}</AlertDialogTitle>
          <AlertDialogDescription>{description}</AlertDialogDescription>
        </AlertDialogHeader>

        <div className="max-h-56 space-y-2 overflow-y-auto rounded-lg border border-border bg-muted/30 p-3 text-xs">
          <p className="font-semibold text-foreground">
            Correos a enviar desde tu cuenta de Gmail ({items.length}):
          </p>
          {items.map((item, idx) => (
            <div
              key={`${item.recipient}-${idx}`}
              className="rounded border border-border/60 bg-background/70 px-2.5 py-2"
            >
              <p className="font-mono text-foreground">{item.recipient}</p>
              <p className="text-muted-foreground">{item.label}</p>
              {item.subject ? (
                <p className="mt-0.5 text-[11px] text-primary">Asunto: {item.subject}</p>
              ) : null}
            </div>
          ))}
        </div>

        <AlertDialogFooter>
          <AlertDialogCancel disabled={sending}>Cancelar</AlertDialogCancel>
          <AlertDialogAction onClick={onConfirm} disabled={sending || items.length === 0}>
            {sending ? "Enviando por Gmail…" : `Confirmar y enviar (${items.length})`}
          </AlertDialogAction>
        </AlertDialogFooter>
      </AlertDialogContent>
    </AlertDialog>
  );
}
