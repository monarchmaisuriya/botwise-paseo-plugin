import { expect, it } from "vitest";
import { toolPolicyLines } from "./tool-policy";

it("names each provider's blocked Botwise tools in one line, and shows nothing when none are blocked", () => {
  expect(toolPolicyLines([{ provider: "codex", tools: ["bot_remember", "bot_worker_start"] }])).toEqual(["Blocked by tool policy for codex: bot_remember, bot_worker_start"]);
  expect(toolPolicyLines([])).toEqual([]);
  expect(toolPolicyLines([{ provider: "claude", tools: [] }])).toEqual([]);
});
