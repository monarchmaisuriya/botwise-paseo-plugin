import { defineAttachmentSource, defineRpc, PluginAttachmentSearchPayloadSchema } from "@getpaseo/plugin";
import { z } from "zod";

export const learnRpc = defineRpc({ name: "botwise.learn", input: z.object({ agentId: z.string().min(1).max(200), focus: z.string().trim().max(500) }), output: z.object({ sent: z.literal(true) }) });
export const specialistsRpc = defineRpc({ name: "botwise.specialists", input: z.object({ query: z.string().max(500) }), output: PluginAttachmentSearchPayloadSchema });
export const specialistSource = defineAttachmentSource({ id: "specialist", title: "Botwise specialist", icon: "Bot", pickerTitle: "Attach a specialist to a bot chat", searchPlaceholder: "Search enabled bots", search: specialistsRpc });
