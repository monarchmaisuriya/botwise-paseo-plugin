import { describe, expect, it, vi } from "vitest";
import { notifyIfBackground, notifyItem } from "./notify";

const agent = (fields: Record<string, unknown>) =>
  ({ id: "agent-1", workspaceId: null, parentAgentId: null, provider: "codex", cwd: "/tmp", title: "Nightly triage", background: true, metadata: { botwise: { botId: "scout-aaaaaa", source: "env" } }, ...fields }) as never;

describe("notifyIfBackground", () => {
  it("notifies once per agent and reason for a background bot conversation, opening that conversation", async () => {
    const send = vi.fn(async () => ({ status: "sent" as const, notificationId: "n1" }));
    const logs: string[] = [];
    await notifyIfBackground({ send }, agent({}), "permission", (line) => logs.push(line));
    expect(send).toHaveBeenCalledWith({
      title: "Nightly triage needs your approval",
      body: expect.any(String),
      key: "agent-1:permission",
      open: { type: "agent", agentId: "agent-1" },
    });
    expect(logs).toEqual(["botwise: notified agent-1 permission -> sent"]);
  });

  it("leaves foreground and unbound agents to Paseo", async () => {
    const send = vi.fn();
    await notifyIfBackground({ send }, agent({ background: false }), "error", () => undefined);
    await notifyIfBackground({ send }, agent({ metadata: {} }), "error", () => undefined);
    expect(send).not.toHaveBeenCalled();
  });

  it("does not log a send Paseo suppressed because the owner was looking as notified", async () => {
    const logs: string[] = [];
    await notifyIfBackground({ send: async () => ({ status: "suppressed" as const, reason: "focused" as const }) }, agent({}), "permission", (line) => logs.push(line));
    await notifyItem({ send: async () => ({ status: "suppressed" as const, reason: "focused" as const }) }, { id: "scout-aaaaaa", name: "Scout" }, "done", "#1 Fix", "item:1:done", (line) => logs.push(line));
    expect(logs).toEqual(["botwise: did not notify agent-1 permission: on screen", "botwise: did not notify scout-aaaaaa item:1:done: on screen"]);
  });

  it("logs a failed send instead of throwing", async () => {
    const logs: string[] = [];
    await notifyIfBackground({ send: async () => Promise.reject(new Error("offline")) }, agent({}), "error", (line) => logs.push(line));
    expect(logs).toEqual(["botwise: notified agent-1 error -> failed: offline"]);
  });
});
