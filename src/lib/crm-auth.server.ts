import { createClient } from "@supabase/supabase-js";
import { getRequest } from "@tanstack/react-start/server";

const ALLOWED_CRM_EMAILS = ["ventas@orb-lite.com", "isaacgomezestrada60@gmail.com"];

function isNewSupabaseApiKey(value: string): boolean {
  return value.startsWith("sb_publishable_") || value.startsWith("sb_secret_");
}

function getSupabasePublicConfig() {
  const metaEnv = typeof import.meta !== "undefined" && import.meta.env ? import.meta.env : undefined;
  const rawUrl =
    process.env["SUPABASE_URL"] ||
    process.env["NEXT_PUBLIC_SUPABASE_URL"] ||
    process.env["VITE_SUPABASE_URL"] ||
    metaEnv?.["VITE_SUPABASE_URL"] ||
    "";
  const url =
    rawUrl && !rawUrl.includes("false123")
      ? rawUrl
      : "https://bcldjdkihkoqmqamjuzz.supabase.co";

  const rawKey =
    process.env["SUPABASE_PUBLISHABLE_KEY"] ||
    process.env["SUPABASE_ANON_KEY"] ||
    process.env["NEXT_PUBLIC_SUPABASE_ANON_KEY"] ||
    process.env["VITE_SUPABASE_PUBLISHABLE_KEY"] ||
    metaEnv?.["VITE_SUPABASE_PUBLISHABLE_KEY"] ||
    "";
  const key =
    rawKey && !rawKey.includes("false123")
      ? rawKey
      : "sb_publishable_VRlE4IZzNbWISqqomeZKZQ_BPNRaVaw";
  return { url, key };
}

/**
 * Verificación estricta de sesión CRM para operaciones sensibles (facturación y bóveda CSD).
 * Exige un JWT real de Supabase validado contra Auth (sin fallback de administrador).
 */
export async function requireStrictCrmUser(accessTokenFromBody?: string): Promise<{
  userId: string;
  email: string;
}> {
  let headerToken = "";
  try {
    const request = getRequest();
    const authHeader = request?.headers?.get("authorization") ?? "";
    headerToken = authHeader.startsWith("Bearer ") ? authHeader.slice(7).trim() : "";
  } catch {
    headerToken = "";
  }
  const token = (headerToken || accessTokenFromBody?.trim() || "").trim();

  if (!token || token.length < 20) {
    throw new Error("Sesión no verificada. Vuelve a iniciar sesión en el CRM.");
  }

  const { url, key } = getSupabasePublicConfig();
  if (!url || !key) {
    throw new Error("Configuración de autenticación del servidor incompleta.");
  }

  const supabase = createClient(url, key, {
    global: {
      fetch: (input, init) => {
        const headers = new Headers(
          typeof Request !== "undefined" && input instanceof Request ? input.headers : undefined,
        );
        if (init?.headers) {
          new Headers(init.headers).forEach((v, k) => headers.set(k, v));
        }
        if (isNewSupabaseApiKey(key) && headers.get("Authorization") === `Bearer ${key}`) {
          headers.delete("Authorization");
        }
        headers.set("apikey", key);
        return fetch(input, { ...init, headers });
      },
    },
    auth: { persistSession: false, autoRefreshToken: false },
  });

  const { data, error } = await supabase.auth.getUser(token);
  if (error || !data?.user) {
    throw new Error("Tu sesión expiró o no es válida. Vuelve a iniciar sesión.");
  }

  const email = String(data.user.email ?? "").trim().toLowerCase();
  if (!email || !ALLOWED_CRM_EMAILS.includes(email)) {
    throw new Error("Acceso restringido: solo cuentas autorizadas del CRM pueden realizar esta acción.");
  }

  return {
    userId: data.user.id,
    email,
  };
}
