import { createServerFn } from "@tanstack/react-start";
import { z } from "zod";

const tokenField = z.string().min(20).max(4096).optional();

const lineItemSchema = z.object({
  name: z.string().trim().min(1, "Agrega una descripción").max(240),
  description: z.string().trim().max(500).optional(),
  quantity: z.number().finite().positive().max(100_000),
  unitPrice: z.number().finite().min(0).max(100_000_000),
  taxName: z.string().trim().max(120).optional(),
});

function buildOptionalArgs(entries: Record<string, unknown>): Record<string, unknown> {
  const out: Record<string, unknown> = {};
  for (const [k, v] of Object.entries(entries)) {
    if (v !== undefined && v !== null && v !== "") {
      out[k] = v;
    }
  }
  return out;
}

export const briskGetStatus = createServerFn({ method: "POST" })
  .validator((data: unknown) => z.object({ accessToken: tokenField }).parse(data))
  .handler(async ({ data }) => {
    const { requireStrictCrmUser } = await import("@/lib/crm-auth.server");
    await requireStrictCrmUser(data.accessToken);

    const { callBriskTool, getBriskMissingKeyMessage, isBriskConfigured } = await import(
      "@/lib/brisk-invoicing.server"
    );

    if (!isBriskConfigured()) {
      return {
        configured: false,
        connected: false,
        message: getBriskMissingKeyMessage(),
        settings: null as unknown,
        taxes: null as unknown,
      };
    }

    try {
      const [settingsRes, taxesRes] = await Promise.all([
        callBriskTool("get_settings", {}),
        callBriskTool("list_taxes", {}),
      ]);
      return {
        configured: true,
        connected: true,
        message: "Conectado a Brisk Invoicing MCP",
        settings: settingsRes.parsed ?? settingsRes.rawText,
        taxes: taxesRes.parsed ?? taxesRes.rawText,
      };
    } catch (err) {
      return {
        configured: true,
        connected: false,
        message:
          err instanceof Error ? err.message : "No se pudo conectar con Brisk Invoicing MCP.",
        settings: null as unknown,
        taxes: null as unknown,
      };
    }
  });

export const briskListInvoices = createServerFn({ method: "POST" })
  .validator((data: unknown) =>
    z
      .object({
        accessToken: tokenField,
        keyword: z.string().trim().max(120).optional(),
        customer_name: z.string().trim().max(200).optional(),
        date_start: z.string().trim().max(20).optional(),
        date_end: z.string().trim().max(20).optional(),
        page: z.number().int().min(1).max(1000).optional(),
      })
      .parse(data),
  )
  .handler(async ({ data }) => {
    const { requireStrictCrmUser } = await import("@/lib/crm-auth.server");
    await requireStrictCrmUser(data.accessToken);
    const { callBriskTool } = await import("@/lib/brisk-invoicing.server");
    const res = await callBriskTool(
      "list_invoices",
      buildOptionalArgs({
        keyword: data.keyword,
        customer_name: data.customer_name,
        date_start: data.date_start,
        date_end: data.date_end,
        page: data.page,
      }),
    );
    return { rawText: res.rawText, data: res.parsed };
  });

export const briskGetInvoice = createServerFn({ method: "POST" })
  .validator((data: unknown) =>
    z
      .object({
        accessToken: tokenField,
        invoice_number: z.string().trim().min(1).max(80),
      })
      .parse(data),
  )
  .handler(async ({ data }) => {
    const { requireStrictCrmUser } = await import("@/lib/crm-auth.server");
    await requireStrictCrmUser(data.accessToken);
    const { callBriskTool } = await import("@/lib/brisk-invoicing.server");
    const res = await callBriskTool("get_invoice", { invoice_number: data.invoice_number });
    return { rawText: res.rawText, data: res.parsed };
  });

