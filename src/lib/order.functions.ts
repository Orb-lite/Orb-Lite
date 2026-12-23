import { createServerFn } from "@tanstack/react-start";
import { z } from "zod";
import { ADD_ONS, IVA_RATE, SHIPPING_OPTIONS, findVariant } from "@/data/catalog";
import { sendTemplateEmail } from "@/lib/email-templates/send-email";

const renewalSchema = z.object({
  fullName: z.string().min(1),
  unitName: z.string().max(100).optional().nullable(),
  imei: z.string().max(20).optional().nullable(),
  iccid: z.string().max(25).optional().nullable(),
  simPhone: z.string().max(25).optional().nullable(),
});

const shippingInfoSchema = z.object({
  fullName: z.string().min(1),
  phone: z.string().min(1),
  email: z.string().email().nullish(),
  city: z.string().min(1),
  state: z.string().min(1),
  zip: z.string().min(1),
});

const pickupInfoSchema = z.object({
  fullName: z.string().min(1),
  phone: z.string().min(1),
  email: z.string().email().nullish(),
});

const billingInfoSchema = z.object({
  legalName: z.string().min(1),
  rfc: z.string().min(1),
  taxRegime: z.string().min(1),
  cfdiUse: z.string().min(1),
  fiscalZip: z.string().min(1),
  email: z.string().email(),
  phone: z.string().min(1),
  fiscalAddress: z.string().optional().nullable(),
  constanciaFileName: z.string().max(200).nullish(),
  constanciaUrl: z.string().url().nullish(),
});

const orderSchema = z.object({
  orderId: z.string().min(1).max(64),
  customerNumber: z.number().int().min(500).max(9_999_999).nullish(),
  items: z
    .array(
      z.object({
        id: z.string(),
        variant_id: z.string(),
        quantity: z.number().int().min(1).max(100),
        add_ons: z.array(z.string()).optional(),
        renewal: renewalSchema.nullish(),
      }),
    )
    .min(1)
    .max(50),
  shippingId: z.enum(["local", "national"]),
  shippingInfo: shippingInfoSchema.nullish(),
  pickupInfo: pickupInfoSchema.nullish(),
  wantsInvoice: z.boolean(),
  billingInfo: billingInfoSchema.nullish(),
});

