import { defineRpc } from "@getpaseo/plugin";
import { z } from "zod";
import { botIdSchema } from "./bots";
import { botConnectorsSchema, connectorKindSchema } from "./connectors";

export const resourceKind = z.enum(["skill", "mcp"]);
export const resourceTitle = z.string().trim().min(1).max(80);
const revision = z.number().int().nonnegative();
const item = z.object({ kind: resourceKind, name: z.string().min(1).max(64), revision: z.string(), description: z.string() });
export const resourceView = z.object({ id: z.uuid(), name: z.string(), label: resourceTitle, kind: resourceKind, revision, grants: z.array(botIdSchema), description: z.string() });
export const libraryRpc = defineRpc({ name: "botwise.library", input: z.discriminatedUnion("action", [
  z.object({ action: z.literal("list"), botId: botIdSchema.optional() }),
  item.omit({description:true}).extend({ action: z.literal("publish"), botId: botIdSchema, label: resourceTitle }),
  z.object({ action: z.literal("grant"), botId: botIdSchema, id: z.uuid(), enabled: z.boolean(), revision }),
  z.object({ action: z.literal("remove"), botId: botIdSchema, id: z.uuid(), revision }),
  z.object({ action: z.literal("native"), botId: botIdSchema, kind: connectorKindSchema, enabled: z.boolean(), updatedAt: z.string() }),
]), output: z.object({
  bots: z.array(z.object({ id: botIdSchema, name: z.string(), updatedAt: z.string(), connectors: botConnectorsSchema })),
  connections: z.array(z.object({ kind: connectorKindSchema, connected: z.boolean(), state: z.string() })),
  resources: z.array(resourceView), inventory: z.array(item), selected: botIdSchema.nullable(),
}) });
