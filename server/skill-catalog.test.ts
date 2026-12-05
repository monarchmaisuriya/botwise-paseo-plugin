import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, expect, it } from "vitest";
import { BotStore } from "./store";
import { SkillStore } from "./skills";
import { workflowTools } from "./workflow-tools";
import { AutomationStore } from "./automations";
import { ItemStore } from "./items";
import { skillDescription } from "../shared/skill-catalog";

let root: string;
let bots: BotStore;
let botId: string;
beforeEach(async () => {
  root = await mkdtemp(join(tmpdir(), "botwise-catalog-"));
  bots = new BotStore(root);
  botId = (await bots.save({ name: "Scout", purpose: "Review", provider: "claude", model: "test", modeId: null, enabled: true })).id;
});
afterEach(async () => { await rm(root, { recursive: true, force: true }); });

it("falls back to body prose for a multiline scalar rather than publishing a partial description", () => {
  expect(skillDescription("---\ndescription: First half\n  second half\n---\n# Review\nReview the complete change.")).toBe("Review the complete change.");
});

it("derives safe scalar descriptions and ignores malformed or complex frontmatter", () => {
  expect(skillDescription("---\r\ndescription: 'Review ''quoted'' changes'\r\n---\r\nBody")).toBe("Review 'quoted' changes");
  expect(skillDescription('---\ndescription: "Review\\nchanges"\n---\nBody')).toBe("Review changes");
  expect(skillDescription("---\ndescription: Review changes # note\n---\nBody")).toBe("Review changes");
  expect(skillDescription("---\ndescription: [complex, value]\n---\n# Heading\nFallback prose")).toBe("Fallback prose");
  expect(skillDescription("---\ndescription: |\n  hidden instructions\n---\n# Heading\nFallback prose")).toBe("Fallback prose");
  expect(skillDescription("---\ndescription: One\ndescription: Two\n---\nFallback prose")).toBe("Fallback prose");
  expect(skillDescription("---\ndescription: 'unterminated\n---\nFallback prose")).toBe("Fallback prose");
  expect(skillDescription("---\ndescription: Unclosed header")).toBe("Read this Skill for its purpose.");
  expect(skillDescription("# Heading\n\n```sh\nnot prose\n```\n<!-- hidden -->\n- a list\nFirst prose line\nSecond prose line")).toBe("First prose line");
  expect(skillDescription("# Heading only\n- list")).toBe("Read this Skill for its purpose.");
  expect(skillDescription("---\ndescription: " + "x".repeat(300) + "\n---\nBody")).toHaveLength(240);
  expect(skillDescription("")).toBe("Read this Skill for its purpose.");
});

it("derives restored descriptions without changing content or granting external management authority", async () => {
  const skills = new SkillStore(bots);
  const [first] = await skills.change(botId, { action: "save", id: "review", text: "# Review\nOriginal purpose", revision: "" });
  const [second] = await skills.change(botId, { action: "save", id: "review", text: "# Review\nEdited purpose", revision: first.revision });
  const [restored] = await skills.change(botId, { action: "restore", id: "review", revision: second.revision });
  expect(skillDescription(restored.text)).toBe("Original purpose");
  expect(await skills.restoreText(botId, "review")).toBe("# Review\nEdited purpose");
  const tools = workflowTools({ bots, automations: new AutomationStore(bots), items: new ItemStore(bots) });
  const inventory = tools.find((tool) => tool.name === "bot_skill_inventory")!;
  await expect(inventory.execute({} as never, { agent: { metadata: { botwise: { botId, source: "env" } } } } as never)).rejects.toThrow("owner-started");
});

it("lists bounded descriptions without full text and excludes disabled content", async () => {
  const skills = new SkillStore(bots);
  const [enabled] = await skills.change(botId, { action: "save", id: "review", text: "---\ndescription: Review changes safely\n---\n# Review\nFull workflow canary", revision: "" });
  const saved = await skills.change(botId, { action: "save", id: "disabled", text: "Disabled content canary", revision: "" });
  const disabled = saved.find((skill) => skill.id === "disabled")!;
  await skills.change(botId, { action: "toggle", id: disabled.id, revision: disabled.revision, enabled: false });
  const tools = workflowTools({ bots, automations: new AutomationStore(bots), items: new ItemStore(bots) });
  const context = { agent: { id: "owner", metadata: { botwise: { botId, source: "app" } } } } as never;
  const read = tools.find((tool) => tool.name === "bot_read_skill")!;
  expect(await read.execute({} as never, context)).toEqual({ text: JSON.stringify([{ id: "review", revision: enabled.revision, description: "Review changes safely" }]) });
  const inventory = tools.find((tool) => tool.name === "bot_skill_inventory")!;
  expect(await inventory.execute({} as never, context)).toEqual({ text: JSON.stringify([{ id: "disabled", enabled: false, revision: (await skills.list(botId))[0].revision }, { id: "review", enabled: true, revision: enabled.revision }]) });
  await expect(read.execute({ id: "disabled" } as never, context)).rejects.toThrow("missing or disabled");
});
