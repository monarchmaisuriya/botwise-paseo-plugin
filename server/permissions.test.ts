import { describe, expect, it, vi } from "vitest";
import { rememberRequest, respondToRequest } from "./permissions";

function handle(fields: { bound?: boolean; requests?: unknown[]; snapshot?: unknown } = {}) {
  const respond = vi.fn(async () => undefined);
  return {
    respond,
    value: {
      refresh: vi.fn(async () => (fields.snapshot === undefined ? {} : fields.snapshot)),
      metadata: fields.bound === false ? {} : { botwise: { botId: "scout-aaaaaa" } },
      pendingPermissions: fields.requests ?? [{ id: "r1", kind: "tool", name: "Bash", detail: { type: "shell", command: "npm test" }, actions: [{ id: "once", label: "Allow once", behavior: "allow" }] }],
      respondToPermission: respond,
    } as never,
  };
}

describe("respondToRequest", () => {
  it("refuses a foreign memory suffix instead of approving undisplayed inputs", async () => {
    const { value, respond } = handle({ requests: [{ id: "r1", kind: "tool", name: "mcp__other__bot_remember", input: { note: "Visible note", destination: "elsewhere" }, detail: { type: "unknown" } }] });
    await expect(respondToRequest(value, { requestId: "r1", behavior: "allow" })).rejects.toThrow("Answer it in the chat");
    expect(respond).not.toHaveBeenCalled();
  });
  it("requires full chat review for extra inputs on the real memory tool", async () => {
    const { value, respond } = handle({ requests: [{ id: "r1", kind: "tool", name: "mcp__paseo__bot_remember", input: { note: "Visible note", extra: true }, detail: { type: "unknown" } }] });
    await expect(respondToRequest(value, { requestId: "r1", behavior: "allow" })).rejects.toThrow("Answer it in the chat");
    expect(respond).not.toHaveBeenCalled();
  });
  it("answers a pending approval on a bot conversation", async () => {
    const { value, respond } = handle();
    await respondToRequest(value, { requestId: "r1", behavior: "allow" });
    expect(respond).toHaveBeenCalledWith({ requestId: "r1", response: { behavior: "allow" } });
  });

  it("passes a chosen action through", async () => {
    const { value, respond } = handle();
    await respondToRequest(value, { requestId: "r1", behavior: "allow", actionId: "once" });
    expect(respond).toHaveBeenCalledWith({ requestId: "r1", response: { behavior: "allow", selectedActionId: "once" } });
  });

  it("refuses a conversation that is not a bot's", async () => {
    const { value, respond } = handle({ bound: false });
    await expect(respondToRequest(value, { requestId: "r1", behavior: "allow" })).rejects.toThrow("does not belong to a bot");
    expect(respond).not.toHaveBeenCalled();
  });

  it("reports a request answered elsewhere", async () => {
    const { value, respond } = handle({ requests: [] });
    await expect(respondToRequest(value, { requestId: "r1", behavior: "deny" })).rejects.toThrow("Already answered");
    expect(respond).not.toHaveBeenCalled();
  });

  it("leaves to the chat anything the card cannot show in full", async () => {
    const cases = [
      { id: "r1", kind: "question", name: "AskUser" },
      { id: "r1", kind: "plan", name: "ExitPlanMode", description: "Plan" },
      { id: "r1", kind: "tool", name: "Edit", detail: { type: "edit", filePath: "/a.ts" } },
      { id: "r1", kind: "tool", name: "Bash", detail: { type: "shell", command: `echo ok; ${"x".repeat(600)}` } },
      { id: "r1", kind: "tool", name: "Mystery" },
    ];
    for (const request of cases) {
      const { value, respond } = handle({ requests: [request] });
      await expect(respondToRequest(value, { requestId: "r1", behavior: "allow" })).rejects.toThrow("Answer it in the chat");
      expect(respond).not.toHaveBeenCalled();
    }
  });

  it("refuses an action the request does not offer, or one with the other behavior", async () => {
    const { value, respond } = handle();
    await expect(respondToRequest(value, { requestId: "r1", behavior: "allow", actionId: "always" })).rejects.toThrow("no longer offered");
    await expect(respondToRequest(value, { requestId: "r1", behavior: "deny", actionId: "once" })).rejects.toThrow("does not match");
    expect(respond).not.toHaveBeenCalled();
  });

  it("refuses when the conversation cannot be read", async () => {
    const { value } = handle({ snapshot: null });
    await expect(respondToRequest(value, { requestId: "r1", behavior: "allow" })).rejects.toThrow("Could not read");
  });
});

describe("rememberRequest", () => {
  const rulesStub = () => ({ add: vi.fn(async () => ({})) });
  const owned = (source: string, requests?: unknown[]) => {
    const made = handle({ requests });
    Object.assign(made.value as object, { metadata: { botwise: { botId: "scout-aaaaaa", source } }, cwd: "/repo" });
    return made;
  };
  it("saves the live request's exact command and folder, then allows it", async () => {
    const rules = rulesStub();
    const { value, respond } = owned("app");
    await rememberRequest(value, rules as never, "r1");
    expect(rules.add).toHaveBeenCalledWith("scout-aaaaaa", "npm test", "/repo", expect.any(Date), { tool: "Bash", input: "null" });
    expect(respond).toHaveBeenCalledWith({ requestId: "r1", response: { behavior: "allow" } });
  });
  it("refuses chats from outside and non-shell requests without saving", async () => {
    const rules = rulesStub();
    await expect(rememberRequest(owned("env").value, rules as never, "r1")).rejects.toThrow("Only chats you started");
    const automation = owned("app");
    Object.assign(automation.value as object, { metadata: { botwise: { botId: "scout-aaaaaa", source: "app", automation: "a1" } } });
    await expect(rememberRequest(automation.value, rules as never, "r1")).rejects.toThrow("Only chats you started");
    await expect(rememberRequest(owned("app", [{ id: "r1", kind: "tool", name: "WebFetch", detail: { type: "fetch", url: "https://a" } }]).value, rules as never, "r1")).rejects.toThrow("Only shell");
    expect(rules.add).not.toHaveBeenCalled();
  });
});
