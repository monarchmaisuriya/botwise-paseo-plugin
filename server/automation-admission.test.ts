import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, expect, it } from "vitest";
import type { AutomationRun } from "../shared/items";
import { BotStore } from "./store";
import { AutomationStore, dispatchFingerprint } from "./automations";

let root: string, botId: string, id: string;
let bots: BotStore, store: AutomationStore;
const attempt = (): AutomationRun => ({ at: "2026-01-01T10:00:00.000Z", status: "running", outcome: "running", agentId: "child", turnId: null, note: null });
beforeEach(async () => {
  root = await mkdtemp(join(tmpdir(), "botwise-admission-"));
  bots = new BotStore(root);
  botId = (await bots.save({ name: "Test", purpose: "Synthetic", provider: "claude", model: "test", modeId: null, enabled: true })).id;
  store = new AutomationStore(bots);
  id = (await store.create(botId, { name: "Report", prompt: "Report", schedule: { kind: "daily", time: "09:00", day: 1, cron: "" }, runIn: "workspace", active: true }, new Date("2026-01-01"))).id;
});
afterEach(async () => { await rm(root, { recursive: true, force: true }); });

it("serializes 32 racing admissions into at most20 unique reservations", async () => {
  const results = await Promise.all(Array.from({ length: 32 }, () => store.admit(botId, id, null, attempt())));
  expect(results.filter((row) => row.admitted)).toHaveLength(20);
  const runs = (await store.list(botId))[0].runs;
  expect(new Set(runs.map((run) => run.id)).size).toBe(20);
  expect(new Set(runs.map((run) => run.at)).size).toBe(20);
  expect(results.filter((row) => !row.admitted).every((row) => row.reason?.includes("20"))).toBe(true);
});

it("rejects stale run placement after validating a changed automation", async () => {
  const before = (await store.list(botId))[0];
  const expected = dispatchFingerprint(before);
  await store.update(botId, id, { runIn: "background" });
  const result = await store.admit(botId, id, "2026-01-02T09:00:00.000Z", attempt(), [], expected);
  expect(result.admitted).toBe(false);
  expect(result.reason).toContain("settings changed");
  expect((await store.list(botId))[0].runs).toEqual([]);
});

it("rejects folder-only changes after the dispatch snapshot was selected", async () => {
  const before = (await store.list(botId))[0];
  await store.update(botId, id, { folder: "research" });
  const result = await store.admit(botId, id, "2026-01-02T09:00:00.000Z", attempt(), [], dispatchFingerprint(before));
  expect(result.admitted).toBe(false);
  expect((await store.list(botId))[0].runs).toEqual([]);
});

it("keeps unresolved runs beyond20 terminal records and rejects deletion", async () => {
  await store.record(botId, id, { ...attempt(), at: "active" });
  for (let i = 0; i < 25; i++) await store.record(botId, id, { ...attempt(), at: `ended-${i}`, outcome: "succeeded", status: "succeeded" });
  const runs = (await store.list(botId))[0].runs;
  expect(runs).toHaveLength(21);
  expect(runs.some((run) => run.at === "active")).toBe(true);
  await expect(store.remove(botId, id)).rejects.toThrow(/protected/i);
  const automation = (await store.list(botId))[0];
  await expect(store.reviewed(botId, id, JSON.stringify(automation), "delete")).rejects.toThrow(/protected/i);
});

it("skip overlap consumes scheduled refusal without moving manual slots", async () => {
  await store.update(botId, id, { overlapPolicy: "skip" });
  await store.admit(botId, id, null, attempt());
  const before = (await store.list(botId))[0].lastSlot;
  expect((await store.admit(botId, id, null, attempt())).admitted).toBe(false);
  expect((await store.list(botId))[0].lastSlot).toBe(before);
  const slot = "2026-01-02T09:00:00.000Z";
  expect((await store.admit(botId, id, slot, attempt())).admitted).toBe(false);
  expect((await store.list(botId))[0]).toMatchObject({ lastSlot: slot, runs: [expect.objectContaining({ status: "skipped", slot }) , expect.anything()] });
  expect((await store.admit(botId, id, slot, attempt())).admitted).toBe(false);
  expect((await store.list(botId))[0].runs).toHaveLength(2);
});

