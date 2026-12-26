import { z } from "zod";
import { githubRequest } from "./github";
import type { Bot } from "../../shared/bots";

type PrInput = { bot: Pick<Bot, "enabled" | "connectors">; command: string; fetcher: typeof fetch; token: string; confirmed: boolean; expectedPreview?: string };

export async function pullRequest({ bot, command, fetcher, token, confirmed, expectedPreview }: PrInput): Promise<{ text: string; confirm?: boolean }> {
  const match = /^pr +(show|ci|review) +([a-z0-9][a-z0-9-]{0,38}\/[\w.-]{1,100})#([1-9]\d{0,14})(?: +([a-z0-9][a-z0-9-]{0,38}))?$/i.exec(command.trim());
  if (!match || /\/\.{1,2}$/.test(match[2]) || (match[1].toLowerCase() === "review") !== Boolean(match[4])) {
    throw new Error("Use pr show owner/repo#42, pr ci owner/repo#42 or pr review owner/repo#42 reviewer.");
  }
  const [, verb, repo, number, reviewer] = match;
  const github = bot.connectors.github;
  if (!bot.enabled || !github?.on || !github.repos.some((allowed) => allowed.toLowerCase() === repo.toLowerCase())) {
    throw new Error("This GitHub repository is not enabled for this bot.");
  }
  const target = `${repo}#${number}`;
  const path = `/repos/${repo}/pulls/${number}`;
  const signal = AbortSignal.timeout(15_000);
  const bounded: typeof fetch = (url, init) => fetcher(url, { ...init, signal, redirect: "error" });
  if (reviewer) {
    const text = `Request a review from ${reviewer} on ${target}?`;
    if (!confirmed) return { text, confirm: true };
    if (expectedPreview !== text) throw new Error("Review request changed. Start again.");
    try {
      const result = await githubRequest(bounded, token, `${path}/requested_reviewers`, { method: "POST", body: { reviewers: [reviewer] } });
      if (result.status !== 201) throw new Error("Unexpected GitHub review response.");
    } catch {
      throw new Error("GitHub review outcome unknown. Check the pull request before repeating.");
    }
    return { text: `Requested a review from ${reviewer} on ${target}.` };
  }
  async function read<T>(url: string, schema: z.ZodType<T>): Promise<T> {
    try {
      const result = await githubRequest(bounded, token, url);
      return schema.parse(result.data);
    } catch {
      throw new Error("Could not read GitHub data. Check the pull request and repository permissions.");
    }
  }
  const label = z.string().transform((value) => value.replace(/\s+/g, " ").slice(0, 120));
  const count = z.number().int().nonnegative();
  if (verb.toLowerCase() === "show") {
    const changes = { additions: count, deletions: count };
    const pr = await read(path, z.object({ title: label, changed_files: count, ...changes }));
    const files = await read(`${path}/files?per_page=8`, z.array(z.object({ filename: label, status: label, ...changes })).max(8));
    const summary = `${target} ${pr.title}\n${files.length} of ${pr.changed_files} files (+${pr.additions}/-${pr.deletions})`;
    return { text: [summary, ...files.map((file) => `${file.status} ${file.filename} (+${file.additions}/-${file.deletions})`)].join("\n") };
  }
  const { head } = await read(path, z.object({ head: z.object({ sha: z.string().regex(/^[0-9a-f]{40}$/i) }) }));
  const commit = `/repos/${repo}/commits/${head.sha}`;
  const state = z.string().regex(/^[a-z_]{1,32}$/);
  const [checks, statuses] = await Promise.all([
    read(`${commit}/check-runs?per_page=8`, z.object({ total_count: count, check_runs: z.array(z.object({ name: label, status: state, conclusion: state.nullable() })).max(8) })),
    read(`${commit}/status?per_page=8`, z.object({ total_count: count, statuses: z.array(z.object({ context: label, state })).max(8) })),
  ]);
  return { text: [
    `${target} at ${head.sha.slice(0, 8)}`,
    `${checks.check_runs.length} of ${checks.total_count} checks`,
    ...checks.check_runs.map((check) => `${check.name}: ${check.conclusion ?? check.status}`),
    `${statuses.statuses.length} of ${statuses.total_count} commit statuses`,
    ...statuses.statuses.map((status) => `${status.context}: ${status.state}`),
  ].join("\n") };
}
