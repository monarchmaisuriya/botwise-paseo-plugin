import { handleOf, neutralizeCommands } from "./github";
import type { InboundEvent } from "./router";

// Jira Cloud, polled with the owner's Atlassian email and API token (basic auth,
// https://developer.atlassian.com/cloud/jira/platform/basic-auth-for-rest-apis/): every minute, the issues updated in the
// bots' projects since the last poll (POST /rest/api/3/search/jql), then each one's newest comments. A comment asks a bot
// when one of its lines starts with "/<handle>".
type Fetch = typeof fetch;

export type JiraAuth = { site: string; email: string; token: string };

export async function jiraRequest<T>(fetcher: Fetch, auth: JiraAuth, path: string, init: { method?: string; body?: unknown } = {}): Promise<T> {
  const response = await fetcher(`https://${auth.site}${path}`, {
    method: init.method ?? "GET",
    headers: { Authorization: `Basic ${Buffer.from(`${auth.email}:${auth.token}`).toString("base64")}`, Accept: "application/json", ...(init.body ? { "Content-Type": "application/json" } : {}) },
    ...(init.body ? { body: JSON.stringify(init.body) } : {}),
  });
  if (response.status === 401 || response.status === 403) throw new Error(`Jira refused the login (${response.status}). Check the email and API token.`);
  if (response.status === 429) throw new Error("Jira is rate limiting; it will retry on the next poll.");
  if (!response.ok) throw new Error(`Jira ${path.split("?")[0]} answered ${response.status}.`);
  return (await response.json()) as T;
}

// Atlassian Document Format to plain text: enough for comments people write.
export function adfText(node: unknown): string {
  if (!node || typeof node !== "object") return "";
  const value = node as { type?: string; text?: string; content?: unknown[]; attrs?: { text?: string } };
  if (value.type === "text") return value.text ?? "";
  if (value.type === "mention") return value.attrs?.text ?? "";
  if (value.type === "hardBreak") return "\n";
  const inner = (value.content ?? []).map(adfText).join("");
  return ["paragraph", "heading", "listItem", "codeBlock", "blockquote"].includes(value.type ?? "") ? `${inner}\n` : inner;
}

export function toAdf(text: string): unknown {
  return { type: "doc", version: 1, content: text.split(/\n{2,}/).map((block) => ({ type: "paragraph", content: block.split("\n").flatMap((line, index) => [...(index ? [{ type: "hardBreak" }] : []), ...(line ? [{ type: "text", text: line }] : [])]) })) };
}

export type JiraComment = { id: string; author?: { accountId: string; displayName: string }; body: unknown; created: string };

export function jiraToEvent(site: string, issue: { key: string; fields: { summary?: string; project?: { key: string } } }, comment: JiraComment, ownerId: string): InboundEvent | null {
  const text = adfText(comment.body).trim();
  const handle = handleOf(text);
  if (!handle || !comment.author) return null;
  return {
    kind: "jira",
    thread: `jira:${issue.key}`,
    where: `${issue.key}${issue.fields.summary ? ` ${issue.fields.summary.slice(0, 80)}` : ""}`,
    url: `https://${site}/browse/${issue.key}`,
    senderId: comment.author.accountId,
    senderName: comment.author.displayName,
    fromOwner: comment.author.accountId === ownerId,
    text,
    handle,
    scope: issue.fields.project?.key ?? issue.key.split("-")[0],
  };
}

export async function jiraReply(fetcher: Fetch, auth: JiraAuth, thread: string, text: string): Promise<string> {
  const key = /^jira:([A-Z][A-Z0-9_]*-\d+)$/.exec(thread)?.[1];
  if (!key) throw new Error("This chat did not come from a Jira issue.");
  const result = await jiraRequest<{ id: string }>(fetcher, auth, `/rest/api/3/issue/${key}/comment`, { method: "POST", body: { body: toAdf(neutralizeCommands(text).slice(0, 10_000)) } });
  return result.id;
}