it("retains unknown warning while exact acknowledgement releases capacity", async () => {
  await store.update(botId, id, { overlapPolicy: "skip" });
  await store.record(botId, id, { ...attempt(), at: "unknown", outcome: "unknown", note: "Response lost; execution may exist." });
  const run = (await store.list(botId))[0].runs[0];
  await expect(store.acknowledge(botId, id, run.at, "stale", "Inspected")).rejects.toThrow(/changed/i);
  await expect(store.acknowledge(botId, id, run.at, JSON.stringify(run), " ")).rejects.toThrow(/note/i);
  const acknowledged = await store.acknowledge(botId, id, run.at, JSON.stringify(run), "Inspected exact agent; accept uncertainty");
  expect(acknowledged).toMatchObject({ outcome: "unknown", note: run.note, acknowledgementNote: "Inspected exact agent; accept uncertainty" });
  expect((await store.admit(botId, id, null, attempt())).admitted).toBe(true);
});

it("refuses protected backlog overflow before adding any new effect", async () => {
  for (let i = 0; i < 100; i++) await store.record(botId, id, { ...attempt(), at: `delivery-${i}`, outcome: "succeeded", status: "succeeded", delivery: "uncertain" });
  const result = await store.admit(botId, id, null, attempt());
  expect(result.admitted).toBe(false);
  expect(result.reason).toMatch(/100.*protected/i);
  expect((await store.list(botId))[0].runs).toHaveLength(100);
});

it("recovery preserves capacity and terminal execution cannot regress", async () => {
  const admitted = await store.admit(botId, id, null, attempt());
  await store.recover(botId);
  const run = (await store.list(botId))[0].runs[0];
  expect(run).toMatchObject({ outcome: "unknown", phase: "unknown" });
  await store.finish(botId, id, admitted.run!.at, { outcome: "running", phase: "running" });
  expect((await store.list(botId))[0].runs[0]).toMatchObject({ outcome: "unknown", phase: "unknown" });
});

it("counts reservations across all automations and rejects paused bot admission", async () => {
  const second = await store.create(botId, { name: "Second", prompt: "Second", schedule: { kind: "daily", time: "09:00", day: 1, cron: "" }, runIn: "workspace", active: true });
  for (let i = 0; i < 20; i++) await store.admit(botId, id, null, attempt());
  expect((await store.admit(botId, second.id, null, attempt())).admitted).toBe(false);
  await bots.patch(botId, { enabled: false });
  expect((await store.admit(botId, second.id, null, attempt())).reason).toMatch(/paused/i);
});

it("does not let late patches rewrite identity or a known receipt", async () => {
  const { run } = await store.admit(botId, id, null, attempt());
  await store.completeTurn(botId, id, run!.at, "child", "turn", "succeeded", null, true);
  await store.finish(botId, id, run!.at, { delivery: "sent", deliveryNote: "Accepted" });
  await store.finish(botId, id, run!.at, { id: "different", at: "different", agentId: "wrong", turnId: "wrong", outcome: "running", phase: "creating", delivery: "uncertain", deliveryNote: "Lost" });
  expect((await store.list(botId))[0].runs[0]).toMatchObject({ id: run!.id, at: run!.at, agentId: "child", turnId: "turn", outcome: "succeeded", phase: "ended", delivery: "sent", deliveryNote: "Accepted" });
});

