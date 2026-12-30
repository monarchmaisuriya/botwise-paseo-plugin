import { z } from "zod";
const record = z.record(z.string().max(200), z.string().max(8_000));
export const mcpConfigSchema = z.discriminatedUnion("type", [
  z.object({ type: z.literal("stdio"), command: z.string().min(1).max(1_000), args: z.array(z.string().max(2_000)).max(100).optional(), env: record.optional() }),
  z.object({ type: z.literal("http"), url: z.string().url().regex(/^https?:\/\//, "Use an http or https URL"), headers: record.optional() }),
  z.object({ type: z.literal("sse"), url: z.string().url().regex(/^https?:\/\//, "Use an http or https URL"), headers: record.optional() }),
]);
export type McpConfig = z.infer<typeof mcpConfigSchema>;
