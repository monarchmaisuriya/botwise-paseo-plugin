import { constants } from "node:fs";
import { open } from "node:fs/promises";
import { dirname, join } from "node:path";

export type MemoriseStatus = { status: "available" | "unavailable" | "unknown"; reason: string };

export async function memoriseStatus(botwiseRoot: string, now = Date.now()): Promise<MemoriseStatus> {
  let file: Awaited<ReturnType<typeof open>> | undefined;
  try {
    file = await open(join(dirname(botwiseRoot), "memorise", "interop", "v1", "status.json"), constants.O_RDONLY | constants.O_NOFOLLOW | constants.O_NONBLOCK);
    const stat = await file.stat();
    if (!stat.isFile() || stat.size > 4096) return { status: "unknown", reason: "Memorise status is not a small regular file." };
    const buffer = Buffer.alloc(4097);
    const { bytesRead } = await file.read(buffer, 0, buffer.length, 0);
    if (bytesRead > 4096) return { status: "unknown", reason: "Memorise status is too large." };
    const value: unknown = JSON.parse(buffer.subarray(0, bytesRead).toString("utf8"));
    if (!value || typeof value !== "object" || Reflect.get(value, "version") !== 1 || Reflect.get(value, "plugin") !== "memorise" || typeof Reflect.get(value, "writtenAt") !== "string") return { status: "unknown", reason: "Memorise status format is not supported." };
    const age = now - Date.parse(Reflect.get(value, "writtenAt"));
    if (!Number.isFinite(age) || age < 0) return { status: "unknown", reason: "Memorise status has an invalid timestamp." };
    return age < 600_000 ? { status: "available", reason: "Memorise is available on this host. Its project settings and tools are independent of Botwise." } : { status: "unavailable", reason: "Memorise is not reporting availability. Botwise memory works independently." };
  } catch (error) {
    return (error as NodeJS.ErrnoException).code === "ENOENT" ? { status: "unavailable", reason: "Memorise is not reporting availability. Botwise memory works independently." } : { status: "unknown", reason: "Could not check Memorise availability. Your bot memory setting has not changed." };
  } finally {
    await file?.close();
  }
}