export const briskListQuotes = createServerFn({ method: "POST" })
  .validator((data: unknown) =>
    z
      .object({
        accessToken: tokenField,
        keyword: z.string().trim().max(120).optional(),
        customer_name: z.string().trim().max(200).optional(),
        page: z.number().int().min(1).max(1000).optional(),
      })
      .parse(data),
  )
  .handler(async ({ data }) => {
    const { requireStrictCrmUser } = await import("@/lib/crm-auth.server");
    await requireStrictCrmUser(data.accessToken);
    const { callBriskTool } = await import("@/lib/brisk-invoicing.server");
    const res = await callBriskTool(
      "list_quotes",
      buildOptionalArgs({
        keyword: data.keyword,
        customer_name: data.customer_name,
        page: data.page,
      }),
    );
    return { rawText: res.rawText, data: res.parsed };
  });

export const briskListCustomers = createServerFn({ method: "POST" })
  .validator((data: unknown) =>
    z
      .object({
        accessToken: tokenField,
        keyword: z.string().trim().max(120).optional(),
        page: z.number().int().min(1).max(1000).optional(),
      })
      .parse(data),
  )
  .handler(async ({ data }) => {
    const { requireStrictCrmUser } = await import("@/lib/crm-auth.server");
    await requireStrictCrmUser(data.accessToken);
    const { callBriskTool } = await import("@/lib/brisk-invoicing.server");
    const res = await callBriskTool(
      "list_customers",
      buildOptionalArgs({ keyword: data.keyword, page: data.page }),
    );
    return { rawText: res.rawText, data: res.parsed };
  });

export const briskSaveCustomer = createServerFn({ method: "POST" })
  .validator((data: unknown) =>
    z
      .object({
        accessToken: tokenField,
        name: z.string().trim().min(2).max(200),
        email: z.string().trim().email().max(160).optional().or(z.literal("")),
        phone: z.string().trim().max(40).optional(),
        contact_person: z.string().trim().max(160).optional(),
        billing_address: z.string().trim().max(500).optional(),
        public_notes: z.string().trim().max(1000).optional(),
        private_notes: z.string().trim().max(1000).optional(),
      })
      .parse(data),
  )
  .handler(async ({ data }) => {
    const { requireStrictCrmUser } = await import("@/lib/crm-auth.server");
    await requireStrictCrmUser(data.accessToken);
    const { callBriskTool } = await import("@/lib/brisk-invoicing.server");
    const res = await callBriskTool(
      "save_customer",
      buildOptionalArgs({
        name: data.name,
        email: data.email || undefined,
        phone: data.phone,
        contact_person: data.contact_person,
        billing_address: data.billing_address,
        public_notes: data.public_notes,
        private_notes: data.private_notes,
      }),
    );
    return { rawText: res.rawText, data: res.parsed };
  });

