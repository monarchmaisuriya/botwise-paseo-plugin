import { execFile } from "node:child_process";
import { randomUUID } from "node:crypto";
import { mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { promisify } from "node:util";
import type { PluginServerContext } from "@getpaseo/plugin/server";
import type { RpcInput } from "@getpaseo/plugin";
import { z } from "zod";
import { audioRpc, notesRpc, note } from "../shared/meetings";
import { type BotStore, readJson } from "./store";
import { requireOwner } from "./crew";

const speech = `
import Foundation
import AVFoundation
import Speech
struct LocalTranscript {
 static func main() async throws {
  let file = try AVAudioFile(forReading: URL(fileURLWithPath: CommandLine.arguments[1]))
  let locale = Locale(identifier: "en_US")
  guard await SpeechTranscriber.installedLocales.contains(where: {$0.identifier == locale.identifier}) else { throw CocoaError(.fileNoSuchFile) }
  let transcriber = SpeechTranscriber(locale: locale, preset: .transcription)
  let analyzer = SpeechAnalyzer(modules: [transcriber])
  let output = Task {
   for try await result in transcriber.results { print(String(result.text.characters)) }
  }
  if let last = try await analyzer.analyzeSequence(from: file) { try await analyzer.finalizeAndFinish(through: last) }
  else { await analyzer.cancelAndFinishNow() }
  try await output.value
 }
}
try await LocalTranscript.main()`;

export function wave(pcm: Buffer) {
  const header = Buffer.alloc(44);
  header.write("RIFF"); header.writeUInt32LE(36+pcm.length,4); header.write("WAVEfmt ",8);
  header.writeUInt32LE(16,16); header.writeUInt16LE(1,20); header.writeUInt16LE(1,22);
  header.writeUInt32LE(16000,24); header.writeUInt32LE(32000,28); header.writeUInt16LE(2,32); header.writeUInt16LE(16,34);
  header.write("data",36); header.writeUInt32LE(pcm.length,40);
  return Buffer.concat([header,pcm]);
}

export async function transcribe(pcm: Buffer, signal: AbortSignal) {
  const dir = await mkdtemp(join(tmpdir(),"botwise-meeting-"));
  try {
    const path = join(dir,"speech.wav");
    await writeFile(path,wave(pcm),{mode:0o600});
    const { stdout } = await promisify(execFile)("/usr/bin/swift",["-e",speech,path],{ signal, timeout: 600000, maxBuffer: 500000, killSignal:"SIGKILL" });
    const text = stdout.trim();
    if (!text || text.length > 120000) throw new Error("No usable transcript.");
    return text;
  } finally { await rm(dir,{recursive:true,force:true}); }
}

type Recording = { session:string; id:string; chunks:Buffer[]; bytes:number; state:"upload"|"working"|"ready"|"failed"; text?:string; controller:AbortController; expiry:ReturnType<typeof setTimeout> };
export class Meetings {
  private recording?: Recording;
  private job?: Promise<void>;
  constructor(private readonly recognize = transcribe) {}
  private lookup(session:string,id:string) {
    const row = this.recording;
    if (!row || row.session !== session || row.id !== id) throw new Error("This recording is no longer available in this session.");
    return row;
  }
  start(session:string) {
    if (this.recording || this.job) throw new Error("A recording is already being processed. Clear it before starting another.");
    const id = randomUUID();
    const expiry = setTimeout(() => this.clear(session,id), 15 * 60_000);
    expiry.unref();
    this.recording = { session,id,chunks:[],bytes:0,state:"upload",controller:new AbortController(),expiry };
    return id;
  }
  chunk(session:string,id:string,index:number,data:string) {
    const row = this.lookup(session,id);
    const bytes = Buffer.from(data,"base64");
    if (row.state !== "upload" || index !== row.chunks.length || index >= 650 || !bytes.length || bytes.length % 2 || bytes.toString("base64") !== data || row.bytes + bytes.length > 3600 * 32000) throw new Error("Invalid, oversized or out-of-order audio. Clear and retry from the recording.");
    row.chunks.push(bytes);
    row.bytes += bytes.length;
  }
  finish(session:string,id:string,count:number) {
    const row = this.lookup(session,id);
    if (row.state !== "upload" || !count || count !== row.chunks.length) throw new Error("Audio incomplete or already submitted.");
    row.state = "working";
    this.job = this.recognize(Buffer.concat(row.chunks),row.controller.signal).then(text => {
      row.state = "ready"; row.text = text;
    }, () => { row.state = "failed"; }).finally(() => { this.job = undefined; });
    row.chunks = [];
    return this.job;
  }
  status(session:string,id:string) {
    const { state,text } = this.lookup(session,id);
    return { id,state,text };
  }
  clear(session:string,id:string) {
    const row = this.lookup(session,id);
    clearTimeout(row.expiry);
    row.controller.abort();
    this.recording = undefined;
  }
  async stop() {
    if (this.recording) this.clear(this.recording.session,this.recording.id);
    await this.job;
  }
  notes(bots:BotStore,input:RpcInput<typeof notesRpc>) {
    return bots.serialize(async () => {
      const path = join(bots.root,"meeting-notes.json");
      const schema = z.array(note).max(50);
      const rows = await readJson(path,schema,[]);
      if (input.action === "list") return rows;
      if (input.action === "save") {
        if (rows.length >= 50) throw new Error("Delete an older meeting before saving another.");
        rows.unshift({ id: randomUUID(),revision:0,at:new Date().toISOString(),title:input.title,transcript:input.transcript,actions:input.actions.map(text => ({text,done:false})) });
      } else {
        const row = rows.find(r => r.id === input.id);
        if (!row || row.revision !== input.revision) throw new Error("Meeting changed. Refresh notes first.");
        if (input.action === "delete") rows.splice(rows.indexOf(row),1);
        else {
          const action = row.actions[input.index];
          if (!action) throw new Error("Action item no longer exists.");
          action.done = !action.done;
          row.revision++;
        }
      }
      const text = JSON.stringify(schema.parse(rows));
      if (Buffer.byteLength(text) > 1_500_000) throw new Error("Notes are full. Delete an older transcript first.");
      await bots.writeAtomic(path,text,0o600);
      return rows;
    });
  }
}

export function registerMeetings(server:PluginServerContext, getStore:() => Promise<BotStore>) {
  const service = new Meetings();
  server.handle(notesRpc, async (input,ctx) => {
    requireOwner(ctx);
    return service.notes(await getStore(),input);
  });
  server.handle(audioRpc, async (input,ctx) => {
    requireOwner(ctx);
    const { origin: { sessionId } } = z.object({origin:z.object({sessionId:z.string().min(1)})}).parse(ctx);
    if (input.action === "start") return { id:service.start(sessionId),state:"upload" as const };
    const { id } = input;
    if (input.action === "clear") { service.clear(sessionId,id); return { id,state:"cleared" as const }; }
    if (input.action === "chunk") service.chunk(sessionId,id,input.index,input.data);
    if (input.action === "finish") void service.finish(sessionId,id,input.count);
    return service.status(sessionId,id);
  });
  return service;
}
