// The only module that reads browser globals. The same client runs on React Native, where none exist, so each
// accessor returns null there. The plugin compiles without lib.dom: the globals are typed as far as Botwise uses
// them, and nodes stay unknown for each caller to type the parts it touches.
export type PageEvent = { key?: string; target: unknown; preventDefault(): void; stopPropagation(): void };
export type WebDocument = {
  body: unknown;
  activeElement: unknown;
  createElement(tag: "div"): unknown;
  querySelector(selector: string): unknown;
  addEventListener(type: string, listener: (event: PageEvent) => void, capture: boolean): void;
  removeEventListener(type: string, listener: (event: PageEvent) => void, capture: boolean): void;
};
export type WebWindow = {
  innerWidth: number;
  innerHeight: number;
  matchMedia?(query: string): { matches: boolean };
  addEventListener(type: string, listener: () => void): void;
  removeEventListener(type: string, listener: () => void): void;
};
type Observer = { observe(target: unknown, options: { childList: boolean; subtree: boolean; attributes: boolean; attributeFilter: string[] }): void; disconnect(): void };
declare const document: WebDocument | undefined;
declare const window: WebWindow | undefined;
declare const MutationObserver: (new (callback: () => void) => Observer) | undefined;
declare const requestAnimationFrame: ((callback: () => void) => number) | undefined;
declare const cancelAnimationFrame: ((handle: number) => void) | undefined;

export const webDocument = (): WebDocument | null => (typeof document === "undefined" ? null : document);
export const webWindow = (): WebWindow | null => (typeof window === "undefined" ? null : window);
export const canObservePage = (): boolean => typeof document !== "undefined" && typeof MutationObserver !== "undefined";
export const canAnimate = (): boolean => typeof requestAnimationFrame !== "undefined";
export const nextFrame = (callback: () => void): number => requestAnimationFrame!(callback);
export const cancelFrame = (handle: number): void => cancelAnimationFrame!(handle);

// Watches the whole page, so a sidebar Paseo replaces is still seen. Null where there is no page to watch.
export function observePage(onChange: () => void, attributeFilter: string[]): (() => void) | null {
  if (typeof document === "undefined" || typeof MutationObserver === "undefined") return null;
  const observer = new MutationObserver(onChange);
  observer.observe(document.body, { childList: true, subtree: true, attributes: true, attributeFilter });
  return () => observer.disconnect();
}

// Only the recording client can request its microphone. The daemon never opens an input device.
type AudioNodePort = { connect(target: AudioNodePort): unknown; disconnect(): void };
type Microphone = { getTracks(): { stop(): void; onended: (() => void) | null }[] };
type AudioHost = {
  navigator?: { mediaDevices?: { getUserMedia(options: { audio: true }): Promise<Microphone> } };
  AudioContext?: new (options: { sampleRate: number }) => {
    sampleRate: number; destination: AudioNodePort; resume(): Promise<void>; close(): Promise<void>;
    createMediaStreamSource(stream: Microphone): AudioNodePort;
    createScriptProcessor(size: number, inputs: number, outputs: number): AudioNodePort & { onaudioprocess: ((event: { inputBuffer: { getChannelData(channel: number): Float32Array } }) => void) | null };
  };
  btoa(input: string): string;
  Blob: new (parts: Uint8Array[], options: {type:string}) => unknown;
  URL: {createObjectURL(blob:unknown):string; revokeObjectURL(url:string):void};
  document: {createElement(tag:"a"): {href:string;download:string;click():void}};
};
const audioHost = () => globalThis as unknown as AudioHost;
export function canRecord() { return !!audioHost().navigator?.mediaDevices?.getUserMedia && !!audioHost().AudioContext; }
export function audioChunk(bytes: Uint8Array) {
  let binary = "";
  for (let i=0;i<bytes.length;i+=8192) binary += String.fromCharCode(...bytes.subarray(i,i+8192));
  return audioHost().btoa(binary);
}
export function downloadAudio(pcm: Uint8Array) {
  const host = audioHost();
  const header = new Uint8Array(44);
  const view = new DataView(header.buffer);
  header.set([82,73,70,70]); header.set([87,65,86,69,102,109,116,32],8); header.set([100,97,116,97],36);
  view.setUint32(4,pcm.length+36,true); view.setUint32(16,16,true); view.setUint16(20,1,true); view.setUint16(22,1,true);
  view.setUint32(24,16000,true); view.setUint32(28,32000,true); view.setUint16(32,2,true); view.setUint16(34,16,true); view.setUint32(40,pcm.length,true);
  const url = host.URL.createObjectURL(new host.Blob([header,pcm],{type:"audio/wav"}));
  const link = host.document.createElement("a"); link.href = url; link.download = "botwise-meeting.wav";
  try { link.click(); } finally { setTimeout(() => host.URL.revokeObjectURL(url),1000); }
}
export async function recordMeeting(finish: (audio: Uint8Array) => void, cancelled: () => boolean, register: (stop: () => void) => void) {
  const { navigator, AudioContext } = audioHost();
  if (!navigator?.mediaDevices || !AudioContext) throw new Error("Use a browser with microphone access or paste a transcript.");
  const stream = await navigator.mediaDevices.getUserMedia({ audio:true });
  let released = false;
  const release = () => {
    if (released) return;
    released = true;
    stream.getTracks().forEach(track => { track.onended = null; track.stop(); });
  };
  let context: InstanceType<typeof AudioContext> | undefined;
  try {
    if (cancelled()) throw new Error("Recording canceled.");
    const ctx = context = new AudioContext({sampleRate:16000});
    register(() => { release(); void ctx.close(); context = undefined; });
    await ctx.resume();
    if (released || cancelled() || ctx.sampleRate !== 16000) throw new Error("Cannot start a 16 kHz recording here.");
    const source = ctx.createMediaStreamSource(stream);
    const node = ctx.createScriptProcessor(4096,1,1);
    const blocks: Uint8Array[] = [];
    let bytes = 0, stopped = false;
    const stop = () => {
      if (stopped) return;
      stopped = true;
      clearTimeout(limit); node.onaudioprocess = null; release(); source.disconnect(); node.disconnect(); void ctx.close();
      if (cancelled()) return;
      const pcm = new Uint8Array(bytes);
      let offset = 0;
      for (const block of blocks) { pcm.set(block,offset); offset += block.length; }
      finish(pcm);
    };
    node.onaudioprocess = event => {
      const input = event.inputBuffer.getChannelData(0);
      const block = new Int16Array(input.length);
      for (let i=0;i<input.length;i++) block[i] = Math.round(Math.max(-1,Math.min(1,input[i]))*32767);
      if (bytes + block.byteLength > 3600*32000) { stop(); return; }
      blocks.push(new Uint8Array(block.buffer)); bytes += block.byteLength;
    };
    source.connect(node); node.connect(ctx.destination);
    const limit = setTimeout(stop, 3600000);
    for (const track of stream.getTracks()) track.onended = stop;
    register(stop);
  } catch (error) { release(); if (context) void context.close(); throw error; }
}
