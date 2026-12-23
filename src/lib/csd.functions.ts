import { createServerFn } from "@tanstack/react-start";
import { z } from "zod";

const tokenField = z.string().min(20).max(4096).optional();

function isMissingVaultTable(error: { code?: string; message?: string } | null | undefined): boolean {
  if (!error) return false;
  const msg = error.message ?? "";
  return (
    error.code === "42P01" ||
    error.code === "PGRST205" ||
    msg.includes("does not exist") ||
    msg.includes("Could not find the table")
  );
}

export const csdGetStatus = createServerFn({ method: "POST" })
  .validator((data: unknown) => z.object({ accessToken: tokenField }).parse(data))
  .handler(async ({ data }) => {
    const { requireStrictCrmUser } = await import("@/lib/crm-auth.server");
    await requireStrictCrmUser(data.accessToken);

    const { isCsdEncryptionConfigured } = await import("@/lib/csd.server");
    const vaultEncryptionReady = isCsdEncryptionConfigured();
    const { supabaseAdmin } = await import("@/integrations/supabase/client.server");

    const { data: row, error } = await (supabaseAdmin as any)
      .from("sat_csd_vault")
      .select(
        "id, rfc, legal_name, serial_number, issuer_dn, valid_from, valid_to, fingerprint_sha256, cer_file_name, key_file_name, updated_by, updated_at",
      )
      .eq("id", "default")
      .maybeSingle();

    if (error) {
      if (isMissingVaultTable(error)) {
        return {
          configured: false,
          vaultEncryptionReady,
          tableReady: false,
          message:
            "Aún falta crear la tabla sat_csd_vault en Supabase (migración 20261222000000_sat_csd_vault.sql). Puedes validar tu par .cer/.key ahora mismo.",
          metadata: null,
        };
      }
      return {
        configured: false,
        vaultEncryptionReady,
        tableReady: false,
        message: "No se pudo consultar la bóveda CSD: " + error.message,
        metadata: null,
      };
    }

    if (!row) {
      return {
        configured: false,
        vaultEncryptionReady,
        tableReady: true,
        message: vaultEncryptionReady
          ? "No hay un CSD cargado todavía."
          : "Falta configurar CSD_ENCRYPTION_KEY en el servidor para guardar el CSD cifrado. Aún puedes validar tus archivos aquí.",
        metadata: null,
      };
    }

    const now = Date.now();
    const validFromMs = new Date(row.valid_from).getTime();
    const validToMs = new Date(row.valid_to).getTime();

    return {
      configured: true,
      vaultEncryptionReady,
      tableReady: true,
      message: "CSD cargado y cifrado en la bóveda del servidor.",
      metadata: {
        configured: true,
        rfc: row.rfc ?? null,
        legalName: row.legal_name ?? null,
        serialNumber: String(row.serial_number),
        issuerDn: row.issuer_dn ?? null,
        validFrom: String(row.valid_from),
        validTo: String(row.valid_to),
        isActive: now >= validFromMs && now <= validToMs,
        daysLeft: Math.floor((validToMs - now) / 86_400_000),
        fingerprintSha256: String(row.fingerprint_sha256),
        cerFileName: String(row.cer_file_name),
        keyFileName: String(row.key_file_name),
        updatedAt: String(row.updated_at),
        updatedBy: String(row.updated_by),
      },
    };
  });

