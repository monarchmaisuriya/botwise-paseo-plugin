import { expect, it, vi } from "vitest";
import { deleteBotAndReturnHome } from "./delete-bot-flow";

it("returns home after successful deletion without waiting for stale bot queries", async () => {
  let finishRefresh!: () => void;
  const refreshing = new Promise<void>((resolve) => { finishRefresh = resolve; });
  const openHome = vi.fn();
  const flow = deleteBotAndReturnHome({ remove: async () => undefined, openHome, refresh: () => refreshing });
  await Promise.resolve();
  expect(openHome).toHaveBeenCalledOnce();
  finishRefresh();
  await flow;
});

it("does not navigate or refresh when deletion fails", async () => {
  const openHome = vi.fn();
  const refresh = vi.fn(async () => undefined);
  await expect(deleteBotAndReturnHome({ remove: async () => { throw new Error("Deletion failed"); }, openHome, refresh })).rejects.toThrow("Deletion failed");
  expect(openHome).not.toHaveBeenCalled();
  expect(refresh).not.toHaveBeenCalled();
});
