/**
 * Sunny's voice in this window. One thing is said at a time, a piece after another, and whatever
 * starts next takes over. A text can be said while it is still being written.
 */
import type { Schemas } from "@sunny-os/api";
import { useEffect } from "react";
import { cut } from "../workspace/sentences";
import { fromBase64 } from "./base64";
import { api, report, unwrap, useScope } from "./core";
import { gainFor } from "./level";
import { createStore, useStore } from "./store";

/** Pieces made before they are needed, so there is no pause between sentences. */
const AHEAD = 2;
/** How long the browser gets to start sound before the owner is asked for a press. */
const PATIENCE_MS = 400;

interface Speaking {
  /** What is being said, such as `chat:abc`, or null. */
  key: string | null;
  /** Sound is coming out now, not only being made. */
  sounding: boolean;
  /** The browser wants a press on the page before it plays anything. */
  blocked: boolean;
}

const QUIET: Speaking = { key: null, sounding: false, blocked: false };
const speaking = createStore<Speaking>(QUIET);
export const useSpeaking = <T>(select: (state: Speaking) => T) => useStore(speaking, select);

let current: Reading | null = null;

// ── the player ───────────────────────────────────────────────────────────────

let context: AudioContext | null = null;
let meter: AnalyserNode | null = null;
let wave: Uint8Array<ArrayBuffer> | null = null;
let resting: ReturnType<typeof setTimeout> | undefined;

/** Safari only: without it, an iPhone's silent switch silences Sunny as well. */
function session(type: "playback" | "auto") {
  const audio = (navigator as { audioSession?: { type: string } }).audioSession;
  if (audio) audio.type = type;
}

function player(): AudioContext {
  if (!context) {
    context = new AudioContext();
    meter = context.createAnalyser();
    meter.fftSize = 512;
    wave = new Uint8Array(meter.fftSize);
    // Catches the peaks of a voice that was turned up, which would crackle otherwise.
    const limiter = context.createDynamicsCompressor();
    limiter.threshold.value = -4;
    limiter.knee.value = 0;
    limiter.ratio.value = 20;
    limiter.attack.value = 0.002;
    limiter.release.value = 0.1;
    meter.connect(limiter).connect(context.destination);
  }
  return context;
}

/** Lets go of the sound device, which otherwise keeps a computer awake and a headset busy. */
function rest(after: number) {
  clearTimeout(resting);
  resting = setTimeout(() => {
    if (current) return;
    session("auto");
    void context?.suspend();
  }, after);
}

/** Call this from a press or a key: browsers only start sound from one. */
export function unlock() {
  session("playback");
  void player().resume();
  rest(60_000);
}

/** How loud the voice is at this moment, 0 to 1. */
export function loudness(): number {
  if (!meter || !wave) return 0;
  meter.getByteTimeDomainData(wave);
  let sum = 0;
  for (const value of wave) sum += ((value - 128) / 128) ** 2;
  return Math.min(1, Math.sqrt(sum / wave.length) * 4);
}

async function sound(body: Schemas["SpeakIn"]): Promise<AudioBuffer | null> {
  const clip = await unwrap(api.POST("/api/voice/speak", { body }));
  return clip.data ? player().decodeAudioData(fromBase64(clip.data).buffer) : null;
}

/** A voice other than Sunny's own, to try it out. */
export type Trial = { voice: string; speed: number };

/** Something being said. It can be given more to say until `end`. */
export class Reading {
  private text = "";
  private at = 0;
  private waiting: string[] = [];
  private soon: Promise<AudioBuffer | null>[] = [];
  private ended = false;
  private over = false;
  private node: AudioBufferSourceNode | null = null;
  private more: () => void = () => {};
  private halt: () => void = () => {};
  /** Settles when the last word is said, or when it is stopped. */
  readonly finished = new Promise<void>((resolve) => {
    this.halt = resolve;
  });

  constructor(
    readonly key: string,
    private readonly trial?: Trial,
  ) {
    void this.run().catch((error) => {
      if (this.over) return;
      report(error);
      this.stop();
    });
  }

  /** The text so far. Whole sentences are said; the rest waits for its end. */
  write(text: string) {
    this.text = text;
    this.take(false);
  }

  /** Says what is there even if its sentence never ended, as before a tool runs. */
  flush() {
    this.take(true);
  }

  /** Something that is not part of the text, such as a question. */
  say(line: string) {
    this.flush();
    this.waiting.push(line);
    this.make();
  }

  end(text?: string) {
    if (text !== undefined) this.text = text;
    this.take(true);
    this.ended = true;
    this.more();
  }

