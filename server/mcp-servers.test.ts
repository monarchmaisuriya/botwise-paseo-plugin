import { mkdir, mkdtemp, rm, stat, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { BotStore } from "./store";
import { BotMcpServers, importable, mcpServersFor, RESERVED_MCP_NAMES, safeTarget } from "./mcp-servers";

let root: string;
let home: string;
let bots: BotStore;
let servers: BotMcpServers;
let botId: string;
beforeEach(async () => {
  root = await mkdtemp(join(tmpdir(), "botwise-mcp-"));
  home = await mkdtemp(join(tmpdir(), "botwise-mcp-home-"));
  bots = new BotStore(root);
  servers = new BotMcpServers(bots);
  botId = (await bots.save({ name: "Scout", purpose: "x", provider: "claude", model: "m", modeId: null, cwd: "/scratch", enabled: true })).id;
});
afterEach(async () => { await rm(root, { recursive: true, force: true }); await rm(home, { recursive: true, force: true }); });

describe("a bot's MCP servers", () => {
  it("saves, lists, toggles and removes servers in a private file", async () => {
    await servers.save(botId, "notion", { type: "http", url: "https://mcp.notion.com/mcp" });
    await servers.save(botId, "files", { type: "stdio", command: "npx", args: ["-y", "fs-mcp"], env: { ROOT: "/tmp" } });
    expect((await servers.list(botId)).map((row) => ({ name: row.name, enabled: row.enabled }))).toEqual([{ name: "files", enabled: true }, { name: "notion", enabled: true }]);
    expect((await stat(join(bots.dir(botId), "mcp.json"))).mode & 0o777).toBe(0o600);
    await servers.setEnabled(botId, "files", false);
    expect(Object.keys(await mcpServersFor(servers, botId, { source: "app" }))).toEqual(["notion"]);
    await servers.remove(botId, "notion");
    expect(await servers.list(botId)).toHaveLength(1);
  });

  it("refuses reserved and malformed names and bad configs", async () => {
    for (const name of RESERVED_MCP_NAMES) await expect(servers.save(botId, name, { type: "http", url: "https://a" })).rejects.toThrow("reserved");
    await expect(servers.save(botId, "has space", { type: "http", url: "https://a" })).rejects.toThrow("Server names");
    await expect(servers.save(botId, "x", { type: "http", url: "ftp://a" } as never)).rejects.toThrow();
    await expect(servers.save(botId, "x", { type: "stdio", command: "" } as never)).rejects.toThrow();
  });

  it("attaches servers to owner chats and workers only", async () => {
    await servers.save(botId, "notion", { type: "http", url: "https://mcp.notion.com/mcp" });
    expect(Object.keys(await mcpServersFor(servers, botId, { source: "app" }))).toEqual(["notion"]);
    expect(Object.keys(await mcpServersFor(servers, botId, { source: "worker" }))).toEqual(["notion"]);
    for (const source of ["env", "look", "tidy", "slack-workspace"]) expect(await mcpServersFor(servers, botId, { source })).toEqual({});
    for (const fields of [{ automation: "a1" }, { delegationId: "d1" }, { deliver: "home" }]) expect(await mcpServersFor(servers, botId, { source: "app" }, { botwise: { botId, ...fields } })).toEqual({});
  });

  it("shows headers and env values only as their names", async () => {
    await servers.save(botId, "api", { type: "http", url: "https://a", headers: { Authorization: "Bearer secret-value" } });
    const view = (await servers.list(botId))[0];
    expect(JSON.stringify(view)).not.toContain("secret-value");
    expect(view.secretKeys).toEqual(["Authorization"]);
  });
});

describe("what Settings may show", () => {
  it("hides URL credentials, query values and secret arguments", () => {
    expect(safeTarget({ type: "http", url: "https://user:pw@mcp.example.com/mcp?token=abc&x=1" })).toBe("https://%E2%80%A6@mcp.example.com/mcp?token=%E2%80%A6&x=%E2%80%A6");
    expect(safeTarget({ type: "stdio", command: "npx", args: ["server", "--api-key", "sk-live-1234567890", "--token=abc", "--port", "80", "ghp_abcdefghijklmnop"] })).toBe("npx server --api-key … --token=… --port 80 …");
  });

  it("refuses a second server whose name differs only in case", async () => {
    await servers.save(botId, "Notion", { type: "http", url: "https://a" });
    await expect(servers.save(botId, "notion", { type: "http", url: "https://b" })).rejects.toThrow("already has");
  });

  it("can save a server switched off", async () => {
    await servers.save(botId, "files", { type: "stdio", command: "npx" }, new Date(), false);
    expect((await servers.list(botId))[0].enabled).toBe(false);
    expect(await mcpServersFor(servers, botId, { source: "app" })).toEqual({});
  });
});

describe("importing from other apps", () => {
  it("lists servers from Claude Code, Claude Desktop and Cursor configs without their secrets", async () => {
    await writeFile(join(home, ".claude.json"), JSON.stringify({ mcpServers: { linear: { type: "http", url: "https://mcp.linear.app/mcp", headers: { Authorization: "Bearer t0ken" } } } }));
    await mkdir(join(home, "Library", "Application Support", "Claude"), { recursive: true });
    await writeFile(join(home, "Library", "Application Support", "Claude", "claude_desktop_config.json"), JSON.stringify({ mcpServers: { files: { command: "npx", args: ["fs"] } } }));
    await mkdir(join(home, ".cursor"), { recursive: true });
    await writeFile(join(home, ".cursor", "mcp.json"), JSON.stringify({ mcpServers: { web: { url: "https://web.example/sse" }, broken: { nothing: true } } }));
    const found = await importable(home);
    expect(found.map((row) => `${row.source}:${row.name}:${row.config.type}`).sort()).toEqual(["Claude Code:linear:http", "Claude Desktop:files:stdio", "Cursor:web:sse"]);
    expect(found.find((row) => row.name === "linear")!.config).toMatchObject({ headers: { Authorization: "Bearer t0ken" } });
  });

  it("returns nothing when no config exists or one is not JSON", async () => {
    await writeFile(join(home, ".claude.json"), "{not json");
    expect(await importable(home)).toEqual([]);
  });
});
