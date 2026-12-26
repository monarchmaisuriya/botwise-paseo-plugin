import { slackManifest } from "./slack";

import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { BotStore } from "../store";
import { ItemStore } from "../items";
import { Connectors } from "./manager";
import { Vault } from "./vault";

it("subscribes the app to Home and reactions and grants private file reads", () => {
  expect(slackManifest()).toContain("home_tab_enabled: true");
  expect(slackManifest()).toContain("- app_home_opened");
  expect(slackManifest()).toContain("- reaction_added");
  expect(slackManifest()).toContain("- reactions:read");
  expect(slackManifest()).toContain("- files:read");
});

let root: string, vault: Vault, bots: BotStore, manager: Connectors, botId: string;
const config = { appToken: "dummy", botToken: "dummy", teamId: "T1", botUserId: "UBOT", botName: "demo", ownerId: "U1" };
const posts: { method: string; text: string; thread_ts?: string; channel?: string; view?: unknown; blocks?: unknown[] }[] = [];
const agent = { id: "a1", title: "Build", metadata: { botwise: { botId: "", source: "slack-workspace" } }, pendingPermissions: [{ id: "p1" }], status: "running" };
const agents = { list: async () => ({ entries: [{ agent }, { agent: { ...agent, metadata: {}, title: "Unrelated" } }], pageInfo: { hasMore: false } }) };
const event = (id: string, fields: Record<string, unknown>) => manager.onSlackPayload(config, { team_id: "T1", event_id: id, event: { user: "U1", type: "message", channel: "D1", channel_type: "im", ts: "100.1", ...fields } });
const dm = (text: string, id = "Ev1") => event(id, { text: "!scout " + text });
beforeEach(async () => {
  root = await mkdtemp(join(tmpdir(), "botwise-operations-"));
  vault = new Vault(join(root, "connectors"));
  bots = new BotStore(root);
  await vault.setCredentials("slack", config);
  const bot = await bots.save({ name: "Scout", purpose: "Review", provider: "claude", model: "opus", modeId: null, cwd: root, enabled: true });
  botId = bot.id;
  agent.metadata.botwise.botId = botId;
  await bots.patch(bot.id, { connectors: { slack: { on: true, ownerCommands: true, handle: "scout", channels: ["C1"] } } });
  posts.length = 0;
  manager = new Connectors({ vault, bots, notify: () => undefined, log: () => undefined, fetcher: async (url, init) => {
    const method = String(url).split("/").pop()!;
    if (method === "user") return Response.json({ login: "test" });
    if (method === "conversations.open") return Response.json({ ok: true, channel: { id: "D1" } });
    if (method === "apps.connections.open") return Response.json({ ok: true, url: "wss://test" });
    if (method.startsWith("reactions.get?")) return Response.json({ ok: true, type: "message", channel: "C1", message: { ts: "100.000001", text: "Check invoices", permalink: "https://example.slack.com/archives/C1/p100000001" } });
    posts.push({ method, ...JSON.parse(String(init?.body ?? "{}")) });
    return Response.json({ ok: true, channel: "D1", ts: "102.1" }, { status: method === "requested_reviewers" ? 201 : 200 });
  }, openSocket: () => ({ addEventListener() {}, close() {}, send() {} }) as never });
  manager.connect({ agents } as never);
  await manager.start();
});
afterEach(async () => {
  manager.stop();
  vi.useRealTimers();
  await rm(root, { recursive: true, force: true });
});
it("publishes private Home only for the owner with scoped agents, approvals and tasks", async () => {
  await new ItemStore(bots).add(botId, { title: "Review invoices", chatId: null });
  await event("Open1", { type: "app_home_opened", tab: "home", user: "U2" });
  expect(posts).toHaveLength(0);
  await event("Open2", { type: "app_home_opened", tab: "home" });
  expect(posts[0]?.method).toBe("views.publish");
  const view = JSON.stringify(posts[0].view);
  expect(view).toContain("Review invoices");
  expect(view).toContain("Build");
  expect(view).toContain("Refresh");
  expect(view).toContain("1 approval");
  expect(view).not.toContain("Unrelated");
});

it("only accepts explicit owner DMs once and does not send malformed commands to chat", async () => {
  await event("EvX", { user: "U2", text: "!scout notify on" });
  await event("EvY", { channel_type: "channel", channel: "C1", text: "!scout notify on" });
  expect(posts).toHaveLength(0);
  await Promise.all([dm("notify on"), dm("notify on")]);
  expect(posts.map((post) => post.text)).toEqual(["Scout · Completion notifications on."]);
  await dm("wrong", "Ev2");
  expect(posts[1]?.text).toContain("!scout help");
  expect((await vault.state()).inbox).toHaveLength(0);
});

