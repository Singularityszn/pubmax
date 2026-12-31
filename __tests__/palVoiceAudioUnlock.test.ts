// @vitest-environment jsdom

import { afterEach, beforeEach, expect, it, vi } from "vitest";

class FakeContext {
  state = "suspended";
  sampleRate: number;
  constructor(options?: { sampleRate?: number }) { this.sampleRate = options?.sampleRate ?? 48_000; }
  async resume() { this.state = "running"; }
  async close() { this.state = "closed"; }
}
class FakeAudio { paused = true; async play() { this.paused = false; } }

// jsdom has no audio. Safari itself is proved by hand: docs/PUB_PAL_SETUP.md#voice-audio-cues-and-routing.
async function load() {
  return import("@/components/pubpal/palVoiceAudioUnlock");
}

beforeEach(() => {
  vi.resetModules();
  vi.stubGlobal("AudioContext", FakeContext);
  vi.stubGlobal("Audio", FakeAudio);
});
afterEach(() => vi.unstubAllGlobals());

it("gives the call the audio its tap started", async () => {
  const voice = await load();
  voice.holdPalVoiceAudio();
  voice.claimPalVoiceAudio();
  voice.lendPalVoiceAudio();
  expect(new window.AudioContext({ sampleRate: 16_000 }).state).toBe("running");
  expect(new window.AudioContext({ sampleRate: 16_000 }).state).toBe("running");
  expect(new window.Audio().paused).toBe(false);
  voice.releasePalVoiceAudio();
  expect(new window.AudioContext({ sampleRate: 16_000 }).state).toBe("suspended");
});

it("starts the unlock context the SDK kept from the last call's End tap", async () => {
  const voice = await load();
  voice.installPalVoiceAudio();
  const kept = new window.AudioContext();
  voice.releasePalVoiceAudio();
  expect(kept.state).toBe("suspended");
  voice.holdPalVoiceAudio();
  expect(kept.state).toBe("running");
  voice.releasePalVoiceAudio();
});

it("gives a touch during a slow start an unlock context that can already play", async () => {
  const voice = await load();
  voice.holdPalVoiceAudio();
  voice.claimPalVoiceAudio();
  expect(new window.AudioContext().state).toBe("running");
  voice.releasePalVoiceAudio();
});

it("leaves a starting call's audio alone when its button is tapped again", async () => {
  let opened = 0;
  vi.stubGlobal("AudioContext", class extends FakeContext {
    constructor(options?: { sampleRate?: number }) {
      super(options);
      if (++opened > 10) throw new Error("opened contexts without end");
    }
  });
  const voice = await load();
  voice.holdPalVoiceAudio();
  voice.claimPalVoiceAudio();
  voice.lendPalVoiceAudio();
  void new window.AudioContext({ sampleRate: 16_000 });
  voice.holdPalVoiceAudio();
  expect(new window.AudioContext({ sampleRate: 16_000 }).state).toBe("running");
  expect(opened).toBe(2);
  voice.releasePalVoiceAudio();
});
