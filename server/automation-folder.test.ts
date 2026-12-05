import { mkdir, mkdtemp, realpath, rm, symlink, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, expect, it } from "vitest";
import { resolveFolder } from "./automation-folder";

const roots: string[] = [];
afterEach(async () => { await Promise.all(roots.map((root) => rm(root, { recursive: true, force: true }))); roots.length = 0; });

it("resolves a nested existing child and canonicalizes the default root", async () => {
  const root = await mkdtemp(join(tmpdir(), "botwise-folder-")); roots.push(root);
  await mkdir(join(root, "jobs", "research"), { recursive: true });
  expect(await resolveFolder(root, "jobs/research")).toBe(await realpath(join(root, "jobs", "research")));
  expect(await resolveFolder(root, null)).toBe(await realpath(root));
});

it.each(["..", "/tmp", "a/../b", ".", "a//b", "a b", "a\\b", ""])("rejects invalid folder %s", async (folder) => {
  const root = await mkdtemp(join(tmpdir(), "botwise-folder-")); roots.push(root);
  await expect(resolveFolder(root, folder)).rejects.toThrow("Nothing was started");
});

it("rejects escaping symlinks, missing children and non-directories", async () => {
  const root = await mkdtemp(join(tmpdir(), "botwise-folder-")); roots.push(root);
  const outside = await mkdtemp(join(tmpdir(), "botwise-outside-")); roots.push(outside);
  await symlink(outside, join(root, "escape"));
  await writeFile(join(root, "file"), "fixture");
  await expect(resolveFolder(root, "escape")).rejects.toThrow("outside");
  await expect(resolveFolder(root, "missing")).rejects.toThrow("Nothing was started");
  await expect(resolveFolder(root, "file")).rejects.toThrow("Nothing was started");
});
