import { defineRpc } from "@getpaseo/plugin";
import { z } from "zod";
import { botIdSchema } from "./bots";

export const roster = z.object({
  name: z.string().trim().min(1).max(60), instructions: z.string().trim().max(1500),
  lead: botIdSchema, members: z.array(botIdSchema).min(1).max(4),
}).refine(row => new Set([row.lead, ...row.members]).size === row.members.length + 1, "Choose a lead and distinct specialists.");
export const teamSchema = roster.safeExtend({ id: z.uuid() });
export type Team = z.infer<typeof teamSchema>;
export const teamsRpc = defineRpc({ name: "botwise.teams", input: z.discriminatedUnion("action", [
  z.object({ action: z.literal("list") }),
  z.object({ action: z.literal("save"), roster }),
  z.object({ action: z.literal("ask"), id: z.uuid(), previous: z.uuid().nullable(), question: z.string().trim().min(1).max(2000) }),
]), output: z.object({
  bots: z.array(z.object({ id: botIdSchema, name: z.string(), cwd: z.string() })), teams: z.array(teamSchema),
  discussions: z.array(z.object({ id: z.uuid(), team: z.uuid(), question: z.string(), state: z.string(), replies: z.array(z.object({ name: z.string(), result: z.string().nullable(), state: z.string() })) })),
}) });
