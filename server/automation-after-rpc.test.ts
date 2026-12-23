import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { expect, it } from "vitest";
import { automationSaveRpc } from "../shared/bots";
import { BotStore } from "./store";
import { ItemStore } from "./items";
import { AutomationStore } from "./automations";
import { automationView, registerHomeRpcs } from "./rpc-home";

it("saves owner dependencies through the registered RPC and returns named dependency placement", async () => {
  const root = await mkdtemp(join(tmpdir(), "botwise-after-rpc-"));
  try {
    const bots = new BotStore(root), automations = new AutomationStore(bots);
    const bot = await bots.save({ name: "Fixture", purpose: "Check", provider: "claude", model: "test", modeId: null, enabled: true });
    const input = { name: "Tech", prompt: "Read", schedule: { kind: "weekly" as const, time: "09:00", day: 1, cron: "", timezone: "Asia/Kolkata" }, runIn: "workspace" as const, active: true };
    const tech = await automations.create(bot.id, input);
    const handlers = new Map<string, Function>();
    registerHomeRpcs({ handle: (contract: { name: string }, handler: Function) => handlers.set(contract.name, handler) } as never, { getStores: async () => ({ bots, automations, items: new ItemStore(bots) }), connect: () => {} } as never);
    const result = await handlers.get(automationSaveRpc.name)!({ botId: bot.id, ...input, name: "Solutions", after: [tech.id] }, { paseo: {} });
    expect(result.automation).toMatchObject({ after: [tech.id], when: "After Tech", next: null });
    expect(automationView((await automations.list(bot.id))[1], new Date(), await automations.list(bot.id)).when).toBe("After Tech");
  } finally { await rm(root, { recursive: true, force: true }); }
});
