import { describe, expect, it } from "vitest";
import { followUpLine, workerModeChoices, workerModeHint, workerModeSummary } from "./autonomy-settings-model";

const bot = (provider: string, kind: "fast" | "chat" = "fast") => ({ provider, workerMode: { kind }, wakeOnEvents: true, followUp: { on: false, every: "every-4h" as const, weekdaysOnly: true } });

describe("autonomy settings words", () => {
  it("offers the provider's fast mode and Same as chat", () => {
    expect(workerModeChoices("codex").map((c) => c.label)).toEqual(["Fast: Codex auto-review", "Same as chat"]);
    expect(workerModeChoices("pi").map((c) => c.value)).toEqual(["chat"]);
  });

  it("warns that OpenCode fast workers have no safety check", () => {
    expect(workerModeHint(bot("opencode"))).toContain("no safety check");
    expect(workerModeHint(bot("claude"))).toContain("still checks risky actions");
    expect(workerModeHint(bot("claude", "chat"))).toContain("same way");
  });

  it("summarises the section in one line", () => {
    expect(workerModeSummary(bot("claude"))).toBe("Claude auto mode · told when workers end · follow-up off");
  });

  it("describes each follow-up result in words", () => {
    expect(followUpLine({ at: "", result: "sent", items: [1, 2], escalated: [3], note: null })).toBe("Sent · 2 items · #3 moved to Needs you");
    expect(followUpLine({ at: "", result: "uncertain", items: [1], escalated: [], note: "socket closed" })).toBe("Delivery uncertain, not resent · 1 item · socket closed");
    expect(followUpLine({ at: "", result: "skipped-permission", items: [], escalated: [], note: "x" })).toBe("Skipped: Home Chat was waiting on your approval");
  });
});