export const csdValidateAndSave = createServerFn({ method: "POST" })
  .validator((data: unknown) =>
    z
      .object({
        accessToken: tokenField,
        cerFileName: z.string().trim().min(5).max(160),
        cerBase64: z.string().min(16).max(120_000),
        keyFileName: z.string().trim().min(5).max(160),
        keyBase64: z.string().min(16).max(120_000),
        password: z.string().min(1, "Ingresa la contraseña del CSD").max(256),
        mode: z.enum(["validate_only", "save"]).default("save"),
      })
      .parse(data),
  )
  .handler(async ({ data }) => {
    const { requireStrictCrmUser } = await import("@/lib/crm-auth.server");
    const user = await requireStrictCrmUser(data.accessToken);

    const {
      encryptCsdPayload,
      isCsdEncryptionConfigured,
      sanitizeFileName,
      validateSatCsdBundle,
    } = await import("@/lib/csd.server");

    const cerFileName = sanitizeFileName(data.cerFileName, ".cer");
    const keyFileName = sanitizeFileName(data.keyFileName, ".key");

    // 1) Validación criptográfica real (.cer + .key + contraseña + coincidencia del par)
    const validated = validateSatCsdBundle({
      cerBase64: data.cerBase64,
      keyBase64: data.keyBase64,
      password: data.password,
    });

    if (data.mode === "validate_only") {
      return {
        saved: false,
        warning: null as string | null,
        metadata: {
          configured: false,
          ...validated,
          cerFileName,
          keyFileName,
          updatedAt: new Date().toISOString(),
          updatedBy: user.email,
        },
      };
    }

    // 2) Exigir llave de cifrado del servidor antes de persistir (nunca guardar en texto plano)
    if (!isCsdEncryptionConfigured()) {
      return {
        saved: false,
        warning:
          "El par .cer/.key y su contraseña SÍ son válidos y coinciden, pero falta configurar CSD_ENCRYPTION_KEY en el servidor (Settings → Secrets) para poder guardarlos cifrados con AES-256-GCM.",
        metadata: {
          configured: false,
          ...validated,
          cerFileName,
          keyFileName,
          updatedAt: new Date().toISOString(),
          updatedBy: user.email,
        },
      };
    }

    const encryptedPayload = encryptCsdPayload({
      cerBase64: data.cerBase64.replace(/\s+/g, ""),
      keyBase64: data.keyBase64.replace(/\s+/g, ""),
      password: data.password,
    });

    const { supabaseAdmin } = await import("@/integrations/supabase/client.server");
    const nowIso = new Date().toISOString();

    const { error } = await (supabaseAdmin as any).from("sat_csd_vault").upsert(
      {
        id: "default",
        rfc: validated.rfc,
        legal_name: validated.legalName,
        serial_number: validated.serialNumber,
        issuer_dn: validated.issuerDn,
        valid_from: validated.validFrom,
        valid_to: validated.validTo,
        fingerprint_sha256: validated.fingerprintSha256,
        cer_file_name: cerFileName,
        key_file_name: keyFileName,
        encrypted_payload: encryptedPayload,
        updated_by: user.email,
        updated_at: nowIso,
      },
      { onConflict: "id" },
    );

    if (error) {
      if (isMissingVaultTable(error)) {
        return {
          saved: false,
          warning:
            "El par .cer/.key y su contraseña SÍ son válidos y coinciden, pero falta aplicar la migración sat_csd_vault en Supabase para persistirlo de forma cifrada.",
          metadata: {
            configured: false,
            ...validated,
            cerFileName,
            keyFileName,
            updatedAt: nowIso,
            updatedBy: user.email,
          },
        };
      }
      throw new Error("No se pudo guardar el CSD en la bóveda segura: " + error.message);
    }

    return {
      saved: true,
      warning: validated.isActive
        ? null
        : "Atención: el CSD se guardó cifrado, pero el certificado está vencido o aún no inicia su vigencia.",
      metadata: {
        configured: true,
        ...validated,
        cerFileName,
        keyFileName,
        updatedAt: nowIso,
        updatedBy: user.email,
      },
    };
  });

export const csdDelete = createServerFn({ method: "POST" })
  .validator((data: unknown) => z.object({ accessToken: tokenField }).parse(data))
  .handler(async ({ data }) => {
    const { requireStrictCrmUser } = await import("@/lib/crm-auth.server");
    await requireStrictCrmUser(data.accessToken);
    const { supabaseAdmin } = await import("@/integrations/supabase/client.server");
    const { error } = await (supabaseAdmin as any)
      .from("sat_csd_vault")
      .delete()
      .eq("id", "default");
    if (error && !isMissingVaultTable(error)) {
      throw new Error("No se pudo eliminar el CSD: " + error.message);
    }
    return { deleted: true };
  });
