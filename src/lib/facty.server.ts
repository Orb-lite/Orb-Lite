/**
 * Cliente servidor para Facty (CFDI 4.0) usando prioritariamente el servidor MCP oficial
 * (https://facty.mx/api/mcp o https://sandbox.facty.mx/api/mcp) con Bearer FACTY_API_KEY.
 * - No requiere FACTY_ORG_SLUG cuando opera vía MCP.
 * - Valida esquema HTTPS y allowlist estricta de hosts oficiales de Facty.
 * - Nunca registra llaves ni encabezados Authorization en logs.
 */

export type FactyEnv = "sandbox" | "production";

const ALLOWED_HOSTS = new Set(["facty.mx", "sandbox.facty.mx"]);
const SAFE_SEGMENT_REGEX = /^[A-Za-z0-9][A-Za-z0-9._-]{0,120}$/;
const REQUEST_TIMEOUT_MS = 25_000;
const TOOLS_CACHE_TTL_MS = 30 * 60_000;
const BALANCE_CACHE_TTL_MS = 2 * 60_000;

interface McpToolDef {
  name: string;
  description?: string;
  inputSchema?: {
    type?: string;
    properties?: Record<string, any>;
    required?: string[];
  };
}

let cachedTools: { mcpUrl: string; fetchedAt: number; tools: McpToolDef[] } | null = null;
let cachedBalance: { mcpUrl: string; fetchedAt: number; value: unknown } | null = null;
const cachedClientIdByRfc = new Map<string, { fetchedAt: number; clientId: string }>();

export function isFactyRateLimitError(msg: string): boolean {
  return /429|rate.?limit|rate.?exceed|too many requests|límite de solicitudes/i.test(msg);
}

export function getCachedFactyClientId(rfc: string): string | null {
  const entry = cachedClientIdByRfc.get(rfc.trim().toUpperCase());
  if (!entry) return null;
  if (Date.now() - entry.fetchedAt > 10 * 60_000) {
    cachedClientIdByRfc.delete(rfc.trim().toUpperCase());
    return null;
  }
  return entry.clientId;
}

export function setCachedFactyClientId(rfc: string, clientId: string): void {
  if (!rfc.trim() || !clientId.trim()) return;
  cachedClientIdByRfc.set(rfc.trim().toUpperCase(), { fetchedAt: Date.now(), clientId });
}

export async function getCachedFactyBalance(): Promise<unknown> {
  const cfg = getFactyConfig();
  if (
    cachedBalance &&
    cachedBalance.mcpUrl === cfg.mcpUrl &&
    Date.now() - cachedBalance.fetchedAt < BALANCE_CACHE_TTL_MS
  ) {
    return cachedBalance.value;
  }
  const balRes = await callFactyMcpTool("get_billing_balance", {});
  const value = balRes.parsed ?? balRes.rawText;
  cachedBalance = { mcpUrl: cfg.mcpUrl, fetchedAt: Date.now(), value };
  return value;
}

export function clearCachedFactyBalance(): void {
  cachedBalance = null;
}

export function getFactyConfig(): {
  configured: boolean;
  env: FactyEnv;
  mcpUrl: string;
  baseUrl: string;
  orgSlug: string;
  mode: "mcp" | "rest";
  missing: string[];
} {
  const apiKey = (process.env["FACTY_API_KEY"] || "").trim();
  const orgSlug = (process.env["FACTY_ORG_SLUG"] || "").trim();
  const rawEnv = (process.env["FACTY_ENV"] || "").trim().toLowerCase();
  const rawMcpUrl = (process.env["FACTY_MCP_URL"] || "").trim();

  let mcpUrl = rawMcpUrl;
  if (!mcpUrl) {
    mcpUrl =
      rawEnv === "sandbox" || rawEnv === "test"
        ? "https://sandbox.facty.mx/api/mcp"
        : "https://facty.mx/api/mcp";
  }

  let parsed: URL;
  try {
    parsed = new URL(mcpUrl);
  } catch {
    throw new Error("La URL de FACTY_MCP_URL no es válida.");
  }
  if (parsed.protocol !== "https:") {
    throw new Error("FACTY_MCP_URL debe usar HTTPS.");
  }
  if (!ALLOWED_HOSTS.has(parsed.hostname.toLowerCase())) {
    throw new Error("Host no permitido para Facty MCP.");
  }

  const env: FactyEnv = parsed.hostname.toLowerCase().startsWith("sandbox.")
    ? "sandbox"
    : "production";

  const missing: string[] = [];
  if (!apiKey) missing.push("FACTY_API_KEY");

  return {
    configured: missing.length === 0,
    env,
    mcpUrl: parsed.toString(),
    baseUrl: `https://${parsed.hostname.toLowerCase()}`,
    orgSlug,
    mode: "mcp",
    missing,
  };
}

