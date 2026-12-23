import { createServerFn } from "@tanstack/react-start";
import { z } from "zod";

const tokenField = z.string().min(20).max(4096).optional();

const rfcSchema = z
  .string()
  .trim()
  .transform((v) => v.toUpperCase().replace(/[^A-ZÑ&0-9]/g, ""))
  .refine((v) => /^([A-ZÑ&]{3,4}\d{6}[A-Z0-9]{3})$/.test(v), {
    message: "RFC inválido (12 o 13 caracteres).",
  });

const cfdiItemSchema = z.object({
  claveProdServ: z
    .string()
    .trim()
    .regex(/^\d{8}$/, "ClaveProdServ debe ser de 8 dígitos SAT."),
  claveUnidad: z.string().trim().min(2).max(6),
  description: z.string().trim().min(1, "Agrega una descripción").max(1000),
  quantity: z.number().finite().positive().max(1_000_000),
  unitPrice: z.number().finite().positive().max(100_000_000),
  iva: z.union([z.literal(0), z.literal(0.08), z.literal(0.16)]).default(0.16),
});

function pickInvoiceId(obj: any): string {
  if (!obj || typeof obj !== "object") return "";
  return String(
    obj["id"] ??
      obj["clientId"] ??
      obj["client"]?.["id"] ??
      obj["data"]?.["id"] ??
      "",
  ).trim();
}

export const factyGetStatus = createServerFn({ method: "POST" })
  .validator((data: unknown) => z.object({ accessToken: tokenField }).parse(data))
  .handler(async ({ data }) => {
    const { requireStrictCrmUser } = await import("@/lib/crm-auth.server");
    await requireStrictCrmUser(data.accessToken);

    const { getCachedFactyBalance, getFactyConfig, listFactyMcpTools } = await import(
      "@/lib/facty.server"
    );
    const cfg = getFactyConfig();

    if (!cfg.configured) {
      return {
        configured: false,
        connected: false,
        env: cfg.env,
        mcpUrl: cfg.mcpUrl,
        orgSlug: cfg.orgSlug || null,
        missing: cfg.missing,
        balance: null as unknown,
        toolsCount: 0,
        message: "Falta configurar FACTY_API_KEY en Settings → Secrets.",
      };
    }

    try {
      const tools = await listFactyMcpTools();
      let balance: unknown = null;
      if (tools.some((t) => t.name === "get_billing_balance")) {
        try {
          balance = await getCachedFactyBalance();
        } catch {
          balance = null;
        }
      }

      return {
        configured: true,
        connected: true,
        env: cfg.env,
        mcpUrl: cfg.mcpUrl,
        orgSlug: cfg.orgSlug || null,
        missing: [] as string[],
        balance,
        toolsCount: tools.length,
        message:
          cfg.env === "production"
            ? `Conectado a Facty MCP en PRODUCCIÓN (${tools.length} herramientas).`
            : `Conectado a Facty MCP en SANDBOX (${tools.length} herramientas).`,
      };
    } catch (err) {
      return {
        configured: true,
        connected: false,
        env: cfg.env,
        mcpUrl: cfg.mcpUrl,
        orgSlug: cfg.orgSlug || null,
        missing: [] as string[],
        balance: null as unknown,
        toolsCount: 0,
        message: err instanceof Error ? err.message : "No se pudo conectar con Facty MCP.",
      };
    }
  });

export const factyListInvoices = createServerFn({ method: "POST" })
  .validator((data: unknown) => z.object({ accessToken: tokenField }).parse(data))
  .handler(async ({ data }) => {
    const { requireStrictCrmUser } = await import("@/lib/crm-auth.server");
    await requireStrictCrmUser(data.accessToken);
    const { callFactyMcpTool } = await import("@/lib/facty.server");
    const res = await callFactyMcpTool("list_invoices", {});
    return { data: res.parsed ?? res.rawText };
  });

