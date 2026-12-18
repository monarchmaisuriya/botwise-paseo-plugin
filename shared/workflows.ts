import { defineRpc } from "@getpaseo/plugin";
import { z } from "zod";
import { botIdSchema, botInputSchema } from "./bots";
import { scheduleSchema, automationSchema } from "./items";

export const skillIdSchema = z.string().regex(/^[a-z0-9]+(?:-[a-z0-9]+)*$/).max(64);
export const skillSchema = z.object({ id: skillIdSchema, text: z.string().max(32_000), enabled: z.boolean(), revision: z.string(), canRestore: z.boolean() });
export type BotSkill = z.infer<typeof skillSchema>;
export const skillChangeSchema = z.discriminatedUnion("action", [
  z.object({ action: z.literal("save"), id: skillIdSchema, text: z.string().min(1).max(32_000).refine((text) => !text.includes("\0"), "Skill text must not contain NUL characters."), revision: z.string() }),
  z.object({ action: z.literal("toggle"), id: skillIdSchema, enabled: z.boolean(), revision: z.string() }),
  z.object({ action: z.literal("restore"), id: skillIdSchema, revision: z.string() }),
  z.object({ action: z.literal("delete"), id: skillIdSchema, revision: z.string() }),
]);
export type SkillChange = z.infer<typeof skillChangeSchema>;
export const skillsRpc = defineRpc({ name: "botwise.skills.list", input: z.object({ botId: botIdSchema }), output: z.object({ skills: z.array(skillSchema) }) });
export const skillChangeRpc = defineRpc({ name: "botwise.skills.change", input: z.object({ botId: botIdSchema, change: skillChangeSchema }), output: z.object({ skills: z.array(skillSchema) }) });
export const skillPreviewRpc = defineRpc({ name: "botwise.skills.preview", input: z.object({ source: z.string().min(1).max(2048) }), output: z.object({ text: z.string(), source: z.string() }) });

// The whole prompt must fit the owner's Slack approval message (3,900 characters) next to the request's details.
export const WORKSPACE_PROMPT_MAX = 2_500;
export const profileChangeSchema = z.object({ name: z.string().trim().min(1).max(60).optional(), purpose: z.string().max(500).optional(), soul: z.string().max(32_000).optional() });
export const proposalChangeSchema = z.discriminatedUnion("kind", [
  z.object({ kind: z.literal("profile"), change: profileChangeSchema, expected: z.string(), soulRevision: z.string() }),
  z.object({ kind: z.literal("create-bot"), input: botInputSchema }),
  z.object({ kind: z.literal("skill"), change: skillChangeSchema }),
  z.object({ kind: z.literal("automation"), id: z.string().min(1), action: z.enum(["pause", "resume", "run", "delete"]), expected: z.string() }),
  z.object({ kind: z.literal("workspace"), projectId: z.string().min(1), projectName: z.string(), isolation: z.enum(["worktree", "directory"]), branch: z.string().nullable(), base: z.string().nullable(), title: z.string().min(1).max(80), prompt: z.string().min(1).max(WORKSPACE_PROMPT_MAX), thread: z.string(), requestedBy: z.string() }),
  z.object({ kind: z.literal("automation-save"), id: z.string().nullable(), name: z.string().min(1).max(120), prompt: z.string().min(1).max(8_000), schedule: scheduleSchema, runIn: automationSchema.shape.runIn, runtime: automationSchema.shape.runtime, expected: z.string().nullable() }),
]);
export const proposalSchema = z.object({ id: z.string(), botId: botIdSchema, agentId: z.string(), title: z.string(), change: proposalChangeSchema, before: z.string().nullable().default(null), state: z.enum(["pending", "applying", "applied", "rejected", "uncertain"]), createdAt: z.string(), result: z.string().nullable() });
export type Proposal = z.infer<typeof proposalSchema>;
export const proposalsRpc = defineRpc({ name: "botwise.proposals.list", input: z.object({ botId: botIdSchema }), output: z.object({ proposals: z.array(proposalSchema) }) });
// Removes workspace requests from every bot's proposed changes, which Botwise 2.27.0 and older cannot read.
export const prepareDowngradeRpc = defineRpc({ name: "botwise.proposals.prepare-downgrade", input: z.object({}), output: z.object({ removed: z.number() }) });
export const proposalActionRpc = defineRpc({ name: "botwise.proposals.action", input: z.object({ botId: botIdSchema, id: z.string(), action: z.enum(["approve", "reject"]) }), output: z.object({ proposal: proposalSchema }) });

export const delegationSchema = z.object({ id: z.string(), sourceBotId: botIdSchema, targetBotId: botIdSchema, parentAgentId: z.string(), agentId: z.string().nullable(), title: z.string(), prompt: z.string().max(8_000), ancestry: z.array(botIdSchema).max(8), state: z.enum(["creating", "running", "completed", "failed", "uncertain"]), delivery: z.enum(["pending", "sending", "delivered", "uncertain"]), result: z.string().nullable(), createdAt: z.string() });
export type Delegation = z.infer<typeof delegationSchema>;
export const delegationsRpc = defineRpc({ name: "botwise.delegations.list", input: z.object({ botId: botIdSchema }), output: z.object({ tasks: z.array(delegationSchema) }) });
