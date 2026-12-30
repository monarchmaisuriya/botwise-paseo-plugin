import { afterEach, expect, it, vi } from "vitest";
import { recordMeeting } from "./web";
afterEach(() => { vi.unstubAllGlobals(); });
it("releases the microphone while the audio context is still resuming",async () => {
  const stop = vi.fn(), close = vi.fn(), finish = vi.fn();
  const track = { stop, onended:null };
  let resume!: () => void, started!: () => void;
  const pending = new Promise<void>(resolve => { resume = resolve; });
  const starting = new Promise<void>(resolve => { started = resolve; });
  vi.stubGlobal("navigator",{mediaDevices:{getUserMedia:async()=>({getTracks:()=>[track]})}});
  vi.stubGlobal("AudioContext",class { sampleRate = 16000; close = close; resume(){started();return pending;} });
  let cancel!: () => void;
  let gone = false;
  const result = recordMeeting(finish,()=>gone,release => { cancel = release; });
  await starting;
  gone = true; cancel();
  expect(stop).toHaveBeenCalledOnce();
  resume(); await expect(result).rejects.toThrow();
  expect(finish).not.toHaveBeenCalled();
});
it("leaves no active recorder after permission denial",async () => {
  vi.stubGlobal("navigator",{mediaDevices:{getUserMedia:async()=>{throw new Error("Denied");}}});
  vi.stubGlobal("AudioContext",class {});
  await expect(recordMeeting(vi.fn(),()=>false,vi.fn())).rejects.toThrow("Denied");
});