  stop() {
    if (this.over) return;
    this.over = true;
    this.node?.stop();
    this.halt();
    if (current === this) {
      current = null;
      speaking.set(QUIET);
      rest(1000);
    }
  }

  private take(done: boolean) {
    const { pieces, next } = cut(this.text, this.at, done);
    this.at = next;
    this.waiting.push(...pieces);
    this.make();
  }

  private make() {
    if (this.over) return;
    while (this.soon.length < AHEAD && this.waiting.length) {
      const made = sound({ text: this.waiting.shift()!, ...this.trial });
      // A failure is met when its turn comes; until then it is not an unhandled one.
      made.catch(() => {});
      this.soon.push(made);
    }
    this.more();
  }

  private async run() {
    while (!this.over) {
      const next = this.soon.shift();
      if (next) {
        this.make();
        const made = await Promise.race([next, this.finished]);
        if (made) await this.play(made);
      } else if (this.ended) {
        this.stop();
      } else {
        speaking.set({ sounding: false });
        const more = new Promise<void>((resolve) => {
          this.more = resolve;
        });
        await Promise.race([more, this.finished]);
      }
    }
  }

  private async play(made: AudioBuffer) {
    const audio = player();
    await this.running(audio);
    if (this.over) return;
    const node = audio.createBufferSource();
    this.node = node;
    node.buffer = made;
    const level = audio.createGain();
    level.gain.value = gainFor(made.getChannelData(0));
    node.connect(level).connect(meter!);
    const played = new Promise<void>((resolve) => {
      node.onended = () => resolve();
    });
    node.start();
    speaking.set({ sounding: true });
    await Promise.race([played, this.finished]);
  }

  /** Waits until the browser lets sound out, and says so when that takes a press. */
  private async running(audio: AudioContext) {
    if (audio.state === "running") return;
    let check = () => {};
    const ready = new Promise<void>((resolve) => {
      check = () => audio.state === "running" && resolve();
    });
    audio.addEventListener("statechange", check);
    void audio.resume();
    const late = setTimeout(() => speaking.set({ blocked: true }), PATIENCE_MS);
    await Promise.race([ready, this.finished]);
    clearTimeout(late);
    audio.removeEventListener("statechange", check);
    if (!this.over) speaking.set({ blocked: false });
  }
}

/** Starts saying something, in place of whatever is being said. */
export function startReading(key: string, trial?: Trial): Reading {
  stopSpeaking();
  session("playback");
  clearTimeout(resting);
  const reading = new Reading(key, trial);
  current = reading;
  speaking.set({ ...QUIET, key });
  return reading;
}

export function stopSpeaking() {
  current?.stop();
}

/** Says a whole text, or stops if it is the one being said. Call it from a press. */
export function toggleReading(key: string, text: string, trial?: Trial) {
  if (speaking.get().key === key) return stopSpeaking();
  unlock();
  startReading(key, trial).end(text);
}

export const isSpeaking = () => speaking.get().key !== null;

// ── settings ─────────────────────────────────────────────────────────────────

/** When replies are read out by themselves. Kept on each device, as a desk is not a phone. */
export type ReadWhen = "never" | "spoken" | "always";
const WHEN_KEY = "sunny.voice.read";
const kept = localStorage.getItem(WHEN_KEY);

const voice = createStore<{ info: Schemas["VoiceInfo"] | null; when: ReadWhen }>({
  info: null,
  when: kept === "never" || kept === "always" ? kept : "spoken",
});

export const useReadWhen = () => useStore(voice, (s) => s.when);

export function setReadWhen(when: ReadWhen) {
  localStorage.setItem(WHEN_KEY, when);
  voice.set({ when });
}

export const setVoiceInfo = (info: Schemas["VoiceInfo"]) => voice.set({ info });

/** Whether Sunny can speak and hear on this device, read again each time a page asks. */
export function useVoiceInfo() {
  const allowed = useScope("chat");
  const info = useStore(voice, (s) => s.info);
  useEffect(() => {
    if (!allowed) return;
    unwrap(api.GET("/api/voice"))
      .then(setVoiceInfo)
      // Without an answer there is no voice to offer, which is not worth a notice.
      .catch(() => {});
  }, [allowed]);
  return {
    info,
    speaks: allowed && "AudioContext" in window && (info?.speaks ?? false),
    hears: allowed && (info?.hears ?? false),
  };
}

/** Whether the reply to a message will be read out. `spoken` says the message was dictated. */
export function willRead(spoken: boolean): boolean {
  const { info, when } = voice.get();
  if (!info?.speaks || !("AudioContext" in window)) return false;
  return when === "always" || (when === "spoken" && spoken);
}