export const briskCreateInvoice = createServerFn({ method: "POST" })
  .validator((data: unknown) =>
    z
      .object({
        accessToken: tokenField,
        customer_name: z.string().trim().min(2, "Indica el cliente").max(200),
        customer_email: z.string().trim().email().max(160).optional().or(z.literal("")),
        customer_phone: z.string().trim().max(40).optional(),
        billing_address: z.string().trim().max(500).optional(),
        save_customer_first: z.boolean().default(false),
        po_number: z.string().trim().max(80).optional(),
        date: z.string().trim().regex(/^\d{4}-\d{2}-\d{2}$/, "Usa formato AAAA-MM-DD").optional(),
        payment_terms_days: z.number().int().min(0).max(365).optional(),
        comment_public: z.string().trim().max(1500).optional(),
        comment_private: z.string().trim().max(1500).optional(),
        items: z.array(lineItemSchema).min(1, "Agrega al menos un concepto").max(100),
        mark_as_paid: z.boolean().default(false),
        paid_amount: z.number().finite().positive().max(100_000_000).optional(),
        payment_method: z.string().trim().max(80).optional(),
        solicitud_id: z.string().uuid().optional(),
        order_id: z.string().trim().max(80).optional(),
        customer_number: z.number().int().min(1).max(9_999_999).nullish(),
      })
      .parse(data),
  )
  .handler(async ({ data }) => {
    const { requireStrictCrmUser } = await import("@/lib/crm-auth.server");
    await requireStrictCrmUser(data.accessToken);
    const { callBriskTool, mapLineItemsForBriskTool } = await import(
      "@/lib/brisk-invoicing.server"
    );

    if (data.save_customer_first) {
      await callBriskTool(
        "save_customer",
        buildOptionalArgs({
          name: data.customer_name,
          email: data.customer_email || undefined,
          phone: data.customer_phone,
          billing_address: data.billing_address,
        }),
      );
    }

    const mappedItems = await mapLineItemsForBriskTool("create_invoice", data.items);
    const res = await callBriskTool(
      "create_invoice",
      buildOptionalArgs({
        customer_name: data.customer_name,
        items: mappedItems,
        po_number: data.po_number,
        date: data.date,
        payment_terms_days: data.payment_terms_days,
        billing_address: data.billing_address,
        comment_public: data.comment_public,
        comment_private: data.comment_private,
      }),
    );

    const parsed = (res.parsed as Record<string, any>) ?? {};
    const invoiceNumber = String(
      parsed["invoice_number"] ??
        parsed["number"] ??
        parsed["invoice"]?.["invoice_number"] ??
        parsed["invoice"]?.["number"] ??
        "",
    ).trim();
    const invoiceTotal = Number(
      parsed["total"] ??
        parsed["amount"] ??
        parsed["invoice"]?.["total"] ??
        data.paid_amount ??
        0,
    );

    let markedPaid = false;
    if (data.mark_as_paid && invoiceNumber && Number.isFinite(invoiceTotal) && invoiceTotal > 0) {
      try {
        await callBriskTool(
          "record_invoice_payment",
          buildOptionalArgs({
            invoice_number: invoiceNumber,
            amount: Math.round(invoiceTotal * 100) / 100,
            payment_method: data.payment_method || "Transferencia SPEI",
            reference: data.order_id ? `PED-${data.order_id}` : undefined,
          }),
        );
        markedPaid = true;
      } catch (payErr) {
        console.error("Factura creada en Brisk, pero falló al marcarla como pagada", payErr);
      }
    }

    if (data.solicitud_id) {
      try {
        const { supabaseAdmin } = await import("@/integrations/supabase/client.server");
        const { data: currentSol } = await supabaseAdmin
          .from("solicitudes")
          .select("order_id, customer_number, full_name, email, phone, items, notes, created_at")
          .eq("id", data.solicitud_id)
          .maybeSingle();

        if (currentSol) {
          const tag = `[Factura Brisk${markedPaid || data.mark_as_paid ? " pagada" : ""}${
            invoiceNumber ? `: ${invoiceNumber}` : ""
          }]`;
          const existingNotes = String(currentSol.notes ?? "").trim();
          const nextNotes = existingNotes.includes(tag)
            ? existingNotes
            : [existingNotes, tag].filter(Boolean).join(" · ");
          const nowIso = new Date().toISOString();

          await supabaseAdmin
            .from("solicitudes")
            .update({
              ...(data.mark_as_paid ? { status: "vendido" } : {}),
              wants_invoice: true,
              notes: nextNotes,
              updated_at: nowIso,
            })
            .eq("id", data.solicitud_id);

          if (data.mark_as_paid && Array.isArray(currentSol.items)) {
            const { syncRenewalsFromOrder } = await import("@/lib/renovaciones.server");
            await syncRenewalsFromOrder(supabaseAdmin, {
              orderId: String(currentSol.order_id ?? data.order_id ?? data.solicitud_id),
              customerNumber:
                data.customer_number ??
                (currentSol.customer_number !== null && currentSol.customer_number !== undefined
                  ? Number(currentSol.customer_number)
                  : null),
              customerName: currentSol.full_name ? String(currentSol.full_name) : data.customer_name,
              customerEmail: data.customer_email || (currentSol.email ? String(currentSol.email) : null),
              customerPhone: data.customer_phone || (currentSol.phone ? String(currentSol.phone) : null),
              saleDateIso: currentSol.created_at ? String(currentSol.created_at) : nowIso,
              items: currentSol.items as Array<Record<string, unknown>>,
              isPaid: true,
            });
          }
        }
      } catch (solErr) {
        console.error("No se pudo actualizar la solicitud tras crear factura Brisk", solErr);
      }
    }

    return { rawText: res.rawText, data: res.parsed, invoiceNumber, markedPaid };
  });

