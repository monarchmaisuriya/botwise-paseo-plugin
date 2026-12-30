import { Routes, fingerprint, specialist } from "./observation-routing";
import { randomUUID } from "node:crypto";
import { constants } from "node:fs";
import { chmod, lstat, mkdir, open, readdir, rename } from "node:fs/promises";
import { join } from "node:path";
import { z } from "zod";
import { MAX_PIPELINE_DEFINITIONS, MAX_PIPELINE_RUNS, pipelineDefinitionSchema, pipelineIdSchema, pipelineRunSchema, pipelineStartFailureSchema, pipelineStartFailuresSchema, type PipelineStartFailure, type PipelineBotSnapshot, type PipelineDefinition, type PipelineInputs, type PipelineRun } from "../shared/pipelines";
import { createRun, effectiveInputs, recoverRun, validateDefinition, validateRun } from "./pipeline-engine";
import { type BotStore } from "./store";
import { MAX_PIPELINE_START_FAILURES } from "../shared/pipelines";

export class PipelineStartFailureCapacityError extends Error {
  constructor() { super("Scheduled starts blocked: workflow start failure history reached 1000 records; inspect and archive history before scheduling more work"); }
}

const MAX_RECORD_BYTES = 32 * 1_024 * 1_024;
const missing = (error: unknown) => error instanceof Error && Reflect.get(error, "code") === "ENOENT";
const canonicalInputs = (inputs: PipelineInputs) => JSON.stringify(Object.entries(inputs).sort(([a], [b]) => a.localeCompare(b)));

export class PipelineStore {
  constructor(readonly bots: BotStore) {}

  private async directory(kind: "definitions" | "runs"): Promise<string> {
    await mkdir(this.bots.root, { recursive: true, mode: 0o700 });
    if (!(await lstat(this.bots.root)).isDirectory()) throw new Error("Workflow data root must be a real directory, not a symlink");
    const workflowRoot = join(this.bots.root, "pipelines");
    const directory = join(workflowRoot, kind);
    for (const path of [workflowRoot, directory]) {
      try { await mkdir(path, { mode: 0o700 }); } catch (error) {
        if (!(error instanceof Error) || Reflect.get(error, "code") !== "EEXIST") throw error;
      }
      if (!(await lstat(path)).isDirectory()) throw new Error(`Workflow path must be a real directory: ${path}`);
      await chmod(path, 0o700);
    }
    return directory;
  }

  private async names(kind: "definitions" | "runs"): Promise<string[]> {
    const directory = await this.directory(kind);
    const names = (await readdir(directory)).filter((name) => name.endsWith(".json"));
    for (const name of names) pipelineIdSchema.parse(name.slice(0, -5));
    const max = kind === "definitions" ? MAX_PIPELINE_DEFINITIONS : MAX_PIPELINE_RUNS;
    if (names.length > max) throw new Error(`Workflow ${kind} exceed the retained limit of ${max}; inspect records before adding more`);
    return names;
  }

  private async read<T>(kind: "definitions" | "runs", id: string, schema: z.ZodType<T>): Promise<T> {
    const path = join(await this.directory(kind), `${pipelineIdSchema.parse(id)}.json`);
    const handle = await open(path, constants.O_RDONLY | constants.O_NOFOLLOW | constants.O_NONBLOCK);
    try {
      const details = await handle.stat();
      if (!details.isFile() || details.nlink !== 1 || details.size > MAX_RECORD_BYTES) throw new Error(`Workflow record must be a single bounded regular file: ${path}`);
      await handle.chmod(0o600);
      const record = schema.parse(JSON.parse(await handle.readFile("utf8")));
      if (typeof record !== "object" || record === null || Reflect.get(record, "id") !== id) throw new Error("Workflow record disagrees with its filename identity");
      return record;
    } finally { await handle.close(); }
  }

  private async write(kind: "definitions" | "runs", id: string, value: PipelineDefinition | PipelineRun): Promise<void> {
    const directory = await this.directory(kind);
    const path = join(directory, `${pipelineIdSchema.parse(id)}.json`);
    try {
      const details = await lstat(path);
      if (!details.isFile() || details.nlink !== 1) throw new Error(`Refusing non-regular workflow destination: ${path}`);
    } catch (error) { if (!missing(error)) throw error; }
    const text = `${JSON.stringify(value)}\n`;
    if (Buffer.byteLength(text, "utf8") > MAX_RECORD_BYTES) throw new Error("Workflow record exceeds the 32MB storage limit");
    const temporary = join(directory, `${id}.${randomUUID()}.tmp`);
    const handle = await open(temporary, constants.O_WRONLY | constants.O_CREAT | constants.O_EXCL | constants.O_NOFOLLOW, 0o600);
    try { await handle.writeFile(text, "utf8"); } finally { await handle.close(); }
    await rename(temporary, path);
  }

