import { join } from "node:path";
import { z } from "zod";
import { botIdSchema } from "../shared/bots";
import { resourceTitle } from "../shared/library";
import { skillIdSchema } from "../shared/workflows";
import { mcpConfigSchema } from "./mcp-config";
import { type BotStore, readJson } from "./store";

const base = z.object({ id: z.uuid(), label: resourceTitle, grants: z.array(botIdSchema).max(200), revision: z.number().int().nonnegative() });
export const resources = z.array(z.discriminatedUnion("kind", [
  base.extend({ kind: z.literal("skill"), name: skillIdSchema, text: z.string().min(1).max(32000) }),
  base.extend({ kind: z.literal("mcp"), name: z.string().regex(/^[a-z0-9][a-z0-9_-]{0,63}$/i).refine(name => !["paseo","botwise"].includes(name.toLowerCase())), config: mcpConfigSchema }),
])).max(100);
export type Resource = z.infer<typeof resources>[number];
export const libraryPath = (bots: BotStore) => join(bots.root, "shared-resources.json");
export async function sharedResources(bots: BotStore) {
  try { return await readJson(libraryPath(bots), resources, []); }
  catch { throw new Error("Cannot read the shared library. Check its permissions and format on the host."); }
}

// The server reserves these exact chat IDs before opening a provider. Bot metadata alone is not authorization.
const chatIds = z.array(z.uuid()).max(1000);
const chatFile = (bots:BotStore,botId:string) => join(bots.dir(botId),"library-chats.json");
export async function reserveLibraryChat(bots:BotStore,botId:string,agentId:string) {
  await bots.serialize(async () => {
    const path = chatFile(bots,botId);
    const ids = await readJson(path,chatIds,[]);
    if (ids.length >= 1000) throw new Error("The bot has reached its limit of 1,000 library chats.");
    await bots.writeAtomic(path,JSON.stringify(chatIds.parse([...ids,agentId])),0o600);
  });
}
export async function libraryChat(bots:BotStore,botId:string,agentId:string | undefined,metadata:unknown) {
  if (!agentId || !metadata || typeof metadata !== "object") return false;
  const bound = Reflect.get(metadata,"botwise");
  if (!bound || typeof bound !== "object" || bound.botId !== botId || "home" in bound || "automation" in bound || "delegationId" in bound || "deliver" in bound) return false;
  return (await readJson(chatFile(bots,botId),chatIds,[])).includes(agentId) && (await bots.get(botId)).enabled;
}
