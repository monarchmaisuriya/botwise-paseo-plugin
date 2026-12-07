import { expect, it } from "vitest";
import { botSchema, homeSchema } from "../shared/bots";
import { proposalSchema } from "../shared/workflows";
import { inboxBotRows } from "./operations-inbox-model";

const bot = botSchema.parse({ id: "synthetic-abcdef", name: "Synthetic", purpose: "Test", provider: "claude", model: "synthetic", modeId: null, cwd: "/synthetic", enabled: true, createdAt: "now", updatedAt: "now" });
const home = homeSchema.parse({ bot, items: [], stale: [], conversations: [], conversationsError: null, automations: [], suggestions: [], upNext: { lookAround: { supported: false, next: null, last: null, running: false }, tidyUp: { supported: true, next: null, last: null } } });

it("keeps uncertain changes actionable and excludes terminal proposals", () => {
  const uncertain = proposalSchema.parse({ id: "uncertain", botId: bot.id, agentId: "synthetic", title: "Inspect", change: { kind: "profile", change: { name: "New name" }, expected: "old", soulRevision: "old" }, state: "uncertain", createdAt: "now", result: "Inspect target" });
  const applied = { ...uncertain, id: "applied", state: "applied" as const };
  expect(inboxBotRows([{ home, proposals: { proposals: [uncertain, applied] } }]).changes.map((row) => row.proposal.id)).toEqual(["uncertain"]);
});

it("retains initial handoff uncertainty even without item questions", () => {
  const result = inboxBotRows([{ home: { ...home, bot: { ...bot, homeCreation: { agentId: "00000000-0000-4000-8000-000000000001", state: "unknown", at: "now" } } }, proposals: { proposals: [] } }]);
  expect(result.uncertain.map((row) => row.home.bot.id)).toEqual(["synthetic-abcdef"]);
  expect(result.questions).toEqual([]);
});