  async listDefinitions(): Promise<PipelineDefinition[]> {
    const names = await this.names("definitions");
    const rows = await Promise.all(names.map((name) => this.read("definitions", name.slice(0, -5), pipelineDefinitionSchema)));
    return rows.map(validateDefinition).sort((a, b) => a.name.localeCompare(b.name));
  }

  saveDefinition(value: PipelineDefinition, expectedRevision: number | null = value.revision || null): Promise<PipelineDefinition> {
    const fields = validateDefinition(value);
    return this.bots.serialize(async () => {
      const definitions = await this.listDefinitions();
      const current = definitions.find((definition) => definition.id === fields.id);
      if (current ? expectedRevision !== current.revision : expectedRevision !== null && expectedRevision !== 0) throw new Error("Workflow definition revision changed; reload before saving");
      if (!current && definitions.length >= MAX_PIPELINE_DEFINITIONS) throw new Error(`At most ${MAX_PIPELINE_DEFINITIONS} workflow definitions are retained`);
      const saved = validateDefinition({ ...fields, revision: (current?.revision ?? 0) + 1 });
      await this.write("definitions", saved.id, saved);
      return saved;
    });
  }

  async listRuns(): Promise<PipelineRun[]> {
    const names = await this.names("runs");
    const rows = await Promise.all(names.map((name) => this.read("runs", name.slice(0, -5), pipelineRunSchema)));
    return rows.map(validateRun).sort((a, b) => b.createdAt.localeCompare(a.createdAt) || a.id.localeCompare(b.id));
  }

  async getRun(id: string): Promise<PipelineRun> { return validateRun(await this.read("runs", id, pipelineRunSchema)); }

  async listStartFailures(): Promise<PipelineStartFailure[]> {
    const path = join(await this.directory("runs"), "..", "start-failures.json");
    let handle;
    try { handle = await open(path, constants.O_RDONLY | constants.O_NOFOLLOW | constants.O_NONBLOCK); }
    catch (error) { if (missing(error)) return []; throw error; }
    try {
      const details = await handle.stat();
      if (!details.isFile() || details.nlink !== 1 || details.size > MAX_RECORD_BYTES) throw new Error("Workflow start failures must be a single bounded regular file");
      return pipelineStartFailuresSchema.parse(JSON.parse(await handle.readFile("utf8")));
    } finally { await handle.close(); }
  }

  async schedulingBlocked(): Promise<string | null> {
    return (await this.listStartFailures()).length >= MAX_PIPELINE_START_FAILURES ? new PipelineStartFailureCapacityError().message : null;
  }

  recordStartFailure(definitionId: string, requestKey: string, note: string): Promise<void> {
    const failure = pipelineStartFailureSchema.parse({ definitionId, requestKey, note, at: new Date().toISOString() });
    return this.bots.serialize(async () => {
      const failures = await this.listStartFailures();
      if (failures.some((row) => row.definitionId === definitionId && row.requestKey === requestKey)) return;
      if (failures.length >= MAX_PIPELINE_START_FAILURES) throw new PipelineStartFailureCapacityError();
      const directory = join(await this.directory("runs"), "..");
      const path = join(directory, "start-failures.json");
      try {
        const details = await lstat(path);
        if (!details.isFile() || details.nlink !== 1) throw new Error("Refusing non-regular workflow start failure destination");
      } catch (error) { if (!missing(error)) throw error; }
      const temporary = join(directory, `start-failures.${randomUUID()}.tmp`);
      const handle = await open(temporary, constants.O_WRONLY | constants.O_CREAT | constants.O_EXCL | constants.O_NOFOLLOW, 0o600);
      try { await handle.writeFile(JSON.stringify(pipelineStartFailuresSchema.parse([...failures, failure])), "utf8"); }
      finally { await handle.close(); }
      await rename(temporary, path);
    });
  }

  startDiscussion(definition: PipelineDefinition, snapshots: PipelineBotSnapshot[], question: string, previous: string | null) {
    return this.bots.serialize(async () => {
      const runs = await this.listRuns();
      const history = runs.filter(run => run.definition.id === definition.id && run.requestKey.startsWith("team:"));
      if ((history[0]?.id ?? null) !== previous) throw new Error("Discussion changed. Review the latest reply first.");
      if (history.some(run => !["succeeded", "failed", "canceled"].includes(run.state) || run.attempts.some(a => a.terminationUnconfirmed))) throw new Error("Resolve the active discussion in Runs first.");
      if (runs.length >= MAX_PIPELINE_RUNS) throw new Error("Workflow history is full.");
      for (const snapshot of snapshots) {
        const current = await this.bots.get(snapshot.botId);
        if (!current.enabled || current.model !== snapshot.model || current.provider !== snapshot.provider) throw new Error("Team member changed. Review the roster.");
      }
      const discussion = history.slice(0, 2).reverse().flatMap(run => [String(run.inputs.question), ...run.instances.map(row => `${row.stepId}: ${row.result ?? row.state}`.slice(0, 2000))]);
      const run = createRun(definition, snapshots, { question, ...(discussion.length ? { discussion } : {}) }, `team:${definition.id}:${previous ?? "first"}`);
      await this.write("runs", run.id, run);
      return run;
    });
  }

