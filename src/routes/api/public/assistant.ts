import { createFileRoute } from "@tanstack/react-router";
import { z } from "zod";
import { processAssistantMessage } from "@/lib/assistant.server";
import { executeAssistantProcess } from "@/lib/assistant-exec.server";

const chatSchema = z.object({
  action: z.literal("chat").optional().default("chat"),
  message: z.string().trim().min(1).max(2000),
  history: z
    .array(
      z.object({
        role: z.enum(["user", "assistant"]),
        content: z.string().max(3000),
      }),
    )
    .optional()
    .default([]),
});

const executeSchema = z.object({
  action: z.literal("execute"),
  processId: z.enum([
    "renewal",
    "crm_customer",
    "demo_request",
    "route_share",
    "smart_route",
    "geofence",
    "unit_history",
    "wialon_report",
    "quick_quote",
  ]),
  fields: z.record(z.any()),
});

export const Route = createFileRoute("/api/public/assistant")({
  server: {
    handlers: {
      POST: async ({ request }) => {
        try {
          const body = (await request.json().catch(() => null)) as Record<string, unknown> | null;
          if (!body || typeof body !== "object") {
            return new Response(JSON.stringify({ ok: false, error: "Cuerpo JSON inválido." }), {
              status: 400,
              headers: { "content-type": "application/json" },
            });
          }

          if (body["action"] === "execute") {
            const parsed = executeSchema.safeParse(body);
            if (!parsed.success) {
              return new Response(
                JSON.stringify({
                  ok: false,
                  error: parsed.error.issues[0]?.message || "Parámetros de ejecución inválidos.",
                }),
                {
                  status: 400,
                  headers: { "content-type": "application/json" },
                },
              );
            }

            const result = await executeAssistantProcess(parsed.data.processId, parsed.data.fields);
            return new Response(JSON.stringify(result), {
              status: 200,
              headers: { "content-type": "application/json" },
            });
          }

          const parsedChat = chatSchema.safeParse(body);
          if (!parsedChat.success) {
            return new Response(
              JSON.stringify({
                ok: false,
                error: parsedChat.error.issues[0]?.message || "Mensaje inválido.",
              }),
              {
                status: 400,
                headers: { "content-type": "application/json" },
              },
            );
          }

          const response = await processAssistantMessage(
            parsedChat.data.message,
            parsedChat.data.history,
          );

          return new Response(
            JSON.stringify({
              reply:
                typeof response.reply === "string" && response.reply.trim()
                  ? response.reply.trim()
                  : "He procesado tu solicitud en el asistente.",
              process: response.process ?? null,
            }),
            {
              status: 200,
              headers: { "content-type": "application/json" },
            },
          );
        } catch (err: any) {
          return new Response(
            JSON.stringify({
              ok: false,
              error: err?.message || "No se pudo procesar la solicitud en el asistente.",
            }),
            {
              status: 500,
              headers: { "content-type": "application/json" },
            },
          );
        }
      },
    },
  },
});
