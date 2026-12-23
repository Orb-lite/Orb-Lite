import { createHash, timingSafeEqual } from "node:crypto";

function sha256(value: string): Buffer {
  return createHash("sha256").update(value, "utf8").digest();
}

/**
 * Valida de forma segura (tiempo constante) las peticiones de cron aceptando
 * `x-cron-secret` o `Authorization: Bearer <secret>` (compatible con Vercel Cron).
 * Comprueba tanto `CRON_RESUMEN_SECRET` como `CRON_SECRET`.
 */
export function verifyCronSecret(request: Request): boolean {
  const candidates = [
    (process.env["CRON_RESUMEN_SECRET"] ?? "").trim(),
    (process.env["CRON_SECRET"] ?? "").trim(),
    (process.env["CRON_SECRET_PREVIOUS"] ?? "").trim(),
  ].filter(Boolean);

  if (candidates.length === 0) {
    return false;
  }

  const rawAuth = request.headers.get("authorization") ?? "";
  const provided = (
    request.headers.get("x-cron-secret") ?? rawAuth.replace(/^Bearer\s+/i, "")
  ).trim();

  if (!provided) {
    return false;
  }

  const providedHash = sha256(provided);
  return candidates.some((secret) => timingSafeEqual(providedHash, sha256(secret)));
}

export function isMissingColumnError(
  error: { code?: string; message?: string } | null | undefined,
): boolean {
  if (!error) return false;
  const code = String(error.code ?? "");
  const msg = String(error.message ?? "");
  return (
    code === "42703" ||
    code === "PGRST204" ||
    msg.includes("does not exist") ||
    msg.includes("Could not find the")
  );
}