it("delivers a pending report once at the selected UTC minute, including across polls", async () => {
  await dm("report pending 10:00");
  await manager.poll(Date.UTC(2026, 11, 21, 9, 59));
  expect(posts).toHaveLength(1);
  await manager.poll(Date.UTC(2026, 11, 21, 10, 0));
  await manager.poll(Date.UTC(2026, 11, 21, 10, 1));
  expect(posts[1]?.text).toContain("Pending tasks");
  expect(posts).toHaveLength(2);
});

it("requires the exact owner button and accepts the review once", async () => {
  await vault.setCredentials("github", { mode: "token", token: "example", login: "test" });
  const bot = await bots.get(botId);
  await bots.patch(botId, { connectors: { ...bot.connectors, github: { handle: "scout", on: true, repos: ["example/site"] } } });
  await dm("pr review example/site#12 dev");
  expect(posts[0]?.text).toContain("Request a review");
  const button = posts[0].blocks?.[1] as { elements: { value: string }[] };
  const click = (id: string) => manager.onSlackAction(config, { type: "block_actions", team: { id: "T1" }, user: { id }, container: { channel_id: "D1", message_ts: "102.1" }, actions: [{ value: button.elements[0].value }] });
  await click("U2");
  expect(posts).toHaveLength(1);
  await Promise.all([click("U1"), click("U1")]);
  expect(posts.filter((post) => post.method === "requested_reviewers")).toHaveLength(1);
  expect(posts.some((post) => post.text?.includes("Requested a review"))).toBe(true);
});

it("threads progress, deduplicates turn signals and sends a separate failure DM", async () => {
  await dm("follow a1");
  await dm("notify on", "Ev2");
  await manager.progress(botId, "a1", "turn1", "started");
  await manager.progress(botId, "a1", "turn1", "failed");
  await manager.progress(botId, "a1", "turn1", "failed");
  expect(posts.filter((post) => post.thread_ts === "100.1").map((post) => post.text)).toEqual(["Scout · a1 · started", "Scout · a1 · failed"]);
  expect(posts.filter((post) => !post.thread_ts && post.text.endsWith("failed"))).toHaveLength(1);
});

it("keeps channel detection off until selected and stops it when disconnected", async () => {
  const incident = { channel: "C1", channel_type: "channel", user: "U2", text: "Incident in production" };
  await event("Ev0", incident);
  expect(posts).toHaveLength(0);
  await dm("monitor C1 on");
  await event("Ev2", incident);
  expect(posts[1]?.text).toContain("Incident");
  await manager.disconnect("slack");
  expect((await vault.state()).subscriptions).toHaveLength(0);
});

it("keeps owner commands and Home data off for existing Slack bots until local opt-in", async () => {
  await bots.patch(botId, { connectors: { slack: { on: true, handle: "scout", channels: [] } } });
  await dm("notify on");
  expect((await vault.state()).subscriptions).toHaveLength(0);
  await event("open", { type: "app_home_opened", tab: "home" });
  expect(JSON.stringify(posts.at(-1)?.view)).not.toContain("Build");
});

it("does not perform a review after disconnect and reconnect to the same account", async () => {
  await vault.setCredentials("github", { mode: "token", token: "example", login: "test" });
  const bot = await bots.get(botId);
  await bots.patch(botId, { connectors: { ...bot.connectors, github: { handle: "scout", on: true, repos: ["example/site"] } } });
  await dm("pr review example/site#12 dev");
  const button = posts[0].blocks?.[1] as { elements: { value: string }[] };
  await manager.disconnect("slack");
  await vault.setCredentials("slack", config);
  await manager.start();
  await manager.onSlackAction(config, { type: "block_actions", team: { id: "T1" }, user: { id: "U1" }, container: { channel_id: "D1", message_ts: "102.1" }, actions: [{ value: button.elements[0].value }] });
  expect(posts.some((post) => post.method === "requested_reviewers")).toBe(false);
  expect(posts.at(-1)?.text).toContain("unavailable");
});

it("posts the latest tool status once, without input, output or authorization details", async () => {
  const fetchPage = async () => ({ entries: [{ turnId: "t1", item: { callId: "c1", type: "tool_call", status: "running", name: "Read", input: "sensitive" } }] });
  const running = { ...agent, activeTurn: { turnId: "t1" } };
  manager.connect({ agents: { list: async () => ({ entries: [{ agent: running }], pageInfo: { hasMore: false } }), ref: () => ({ timeline: { refetch: fetchPage } }) } } as never);
  await dm("follow a1");
  await manager.poll();
  await manager.poll();
  expect(posts.filter((post) => post.thread_ts).map((post) => post.text)).toEqual(["Scout · Read · running"]);
});

