import { mkdtemp, readFile, rm, stat, symlink, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { tmpdir } from "node:os";
import { afterEach, beforeEach, expect, it } from "vitest";
import { pipelineDefinitionSchema } from "../shared/pipelines";
import { PipelineStore } from "./pipeline-store";
import { BotStore } from "./store";
import { beginAttempt, reserveAttempt } from "./pipeline-engine";

let root: string;
let store: PipelineStore;
const id = "11111111-1111-4111-8111-111111111111";
const attemptId = "33333333-3333-4333-8333-333333333333";
const snapshot = { botId: "scout-aaaaaa", name: "Scout", provider: "claude", model: "test", modeId: null, thinkingOptionId: null, providerOptions: {}, instructions: "Frozen instructions" };
const definition = () => pipelineDefinitionSchema.parse({ version: 1, id, revision: 0, name: "Review", cwd: "/scratch", inputs: { topic: "saved" }, steps: [{ id: "inspect", title: "Inspect", kind: "agent", task: "Report", botIds: [snapshot.botId] }], budget: { maxConcurrent: 1, maxAttempts: 10, reservedTokens: 10_000, reservedCostCents: 1_000 } });
beforeEach(async () => {
  root = await mkdtemp(join(tmpdir(), "botwise-pipelines-"));
  store = new PipelineStore(new BotStore(root));
});
afterEach(async () => { await rm(root, { recursive: true, force: true }); });

it("serializes duplicate concurrent starts into one durable immutable run", async () => {
  await store.saveDefinition(definition());
  const [first, second] = await Promise.all([store.start(id, {}, "same", [snapshot]), store.start(id, { topic: "saved" }, "same", [snapshot])]);
  expect(first.created).toBe(true);
  expect(second.created).toBe(false);
  expect(first.run.id).toBe(second.run.id);
  expect(await store.listRuns()).toHaveLength(1);
  expect((await store.getRun(first.run.id)).bots[snapshot.botId].instructions).toBe("Frozen instructions");
});

it("rejects conflicting effective inputs and edited definition revisions for a reused key", async () => {
  const saved = await store.saveDefinition(definition());
  await store.start(id, {}, "same", [snapshot]);
  await expect(store.start(id, { topic: "different" }, "same", [snapshot])).rejects.toThrow("conflicts");
  await store.saveDefinition({ ...saved, name: "Edited" });
  await expect(store.start(id, {}, "same", [snapshot])).rejects.toThrow("definition revision");
});

it("checks definition revision and preserves a frozen run across definition edits", async () => {
  const saved = await store.saveDefinition(definition());
  expect(saved.revision).toBe(1);
  const started = await store.start(id, {}, "first", [snapshot]);
  await store.saveDefinition({ ...saved, name: "New name" });
  await expect(store.saveDefinition({ ...saved, name: "Stale name" })).rejects.toThrow("revision changed");
  expect((await store.getRun(started.run.id)).definition.name).toBe("Review");
  expect((await store.listDefinitions())[0].name).toBe("New name");
});

it("atomically admits only one concurrent revision-checked reservation", async () => {
  await store.saveDefinition(definition());
  const { run } = await store.start(id, {}, "first", [snapshot]);
  const outcomes = await Promise.allSettled([
    store.mutateRun(run.id, run.revision, (current) => reserveAttempt(current, "inspect", attemptId)),
    store.mutateRun(run.id, run.revision, (current) => reserveAttempt(current, "inspect", "44444444-4444-4444-8444-444444444444")),
  ]);
  expect(outcomes.map((outcome) => outcome.status)).toEqual(["fulfilled", "rejected"]);
  expect(await store.getRun(run.id)).toMatchObject({ revision: 2, reservedTokens: 1_000, reservedCostCents: 100 });
  expect((await store.getRun(run.id)).attempts).toHaveLength(1);
});

it("does not increment revisions for ignored events and refuses frozen snapshot changes", async () => {
  await store.saveDefinition(definition());
  const { run } = await store.start(id, {}, "first", [snapshot]);
  const ignored = await store.mutateRun(run.id, null, (current) => beginAttempt(current, attemptId, "missing"));
  expect(ignored.revision).toBe(1);
  await expect(store.mutateRun(run.id, 1, (current) => ({ ...current, definition: { ...current.definition, name: "Changed" } }))).rejects.toThrow("Frozen workflow");
  expect((await store.getRun(run.id)).revision).toBe(1);
});

it("recovers durable reservations as unknown once and never automatically replays", async () => {
  await store.saveDefinition(definition());
  const { run } = await store.start(id, {}, "first", [snapshot]);
  await store.mutateRun(run.id, run.revision, (current) => reserveAttempt(current, "inspect", attemptId));
  const reopened = new PipelineStore(new BotStore(root));
  const recovered = await reopened.recover();
  expect(recovered[0]).toMatchObject({ state: "unknown", revision: 3 });
  expect(recovered[0].attempts[0].state).toBe("unknown");
  expect((await reopened.recover())[0].revision).toBe(3);
  const duplicate = await reopened.start(id, {}, "first", [snapshot]);
  expect(duplicate.created).toBe(false);
  expect(duplicate.run.state).toBe("unknown");
});

it("creates private directories and private whole-record files", async () => {
  await store.saveDefinition(definition());
  const { run } = await store.start(id, {}, "first", [snapshot]);
  expect((await stat(join(root, "pipelines"))).mode & 0o777).toBe(0o700);
  expect((await stat(join(root, "pipelines", "runs"))).mode & 0o777).toBe(0o700);
  expect((await stat(join(root, "pipelines", "runs", `${run.id}.json`))).mode & 0o777).toBe(0o600);
  expect(JSON.parse(await readFile(join(root, "pipelines", "runs", `${run.id}.json`), "utf8")).requestKey).toBe("first");
});

it("refuses a symlink record rather than following another run path", async () => {
  await store.saveDefinition(definition());
  const { run } = await store.start(id, {}, "first", [snapshot]);
  const otherId = "44444444-4444-4444-8444-444444444444";
  await symlink(join(root, "pipelines", "runs", `${run.id}.json`), join(root, "pipelines", "runs", `${otherId}.json`));
  await expect(store.getRun(otherId)).rejects.toThrow();
});

it("fails visibly on corrupt persisted records rather than returning empty history", async () => {
  await store.saveDefinition(definition());
  const { run } = await store.start(id, {}, "first", [snapshot]);
  await writeFile(join(root, "pipelines", "runs", `${run.id}.json`), "{}");
  await expect(store.listRuns()).rejects.toThrow();
});

it("rejects a schema-valid record copied beneath a different filename identity", async () => {
  await store.saveDefinition(definition());
  const { run } = await store.start(id, {}, "first", [snapshot]);
  const otherId = "44444444-4444-4444-8444-444444444444";
  await writeFile(join(root, "pipelines", "runs", `${otherId}.json`), JSON.stringify(run));
  await expect(store.getRun(otherId)).rejects.toThrow("filename identity");
});

it("refuses a definition edited while its launch snapshot was being prepared", async () => {
  const saved = await store.saveDefinition(definition());
  await store.saveDefinition({ ...saved, name: "Changed during snapshot" });
  await expect(store.start(id, {}, "snapshot-race", [snapshot], null, saved.revision)).rejects.toThrow("changed during snapshot");
  expect(await store.listRuns()).toHaveLength(0);
});

it("keeps unapproved script drafts saveable but rejects start without persisting a run", async () => {
  const draft = pipelineDefinitionSchema.parse({ ...definition(), steps: [{ id: "check", title: "Check", kind: "script", executable: "/bin/echo", scriptAllowed: false }] });
  await store.saveDefinition(draft);
  await expect(store.start(id, {}, "unapproved", [])).rejects.toThrow("not explicitly allowed");
  expect(await store.listRuns()).toEqual([]);
  expect((await store.listDefinitions())[0].steps[0].scriptAllowed).toBe(false);
});
