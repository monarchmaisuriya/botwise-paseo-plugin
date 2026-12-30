import { afterEach, beforeEach, expect, it } from "vitest";
import { mkdtemp, rm } from "node:fs/promises";
import { join } from "node:path";
import { tmpdir } from "node:os";
import { BotStore } from "./store";
import { Meetings, wave } from "./meetings";
import { actionItems } from "../shared/meetings";

let root: string;
beforeEach(async () => { root = await mkdtemp(join(tmpdir(),"meeting-test-")); });
afterEach(async () => { await rm(root,{recursive:true,force:true}); });
it("extracts commitments without treating every sentence as work", () => {
  expect(actionItems("Hello everyone. I will send the release notes. We need to test the build. Thanks!")).toEqual(["I will send the release notes.","We need to test the build."]);
});
it("isolates the recording by session and rejects out-of-order audio", async () => {
  const service = new Meetings(async () => "I will send the release notes.");
  const id = service.start("owner");
  expect(() => service.chunk("other",id,0,"AAAAAA==")).toThrow();
  expect(() => service.chunk("owner",id,1,"AAAAAA==")).toThrow();
  expect(() => service.chunk("owner",id,0,"***")).toThrow();
  service.chunk("owner",id,0,"AAAAAA==");
  await service.finish("owner",id,1);
  expect(service.status("owner",id).text).toContain("release notes");
  service.clear("owner",id);
  expect(() => service.status("owner",id)).toThrow();
});
it("saves private meeting notes and lets the owner complete and delete actions after restart", async () => {
  const service = new Meetings();
  const store = new BotStore(root);
  const [note] = await service.notes(store,{action:"save",title:"Planning",transcript:"I will review it.",actions:["Review it"]});
  const [updated] = await new Meetings().notes(store,{action:"toggle",id:note.id,index:0,revision:0});
  expect(updated.actions[0].done).toBe(true);
  await expect(service.notes(store,{action:"delete",id:note.id,revision:0})).rejects.toThrow(/changed/);
  expect(await service.notes(store,{action:"delete",id:note.id,revision:1})).toEqual([]);
});
it("writes a mono 16 kHz PCM header for the local recognizer", () => {
  const bytes = wave(Buffer.alloc(32000));
  expect(bytes.readUInt32LE(24)).toBe(16000);
  expect(bytes.readUInt32LE(40)).toBe(32000);
  expect(bytes.length).toBe(32044);
});
it("cancels an active transcription and discards interrupted chunks",async () => {
  let aborted = false;
  const service = new Meetings(async (_,signal) => new Promise((_,reject) => signal.addEventListener("abort",() => { aborted = true; reject(new Error("Canceled")); })));
  const first = service.start("owner");
  service.chunk("owner",first,0,"AAAAAA==");
  await service.stop();
  expect(() => service.status("owner",first)).toThrow();
  const second = service.start("owner");
  service.chunk("owner",second,0,"AAAAAA==");
  const job = service.finish("owner",second,1);
  await service.stop(); await job;
  expect(aborted).toBe(true);
  expect(() => service.status("owner",second)).toThrow();
});
