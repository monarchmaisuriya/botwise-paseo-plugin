import { describe, expect, it } from "vitest";
import type { Bot } from "../shared/bots";
import { runtimeConfig, workerConfig } from "./providers";

const base = { model: "m1", thinkingOptionId: "high", providerOptions: { keep: "yes" } } as const;
const bot = (provider: string, modeId: string | null, kind: "fast" | "chat" = "fast") => ({ ...base, provider, modeId, workerMode: { kind } }) as unknown as Bot;
const modes = { claude: ["plan", "default", "auto"], codex: ["auto", "auto-review"], opencode: ["build", "plan"] };

describe("workerConfig", () => {
  it("starts fast Claude workers in auto, keeping thinking and options", () => {
    expect(workerConfig(bot("claude", "default"), modes.claude)).toEqual({ provider: "claude/m1", modeId: "auto", thinkingOptionId: "high", options: { keep: "yes" } });
  });

  it("starts fast Codex workers in auto-review", () => {
    expect(workerConfig(bot("codex", "auto"), modes.codex).modeId).toBe("auto-review");
  });

  it("starts fast OpenCode workers in build with auto_accept merged over the bot's options", () => {
    expect(workerConfig(bot("opencode", "plan"), modes.opencode)).toMatchObject({ modeId: "build", options: { keep: "yes", auto_accept: true } });
  });

  it("uses the chat settings when worker mode is chat", () => {
    const chat = bot("claude", "default", "chat");
    expect(workerConfig(chat, modes.claude)).toEqual(runtimeConfig(chat));
  });

  it("refuses a fast mode the provider does not offer, naming Worker mode", () => {
    expect(() => workerConfig(bot("codex", "auto"), ["auto", "full-access"])).toThrow("Worker mode");
  });

  it("falls back to chat settings for a provider with no fast mode", () => {
    const other = bot("pi", "x");
    expect(workerConfig(other, [])).toEqual(runtimeConfig(other));
  });
});
