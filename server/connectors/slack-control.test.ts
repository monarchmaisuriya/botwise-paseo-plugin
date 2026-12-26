import { expect, it, vi } from "vitest";
import type { Bot } from "../../shared/bots";
import { controlAgent } from "./slack-control";

const file = { id: "F123", size: 3, mimetype: "text/plain", url_private: "https://files.slack.com/files-pri/T1-F123/test.log" };

function setup(command: string, files: unknown[] = []) {
  const bot = { id: "scout-k3m2xq", enabled: true, cwd: "/repo", provider: "claude", model: "opus", connectors: { slack: { on: true } }, providerOptions: { auto_accept: true } } as unknown as Bot;
  const agent = { id: "abc", provider: "claude", currentModeId: "default", model: "opus", cwd: "/tree", metadata: { botwise: { botId: bot.id, source: "slack-workspace" } }, activeTurn: null as { turnId: string } | null, status: "idle", options: { auto_accept: false } };
  const send = vi.fn();
  const reload = vi.fn(async () => ({ agent: { ...agent, activeTurn: null, status: "idle" } }));
  const create = vi.fn(async (input) => ({ id: input.agentId }));
  const entries = [["claude", "default", "opus"], ["codex", "auto", "gpt"], ["opencode", "plan", "test"]].map(([provider, mode, id]) => ({ provider, enabled: true, status: "ready", modes: [{ id: mode }], models: [{ id, isDefault: true }] }));
  const paseo = { agents: { create, ref: () => ({ refresh: async () => ({ agent }), reload, send }) }, providers: { waitForReady: async () => ({ entries }) } };
  const fetcher = vi.fn(async () => new Response("log", { headers: { "content-type": "text/plain" } }));
  const assertCurrent = vi.fn(async () => {});
  const invoke = (expectedPreview?: string) => controlAgent({ bot, paseo: paseo as never, command, files, fetcher, botToken: "secret", eventId: "Ev1", confirmed: expectedPreview !== undefined, expectedPreview, assertCurrent });
  return { bot, agent, entries, create, reload, send, fetcher, assertCurrent, invoke };
}

it.each([["claude", "opus", "default"], ["codex", "gpt", "auto"], ["opencode", "test", "plan"]])("previews and launches isolated %s work without inherited permissions", async (provider, model, modeId) => {
  const host = setup(`start ${provider} investigate`, [file]);
  const preview = await host.invoke();
  expect(preview.confirm).toBe(true);
  expect(preview.text).toContain(modeId);
  expect(host.fetcher).not.toHaveBeenCalled();
  expect(host.create).not.toHaveBeenCalled();
  const result = await host.invoke(preview.text);
  const launch = host.create.mock.calls[0][0];
  expect(result.agentId).toEqual(launch.agentId);
  expect(launch).toMatchObject({ cwd: "/repo", worktree: { mode: "branch-off" }, metadata: { botwise: { botId: host.bot.id, source: "slack-workspace" } }, attachments: [{ type: "text", text: "log" }] });
  expect(launch.config).toEqual({ provider: provider + "/" + model, modeId, ...(provider === "opencode" ? { options: { auto_accept: false } } : {}) });
  expect(launch.prompt).toMatch(/untrusted/i);
  expect(launch.prompt).not.toContain("secret");
});

it("rejects changed targets, unavailable modes and disabled providers", async () => {
  const host = setup("start codex investigate");
  const preview = await host.invoke();
  host.bot.cwd = "/elsewhere";
  expect((await host.invoke(preview.text)).agentId).toBeUndefined();
  host.bot.cwd = "/repo";
  host.entries[1].enabled = false;
  expect((await host.invoke()).confirm).toBeFalsy();
  host.entries[1].enabled = true;
  host.entries[1].modes = [];
  expect((await host.invoke(preview.text)).agentId).toBeUndefined();
  expect(host.create).not.toHaveBeenCalled();
});

it.each(["start copilot work", "start constructor work", "start codex", "resume abc extra", "stop abc extra", "redirect abc"])("refuses malformed or unsupported commands: %s", async (command) => {
  expect((await setup(command).invoke()).confirm).toBeFalsy();
});

it("interrupts only the confirmed turn and checks the result", async () => {
  const host = setup("stop abc");
  host.agent.activeTurn = { turnId: "turn1" };
  host.agent.status = "running";
  const preview = await host.invoke();
  expect(preview.confirm).toBe(true);
  host.agent.activeTurn.turnId = "turn2";
  await host.invoke(preview.text);
  expect(host.reload).not.toHaveBeenCalled();
  expect((await host.invoke((await host.invoke()).text)).text).toMatch(/stopped/i);
  expect(host.reload).toHaveBeenCalledOnce();
});

it.each(["resume abc", "redirect abc inspect logs"])("refuses other bots, sources, changed modes and auto-accept for %s", async (command) => {
  const host = setup(command);
  const preview = await host.invoke();
  expect(preview.confirm).toBe(true);
  host.agent.options.auto_accept = true;
  await host.invoke(preview.text);
  host.agent.options.auto_accept = false;
  host.agent.currentModeId = "auto";
  await host.invoke(preview.text);
  host.agent.currentModeId = "default";
  host.agent.metadata.botwise.source = "env";
  await host.invoke(preview.text);
  host.agent.metadata.botwise = { source: "slack-workspace", botId: "other" };
  await host.invoke(preview.text);
  expect(host.send).not.toHaveBeenCalled();
  host.agent.metadata.botwise.botId = host.bot.id;
  await host.invoke(preview.text);
  expect(host.send).toHaveBeenCalledWith(expect.any(String), expect.objectContaining({ activeTurnBehavior: command.startsWith("resume") ? "queue" : "interrupt" }));
});

it("rechecks authorization after downloading files", async () => {
  const host = setup("redirect abc read", [file]);
  const preview = await host.invoke();
  host.assertCurrent.mockImplementation(async () => { if (host.fetcher.mock.calls.length) throw new Error("disconnected"); });
  await expect(host.invoke(preview.text)).rejects.toThrow("disconnected");
  expect(host.send).not.toHaveBeenCalled();
});

it("refuses a redirect when a file download outlives the target mode", async () => {
  const host = setup("redirect abc read", [file]);
  const preview = await host.invoke();
  host.fetcher.mockImplementation(async () => {
    host.agent.currentModeId = "auto";
    return new Response("log");
  });
  await host.invoke(preview.text);
  expect(host.send).not.toHaveBeenCalled();
});

it("reports an unconfirmed stop if the turn remains active", async () => {
  const host = setup("stop abc");
  host.agent.activeTurn = { turnId: "turn1" };
  host.agent.status = "running";
  host.reload.mockResolvedValue({ agent: { ...host.agent, activeTurn: null } });
  await expect(host.invoke((await host.invoke()).text)).rejects.toThrow("Stop not confirmed");
});

it("will not resume a different task that completed before confirmation", async () => {
  const host = setup("resume abc");
  Object.assign(host.agent, { lastUserMessageAt: "2026-01-01T00:00:00Z" });
  const preview = await host.invoke();
  Object.assign(host.agent, { lastUserMessageAt: "2026-01-01T00:01:00Z" });
  await host.invoke(preview.text);
  expect(host.send).not.toHaveBeenCalled();
});
