/**
 * Cliente servidor para el MCP de Brisk Invoicing (JSON-RPC 2.0 sobre HTTP).
 * - Lee credenciales únicamente desde process.env (BRISK_INVOICING_API_KEY).
 * - Valida que BRISK_INVOICING_MCP_URL apunte por HTTPS a un host permitido.
 * - Nunca registra tokens ni encabezados Authorization en logs.
 */

const DEFAULT_MCP_URL = "https://run.briskinvoicing.com/mcp";
const ALLOWED_HOSTS = new Set(["run.briskinvoicing.com"]);
const REQUEST_TIMEOUT_MS = 25_000;
const TOOLS_CACHE_TTL_MS = 5 * 60_000;

interface McpToolDef {
  name: string;
  description?: string;
  inputSchema?: {
    type?: string;
    properties?: Record<string, any>;
    required?: string[];
  };
}

let cachedTools: { fetchedAt: number; tools: McpToolDef[] } | null = null;

function resolveMcpUrl(): string {
  const raw = (process.env["BRISK_INVOICING_MCP_URL"] || DEFAULT_MCP_URL).trim();
  let parsed: URL;
  try {
    parsed = new URL(raw);
  } catch {
    throw new Error("La URL de BRISK_INVOICING_MCP_URL no es válida.");
  }
  if (parsed.protocol !== "https:") {
    throw new Error("BRISK_INVOICING_MCP_URL debe usar HTTPS.");
  }
  if (!ALLOWED_HOSTS.has(parsed.hostname.toLowerCase())) {
    throw new Error("Host no permitido para Brisk Invoicing MCP.");
  }
  return parsed.toString();
}

function getApiKey(): string {
  return (process.env["BRISK_INVOICING_API_KEY"] || "").trim();
}

export function isBriskConfigured(): boolean {
  return getApiKey().length >= 10;
}

export function getBriskMissingKeyMessage(): string {
  return "Falta configurar BRISK_INVOICING_API_KEY en el servidor (Settings → Secrets).";
}

function parseRpcEnvelope(rawText: string): any {
  const trimmed = rawText.trim();
  if (!trimmed) {
    throw new Error("Brisk Invoicing devolvió una respuesta vacía.");
  }

  // Soportar tanto JSON directo como Streamable HTTP (SSE data: {...})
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

  throw new Error("No se pudo interpretar la respuesta de Brisk Invoicing MCP.");
}

async function rpcRequest(method: string, params: Record<string, unknown> = {}): Promise<any> {
  const apiKey = getApiKey();
  if (!apiKey) {
    throw new Error(getBriskMissingKeyMessage());
  }

  const url = resolveMcpUrl();
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), REQUEST_TIMEOUT_MS);

  try {
    const response = await fetch(url, {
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
      if (response.status === 401 || response.status === 403) {
        throw new Error(
          "Brisk Invoicing rechazó la credencial (HTTP " +
            response.status +
            "). Verifica BRISK_INVOICING_API_KEY en Settings → Secrets.",
        );
      }
      throw new Error(`Error HTTP ${response.status} al conectar con Brisk Invoicing.`);
    }

    const envelope = parseRpcEnvelope(text);
    if (envelope?.error) {
      const msg =
        typeof envelope.error === "string"
          ? envelope.error
          : envelope.error?.message || "Error de RPC en Brisk Invoicing.";
      throw new Error(String(msg));
    }

    return envelope?.result;
  } catch (err) {
    if (err instanceof Error && err.name === "AbortError") {
      throw new Error("Tiempo de espera agotado al conectar con Brisk Invoicing.");
    }
    throw err;
  } finally {
    clearTimeout(timer);
  }
}

export async function listBriskTools(): Promise<McpToolDef[]> {
  if (cachedTools && Date.now() - cachedTools.fetchedAt < TOOLS_CACHE_TTL_MS) {
    return cachedTools.tools;
  }
  const result = await rpcRequest("tools/list", {});
  const tools: McpToolDef[] = Array.isArray(result?.tools) ? result.tools : [];
  cachedTools = { fetchedAt: Date.now(), tools };
  return tools;
}

export async function callBriskTool(
  name: string,
  args: Record<string, unknown> = {},
): Promise<{ rawText: string; parsed: unknown }> {
  const result = await rpcRequest("tools/call", {
    name,
    arguments: args,
  });

  const content = Array.isArray(result?.content) ? result.content : [];
  const textParts = content
    .filter((c: any) => c && (c.type === "text" || typeof c.text === "string"))
    .map((c: any) => String(c.text ?? ""));
  const rawText = textParts.join("\n").trim();

  if (result?.isError) {
    throw new Error(rawText || `La herramienta ${name} de Brisk Invoicing devolvió un error.`);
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

export interface NormalizedLineInput {
  name: string;
  description?: string | undefined;
  quantity: number;
  unitPrice: number;
  taxName?: string | undefined;
}

/**
 * Adapta cada línea al esquema vivo de Brisk (`create_invoice` / `create_quote`)
 * para no depender de nombres de campo adivinados.
 */
export async function mapLineItemsForBriskTool(
  toolName: "create_invoice" | "create_quote",
  lines: NormalizedLineInput[],
): Promise<Array<Record<string, unknown>>> {
  let itemProps: Record<string, any> = {};
  try {
    const tools = await listBriskTools();
    const def = tools.find((t) => t.name === toolName);
    itemProps = def?.inputSchema?.properties?.["items"]?.items?.properties ?? {};
  } catch {
    itemProps = {};
  }

  const has = (k: string) => Object.prototype.hasOwnProperty.call(itemProps, k);
  const priceKey = has("unit_price")
    ? "unit_price"
    : has("price")
      ? "price"
      : has("rate")
        ? "rate"
        : "price";
  const nameKey = has("item_name")
    ? "item_name"
    : has("name")
      ? "name"
      : has("item")
        ? "item"
        : has("description")
          ? "description"
          : "name";
  const qtyKey = has("qty") ? "qty" : "quantity";
  const taxKey = has("tax_name")
    ? "tax_name"
    : has("tax")
      ? "tax"
      : has("tax1")
        ? "tax1"
        : has("taxes")
          ? "taxes"
          : "tax";

  return lines.map((line) => {
    const row: Record<string, unknown> = {
      [nameKey]: line.name,
      [qtyKey]: line.quantity,
      [priceKey]: line.unitPrice,
    };

    if (line.description && has("description") && nameKey !== "description") {
      row["description"] = line.description;
    }

    if (line.taxName) {
      if (taxKey === "taxes") {
        row[taxKey] = [line.taxName];
      } else {
        row[taxKey] = line.taxName;
      }
    }

    return row;
  });
}