it("consumes a full-backlog scheduled refusal without evicting protected history", async () => {
  for (let i = 0; i < 100; i++) await store.record(botId, id, { ...attempt(), at: `delivery-${i}`, outcome: "succeeded", status: "succeeded", delivery: "uncertain" });
  const slot = "2026-01-02T09:00:00.000Z";
  expect((await store.admit(botId, id, slot, attempt())).admitted).toBe(false);
  const automation = (await store.list(botId))[0];
  expect(automation.lastSlot).toBe(slot);
  expect(automation.runs).toHaveLength(100);
});

it("delivery uncertainty protects history but does not consume ended execution capacity", async () => {
  await store.update(botId, id, { overlapPolicy: "skip" });
  await store.record(botId, id, { ...attempt(), at: "delivery", status: "succeeded", outcome: "succeeded", phase: "ended", delivery: "uncertain" });
  expect((await store.admit(botId, id, null, attempt())).admitted).toBe(true);
  const active = (await store.list(botId))[0].runs[0];
  await expect(store.acknowledge(botId, id, active.at, JSON.stringify(active), "Release")).rejects.toThrow(/Only unknown/i);
});

it("releases Home capacity after dispatch acceptance but preserves independent running attempts", async () => {
  await store.update(botId, id, { overlapPolicy: "skip" });
  const { run } = await store.admit(botId, id, null, { ...attempt(), phase: "dispatching" });
  await store.finish(botId, id, run!.at, { status: "running", outcome: "launched", dispatchNote: "Host accepted Home message" });
  expect((await store.list(botId))[0].runs[0]).toMatchObject({ status: "succeeded", phase: "ended", endedAt: expect.any(String) });
  expect((await store.admit(botId, id, null, attempt())).admitted).toBe(true);
  expect((await store.admit(botId, id, null, attempt())).admitted).toBe(false);
});

it("late dispatch phase cannot regress turn start milestones", async () => {
  const { run } = await store.admit(botId, id, null, attempt());
  await store.beginTurn(botId, id, run!.at, "child", "turn");
  await store.finish(botId, id, run!.at, { phase: "dispatching" });
  expect((await store.list(botId))[0].runs[0]).toMatchObject({ phase: "running", startedAt: expect.any(String), observedAt: expect.any(String) });
});

it("only exact previously observed turn evidence resolves interrupted unknown execution", async () => {
  const { run } = await store.admit(botId, id, null, attempt());
  await store.beginTurn(botId, id, run!.at, "child", "turn");
  await store.recover(botId);
  expect(await store.completeTurn(botId, id, run!.at, "child", "other", "succeeded", null)).toBe(false);
  expect(await store.completeTurn(botId, id, run!.at, "child", "turn", "succeeded", null)).toBe(true);
  expect((await store.list(botId))[0].runs[0]).toMatchObject({ outcome: "succeeded", phase: "ended" });
});

it("forgets a deleted automation's workspace entry, by either delete path, and keeps the others", async () => {
  const second = (await store.create(botId, { name: "Second", prompt: "Second", schedule: { kind: "daily", time: "09:00", day: 1, cron: "" }, runIn: "workspace", active: true })).id;
  await bots.setAutomationWorkspace(botId, id, "ws-first");
  await bots.setAutomationWorkspace(botId, second, "ws-second");
  await store.remove(botId, id);
  expect((await bots.get(botId)).automationWorkspaces).toEqual({ [second]: "ws-second" });
  await store.reviewed(botId, second, JSON.stringify((await store.list(botId)).find((row) => row.id === second)), "delete");
  expect((await bots.get(botId)).automationWorkspaces).toEqual({});
});

it("approves a reviewed change whose preview was saved with an old run setting", async () => {
  const row = (await store.list(botId)).find((automation) => automation.id === id)!;
  const savedBeforeUpgrade = JSON.stringify({ ...row, runIn: "week" });
  await expect(store.reviewed(botId, id, savedBeforeUpgrade, "pause")).resolves.toMatchObject({ active: false });
  await expect(store.reviewed(botId, id, JSON.stringify({ ...row, name: "Changed" }), "resume")).rejects.toThrow("changed since the preview");
});
