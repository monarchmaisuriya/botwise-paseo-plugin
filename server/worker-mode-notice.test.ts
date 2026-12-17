import { mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { BotStore } from "./store";
import { sendWorkerModeNotices, workerModeNotice } from "./worker-mode-notice";

let root: string;
let bots: BotStore;
beforeEach(async () => { root = await mkdtemp(join(tmpdir(), "botwise-wmn-")); bots = new BotStore(root); });
afterEach(async () => { await rm(root, { recursive: true, force: true }); });

const profile = { name: "Scout", purpose: "x", provider: "claude", model: "m", modeId: "default", cwd: "/scratch", enabled: true };
const withHome = async (fields: Partial<typeof profile> = {}) => { const bot = await bots.save({ ...profile, ...fields }); return bots.mark(bot.id, { homeChatId: "home" }); };

describe("worker mode notice", () => {
  it("tells each enabled bot once which mode its workers use", async () => {
    const bot = await withHome();
    const send = vi.fn(async (_bot: unknown, _text: string) => undefined);
    await sendWorkerModeNotices(bots, send);
    await sendWorkerModeNotices(bots, send);
    expect(send).toHaveBeenCalledTimes(1);
    expect(send.mock.calls[0][1]).toContain("Claude auto mode");
    expect((await bots.get(bot.id)).workerModeNoticeAt).not.toBeNull();
  });

  it("sends again after a file without workerMode is read", async () => {
    const bot = await withHome();
    const send = vi.fn(async (_bot: unknown, _text: string) => undefined);
    await sendWorkerModeNotices(bots, send);
    const path = join(bots.dir(bot.id), "bot.json");
    const raw = JSON.parse(await readFile(path, "utf8"));
    delete raw.workerMode;
    await writeFile(path, JSON.stringify(raw));
    await sendWorkerModeNotices(bots, send);
    expect(send).toHaveBeenCalledTimes(2);
  });

  it("skips paused bots and leaves the marker unset", async () => {
    const bot = await withHome({ enabled: false });
    const send = vi.fn(async (_bot: unknown, _text: string) => undefined);
    await sendWorkerModeNotices(bots, send);
    expect(send).not.toHaveBeenCalled();
    expect((await bots.get(bot.id)).workerModeNoticeAt).toBeNull();
  });

  it("keeps the marker unset when the send fails, without throwing", async () => {
    const bot = await withHome();
    await sendWorkerModeNotices(bots, async () => { throw new Error("offline"); });
    expect((await bots.get(bot.id)).workerModeNoticeAt).toBeNull();
  });

  it("never starts a Home Chat just for the notice", async () => {
    const bot = await bots.save(profile);
    const send = vi.fn(async (_bot: unknown, _text: string) => undefined);
    await sendWorkerModeNotices(bots, send);
    expect(send).not.toHaveBeenCalled();
    expect((await bots.get(bot.id)).workerModeNoticeAt).toBeNull();
  });

  it("says OpenCode workers have no safety check", () => {
    expect(workerModeNotice("opencode", "fast")).toContain("no safety check");
    expect(workerModeNotice("claude", "chat")).toContain("same settings as this chat");
  });
});
