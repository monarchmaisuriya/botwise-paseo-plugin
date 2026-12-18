import { mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { Proposal } from "../shared/workflows";
import { AutomationStore } from "./automations";
import { ItemStore } from "./items";
import { ProposalStore } from "./proposals";
import type { Services } from "./rpc";
import { handleSlackAction, type SlackActionDeps } from "./slack-actions";
import { BotStore } from "./store";
import { decideProposal } from "./workflow-rpc";

let root: string;
let bots: BotStore;
let botId: string;
let proposals: ProposalStore;
const project = { projectId: "p1", projectDisplayName: "web-app", projectRootPath: "/Users/me/web-app" };
const change = (fields: Partial<Extract<Proposal["change"], { kind: "workspace" }>> = {}): Proposal["change"] => ({ kind: "workspace", projectId: "p1", projectName: "web-app", isolation: "worktree", branch: "fix-login", base: "main", title: "Fix login", prompt: "Fix the Safari redirect.", thread: "slack:T1:C1:1.1", requestedBy: "U1", ...fields });

function fakePaseo(fields: { projects?: unknown[]; agentFails?: boolean } = {}) {
  const createWorkspace = vi.fn(async (_input: unknown) => ({ id: "wks_1" }));
  const createAgent = vi.fn(async (_input: unknown) => {
    if (fields.agentFails) throw new Error("provider offline");
    return { id: "agent-1" };
  });
  const paseo = {
    projects: { list: async () => ({ projects: fields.projects ?? [project] }) },
    workspaces: { create: createWorkspace, ref: () => ({ agents: { create: createAgent } }) },
    providers: { waitForReady: async () => ({ entries: [{ provider: "claude", modes: [{ id: "auto" }, { id: "default" }] }] }) },
  };
  return { paseo, createWorkspace, createAgent };
}
const services = () => ({ getStore: async () => bots, getStores: async () => ({ bots, items: new ItemStore(bots), automations: new AutomationStore(bots) }), runAutomationNow: async () => true }) as unknown as Services;

beforeEach(async () => {
  root = await mkdtemp(join(tmpdir(), "botwise-slack-actions-"));
  bots = new BotStore(root);
  botId = (await bots.save({ name: "Scout", purpose: "Fix bugs", provider: "claude", model: "test", modeId: null, cwd: "/tmp", enabled: true })).id;
  proposals = new ProposalStore(bots);
});
afterEach(async () => { await rm(root, { recursive: true, force: true }); });

describe("approving a workspace request", () => {
  it("creates the workspace on a new branch and starts one agent with the prompt, tagged so it gets no bot tools", async () => {
    const row = await proposals.create(botId, "chat", "Workspace", change());
    const { paseo, createWorkspace, createAgent } = fakePaseo();
    const decided = await decideProposal(services(), paseo as never, botId, row.id, "approve");
    expect(decided).toMatchObject({ state: "applied", result: "Workspace Fix login created in web-app; agent started." });
    const metadata = { botwise: { botId, source: "slack-workspace", proposal: row.id } };
    expect(createWorkspace).toHaveBeenCalledWith({ source: { kind: "worktree", projectId: "p1", cwd: "/Users/me/web-app", action: "branch-off", branchName: "fix-login", baseBranch: "main" }, title: "Fix login", background: false, metadata });
    expect(createAgent).toHaveBeenCalledWith(expect.objectContaining({ prompt: "Fix the Safari redirect.", idempotencyKey: `botwise-slack-workspace:${row.id}`, metadata, config: expect.objectContaining({ modeId: "auto" }) }));
    await decideProposal(services(), paseo as never, botId, row.id, "approve");
    expect(createWorkspace).toHaveBeenCalledTimes(1);
  });

  it("uses the project's own folder for a directory request", async () => {
    const row = await proposals.create(botId, "chat", "Workspace", change({ isolation: "directory", branch: null, base: null }));
    const { paseo, createWorkspace } = fakePaseo();
    await decideProposal(services(), paseo as never, botId, row.id, "approve");
    expect(createWorkspace.mock.calls[0]![0]).toMatchObject({ source: { kind: "directory", path: "/Users/me/web-app", projectId: "p1" } });
  });

  it("creates nothing when the project is gone or the bot is paused, and ends uncertain without replaying", async () => {
    const gone = await proposals.create(botId, "chat", "Workspace", change());
    const { paseo, createWorkspace } = fakePaseo({ projects: [] });
    expect((await decideProposal(services(), paseo as never, botId, gone.id, "approve")).result).toContain("web-app is no longer in Paseo");
    await bots.patch(botId, { enabled: false });
    const paused = await proposals.create(botId, "chat", "Workspace", change({ branch: "other" }));
    expect((await decideProposal(services(), fakePaseo().paseo as never, botId, paused.id, "approve")).state).toBe("uncertain");
    expect(createWorkspace).not.toHaveBeenCalled();
  });

  it("names the created workspace when its agent could not start", async () => {
    const row = await proposals.create(botId, "chat", "Workspace", change());
    const decided = await decideProposal(services(), fakePaseo({ agentFails: true }).paseo as never, botId, row.id, "approve");
    expect(decided.state).toBe("uncertain");
    expect(decided.result).toContain("Workspace wks_1 created; agent not started: provider offline");
    expect(decided.result).not.toContain("agent started.");
  });
});

describe("proposed changes this version does not know", () => {
  it("leaves rows of an unknown kind out of the list and keeps them on disk, and refuses a damaged known row", async () => {
    const row = await proposals.create(botId, "chat", "Workspace", change());
    const path = join(bots.dir(botId), "proposals.json");
    const future = { id: "f1", botId, agentId: "chat", title: "Future", change: { kind: "teleport" }, before: null, state: "pending", createdAt: new Date().toISOString(), result: null };
    await writeFile(path, JSON.stringify([...(await proposals.list(botId)), future]));
    expect((await proposals.list(botId)).map((entry) => entry.id)).toEqual([row.id]);
    await proposals.decide(botId, row.id, "reject", async () => "");
    expect(JSON.stringify(JSON.parse(await (await import("node:fs/promises")).readFile(path, "utf8")))).toContain("teleport");
    await writeFile(path, JSON.stringify([{ ...future, change: { kind: "skill" } }]));
    await expect(proposals.list(botId)).rejects.toThrow("Cannot read");
  });

  it("removes only workspace requests before a downgrade", async () => {
    await proposals.create(botId, "chat", "Workspace", change());
    await proposals.create(botId, "chat", "Skill", { kind: "skill", change: { action: "save", id: "review", text: "Review", revision: "" } });
    expect(await proposals.removeWorkspaceRequests(botId)).toBe(1);
    expect((await proposals.list(botId)).map((entry) => entry.change.kind)).toEqual(["skill"]);
  });
});

describe("Slack buttons", () => {
  const deps = (decide = vi.fn<SlackActionDeps["decide"]>()) => ({
    dmUser: vi.fn(async () => undefined), settle: vi.fn(async () => undefined), proposals: (id: string) => proposals.list(id), decide, answered: vi.fn(), log: vi.fn(),
  });
  const click = (value: string, fromOwner = true) => ({ userId: fromOwner ? "UOWNER" : "UOTHER", teamId: "T1", value, channel: "D1", ts: "9.9", fromOwner });

  it("changes nothing when someone other than the owner presses Approve, and tells them", async () => {
    const row = await proposals.create(botId, "chat", "Workspace", change());
    const d = deps();
    await handleSlackAction(click(`ws:approve:${botId}:${row.id}`, false), fakePaseo().paseo as never, d);
    expect(d.decide).not.toHaveBeenCalled();
    expect(d.dmUser).toHaveBeenCalledWith("UOTHER", "Only the owner can answer this.");
    expect((await proposals.list(botId))[0]!.state).toBe("pending");
  });

  it("approves once for the owner and replaces the message; a second press says it was answered", async () => {
    const row = await proposals.create(botId, "chat", "Workspace", change());
    const { paseo, createWorkspace } = fakePaseo();
    const d = deps(vi.fn((api, bot, id, choice) => decideProposal(services(), api, bot, id, choice)));
    await handleSlackAction(click(`ws:approve:${botId}:${row.id}`), paseo as never, d);
    expect(d.settle).toHaveBeenLastCalledWith("D1", "9.9", "Approved. Workspace Fix login created in web-app; agent started.");
    await handleSlackAction(click(`ws:approve:${botId}:${row.id}`), paseo as never, d);
    expect(d.settle).toHaveBeenLastCalledWith("D1", "9.9", expect.stringContaining("Already answered: applied."));
    expect(createWorkspace).toHaveBeenCalledTimes(1);
  });

  it("denies for the owner", async () => {
    const row = await proposals.create(botId, "chat", "Workspace", change());
    const d = deps(vi.fn((api, bot, id, choice) => decideProposal(services(), api, bot, id, choice)));
    await handleSlackAction(click(`ws:deny:${botId}:${row.id}`), fakePaseo().paseo as never, d);
    expect((await proposals.list(botId))[0]!.state).toBe("rejected");
    expect(d.settle).toHaveBeenLastCalledWith("D1", "9.9", "Denied: Workspace.");
  });

  it("ignores a button pointing at another kind of change or a malformed bot id", async () => {
    const skill = await proposals.create(botId, "chat", "Skill", { kind: "skill", change: { action: "save", id: "review", text: "Review", revision: "" } });
    const d = deps();
    await handleSlackAction(click(`ws:approve:${botId}:${skill.id}`), fakePaseo().paseo as never, d);
    await handleSlackAction(click(`ws:approve:../../x:${skill.id}`), fakePaseo().paseo as never, d);
    expect(d.decide).not.toHaveBeenCalled();
    expect(d.settle).toHaveBeenCalledWith("D1", "9.9", "This request no longer exists.");
  });

  it("answers a waiting permission request once, and reports one answered elsewhere", async () => {
    const respond = vi.fn(async () => undefined);
    let pending = [{ id: "r1", kind: "tool", name: "Bash", detail: { type: "shell", command: "npm test" } }];
    const ref = { refresh: async () => ({}), get metadata() { return { botwise: { botId } }; }, get pendingPermissions() { return pending; }, respondToPermission: respond, cwd: "/tmp" };
    const paseo = { agents: { ref: () => ref } };
    const d = deps();
    await handleSlackAction(click("perm:allow:chat-9:r1"), paseo as never, d);
    expect(respond).toHaveBeenCalledWith({ requestId: "r1", response: { behavior: "allow" } });
    expect(d.settle).toHaveBeenLastCalledWith("D1", "9.9", "Allowed.");
    pending = [];
    await handleSlackAction(click("perm:deny:chat-9:r1"), paseo as never, d);
    expect(respond).toHaveBeenCalledTimes(1);
    expect(d.settle).toHaveBeenLastCalledWith("D1", "9.9", expect.stringContaining("Already answered"));
  });
});