export function assertSafeSegment(value: string, label: string): string {
  const trimmed = value.trim();
  if (!SAFE_SEGMENT_REGEX.test(trimmed)) {
    throw new Error(`El identificador de ${label} contiene caracteres no válidos.`);
  }
  return encodeURIComponent(trimmed);
}

export function validateSafeHttpsUrl(rawUrl: unknown): string | null {
  if (typeof rawUrl !== "string" || !rawUrl.trim()) return null;
  try {
    const parsed = new URL(rawUrl.trim());
    if (parsed.protocol !== "https:") return null;
    return parsed.toString();
  } catch {
    return null;
  }
}

function parseRpcEnvelope(rawText: string): any {
  const trimmed = rawText.trim();
  if (!trimmed) {
    throw new Error("Facty MCP devolvió una respuesta vacía.");
  }
  if (trimmed.startsWith("{") || trimmed.startsWith("[")) {
    return JSON.parse(trimmed);
  }
  const lines = trimmed.split(/\r?\n/);
  for (let i = lines.length - 1; i >= 0; i--) {
    const line = lines[i]?.trim() ?? "";
    if (line.startsWith("data:")) {
      const payload = line.slice(5).trim();
      if (payload && payload !== "[DONE]") {
        return JSON.parse(payload);
      }
    }
  }
  throw new Error("No se pudo interpretar la respuesta de Facty MCP.");
}

async function factyMcpRpc(method: string, params: Record<string, unknown> = {}): Promise<any> {
  const apiKey = (process.env["FACTY_API_KEY"] || "").trim();
  if (!apiKey) {
    throw new Error("Falta configurar FACTY_API_KEY en Settings → Secrets.");
  }
  const cfg = getFactyConfig();
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), REQUEST_TIMEOUT_MS);

  try {
    const response = await fetch(cfg.mcpUrl, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        Accept: "application/json, text/event-stream",
        Authorization: `Bearer ${apiKey}`,
      },
      body: JSON.stringify({
        jsonrpc: "2.0",
        id: Date.now(),
        method,
        params,
      }),
      signal: controller.signal,
    });

    const text = await response.text();
    if (!response.ok) {
      if (response.status === 429) {
        const retryAfter = response.headers.get("retry-after");
        const waitHint = retryAfter ? ` Espera ~${retryAfter} s` : " Espera 1 minuto";
        throw new Error(
          `Facty alcanzó el límite temporal de solicitudes (rate limit / HTTP 429).${waitHint} antes de volver a intentar.`,
        );
      }
      if (response.status === 401 || response.status === 403) {
        throw new Error(
          `Facty rechazó la credencial (HTTP ${response.status}). Verifica FACTY_API_KEY en Settings → Secrets.`,
        );
      }
      throw new Error(`Error HTTP ${response.status} al conectar con Facty MCP.`);
    }

    const envelope = parseRpcEnvelope(text);
    if (envelope?.error) {
      const msg =
        typeof envelope.error === "string"
          ? envelope.error
          : envelope.error?.message || "Error de RPC en Facty MCP.";
      throw new Error(String(msg));
    }

    return envelope?.result;
  } catch (err) {
    if (err instanceof Error && err.name === "AbortError") {
      throw new Error("Tiempo de espera agotado al conectar con Facty MCP.");
    }
    throw err;
  } finally {
    clearTimeout(timer);
  }
}