  // The run record itself owns the request key: no separate index can commit without its reservation.
  start(id: string, inputs: PipelineInputs, key: string, snapshots: PipelineBotSnapshot[] | Record<string, PipelineBotSnapshot>, baseRef: string | null = null, expectedRevision?: number): Promise<{ run: PipelineRun; created: boolean }> {
    pipelineIdSchema.parse(id);
    return this.bots.serialize(async () => {
      const definition = (await this.listDefinitions()).find((candidate) => candidate.id === id);
      if (!definition) throw new Error(`Workflow definition ${id} does not exist`);
      if ((await this.listStartFailures()).some((row) => row.definitionId === id && row.requestKey === key)) throw new Error("This workflow occurrence previously failed to start; inspect its recorded failure and use a new owner request key");
      if (expectedRevision !== undefined && definition.revision !== expectedRevision) throw new Error("Workflow definition changed during snapshot preparation; review the current definition before starting");
      const values = effectiveInputs(definition, inputs);
      const runs = await this.listRuns();
      const existing = runs.find((run) => run.definition.id === id && run.requestKey === key);
      if (existing) {
        if (existing.definition.revision !== definition.revision || canonicalInputs(existing.inputs) !== canonicalInputs(values)) throw new Error("Request key conflicts with a different definition revision or effective inputs");
        return { run: existing, created: false };
      }
      if (runs.length >= MAX_PIPELINE_RUNS) throw new Error(`At most ${MAX_PIPELINE_RUNS} workflow runs are retained; unresolved records are never pruned automatically`);
      const run = createRun(definition, snapshots, values, key, undefined, undefined, baseRef);
      if (key.startsWith("watch:")) {
        const route = await new Routes(this.bots).owner(key.slice(6));
        const botId = specialist(definition);
        if (route.linked || route.destination !== `${id}:${definition.revision}` || run.bots[botId]?.provider !== "claude" || fingerprint([run.bots[botId]]) !== route.snapshot) throw new Error("Specialist changed since approval. Inspect this rule.");
      }
      await this.write("runs", run.id, run);
      if (key.startsWith("watch:")) await new Routes(this.bots).linked(key.slice(6));
      return { run, created: true };
    });
  }

  // Callbacks are synchronous pure transitions; never call another serialized store write inside one.
  mutateRun(id: string, expectedRevision: number | null, callback: (run: PipelineRun) => PipelineRun): Promise<PipelineRun> {
    return this.bots.serialize(async () => {
      const current = await this.getRun(id);
      if (expectedRevision !== null && expectedRevision !== current.revision) throw new Error("Workflow run revision changed; reload before acting");
      const next = validateRun(callback(structuredClone(current)));
      if (next.id !== current.id || next.createdAt !== current.createdAt || next.requestKey !== current.requestKey || next.baseRef !== current.baseRef || JSON.stringify(next.definition) !== JSON.stringify(current.definition) || JSON.stringify(next.bots) !== JSON.stringify(current.bots) || canonicalInputs(next.inputs) !== canonicalInputs(current.inputs)) throw new Error("Frozen workflow run identity, definition, inputs and bot snapshots cannot change");
      if (JSON.stringify(next) === JSON.stringify(current)) return current;
      if (current.requestKey.startsWith("watch:") && next.attempts.length > current.attempts.length) {
        const route = await new Routes(this.bots).owner(current.requestKey.slice(6));
        if (!route.linked || current.attempts.length || !current.bots[specialist(current.definition)]) throw new Error("Invalid specialist reservation.");
      }
      const saved = pipelineRunSchema.parse({ ...next, revision: current.revision + 1, updatedAt: new Date().toISOString() });
      await this.write("runs", id, saved);
      return saved;
    });
  }

  recover(): Promise<PipelineRun[]> {
    return this.bots.serialize(async () => {
      const runs = await this.listRuns();
      const recovered: PipelineRun[] = [];
      for (const current of runs) {
        const next = recoverRun(current);
        if (next === current) recovered.push(current);
        else {
          const saved = pipelineRunSchema.parse({ ...next, revision: current.revision + 1 });
          await this.write("runs", saved.id, saved);
          recovered.push(saved);
        }
      }
      return recovered;
    });
  }
}
