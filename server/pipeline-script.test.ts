import { mkdtemp, readFile, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, expect, it } from "vitest";
import { runPipelineScript, type ScriptSpec } from "./pipeline-script";

let cwd: string;
beforeEach(async () => { cwd = await mkdtemp(join(tmpdir(), "botwise-script-")); });
afterEach(async () => { await rm(cwd, { recursive: true, force: true }); });
const spec = (cwd: string, source: string): ScriptSpec => ({ executable: process.execPath, args: ["-e", source], cwd, timeoutSeconds: 5, scriptAllowed: true });

it("passes input as JSON stdin without interpreting arguments", async () => {
  const result = await runPipelineScript(spec(cwd, "process.stdin.on('data',b=>process.stdout.write(b))"), { topic: "literal $HOME" }, new AbortController().signal);
  expect(result).toEqual({ outcome: "succeeded", result: '{"topic":"literal $HOME"}' });
});

it("refuses an owner-unapproved script before dispatch", async () => {
  await expect(runPipelineScript({ ...spec(cwd, "process.stdout.write('not allowed')"), scriptAllowed: false }, {}, new AbortController().signal)).rejects.toThrow("Authorize this script");
});

it("reports a nonzero exit as failed execution", async () => {
  const result = await runPipelineScript(spec(cwd, "process.stderr.write('synthetic failure');process.exitCode=2"), {}, new AbortController().signal);
  expect(result).toEqual({ outcome: "failed", result: "synthetic failure" });
});

it("does not inherit the daemon environment", async () => {
  const result = await runPipelineScript(spec(cwd, "process.stdout.write(String(process.env.HOME))"), {}, new AbortController().signal);
  expect(result.result).toBe("undefined");
});

it("terminates an over-output script without saving unbounded data", async () => {
  const result = await runPipelineScript(spec(cwd, "process.stdout.write('x'.repeat(100000))"), {}, new AbortController().signal);
  expect(result.outcome).toBe("failed");
  expect(result.result).toContain("output exceeded");
  expect(result.result.length).toBeLessThanOrEqual(64_000);
});

it("bounds a script that never exits", async () => {
  const result = await runPipelineScript({ ...spec(cwd, "setInterval(()=>{},1000)"), timeoutSeconds: 1 }, {}, new AbortController().signal);
  expect(result.outcome).toBe("failed");
  expect(result.result).toContain("time limit reached");
});

it("does not dispatch after cancellation", async () => {
  const controller = new AbortController();
  controller.abort();
  const result = await runPipelineScript(spec(cwd, "process.stdout.write('not started')"), {}, controller.signal);
  expect(result).toEqual({ outcome: "canceled", result: "Canceled before script dispatch." });
});

it("refuses oversized input before dispatch", async () => {
  await expect(runPipelineScript(spec(cwd, "process.stdout.write('not started')"), { text: "x".repeat(256_001) }, new AbortController().signal)).rejects.toThrow("input exceeds");
});

it("observes cancellation that arrives during dispatch validation", async () => {
  const controller = new AbortController();
  const running = runPipelineScript(spec(cwd, "setInterval(()=>{},1000)"), {}, controller.signal);
  controller.abort();
  expect((await running).outcome).toBe("canceled");
});

it("does not report success while an owned background descendant is still alive", async () => {
  const pidFile = join(cwd, "descendant.pid");
  const source = "const{spawn}=require('node:child_process');const fs=require('node:fs');const c=spawn(process.execPath,['-e','setTimeout(()=>{},1800)'],{stdio:'ignore'});fs.writeFileSync(process.argv[1],String(c.pid));c.unref();";
  const result = await runPipelineScript({ ...spec(cwd, source), args: ["-e", source, pidFile], timeoutSeconds: 1 }, {}, new AbortController().signal);
  const pid = Number(await readFile(pidFile, "utf8"));
  let alive = false;
  try { process.kill(pid, 0); alive = true; } catch (error) { expect((error as NodeJS.ErrnoException).code).toBe("ESRCH"); }
  expect(result.outcome, result.result).not.toBe("succeeded");
  expect(alive, "The recorded descendant must not remain running after completion").toBe(false);
});