export async function listFactyMcpTools(): Promise<McpToolDef[]> {
  const cfg = getFactyConfig();
  if (
    cachedTools &&
    cachedTools.mcpUrl === cfg.mcpUrl &&
    Date.now() - cachedTools.fetchedAt < TOOLS_CACHE_TTL_MS
  ) {
    return cachedTools.tools;
  }
  const result = await factyMcpRpc("tools/list", {});
  const tools: McpToolDef[] = Array.isArray(result?.tools) ? result.tools : [];
  cachedTools = { mcpUrl: cfg.mcpUrl, fetchedAt: Date.now(), tools };
  return tools;
}

export async function callFactyMcpTool(
  name: string,
  args: Record<string, unknown> = {},
): Promise<{ rawText: string; parsed: unknown }> {
  const result = await factyMcpRpc("tools/call", {
    name,
    arguments: args,
  });

  const content = Array.isArray(result?.content) ? result.content : [];
  const textParts = content
    .filter((c: any) => c && (c.type === "text" || typeof c.text === "string"))
    .map((c: any) => String(c.text ?? ""));
  const rawText = textParts.join("\n").trim();

  if (result?.isError) {
    throw new Error(rawText || `La herramienta ${name} de Facty devolvió un error.`);
  }

  let parsed: unknown = null;
  if (result?.structuredContent !== undefined) {
    parsed = result.structuredContent;
  } else if (rawText) {
    try {
      parsed = JSON.parse(rawText);
    } catch {
      parsed = rawText;
    }
  }

  return { rawText, parsed };
}

export async function factyRequest<T = any>(
  method: "GET" | "POST" | "PUT" | "PATCH" | "DELETE",
  relativePath: string,
  body?: Record<string, unknown>,
): Promise<T> {
  const apiKey = (process.env["FACTY_API_KEY"] || "").trim();
  const cfg = getFactyConfig();

  if (!apiKey) {
    throw new Error("Falta configurar FACTY_API_KEY en Settings → Secrets.");
  }
  if (!cfg.orgSlug) {
    throw new Error("Esta acción requiere FACTY_ORG_SLUG en Settings → Secrets.");
  }

  const orgSegment = assertSafeSegment(cfg.orgSlug, "organización (FACTY_ORG_SLUG)");
  const cleanPath = relativePath.startsWith("/") ? relativePath : `/${relativePath}`;
  if (cleanPath.includes("..") || cleanPath.includes("://")) {
    throw new Error("Ruta de API de Facty inválida.");
  }

  const url = `${cfg.baseUrl}/api/authenticated/${orgSegment}${cleanPath}`;
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), REQUEST_TIMEOUT_MS);

  try {
    const headers: Record<string, string> = {
      "X-API-Key": apiKey,
      Accept: "application/json",
    };
    const init: RequestInit = {
      method,
      headers,
      signal: controller.signal,
    };
    if (body !== undefined) {
      headers["Content-Type"] = "application/json";
      init.body = JSON.stringify(body);
    }

    const response = await fetch(url, init);
    const text = await response.text();

    let parsed: any = null;
    if (text) {
      try {
        parsed = JSON.parse(text);
      } catch {
        parsed = { raw: text };
      }
    }

    if (!response.ok) {
      const apiMsg =
        parsed?.error?.message ||
        parsed?.message ||
        (typeof parsed?.error === "string" ? parsed.error : "") ||
        (typeof parsed?.raw === "string" ? parsed.raw.slice(0, 240) : "");
      throw new Error(`Error de Facty (HTTP ${response.status}): ${apiMsg || "Solicitud rechazada"}`);
    }

    return parsed as T;
  } catch (err) {
    if (err instanceof Error && err.name === "AbortError") {
      throw new Error("Tiempo de espera agotado al conectar con Facty.");
    }
    throw err;
  } finally {
    clearTimeout(timer);
  }
}
