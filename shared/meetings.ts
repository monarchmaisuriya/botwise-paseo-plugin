import { defineRpc } from "@getpaseo/plugin";
import { z } from "zod";

export function actionItems(text: string) {
  const lines = text.split(/\n+|(?<=[.!?])\s+/).map(line => line.trim());
  return [...new Set(lines.filter(line => /^(?:action(?: item)?|to[- ]?do|follow[- ]?up)\s*[:\-]|\b(?:i|we)(?:['’]ll| will| need to| should)\s+|\b(?:[A-Z][a-z]+) (?:will|to) (?:send|review|prepare|check|update|schedule|share|deliver)\b/i.test(line)))].slice(0,50).map(line => line.slice(0,500));
}
const title = z.string().trim().min(1).max(120);
const transcript = z.string().trim().min(1).max(120000);
const task = z.string().trim().min(1).max(500);
const identity = z.object({ id: z.uuid(), revision: z.number().int().nonnegative() });
export const note = identity.extend({ title, transcript, at: z.string(), actions: z.array(z.object({ text:task, done:z.boolean() })).max(50) });
export const notesRpc = defineRpc({ name:"botwise.meetings", input:z.discriminatedUnion("action",[
  z.object({ action:z.literal("list") }), z.object({ action:z.literal("save"), title, transcript, actions:z.array(task).max(50) }),
  identity.extend({action:z.literal("toggle"),index:z.number().int().nonnegative()}), identity.extend({action:z.literal("delete")}),
]), output:z.array(note) });
const upload = z.object({ id:z.uuid() });
export const audioRpc = defineRpc({ name:"botwise.audio", input:z.discriminatedUnion("action",[
  z.object({ action:z.literal("start"), consent:z.literal(true) }),
  upload.extend({ action:z.literal("chunk"), index:z.number().int().nonnegative(), data:z.string().min(4).max(262144) }),
  upload.extend({ action:z.literal("finish"), count:z.number().int().positive() }),
  upload.extend({ action:z.literal("status") }), upload.extend({action:z.literal("clear")}),
]), output:z.object({id:z.uuid(), state:z.enum(["upload","working","ready","failed","cleared"]),text:z.string().optional()}) });
