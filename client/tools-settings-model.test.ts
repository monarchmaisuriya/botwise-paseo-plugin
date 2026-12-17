import { describe, expect, it } from "vitest";
import { parsePairs, parseServerDraft, splitCommand } from "./tools-settings-model";

describe("MCP server form", () => {
  it("builds an HTTP server with headers", () => {
    expect(parseServerDraft({ name: "notion", type: "http", target: "https://mcp.notion.com/mcp", secrets: "Authorization=Bearer a=b" })).toEqual({ config: { type: "http", url: "https://mcp.notion.com/mcp", headers: { Authorization: "Bearer a=b" } }, error: null });
  });
  it("builds a command server, keeping quoted arguments together", () => {
    expect(parseServerDraft({ name: "files", type: "stdio", target: 'npx -y fs "/my docs"', secrets: "" }).config).toEqual({ type: "stdio", command: "npx", args: ["-y", "fs", "/my docs"] });
    expect(splitCommand("a 'b c' d")).toEqual(["a", "b c", "d"]);
  });
  it("explains what is wrong in words", () => {
    expect(parseServerDraft({ name: "", type: "http", target: "https://a", secrets: "" }).error).toContain("name");
    expect(parseServerDraft({ name: "paseo", type: "http", target: "https://a", secrets: "" }).error).toContain("reserved");
    expect(parseServerDraft({ name: "x", type: "http", target: "mcp.notion.com", secrets: "" }).error).toContain("http or https");
    expect(parseServerDraft({ name: "x", type: "stdio", target: "  ", secrets: "" }).error).toContain("command");
    expect(parsePairs("=value").error).toContain("NAME=value");
  });
});