it("rejects expired confirmations and never routes a command from another workspace", async () => {
  vi.useFakeTimers({ toFake: ["Date"] });
  await manager.onSlackPayload(config, { team_id: "T2", event_id: "x", event: { user: "U1", channel_type: "im", type: "message", text: "!scout notify on" } });
  expect(posts).toHaveLength(0);
  const create = vi.fn();
  manager.connect({ agents: { create }, providers: { waitForReady: async () => ({ entries: [{ provider: "claude", status: "ready", modes: [{ id: "default" }], models: [{ id: "opus" }] }] }) } } as never);
  await dm("start claude Review changes");
  const button = posts[0].blocks?.[1] as { elements: { value: string }[] };
  vi.setSystemTime(Date.now() + 300_001);
  await manager.onSlackAction(config, { type: "block_actions", team: { id: "T1" }, user: { id: "U1" }, container: { channel_id: "D1", message_ts: "102.1" }, actions: [{ value: button.elements[0].value }] });
  expect(posts.at(-1)?.text).toContain("expired");
  expect(create).not.toHaveBeenCalled();
});

it("releases a deleted bot’s channel without taking it from a paused bot", async () => {
  await dm("monitor C1 on");
  await bots.patch(botId, { enabled: false });
  const next = await bots.save({ name: "Second", purpose: "Review", provider: "claude", model: "opus", modeId: null, cwd: root, enabled: true });
  await bots.patch(next.id, { connectors: { slack: { on: true, ownerCommands: true, handle: "second", channels: ["C1"] } } });
  await event("second", { text: "!second monitor C1 on" });
  expect(posts.at(-1)?.text).toContain("Another bot");
  await bots.remove(botId);
  await event("third", { text: "!second monitor C1 on" });
  expect(posts.at(-1)?.text).toContain("Monitoring C1 on");
});

it("treats punctuation as channel content, including in answers", async () => {
  await dm("monitor C1 on");
  const channel = { channel: "C1", channel_type: "channel", user: "U2" };
  await event("question", { ...channel, text: "Ready?" });
  await event("reply", { ...channel, thread_ts: "100.1", ts: "101.1", text: "!fixed" });
  expect((await vault.state()).subscriptions[0].questions).toHaveLength(0);
  await event("alert", { ...channel, ts: "102.1", text: "! Incident" });
  expect(posts.at(-1)?.text).toContain("Incident");
});

it("does not reset a claimed schedule by saving it again", async () => {
  await dm("report pending 10:00");
  await manager.poll(Date.UTC(2026, 11, 21, 10));
  await dm("report pending 10:00", "Ed2");
  await manager.poll(Date.UTC(2026, 11, 21, 10, 1));
  expect(posts.filter((post) => post.text.includes("Pending tasks"))).toHaveLength(1);
});

it("checks the previous UTC day for a Monday report just after midnight", async () => {
  await dm("report weekly 23:59");
  await manager.poll(Date.UTC(2026, 11, 22, 0, 1));
  expect(posts.at(-1)?.text).toContain("Weekly build");
});

it("refuses a different GitHub identity before sending a review preview", async () => {
  await vault.setCredentials("github", { mode: "token", token: "example", login: "someone-else" });
  const bot = await bots.get(botId);
  await bots.patch(botId, { connectors: { ...bot.connectors, github: { handle: "scout", on: true, repos: ["example/site"] } } });
  await dm("pr review example/site#12 dev");
  expect(posts[0].text).toContain("Reconnect GitHub");
  expect(posts[0].blocks).toBeUndefined();
});

it("does not create a second task when a pushpin event is replayed after a channel transfer", async () => {
  const pin = { type: "reaction_added", reaction: "pushpin", item: { type: "message", channel: "C1", ts: "100.000001" } };
  await dm("monitor C1 on");
  await event("pin", pin);
  expect(await new ItemStore(bots).list(botId)).toHaveLength(1);
  await dm("monitor C1 off", "off");
  const next = await bots.save({ name: "Second", purpose: "Review", provider: "claude", model: "opus", modeId: null, cwd: root, enabled: true });
  await bots.patch(next.id, { connectors: { slack: { on: true, ownerCommands: true, handle: "second", channels: ["C1"] } } });
  await event("second", { text: "!second monitor C1 on" });
  await event("pin", pin);
  expect(await new ItemStore(bots).list(next.id)).toHaveLength(0);
});

it("upgrades existing Slack credentials without allowing command text to fall through to chat", async () => {
  await manager.disconnect("slack");
  const { writeFile } = await import("node:fs/promises");
  await writeFile(join(root, "connectors", "credentials.json"), JSON.stringify({ slack: config }));
  await manager.start();
  await dm("notify on");
  expect(posts[0]?.text).toBe("Scout · Completion notifications on.");
  expect((await vault.state()).inbox).toHaveLength(0);
});
