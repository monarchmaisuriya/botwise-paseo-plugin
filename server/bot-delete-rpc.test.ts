import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, expect, it } from "vitest";
import { BotStore } from "./store";
import { registerRpcs } from "./rpc";
import { removeBotRpc } from "../shared/bots";

let root: string;
afterEach(async () => { if (root) await rm(root, { recursive: true, force: true }); });

it("runs cleanup through the actual remove RPC and returns its compatible result", async () => {
  root = await mkdtemp(join(tmpdir(), "botwise-rpc-delete-"));
  const bots = new BotStore(root);
  const bot = await bots.save({ name: "Delete", purpose: "Synthetic", provider: "claude", model: "test", modeId: null, enabled: true });
  let remove!: (input: { botId: string }, context: unknown) => Promise<unknown>;
  registerRpcs({ handle: (contract: unknown, handler: typeof remove) => { if (contract === removeBotRpc) remove = handler; } } as never, { getStore: async () => bots, getStores: async () => ({ bots }), connect: () => {} } as never);
  let archived = false;
  const paseo = { agents: { list: async () => ({ entries: [{ agent: { id: "chat", metadata: { botwise: { botId: bot.id } }, labels: {}, workspaceId: "workspace", archivedAt: archived ? "archived" : null } }], pageInfo: { hasMore: false } }), ref: () => ({ archive: async () => { archived = true; } }) }, workspaces: { list: async () => ({ entries: [], pageInfo: { hasMore: false } }) } };
  const result = removeBotRpc.output.parse(await remove({ botId: bot.id }, { paseo }));
  expect(result).toMatchObject({ archived: 1, leftOpen: 0, warning: null });
  expect(result.trashedTo).toContain("trash");
  expect(archived).toBe(true);
  expect(await bots.list()).toEqual([]);
});