export const factyStampInvoice = createServerFn({ method: "POST" })
  .validator((data: unknown) =>
    z
      .object({
        accessToken: tokenField,
        rfc: rfcSchema,
        legalName: z
          .string()
          .trim()
          .min(2, "Escribe la razón social")
          .max(255)
          .transform((v) => v.toUpperCase()),
        cp: z.string().trim().regex(/^\d{5}$/, "Código postal fiscal de 5 dígitos."),
        regimenFiscal: z.string().trim().regex(/^\d{3}$/, "Régimen fiscal SAT de 3 dígitos."),
        usoCfdi: z.string().trim().regex(/^[A-Z0-9]{3,4}$/, "Uso de CFDI inválido."),
        email: z.string().trim().email("Correo inválido.").max(160).optional().or(z.literal("")),
        formaPago: z.string().trim().regex(/^\d{2}$/, "Forma de pago SAT de 2 dígitos."),
        metodoPago: z.enum(["PUE", "PPD"]),
        idempotencyKey: z.string().trim().min(4).max(160),
        items: z.array(cfdiItemSchema).min(1, "Agrega al menos un concepto").max(100),
        solicitudId: z.string().uuid().optional(),
        orderId: z.string().trim().max(80).optional(),
        customerNumber: z.number().int().min(1).max(9_999_999).nullish(),
        markOrderPaid: z.boolean().default(true),
      })
      .parse(data),
  )
  .handler(async ({ data }) => {
    const { requireStrictCrmUser } = await import("@/lib/crm-auth.server");
    await requireStrictCrmUser(data.accessToken);
    const {
      callFactyMcpTool,
      clearCachedFactyBalance,
      getCachedFactyClientId,
      isFactyRateLimitError,
      listFactyMcpTools,
      setCachedFactyClientId,
    } = await import("@/lib/facty.server");

    const tools = await listFactyMcpTools();
    const createClientDef = tools.find((t) => t.name === "create_client");
    const clientProps = createClientDef?.inputSchema?.properties ?? {};

    // 1) Reutilizar clientId en caché o dar de alta vía MCP create_client
    let clientId = getCachedFactyClientId(data.rfc) ?? "";
    if (!clientId) {
      const clientArgs: Record<string, unknown> = {
        rfc: data.rfc,
        legalName: data.legalName,
        cp: data.cp,
        regimenFiscal: data.regimenFiscal,
        usoCfdiDefault: data.usoCfdi,
      };
      if (data.email) clientArgs["email"] = data.email;
      if (Object.prototype.hasOwnProperty.call(clientProps, "upsert")) {
        clientArgs["upsert"] = true;
      }

      try {
        const clientRes = await callFactyMcpTool("create_client", clientArgs);
        clientId = pickInvoiceId(clientRes.parsed);
      } catch (err) {
        const errMsg = err instanceof Error ? err.message : "";
        // Nunca disparar list_clients si el error fue rate limit (agravaría el 429)
        if (isFactyRateLimitError(errMsg)) {
          throw err;
        }
        // Solo buscar por RFC si el cliente ya existía o create_client rechazó duplicado
        if (/exist|duplic|conflict|409/i.test(errMsg)) {
          const listRes = await callFactyMcpTool("list_clients", { search: data.rfc });
          const parsed = listRes.parsed as any;
          const arr: any[] = Array.isArray(parsed)
            ? parsed
            : Array.isArray(parsed?.clients)
              ? parsed.clients
              : Array.isArray(parsed?.data)
                ? parsed.data
                : Array.isArray(parsed?.items)
                  ? parsed.items
                  : [];
          const match = arr.find(
            (c) => String(c?.["rfc"] ?? "").toUpperCase() === data.rfc.toUpperCase(),
          );
          if (match?.["id"]) {
            clientId = String(match["id"]);
          } else {
            throw err;
          }
        } else {
          throw err;
        }
      }
      if (clientId) {
        setCachedFactyClientId(data.rfc, clientId);
      }
    }

    if (!clientId) {
      throw new Error("Facty MCP no devolvió el identificador del cliente receptor (clientId).");
    }

    // 2) Timbrar CFDI 4.0 vía MCP create_invoice
    const createInvDef = tools.find((t) => t.name === "create_invoice");
    const invProps = createInvDef?.inputSchema?.properties ?? {};

    const invoiceArgs: Record<string, unknown> = {
      type: "ingreso",
      clientId,
      usoCfdi: data.usoCfdi,
      formaPago: data.formaPago,
      metodoPago: data.metodoPago,
      items: data.items.map((it) => ({
        claveProdServ: it.claveProdServ,
        claveUnidad: it.claveUnidad.toUpperCase(),
        description: it.description,
        quantity: it.quantity,
        unitPrice: it.unitPrice,
        iva: it.iva,
      })),
    };
    if (Object.prototype.hasOwnProperty.call(invProps, "idempotencyKey")) {
      invoiceArgs["idempotencyKey"] = data.idempotencyKey;
    }

    const invoiceRes = await callFactyMcpTool("create_invoice", invoiceArgs);
    clearCachedFactyBalance();

    const parsedInv = (invoiceRes.parsed as Record<string, any>) ?? {};
    const uuid = String(
      parsedInv["uuid"] ??
        parsedInv["folioFiscal"] ??
        parsedInv["invoice"]?.["uuid"] ??
        "",
    ).trim();
    const factyInvId = String(
      parsedInv["id"] ?? parsedInv["invoice"]?.["id"] ?? "",
    ).trim();

    let orderUpdated = false;
    if (data.solicitudId || data.customerNumber) {
      try {
        const { supabaseAdmin } = await import("@/integrations/supabase/client.server");
        const nowIso = new Date().toISOString();
        const tag = `[CFDI pagado${data.metodoPago === "PUE" ? " PUE" : ""}${
          uuid ? ` UUID: ${uuid}` : factyInvId ? ` Facty ID: ${factyInvId}` : ""
        }]`;

        let linkedCustomerNumber: number | null = data.customerNumber ?? null;

        if (data.solicitudId) {
          const { data: currentSol } = await supabaseAdmin
            .from("solicitudes")
            .select("order_id, customer_number, full_name, email, phone, items, notes, billing, created_at")
            .eq("id", data.solicitudId)
            .maybeSingle();

          if (currentSol) {
            if (!linkedCustomerNumber && currentSol.customer_number) {
              linkedCustomerNumber = Number(currentSol.customer_number);
            }
            const existingNotes = String(currentSol.notes ?? "").trim();
            const nextNotes = existingNotes.includes(tag)
              ? existingNotes
              : [existingNotes, tag].filter(Boolean).join(" · ");
            const existingBilling =
              currentSol.billing && typeof currentSol.billing === "object"
                ? (currentSol.billing as Record<string, unknown>)
                : {};
            const nextBilling = {
              ...existingBilling,
              rfc: data.rfc,
              legalName: data.legalName,
              fiscalZip: data.cp,
              taxRegime: data.regimenFiscal,
              cfdiUse: data.usoCfdi,
              ...(data.email ? { email: data.email } : {}),
            };

            const { error: solErr } = await supabaseAdmin
              .from("solicitudes")
              .update({
                ...(data.markOrderPaid ? { status: "vendido" } : {}),
                wants_invoice: true,
                billing: nextBilling,
                notes: nextNotes,
                updated_at: nowIso,
              })
              .eq("id", data.solicitudId);
            if (!solErr) orderUpdated = true;

            if (data.markOrderPaid && Array.isArray(currentSol.items)) {
              const { syncRenewalsFromOrder } = await import("@/lib/renovaciones.server");
              await syncRenewalsFromOrder(supabaseAdmin, {
                orderId: String(currentSol.order_id ?? data.orderId ?? data.solicitudId),
                customerNumber: linkedCustomerNumber,
                customerName: currentSol.full_name ? String(currentSol.full_name) : data.legalName,
                customerEmail: data.email || (currentSol.email ? String(currentSol.email) : null),
                customerPhone: currentSol.phone ? String(currentSol.phone) : null,
                saleDateIso: currentSol.created_at ? String(currentSol.created_at) : nowIso,
                items: currentSol.items as Array<Record<string, unknown>>,
                isPaid: true,
              });
            }
          }
        }

        if (linkedCustomerNumber) {
          const { data: cust } = await supabaseAdmin
            .from("customers")
            .select("id, billing")
            .eq("customer_number", linkedCustomerNumber)
            .maybeSingle();
          if (cust) {
            const prevBilling =
              cust.billing && typeof cust.billing === "object"
                ? (cust.billing as Record<string, unknown>)
                : {};
            await supabaseAdmin
              .from("customers")
              .update({
                billing: {
                  ...prevBilling,
                  rfc: data.rfc,
                  legalName: data.legalName,
                  fiscalZip: data.cp,
                  taxRegime: data.regimenFiscal,
                  cfdiUse: data.usoCfdi,
                  ...(data.email ? { email: data.email } : {}),
                },
                updated_at: nowIso,
              })
              .eq("id", cust.id);
          }
        }
      } catch (linkErr) {
        console.error("CFDI timbrado, pero no se pudo actualizar el pedido en CRM", linkErr);
      }
    }

    return {
      invoice: (invoiceRes.parsed as Record<string, any>) ?? { rawText: invoiceRes.rawText },
      clientId,
      orderUpdated,
    };
  });