export const briskCreateQuote = createServerFn({ method: "POST" })
  .validator((data: unknown) =>
    z
      .object({
        accessToken: tokenField,
        customer_name: z.string().trim().min(2).max(200),
        customer_email: z.string().trim().email().max(160).optional().or(z.literal("")),
        customer_phone: z.string().trim().max(40).optional(),
        billing_address: z.string().trim().max(500).optional(),
        save_customer_first: z.boolean().default(false),
        date: z.string().trim().regex(/^\d{4}-\d{2}-\d{2}$/).optional(),
        comment_public: z.string().trim().max(1500).optional(),
        items: z.array(lineItemSchema).min(1).max(100),
      })
      .parse(data),
  )
  .handler(async ({ data }) => {
    const { requireStrictCrmUser } = await import("@/lib/crm-auth.server");
    await requireStrictCrmUser(data.accessToken);
    const { callBriskTool, mapLineItemsForBriskTool } = await import(
      "@/lib/brisk-invoicing.server"
    );

    if (data.save_customer_first) {
      await callBriskTool(
        "save_customer",
        buildOptionalArgs({
          name: data.customer_name,
          email: data.customer_email || undefined,
          phone: data.customer_phone,
          billing_address: data.billing_address,
        }),
      );
    }

    const mappedItems = await mapLineItemsForBriskTool("create_quote", data.items);
    const res = await callBriskTool(
      "create_quote",
      buildOptionalArgs({
        customer_name: data.customer_name,
        items: mappedItems,
        date: data.date,
        billing_address: data.billing_address,
        comment_public: data.comment_public,
      }),
    );

    return { rawText: res.rawText, data: res.parsed };
  });

export const briskConvertQuoteToInvoice = createServerFn({ method: "POST" })
  .validator((data: unknown) =>
    z
      .object({
        accessToken: tokenField,
        quote_number: z.string().trim().min(1).max(80),
      })
      .parse(data),
  )
  .handler(async ({ data }) => {
    const { requireStrictCrmUser } = await import("@/lib/crm-auth.server");
    await requireStrictCrmUser(data.accessToken);
    const { callBriskTool } = await import("@/lib/brisk-invoicing.server");
    const res = await callBriskTool("convert_quote_to_invoice", {
      quote_number: data.quote_number,
    });
    return { rawText: res.rawText, data: res.parsed };
  });

export const briskRecordPayment = createServerFn({ method: "POST" })
  .validator((data: unknown) =>
    z
      .object({
        accessToken: tokenField,
        invoice_number: z.string().trim().min(1).max(80),
        amount: z.number().finite().positive().max(100_000_000),
        payment_method: z.string().trim().max(80).optional(),
        reference: z.string().trim().max(120).optional(),
      })
      .parse(data),
  )
  .handler(async ({ data }) => {
    const { requireStrictCrmUser } = await import("@/lib/crm-auth.server");
    await requireStrictCrmUser(data.accessToken);
    const { callBriskTool } = await import("@/lib/brisk-invoicing.server");
    const res = await callBriskTool(
      "record_invoice_payment",
      buildOptionalArgs({
        invoice_number: data.invoice_number,
        amount: data.amount,
        payment_method: data.payment_method,
        reference: data.reference,
      }),
    );
    return { rawText: res.rawText, data: res.parsed };
  });

export const briskEmailInvoice = createServerFn({ method: "POST" })
  .validator((data: unknown) =>
    z
      .object({
        accessToken: tokenField,
        invoice_number: z.string().trim().min(1).max(80),
        email: z.string().trim().email().max(160).optional().or(z.literal("")),
        message: z.string().trim().max(1500).optional(),
      })
      .parse(data),
  )
  .handler(async ({ data }) => {
    const { requireStrictCrmUser } = await import("@/lib/crm-auth.server");
    await requireStrictCrmUser(data.accessToken);
    const { callBriskTool } = await import("@/lib/brisk-invoicing.server");
    const res = await callBriskTool(
      "email_invoice",
      buildOptionalArgs({
        invoice_number: data.invoice_number,
        email: data.email || undefined,
        message: data.message,
      }),
    );
    return { rawText: res.rawText, data: res.parsed };
  });
