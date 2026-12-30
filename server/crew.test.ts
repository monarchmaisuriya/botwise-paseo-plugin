import { expect, it, vi } from "vitest";
import { learnFromChat, specialistItems } from "./crew";
import { PluginAttachmentSearchPayloadSchema } from "@getpaseo/plugin";

const owner = { account: { id: "owner", service: false }, origin: { sessionId: "local", transport: "direct" } };
const bot = { id: "review-abcdef", name: "Review", enabled: true };
it("attaches only enabled targets without copying private instructions", () => {
  const data = specialistItems([{ ...bot, purpose: "private" }, { ...bot, enabled: false }], "VIEW");
  expect(PluginAttachmentSearchPayloadSchema.parse(data).items).toHaveLength(1);
  expect(data.items[0].text).toContain(bot.id);
  expect(JSON.stringify(data)).not.toContain("private");
});
it("requests a reviewed Skill only in the owner's idle bot conversation", async () => {
  const send = vi.fn();
  const agent = { id: "chat", metadata: { botwise: { botId: bot.id, source: "app" } }, status: "idle", pendingPermissions: [] };
  const host = { agents: { ref: () => ({ refresh: async () => ({ agent }), send }) } } as never;
  const bots = { get: async () => bot } as never;
  const learn = (caller: unknown) => learnFromChat(bots,host,caller,"chat","review process");
  await expect(learn({ ...owner, account: { id: "guest", service: false } })).rejects.toThrow(/owner/);
  await learn(owner);
  expect(send.mock.calls[0][0]).toContain("bot_propose_skill");
  expect(send.mock.calls[0][0]).toContain("review process");
  agent.metadata.botwise.source = "env";
  await expect(learn(owner)).rejects.toThrow(/owner/);
  expect(send).toHaveBeenCalledOnce();
});
it("rejects delegated and automated parents before dispatching a specialist", async () => {
  const { DelegationStore } = await import("./delegations");
  const tasks = new DelegationStore({} as never);
  const start = (fields: object) => tasks.start({} as never,{id:"agent",metadata:{botwise:{botId:bot.id,source:"app",...fields}}} as never,{target:"other",title:"Review",task:"Review"});
  await expect(start({delegationId:"child"})).rejects.toThrow(/owner/);
  await expect(start({automation:"job"})).rejects.toThrow(/owner/);
  await expect(start({home:true})).rejects.toThrow(/owner/);
});
