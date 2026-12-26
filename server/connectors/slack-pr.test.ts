import { expect, it, vi } from "vitest";
import { pullRequest } from "./slack-pr";

const github = { on: true, handle: "scout", repos: ["Acme/web"] };
const bot = { enabled: true, connectors: { github } };
const input = { bot, token: "dummy", confirmed: false };

it.each([
  ["pr show other/web#1", bot],
  ["pr ci acme/web#1", { ...bot, enabled: false }],
  ["pr review acme/web#1 dev", { ...bot, connectors: { github: { ...github, on: false } } }],
  ["pr review acme/web#1 dev", { ...bot, connectors: { github: { ...github, repos: [] } } }],
])("refuses an unlisted repository or disabled bot before contacting GitHub for %s", async (command, selected) => {
  const fetcher = vi.fn<typeof fetch>();
  await expect(pullRequest({ ...input, bot: selected, command, fetcher, confirmed: true })).rejects.toThrow("not enabled");
  expect(fetcher).not.toHaveBeenCalled();
});

it("requires the same review preview before sending a single request", async () => {
  const fetcher = vi.fn<typeof fetch>().mockResolvedValue(Response.json({ number: 42 }, { status: 201 }));
  const request = { ...input, fetcher, command: "pr review acme/web#42 dev" };
  const preview = await pullRequest(request);
  expect(preview).toEqual({ text: "Request a review from dev on acme/web#42?", confirm: true });
  await expect(pullRequest({ ...request, confirmed: true, expectedPreview: "different" })).rejects.toThrow("changed");
  expect(fetcher).not.toHaveBeenCalled();
  const result = await pullRequest({ ...request, confirmed: true, expectedPreview: preview.text });
  expect(result.text).toContain("Requested a review from dev on acme/web#42");
  expect(fetcher).toHaveBeenCalledTimes(1);
  expect(fetcher).toHaveBeenCalledWith("https://api.github.com/repos/acme/web/pulls/42/requested_reviewers", expect.objectContaining({
    method: "POST", body: '{"reviewers":["dev"]}', redirect: "error", signal: expect.any(AbortSignal),
    headers: expect.objectContaining({ "X-GitHub-Api-Version": "2022-11-28" }),
  }));
});

it("does not echo credentials or retry an ambiguous GitHub review", async () => {
  const fetcher = vi.fn<typeof fetch>().mockRejectedValue(new Error("dummy credential"));
  const request = { ...input, fetcher, command: "pr review acme/web#42 dev", confirmed: true, expectedPreview: "Request a review from dev on acme/web#42?" };
  await expect(pullRequest(request)).rejects.toThrow(/^GitHub review outcome unknown\. Check the pull request before repeating\.$/);
  expect(fetcher).toHaveBeenCalledTimes(1);
});

it("shows a bounded file summary with totals and no patch content", async () => {
  const fetcher = vi.fn<typeof fetch>()
    .mockResolvedValueOnce(Response.json({ title: "Fix queue", changed_files: 10, additions: 24, deletions: 12 }))
    .mockResolvedValueOnce(Response.json([{ filename: "queue.ts", additions: 3, deletions: 1, status: "modified", patch: "private body" }]));
  const result = await pullRequest({ ...input, command: "pr show acme/web#42", fetcher });
  expect(result.text).toContain("Fix queue");
  expect(result.text).toContain("1 of 10 files (+24/-12)");
  expect(result.text).toContain("modified queue.ts (+3/-1)");
  expect(result.text).not.toContain("private body");
  expect(fetcher).toHaveBeenLastCalledWith("https://api.github.com/repos/acme/web/pulls/42/files?per_page=8", expect.objectContaining({ redirect: "error" }));
});

it("reads checks and statuses on the same PR head and labels partial results", async () => {
  const fetcher = vi.fn<typeof fetch>()
    .mockResolvedValueOnce(Response.json({ head: { sha: "0123456789abcdef0123456789abcdef01234567" } }))
    .mockResolvedValueOnce(Response.json({ total_count: 9, check_runs: [{ name: "Tests", status: "completed", conclusion: "failure" }, { name: "Lint", status: "queued", conclusion: null }] }))
    .mockResolvedValueOnce(Response.json({ total_count: 1, statuses: [{ context: "Build", state: "success" }] }));
  const result = await pullRequest({ ...input, command: "pr ci acme/web#42", fetcher });
  expect(result.text).toContain("2 of 9 checks");
  expect(result.text).toContain("Tests: failure");
  expect(result.text).toContain("Lint: queued");
  expect(result.text).toContain("Build: success");
  expect(fetcher.mock.calls.map(([url]) => url)).toEqual([
    "https://api.github.com/repos/acme/web/pulls/42",
    "https://api.github.com/repos/acme/web/commits/0123456789abcdef0123456789abcdef01234567/check-runs?per_page=8",
    "https://api.github.com/repos/acme/web/commits/0123456789abcdef0123456789abcdef01234567/status?per_page=8",
  ]);
});