export const notifyNewOrder = createServerFn({ method: "POST" })
  .validator((data) => orderSchema.parse(data))
  .handler(async ({ data }) => {
    const shipping = SHIPPING_OPTIONS.find((s) => s.id === data.shippingId) ?? SHIPPING_OPTIONS[0]!;

    let productsTotal = 0;
    const lines = data.items.flatMap((item) => {
      const found = findVariant(item.variant_id);
      if (!found) return [];
      const addOns = (item.add_ons ?? [])
        .map((id) => ADD_ONS.find((a) => a.id === id))
        .filter((a): a is NonNullable<typeof a> => Boolean(a))
        .map((a) => ({ name: a.name, price: a.price }));
      const productAmount = found.variant.price * item.quantity;
      const addOnAmount = addOns.reduce((sum, a) => sum + a.price, 0) * item.quantity;
      productsTotal += productAmount + addOnAmount;
      return [
        {
          variant_id: item.variant_id,
          variantName: found.variant.name,
          title: found.product.title,
          quantity: item.quantity,
          unitPrice: found.variant.price,
          lineTotal: productAmount + addOnAmount,
          addOns,
          isRenewal: found.product.category === "RENOVATION",
          renewal: item.renewal ?? null,
        },
      ];
    });

    if (lines.length === 0) {
      throw new Error("El pedido no contiene productos válidos");
    }

    const total = productsTotal + shipping.price;
    const subtotalWithoutIva = total / (1 + IVA_RATE);
    const isNational = data.shippingId === "national";
    const contact = isNational ? data.shippingInfo : data.pickupInfo;
    const resolvedName = contact?.fullName ?? data.billingInfo?.legalName ?? null;
    const resolvedPhone = contact?.phone ?? data.billingInfo?.phone ?? null;
    const resolvedEmail = contact?.email ?? data.billingInfo?.email ?? null;
    let resolvedCustomerNumber: number | null = data.customerNumber ?? null;

    // Vincular/sincronizar datos fiscales y de contacto de la venta del carrito con el perfil CRM (public.customers)
    try {
      const { supabaseAdmin } = await import("@/integrations/supabase/client.server");
      const contactPayload = contact
        ? {
            fullName: contact.fullName,
            phone: contact.phone,
            ...(contact.email ? { email: contact.email } : {}),
            ...(isNational && data.shippingInfo
              ? {
                  city: data.shippingInfo.city,
                  state: data.shippingInfo.state,
                  zip: data.shippingInfo.zip,
                }
              : {}),
          }
        : null;

      interface ExistingCustomerRow {
        id: string;
        customer_number: number;
        billing: Record<string, unknown> | null;
        contact: Record<string, unknown> | null;
      }
      let existingCustomer: ExistingCustomerRow | null = null;

      if (resolvedCustomerNumber) {
        const { data: byNum } = await supabaseAdmin
          .from("customers")
          .select("id, customer_number, billing, contact")
          .eq("customer_number", resolvedCustomerNumber)
          .maybeSingle();
        if (byNum) existingCustomer = byNum as unknown as ExistingCustomerRow;
      }

      if (!existingCustomer && resolvedEmail) {
        const { data: byEmail } = await supabaseAdmin
          .from("customers")
          .select("id, customer_number, billing, contact")
          .ilike("email", resolvedEmail)
          .limit(1)
          .maybeSingle();
        if (byEmail) existingCustomer = byEmail as unknown as ExistingCustomerRow;
      }

      if (existingCustomer) {
        const matched: ExistingCustomerRow = existingCustomer;
        resolvedCustomerNumber = matched.customer_number;
        const mergedBilling =
          data.wantsInvoice && data.billingInfo
            ? {
                ...(matched.billing && typeof matched.billing === "object" ? matched.billing : {}),
                ...data.billingInfo,
              }
            : matched.billing;

        await supabaseAdmin
          .from("customers")
          .update({
            ...(resolvedName ? { full_name: resolvedName } : {}),
            ...(resolvedPhone ? { phone: resolvedPhone } : {}),
            ...(resolvedEmail ? { email: resolvedEmail } : {}),
            ...(contactPayload
              ? {
                  contact: {
                    ...(matched.contact && typeof matched.contact === "object"
                      ? matched.contact
                      : {}),
                    ...contactPayload,
                  },
                }
              : {}),
            ...(mergedBilling ? { billing: mergedBilling } : {}),
            last_order_id: data.orderId,
            updated_at: new Date().toISOString(),
          })
          .eq("id", matched.id);
      } else if (data.wantsInvoice && data.billingInfo && resolvedName && resolvedPhone) {
        // Si compró desde el carrito pidiendo factura y aún no existe perfil en CRM, crearlo sin duplicar conteos
        for (let attempt = 0; attempt < 5; attempt++) {
          const candidateNum =
            resolvedCustomerNumber ?? 500 + Math.floor(Math.random() * 99_500);
          const { data: insertedCust, error: insErr } = await supabaseAdmin
            .from("customers")
            .insert({
              customer_number: candidateNum,
              full_name: resolvedName,
              phone: resolvedPhone,
              email: resolvedEmail,
              contact: contactPayload ?? {},
              billing: data.billingInfo,
              last_order_id: data.orderId,
              orders_count: 1,
              total_spent: total,
            })
            .select("customer_number")
            .maybeSingle();
          if (!insErr && insertedCust) {
            resolvedCustomerNumber = Number(insertedCust.customer_number);
            break;
          }
          if (insErr && (insErr as { code?: string }).code !== "23505") break;
        }
      }
    } catch (syncErr) {
      console.error("No se pudo sincronizar datos fiscales del carrito al CRM", syncErr);
    }

    // Bitácora en base de datos: cada solicitud nace como "pendiente" y el
    // equipo de ventas la marca como "vendido" o "no_vendido" desde la BD.
    try {
      const { supabaseAdmin } = await import("@/integrations/supabase/client.server");
      const { error } = await supabaseAdmin.from("solicitudes").insert({
        order_id: data.orderId,
        customer_number: resolvedCustomerNumber,
        full_name: resolvedName,
        phone: resolvedPhone,
        email: resolvedEmail,
        items: lines,
        shipping_label: shipping.label,
        wants_invoice: data.wantsInvoice,
        billing: data.wantsInvoice ? (data.billingInfo ?? null) : null,
        total,
        status: "pendiente",
      });
      if (error) console.error("No se pudo registrar la solicitud en BD", error);
    } catch (error) {
      console.error("No se pudo registrar la solicitud en BD", error);
    }

    // Historial del cliente para la bitácora del correo.
    let ordersCount: number | null = null;
    let totalSpent: number | null = null;
    if (resolvedCustomerNumber) {
      try {
        const { supabaseAdmin } = await import("@/integrations/supabase/client.server");
        const { data: customer } = await supabaseAdmin
          .from("customers")
          .select("orders_count, total_spent")
          .eq("customer_number", resolvedCustomerNumber)
          .maybeSingle();
        if (customer) {
          ordersCount = customer.orders_count;
          totalSpent = Number(customer.total_spent);
        }
      } catch (error) {
        console.error("No se pudo consultar el historial del cliente", error);
      }
    }
    const isFirstPurchase = ordersCount !== null ? ordersCount <= 1 : null;

    await sendTemplateEmail("nuevo-pedido", "ventas@orb-lite.com", {
      idempotencyKey: `nuevo-pedido-${data.orderId}`,
      templateData: {
        orderId: data.orderId,
        customerNumber: data.customerNumber ?? null,
        ordersCount,
        totalSpent,
        isFirstPurchase,
        lines,
        shippingLabel: shipping.label,
        shippingPrice: shipping.price,
        productsTotal,
        subtotalWithoutIva,
        iva: total - subtotalWithoutIva,
        total,
        totalItems: data.items.reduce((sum, i) => sum + i.quantity, 0),
        isNational,
        shippingInfo: isNational ? (data.shippingInfo ?? null) : null,
        pickupInfo: !isNational ? (data.pickupInfo ?? null) : null,
        wantsInvoice: data.wantsInvoice,
        billingInfo: data.wantsInvoice ? (data.billingInfo ?? null) : null,
      },
    });

    // Confirmación para el cliente al correo que capturó en sus datos de entrega.
    const customerEmail = resolvedEmail;
    if (customerEmail) {
      try {
        await sendTemplateEmail("confirmacion-pedido", customerEmail, {
          idempotencyKey: `confirmacion-pedido-${data.orderId}`,
          templateData: {
            orderId: data.orderId,
            customerName: resolvedName,
            customerNumber: resolvedCustomerNumber,
            ordersCount,
            lines,
            shippingLabel: shipping.label,
            shippingPrice: shipping.price,
            productsTotal,
            subtotalWithoutIva,
            iva: total - subtotalWithoutIva,
            total,
            isNational,
            wantsInvoice: data.wantsInvoice,
          },
        });
      } catch (error) {
        console.error("No se pudo enviar la confirmación al cliente", error);
      }
    }

    // Comprobante de venta (formato de factura) al cliente y a ventas.
    const comprobanteData = {
      orderId: data.orderId,
      issuedAt: new Date().toLocaleString("es-MX", { timeZone: "America/Mexico_City" }),
      channel: "Tienda en línea",
      customerName: resolvedName,
      customerNumber: resolvedCustomerNumber,
      customerEmail: customerEmail,
      customerPhone: resolvedPhone,
      lines,
      shippingLabel: shipping.label,
      shippingPrice: shipping.price,
      productsTotal,
      subtotalWithoutIva,
      iva: total - subtotalWithoutIva,
      total,
      wantsInvoice: data.wantsInvoice,
      billingInfo: data.wantsInvoice ? (data.billingInfo ?? null) : null,
    };

    const comprobanteTargets = [
      { to: "ventas@orb-lite.com", key: `comprobante-${data.orderId}-ventas` },
      ...(customerEmail ? [{ to: customerEmail, key: `comprobante-${data.orderId}-cliente` }] : []),
    ];
    for (const target of comprobanteTargets) {
      try {
        await sendTemplateEmail("comprobante-venta", target.to, {
          idempotencyKey: target.key,
          templateData: comprobanteData,
        });
      } catch (error) {
        console.error("No se pudo enviar el comprobante de venta", error);
      }
    }

    // Genera los cron orders de renovación desde la venta en tienda (pendientes de confirmar pago).
    try {
      const { supabaseAdmin } = await import("@/integrations/supabase/client.server");
      const { syncRenewalsFromOrder } = await import("@/lib/renovaciones.server");
      await syncRenewalsFromOrder(supabaseAdmin, {
        orderId: data.orderId,
        customerNumber: data.customerNumber ?? null,
        customerName: contact?.fullName ?? data.billingInfo?.legalName ?? null,
        customerEmail: customerEmail,
        customerPhone: contact?.phone ?? data.billingInfo?.phone ?? null,
        saleDateIso: new Date().toISOString(),
        items: data.items.map((item) => {
          const found = findVariant(item.variant_id);
          return {
            variantId: item.variant_id,
            variantName: found?.variant.name ?? item.variant_id,
            unitPrice: found?.variant.price ?? 0,
            quantity: item.quantity,
            renewal: item.renewal ?? null,
          };
        }),
        isPaid: false,
      });
    } catch (error) {
      console.error("No se pudieron programar los cron orders de renovación", error);
    }

    return { ok: true as const };
  });