export const factyGetDownloadUrl = createServerFn({ method: "POST" })
  .validator((data: unknown) =>
    z
      .object({
        accessToken: tokenField,
        invoiceId: z.string().trim().min(1).max(120),
        format: z.enum(["pdf", "xml"]),
      })
      .parse(data),
  )
  .handler(async ({ data }) => {
    const { requireStrictCrmUser } = await import("@/lib/crm-auth.server");
    await requireStrictCrmUser(data.accessToken);
    const { assertSafeSegment, callFactyMcpTool, factyRequest, getFactyConfig, validateSafeHttpsUrl } =
      await import("@/lib/facty.server");

    // Vía MCP get_invoice devuelve URLs firmadas para PDF/XML
    const invRes = await callFactyMcpTool("get_invoice", { invoiceId: data.invoiceId });
    const obj = (invRes.parsed as Record<string, any>) ?? {};
    const candidate =
      data.format === "pdf"
        ? obj["pdfUrl"] ?? obj["pdf_url"] ?? obj["invoice"]?.["pdfUrl"]
        : obj["xmlUrl"] ?? obj["xml_url"] ?? obj["invoice"]?.["xmlUrl"];

    const safeFromMcp = validateSafeHttpsUrl(candidate);
    if (safeFromMcp) {
      return { url: safeFromMcp };
    }

    // Respaldo REST si FACTY_ORG_SLUG está configurado
    if (getFactyConfig().orgSlug) {
      const safeId = assertSafeSegment(data.invoiceId, "factura");
      const res = await factyRequest<Record<string, any>>(
        "GET",
        `/invoices/${safeId}/${data.format}`,
      );
      const safeUrl = validateSafeHttpsUrl(
        res?.["url"] ?? res?.["signedUrl"] ?? res?.["downloadUrl"],
      );
      if (safeUrl) return { url: safeUrl };
    }

    throw new Error(
      `No se encontró enlace HTTPS de ${data.format.toUpperCase()} para esta factura.`,
    );
  });

