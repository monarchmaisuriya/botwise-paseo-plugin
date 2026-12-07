import { spawn } from "node:child_process";
import { isAbsolute } from "node:path";
import { access, realpath, stat } from "node:fs/promises";
import { constants } from "node:fs";

export type ScriptSpec = { executable: string; args: string[]; cwd: string; timeoutSeconds: number; scriptAllowed: boolean };
export type ScriptResult = { outcome: "succeeded" | "failed" | "canceled" | "unknown"; result: string };

export async function runPipelineScript(spec: ScriptSpec, payload: unknown, signal: AbortSignal): Promise<ScriptResult> {
  if (process.platform === "win32") throw new Error("Workflow scripts require POSIX process-group lifecycle support on this host.");
  if (!spec.scriptAllowed) throw new Error("Authorize this script in the workflow editor before running it.");
  if (!isAbsolute(spec.executable) || spec.executable.includes("\0")) throw new Error("Script executable must be an absolute path without NUL characters.");
  if (spec.args.length > 32 || spec.args.some((arg) => arg.length > 2_000 || arg.includes("\0"))) throw new Error("Script arguments exceed the bounded argument list.");
  if (!Number.isInteger(spec.timeoutSeconds) || spec.timeoutSeconds < 1 || spec.timeoutSeconds > 3_600) throw new Error("Script timeout must be 1-3600 seconds.");
  const cwd = await realpath(spec.cwd);
  if (!(await stat(cwd)).isDirectory()) throw new Error("Workflow working folder must be a directory.");
  const executable = await realpath(spec.executable);
  if (!(await stat(executable)).isFile()) throw new Error("Script executable must be a regular file.");
  await access(executable, constants.X_OK);
  const input = JSON.stringify(payload);
  if (Buffer.byteLength(input) > 256_000) throw new Error("Step input exceeds 256 KB; reduce inputs or predecessor reports.");
  if (signal.aborted) return { outcome: "canceled", result: "Canceled before script dispatch." };
  return new Promise((resolve) => {
    const child = spawn(executable, spec.args, { cwd, shell: false, detached: process.platform !== "win32", windowsHide: true, env: { PATH: "/usr/bin:/bin", LANG: "C.UTF-8" }, stdio: ["pipe", "pipe", "pipe"] });
    let output = "", bytes = 0, reason: string | null = null, settled = false;
    let stopTimer: ReturnType<typeof setTimeout> | undefined;
    let groupTimer: ReturnType<typeof setTimeout> | undefined;
    const finish = (outcome: ScriptResult["outcome"], message: string) => {
      if (settled) return;
      settled = true;
      clearTimeout(timeout);
      clearTimeout(stopTimer);
      clearTimeout(groupTimer);
      signal.removeEventListener("abort", abort);
      resolve({ outcome, result: message.slice(0, 64_000) });
    };
    const stop = (message: string) => {
      if (reason) return;
      reason = message;
      try {
        if (process.platform !== "win32" && child.pid) process.kill(-child.pid, "SIGKILL");
        else child.kill("SIGKILL");
      } catch (error) {
        if ((error as NodeJS.ErrnoException).code !== "ESRCH") { finish("unknown", `${message} Termination could not be confirmed.`); return; }
      }
      stopTimer = setTimeout(() => finish("unknown", `${message} Process close was not observed; inspect execution before repeating.`), 2_000);
    };
    const abort = () => stop("Cancellation requested.");
    const timeout = setTimeout(() => stop("Script time limit reached."), spec.timeoutSeconds * 1_000);
    const append = (chunk: Buffer) => {
      bytes += chunk.length;
      if (bytes > 64_000) { stop("Script output exceeded 64 KB."); return; }
      output += chunk.toString("utf8");
    };
    child.stdout.on("data", append);
    child.stderr.on("data", append);
    child.stdin.on("error", (error: NodeJS.ErrnoException) => { if (error.code !== "EPIPE") stop(`Script input failed: ${error.message}`); });
    child.on("error", (error) => finish("failed", `Script could not start: ${error.message}`));
    child.on("close", (code) => {
      const groupAlive = () => {
        if (!child.pid) return false;
        try { process.kill(-child.pid, 0); return true; } catch (error) {
          if ((error as NodeJS.ErrnoException).code === "ESRCH") return false;
          throw error;
        }
      };
      const complete = () => reason ? finish(signal.aborted ? "canceled" : "failed", `${reason}\n${output}`) : finish(code === 0 ? "succeeded" : "failed", output.trim() || `Script exited with code ${code ?? "unknown"}.`);
      try {
        if (!groupAlive()) { complete(); return; }
        reason ??= "Script exited while owned descendant processes remained; those processes were terminated.";
        try { process.kill(-child.pid!, "SIGKILL"); } catch (error) {
          if ((error as NodeJS.ErrnoException).code === "ESRCH") { complete(); return; }
          throw error;
        }
        const deadline = Date.now() + 2_000;
        const confirmGroup = () => {
          try {
            if (!groupAlive()) { complete(); return; }
            if (Date.now() >= deadline) { finish("unknown", "Owned script process-group termination could not be confirmed; inspect execution before repeating."); return; }
            groupTimer = setTimeout(confirmGroup, 20);
          } catch (error) { finish("unknown", `Owned script process-group state could not be inspected; do not repeat automatically. ${error instanceof Error ? error.message : String(error)}`); }
        };
        confirmGroup();
      } catch (error) { finish("unknown", `Owned script descendants could not be terminated or inspected; do not repeat automatically. ${error instanceof Error ? error.message : String(error)}`); }
    });
    signal.addEventListener("abort", abort, { once: true });
    if (signal.aborted) abort();
    child.stdin.end(input);
  });
}
