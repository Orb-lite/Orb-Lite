import { createServerFn } from "@tanstack/react-start";
import { z } from "zod";
import { processAssistantMessage } from "./assistant.server";
import { executeAssistantProcess } from "./assistant-exec.server";

export const assistantChat = createServerFn({ method: "POST" })
  .validator((input: unknown) =>
    z
      .object({
        message: z.string().trim().min(1).max(2000),
        history: z
          .array(
            z.object({
              role: z.enum(["user", "assistant"]),
              content: z.string().max(3000),
            }),
          )
          .default([]),
      })
      .parse(input),
  )
  .handler(async ({ data }) => {
    return await processAssistantMessage(data.message, data.history);
  });

export const assistantExecuteProcess = createServerFn({ method: "POST" })
  .validator((input: unknown) =>
    z
      .object({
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
      })
      .parse(input),
  )
  .handler(async ({ data }) => {
    return await executeAssistantProcess(data.processId, data.fields);
  });
