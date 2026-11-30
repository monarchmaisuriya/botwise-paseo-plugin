import { describe, expect, it, vi } from "vitest";
import { notifyIfBackground } from "./notify";

const agent = (fields: Record<string, unknown>) =>
  ({ id: "agent-1", workspaceId: null, parentAgentId: null, provider: "codex", cwd: "/tmp", title: "Nightly triage", background: true, metadata: { botwise: { botId: "scout-aaaaaa", source: "env" } }, ...fields }) as never;

describe("notifyIfBackground", () => {
  it("notifies once per agent and reason for a background bot conversation, opening its bot", async () => {
    const send = vi.fn(async () => ({ status: "sent" as const, notificationId: "n1" }));
    const logs: string[] = [];
    await notifyIfBackground({ send }, agent({}), "permission", (line) => logs.push(line));
    expect(send).toHaveBeenCalledWith({
      title: "Nightly triage needs your approval",
      body: expect.any(String),
      key: "agent-1:permission",
      open: { type: "screen", screenId: "bot", params: { botId: "scout-aaaaaa" } },
    });
    expect(logs).toEqual(["botwise: notified agent-1 permission -> sent"]);
  });

  it("leaves foreground and unbound agents to Paseo", async () => {
    const send = vi.fn();
    await notifyIfBackground({ send }, agent({ background: false }), "error", () => undefined);
    await notifyIfBackground({ send }, agent({ metadata: {} }), "error", () => undefined);
    expect(send).not.toHaveBeenCalled();
  });

  it("logs a failed send instead of throwing", async () => {
    const logs: string[] = [];
    await notifyIfBackground({ send: async () => Promise.reject(new Error("offline")) }, agent({}), "error", (line) => logs.push(line));
    expect(logs).toEqual(["botwise: notified agent-1 error -> failed: offline"]);
  });
});
