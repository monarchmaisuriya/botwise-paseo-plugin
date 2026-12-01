import type { InboundEvent } from "./router";

// GitHub, polled: for each repo a bot listens to, new issue and pull request comments since the last poll
// (GET /repos/{owner}/{repo}/issues/comments?since=), with ETags so an unchanged repo costs no rate limit. A comment
// asks a bot when one of its lines starts with "/<handle>". GitHub does not notify you of your own comments, so
// notifications cannot be used; polling comments sees the owner's too.
type Fetch = typeof fetch;

export type GithubComment = { id: number; body: string | null; html_url: string; issue_url: string; user: { login: string; type?: string } | null; created_at: string; updated_at: string };

export async function githubRequest<T>(fetcher: Fetch, token: string, path: string, init: { method?: string; body?: unknown; etag?: string } = {}): Promise<{ status: number; etag: string | null; data: T | null; next: string | null }> {
  const response = await fetcher(`https://api.github.com${path}`, {
    method: init.method ?? "GET",
    headers: {
      Authorization: `Bearer ${token}`,
      Accept: "application/vnd.github+json",
      "X-GitHub-Api-Version": "2022-11-28",
      ...(init.etag ? { "If-None-Match": init.etag } : {}),
      ...(init.body ? { "Content-Type": "application/json" } : {}),
    },
    ...(init.body ? { body: JSON.stringify(init.body) } : {}),
  });
  if (response.status === 304) return { status: 304, etag: init.etag ?? null, data: null, next: null };
  if (response.status === 401) throw new Error("GitHub refused the login (401). Reconnect GitHub.");
  // 403 is rate limiting only with these headers; otherwise it means no access
  // (https://docs.github.com/en/rest/using-the-rest-api/rate-limits-for-the-rest-api).
  if (response.status === 429 || (response.status === 403 && (response.headers.get("x-ratelimit-remaining") === "0" || response.headers.has("retry-after")))) throw new Error(`GitHub is rate limiting (${response.status}); it will retry on the next poll.`);
  if (response.status === 403 || response.status === 404) throw new Error(`GitHub: no access to ${path.split("?")[0].replace(/^\/repos\//, "").replace(/\/issues.*$/, "")} (${response.status}).`);
  if (!response.ok) throw new Error(`GitHub ${path.split("?")[0]} answered ${response.status}.`);
  const next = /<https:\/\/api\.github\.com([^>]+)>;\s*rel="next"/.exec(response.headers.get("link") ?? "")?.[1] ?? null;
  return { status: response.status, etag: response.headers.get("etag"), data: (await response.json()) as T, next };
}

export function handleOf(text: string): string | null {
  for (const line of text.split("\n")) {
    const match = /^\s*\/([a-z0-9][a-z0-9-]{0,39})\b/i.exec(line);
    if (match) return match[1];
  }
  return null;
}

export function githubToEvent(repo: string, comment: GithubComment, owner: string): InboundEvent | null {
  const body = comment.body ?? "";
  const handle = handleOf(body);
  if (!handle || !comment.user || comment.user.type === "Bot") return null;
  const number = /\/issues\/(\d+)$/.exec(comment.issue_url)?.[1];
  if (!number) return null;
  return {
    kind: "github",
    thread: `github:${repo.toLowerCase()}#${number}`,
    where: `${repo}#${number}`,
    url: comment.html_url,
    senderId: comment.user.login,
    senderName: comment.user.login,
    fromOwner: comment.user.login.toLowerCase() === owner.toLowerCase(),
    text: body,
    handle,
    scope: repo,
  };
}

// Neutralizes @mentions so a reply never pings people or teams, and lines starting with "/" so a reply never reads as a
// request to a bot.
export function neutralizeGithub(text: string): string {
  return neutralizeCommands(text.replace(/(^|[^\w`])@([\w-]+(\/[\w-]+)?)/g, "$1@\u200b$2"));
}

export function neutralizeCommands(text: string): string {
  return text.replace(/^(\s*)\//gm, "$1\u200b/");
}

export async function githubReply(fetcher: Fetch, token: string, thread: string, text: string): Promise<number> {
  const match = /^github:([^#]+)#(\d+)$/.exec(thread);
  if (!match) throw new Error("This chat did not come from a GitHub issue.");
  const result = await githubRequest<{ id: number }>(fetcher, token, `/repos/${match[1]}/issues/${match[2]}/comments`, { method: "POST", body: { body: neutralizeGithub(text).slice(0, 10_000) } });
  return result.data!.id;
}