export const factyEmailInvoice = createServerFn({ method: "POST" })
  .validator((data: unknown) =>
    z
      .object({
        accessToken: tokenField,
        invoiceId: z.string().trim().min(1).max(120),
        email: z.string().trim().email().max(160).optional().or(z.literal("")),
      })
      .parse(data),
  )
  .handler(async ({ data }) => {
    const { requireStrictCrmUser } = await import("@/lib/crm-auth.server");
    await requireStrictCrmUser(data.accessToken);
    const { assertSafeSegment, callFactyMcpTool, factyRequest, listFactyMcpTools } = await import(
      "@/lib/facty.server"
    );

    const tools = await listFactyMcpTools();
    const emailTool = tools.find((t) => t.name === "email_invoice" || t.name === "send_invoice");
    if (emailTool) {
      const args: Record<string, unknown> = { invoiceId: data.invoiceId };
      if (data.email) args["email"] = data.email;
      const res = await callFactyMcpTool(emailTool.name, args);
      return { data: res.parsed ?? res.rawText };
    }

    const safeId = assertSafeSegment(data.invoiceId, "factura");
    const body = data.email ? { email: data.email } : {};
    const res = await factyRequest<unknown>("POST", `/invoices/${safeId}/email`, body);
    return { data: res };
  });

export const factyGetSatStatus = createServerFn({ method: "POST" })
  .validator((data: unknown) =>
    z
      .object({
        accessToken: tokenField,
        invoiceId: z.string().trim().min(1).max(120),
      })
      .parse(data),
  )
  .handler(async ({ data }) => {
    const { requireStrictCrmUser } = await import("@/lib/crm-auth.server");
    await requireStrictCrmUser(data.accessToken);
    const { callFactyMcpTool } = await import("@/lib/facty.server");
    const res = await callFactyMcpTool("get_invoice", { invoiceId: data.invoiceId });
    return { data: res.parsed ?? res.rawText };
  });

export const factyCancelInvoice = createServerFn({ method: "POST" })
  .validator((data: unknown) =>
    z
      .object({
        accessToken: tokenField,
        invoiceId: z.string().trim().min(1).max(120),
        motivo: z.enum(["01", "02", "03", "04"]),
        folioSustitucion: z.string().trim().max(80).optional(),
      })
      .refine((v) => v.motivo !== "01" || Boolean(v.folioSustitucion?.trim()), {
        message: "El motivo 01 requiere el UUID del CFDI sustituto.",
        path: ["folioSustitucion"],
      })
      .parse(data),
  )
  .handler(async ({ data }) => {
    const { requireStrictCrmUser } = await import("@/lib/crm-auth.server");
    await requireStrictCrmUser(data.accessToken);
    const { callFactyMcpTool } = await import("@/lib/facty.server");
    const payload: Record<string, unknown> = {
      invoiceId: data.invoiceId,
      motivo: data.motivo,
    };
    if (data.motivo === "01" && data.folioSustitucion?.trim()) {
      payload["folioSustitucion"] = data.folioSustitucion.trim().toUpperCase();
    }
    const res = await callFactyMcpTool("cancel_invoice", payload);
    return { data: res.parsed ?? res.rawText };
  });
