/**
 * Plays one song: the mix, or its stems with their own levels, with a loop and
 * a speed that leaves the pitch alone.
 *
 * The page fetches and decodes a few seconds of chunks around the playhead and
 * hands them to the audio worklet, which does the rest (renderer.ts). Nothing
 * here touches the browser until a method is called, so a server can import it.
 */
import type { StemName } from "../../../../contracts/evidence.ts";
import type { PlaybackManifest } from "../../../../contracts/project.ts";
import { planMix, type TrackSetting } from "./mix-plan.ts";
import { SAMPLE_RATE, START_FRAMES, TRACKS, type FromWorklet, type ToWorklet, type TrackName } from "./protocol.ts";
import { TimeMap, type LoopFrames } from "./time-map.ts";
import { wantedChunks } from "./window.ts";

export type { TrackSetting } from "./mix-plan.ts";
export type { TrackName } from "./protocol.ts";

export const MIN_SPEED = 0.5;
export const MAX_SPEED = 1.5;
export const MIN_LOOP_SECONDS = 0.1;

/** `paused` also means ready to play. `blocked`: the browser wants a click or key press first, then `play()` again. */
export type PlayerStatus = "empty" | "loading" | "paused" | "playing" | "waiting" | "ended" | "blocked" | "error";

export interface PlayerError {
  what: string;
  next: string;
}

export interface LoopRange {
  start: number;
  end: number;
}

/** Never changed in place: every change makes a new object, so it can be compared by identity. */
export interface PlayerState {
  readonly status: PlayerStatus;
  /** What the play button shows: true from `play()` until a pause, the end or an error, also while waiting. */
  readonly playing: boolean;
  readonly error: PlayerError | null;
  /** Seconds. */
  readonly duration: number;
  readonly speed: number;
  readonly loop: LoopRange | null;
  readonly volume: number;
  /** Stems that can be played, hidden ones included. Empty while only the mix is there. */
  readonly stems: readonly StemName[];
  readonly tracks: Readonly<Record<StemName, TrackSetting>>;
  /** Phones only: stems whose level is not followed at the moment, because too many differ at once. */
  readonly approximated: readonly StemName[];
}

export interface SongPlayerOptions {
  /** Where the built worklet is served. */
  workletUrl?: string;
  /** Most stems decoded and mixed at once. 3 on phones, 6 elsewhere. */
  maxStems?: number;
  /** Replaces the player's own 44.1 kHz AudioContext, for tests. */
  createContext?: () => BaseAudioContext;
}

type Slot = { kind: "loading"; abort: AbortController } | { kind: "held"; data: Int16Array } | { kind: "sent"; bytes: number } | { kind: "failed"; at: number };

const STEMS = TRACKS.slice(1) as StemName[];
const RETRY_AFTER_MS = [250, 750, 1500];
/** A chunk that failed every time is asked for again after this long, while playing. */
const REST_MS = 5000;
const PARALLEL_LOADS = 4;
const BEHIND = 3 * SAMPLE_RATE;
/** Stems that do not sound yet are fetched as if they were needed this much later. */
const LATER = 3 * SAMPLE_RATE;
/** Shorter waits are not worth showing. */
const SHOW_WAIT_MS = 150;
const SLEEP_AFTER_MS = 5000;
const SMOOTH_SECONDS = 0.3;

const LOAD_ERROR: PlayerError = { what: "Part of the song did not load.", next: "Check that Fern Chord is still running, then press play to try again." };
const OUTPUT_ERROR: PlayerError = { what: "The sound output stopped working.", next: "Check your speakers or headphones, then press play." };
const BROWSER_ERROR: PlayerError = { what: "This browser could not start the player.", next: "Reload the page, or open Fern Chord in a current Edge, Chrome, Firefox or Safari." };

const freshTracks = (): Record<StemName, TrackSetting> => Object.fromEntries(STEMS.map((t) => [t, { gain: 1, muted: false, solo: false }])) as Record<StemName, TrackSetting>;
const clamp = (x: number, low: number, high: number) => Math.min(high, Math.max(low, x));
const wait = (ms: number, signal: AbortSignal) =>
  new Promise<void>((resolve, reject) => {
    const timer = setTimeout(resolve, ms);
    signal.addEventListener("abort", () => {
      clearTimeout(timer);
      reject(signal.reason);
    });
  });

function isPhone(): boolean {
  const data = (navigator as Navigator & { userAgentData?: { mobile: boolean } }).userAgentData;
  return data ? data.mobile : /Mobi/i.test(navigator.userAgent);
}

export class SongPlayer {
  #options: SongPlayerOptions;
  #listeners = new Set<() => void>();
  #state: PlayerState;
  #disposed = false;

  #manifest: PlaybackManifest | null = null;
  #urlFor: (track: TrackName, index: number) => string = () => "";
  #slots = new Map<string, Slot>();
  #decoder: BaseAudioContext | null = null;
  #spare: Int16Array[] = [];

  #playing = false;
  #ended = false;
  #blocked = false;
  #error: PlayerError | null = null;
  #speed = 1;
  #loop: LoopFrames | null = null;
  #volume = 1;
  #tracks = freshTracks();
  #hidden: readonly StemName[] = [];
  #weights: number[] = [];
  #approximated: readonly StemName[] = [];

  #context: BaseAudioContext | null = null;
  #node: AudioWorkletNode | null = null;
  #seq = 0;
  /** Messages up to this one belong to the song before. */
  #oldSeq = 0;
  #map = new TimeMap();
  /** The place while the worklet has none to report: before the first start, or after a seek at rest. */
  #held: number | null = 0;
  #heldUntil: number | null = null;
  /** A jump the worklet has not confirmed yet. */
  #jump: { seq: number; to: number } | null = null;
  #waitingSince: number | null = null;
  #waitTimer: ReturnType<typeof setTimeout> | undefined;
  #sleepTimer: ReturnType<typeof setTimeout> | undefined;
  #retryTimer: ReturnType<typeof setTimeout> | undefined;
  #watch: ReturnType<typeof setInterval> | undefined;
  /** How far the output clock is ahead of the page clock, smoothed. Seconds. */
  #lead = { value: 0, at: -1, heard: 0 };
  #restarts: number[] = [];
  #lastTime = -1;
  #stuck = 0;

  constructor(options: SongPlayerOptions = {}) {
    this.#options = options;
    this.#state = this.#snapshot();
  }

  get state(): PlayerState {
    return this.#state;
  }

  /** Calls `listener` after every change of `state`. Returns the way to stop. The position is not part of it: read `position()` in an animation frame. */
  subscribe(listener: () => void): () => void {
    this.#listeners.add(listener);
    return () => this.#listeners.delete(listener);
  }

  /** Opens a song at its start, paused, with speed, loop and levels as new. */
  load(manifest: PlaybackManifest, urlFor: (track: TrackName, index: number) => string) {
    if (this.#disposed) return;
    this.#forgetChunks();
    this.#manifest = manifest;
    this.#urlFor = urlFor;
    this.#playing = this.#ended = this.#blocked = false;
    this.#error = null;
    this.#speed = 1;
    this.#loop = null;
    this.#tracks = freshTracks();
    this.#hidden = [];
    this.#rest(0);
    this.#oldSeq = this.#seq;
    this.#sendSong();
    this.#balance();
    // Once the person has used the page, sound may be prepared now, so the first play starts sooner.
    if (navigator.userActivation?.hasBeenActive) this.#open();
    this.#settle();
  }

  /** The same song with more tracks, when the second pass is done. Playback goes on. */
  update(manifest: PlaybackManifest) {
    const old = this.#manifest;
    if (!old || this.#disposed) return;
    if (manifest.totalFrames !== old.totalFrames || manifest.chunkFrames !== old.chunkFrames) {
      const { playing } = this.#state;
      const at = Math.min(this.#place(), manifest.totalFrames);
      this.#forgetChunks();
      this.#manifest = manifest;
      this.#playing = false;
      this.#rest(at);
      this.#oldSeq = this.#seq;
      this.#sendSong();
      this.#balance();
      if (playing) this.play();
      return;
    }
    this.#manifest = manifest;
    this.#balance();
  }

  /** Call it straight from a click or key press: browsers allow sound only then. */
  play() {
    if (!this.#manifest || this.#playing || this.#disposed) return;
    if (!this.#context && navigator.userActivation && !navigator.userActivation.hasBeenActive && !this.#options.createContext) {
      this.#blocked = true;
      this.#publish();
      return;
    }
    this.#playing = true;
    this.#blocked = false;
    this.#error = null;
    this.#clearFailures();
    if (this.#ended || this.#place() >= this.#manifest.totalFrames) this.#rest(this.#loop?.start ?? 0);
    this.#ended = false;
    this.#setWaiting(true);
    if (!this.#open()) return;
    this.#wake();
    this.#steer(this.#notStarted());
    this.#watch ??= setInterval(() => this.#checkOutput(), 1000);
    this.#settle();
  }

  pause() {
    if (!this.#playing) return;
    this.#playing = false;
    this.#steer(null);
    this.#settle();
  }

  toggle() {
    if (this.#playing) this.pause();
    else this.play();
  }

  /** Beyond the end of a loop the song plays on without it; before the loop it plays into it. */
  seek(seconds: number) {
    if (!this.#manifest || !Number.isFinite(seconds)) return;
    const to = clamp(Math.round(seconds * SAMPLE_RATE), 0, this.#manifest.totalFrames);
    this.#ended = false;
    this.#error = null;
    this.#clearFailures();
    if (!this.#playing) this.#rest(to);
    else {
      if (this.#notStarted() !== null) this.#rest(to);
      this.#steer(to);
    }
    this.#settle();
  }

  /** Seconds. A playhead outside the new loop moves to its start. Loops under `MIN_LOOP_SECONDS` are made that long. */
  setLoop(range: LoopRange | null) {
    if (!this.#manifest) return;
    let jump: number | null = null;
    if (!range) this.#loop = null;
    else {
      const total = this.#manifest.totalFrames;
      const shortest = Math.min(total, Math.round(MIN_LOOP_SECONDS * SAMPLE_RATE));
      const start = clamp(Math.round(Math.min(range.start, range.end) * SAMPLE_RATE), 0, total - shortest);
      const end = clamp(Math.round(Math.max(range.start, range.end) * SAMPLE_RATE), start + shortest, total);
      this.#loop = { start, end };
      const at = this.#place();
      // Once it sounds, the worklet decides this, because only it knows the exact place.
      if ((!this.#playing || this.#notStarted() !== null) && (at < start || at >= end)) {
        this.#ended = false;
        this.#rest(start);
        if (this.#playing) jump = start;
      }
    }
    this.#steer(jump);
    this.#settle();
  }

  /** 0.5 to 1.5. The pitch stays. */
  setSpeed(rate: number) {
    if (!Number.isFinite(rate)) return;
    this.#speed = Math.round(clamp(rate, MIN_SPEED, MAX_SPEED) * 1000) / 1000;
    this.#steer(null);
    this.#settle();
  }

  /** Can be set before the stems are there; it then applies as soon as they are. */
  setTrack(name: StemName, change: Partial<TrackSetting>) {
    const next = { ...this.#tracks[name], ...change };
    this.#tracks = { ...this.#tracks, [name]: { ...next, gain: clamp(next.gain, 0, 2) } };
    this.#balance();
  }

  /** Stems without a control on screen. Their sound follows Other; see planMix. */
  setHiddenStems(names: readonly StemName[]) {
    this.#hidden = [...names];
    this.#balance();
  }

  /** The whole song's volume, 0 to 1. */
  setVolume(volume: number) {
    this.#volume = clamp(volume, 0, 1);
    this.#balance();
  }

  /** Seconds in the song heard at this moment. Cheap enough for every animation frame. */
  position(): number {
    return this.#place() / SAMPLE_RATE;
  }

  /** For tests and diagnosis. */
  stats(): { bytes: number; chunks: number; loading: number } {
    let bytes = this.#spare.reduce((sum, b) => sum + b.byteLength, 0);
    let chunks = 0;
    let loading = 0;
    for (const slot of this.#slots.values()) {
      if (slot.kind === "loading") loading++;
      else if (slot.kind !== "failed") {
        chunks++;
        bytes += slot.kind === "held" ? slot.data.byteLength : slot.bytes;
      }
    }
    return { bytes, chunks, loading };
  }

  dispose() {
    if (this.#disposed) return;
    this.#disposed = true;
    this.#playing = false;
    this.#forgetChunks();
    this.#close();
    clearTimeout(this.#waitTimer);
    clearTimeout(this.#retryTimer);
    clearTimeout(this.#sleepTimer);
    clearInterval(this.#watch);
    this.#manifest = null;
    this.#listeners.clear();
  }

  // --- State -----------------------------------------------------------------

  #snapshot(): PlayerState {
    const m = this.#manifest;
    return {
      status: this.#status(),
      playing: this.#playing,
      error: this.#error,
      duration: m ? m.totalFrames / SAMPLE_RATE : 0,
      speed: this.#speed,
      loop: this.#loop && { start: this.#loop.start / SAMPLE_RATE, end: this.#loop.end / SAMPLE_RATE },
      volume: this.#volume,
      stems: m ? STEMS.filter((t) => m.tracks.includes(t)) : [],
      tracks: this.#tracks,
      approximated: this.#approximated,
    };
  }

  #status(): PlayerStatus {
    if (this.#error) return "error";
    if (!this.#manifest) return "empty";
    if (this.#playing) return this.#waitingSince !== null && performance.now() - this.#waitingSince >= SHOW_WAIT_MS ? "waiting" : "playing";
    if (this.#blocked) return "blocked";
    if (this.#ended) return "ended";
    return this.#ready() ? "paused" : "loading";
  }

  #publish() {
    const next = this.#snapshot();
    const now = this.#state;
    const same = (Object.keys(next) as (keyof PlayerState)[]).every((k) => next[k] === now[k] || (k !== "tracks" && JSON.stringify(next[k]) === JSON.stringify(now[k])));
    if (same) return;
    this.#state = next;
    for (const listener of [...this.#listeners]) listener();
  }

  #setWaiting(on: boolean) {
    if (on === (this.#waitingSince !== null)) return;
    this.#waitingSince = on ? performance.now() : null;
    clearTimeout(this.#waitTimer);
    if (on) this.#waitTimer = setTimeout(() => this.#publish(), SHOW_WAIT_MS + 5);
  }

  /** After any change: fetch what is missing, sleep when idle, and tell the listeners. */
  #settle() {
    if (!this.#playing) {
      this.#setWaiting(false);
      clearInterval(this.#watch);
      this.#watch = undefined;
      this.#sleepLater();
    }
    this.#feed();
    this.#publish();
  }

  #fail(error: PlayerError) {
    if (this.#playing) {
      this.#playing = false;
      this.#steer(null);
    }
    this.#error = error;
    this.#settle();
  }

  // --- Place -----------------------------------------------------------------

  #rest(at: number) {
    this.#held = at;
    this.#heldUntil = null;
  }

  /** The place to start from, as long as the worklet has not taken it up. */
  #notStarted(): number | null {
    return this.#heldUntil === null ? this.#held : null;
  }

  /** Frame of the song heard now. */
  #place(): number {
    if (this.#held !== null) {
      if (this.#heldUntil === null || this.#heardFrame() < this.#heldUntil) return this.#held;
      this.#held = this.#heldUntil = null;
    }
    return clamp(this.#map.at(this.#heardFrame()) ?? 0, 0, this.#manifest?.totalFrames ?? 0);
  }

  /** Where the worklet is, or will be once it has followed the last jump. */
  #headPlace(): number {
    if (this.#jump) return this.#jump.to;
    return this.#notStarted() ?? this.#map.at((this.#context?.currentTime ?? 0) * SAMPLE_RATE) ?? 0;
  }

  /** The output frame that is leaving the speakers now. The worklet's clock counts 44.1 kHz frames of context time. */
  #heardFrame(): number {
    const context = this.#context;
    if (!context) return 0;
    const now = context.currentTime;
    if (!isLive(context)) return now * SAMPLE_RATE;
    const { contextTime, performanceTime } = context.getOutputTimestamp();
    if (context.state !== "running" || !contextTime || !performanceTime) return (now - (context.outputLatency || context.baseLatency || 0)) * SAMPLE_RATE;
    // The browser's two clocks jitter against each other by several milliseconds, which would shake the playhead.
    const page = performance.now() / 1000;
    const measured = contextTime - performanceTime / 1000;
    const lead = this.#lead;
    const fresh = lead.at < 0 || Math.abs(measured - lead.value) > 0.015;
    lead.value = fresh ? measured : lead.value + (measured - lead.value) * (1 - Math.exp((lead.at - page) / SMOOTH_SECONDS));
    lead.at = page;
    const heard = clamp(page + lead.value, now - 1, now);
    // A late correction holds the playhead for a moment and never moves it back.
    if (heard > lead.heard || heard < lead.heard - 0.1) lead.heard = heard;
    return lead.heard * SAMPLE_RATE;
  }

  // --- Sound output ----------------------------------------------------------

  /** Makes the context and the worklet. False when the browser cannot. */
  #open(): boolean {
    if (this.#context) return true;
    let context: BaseAudioContext;
    try {
      context = this.#options.createContext?.() ?? createOutput();
    } catch {
      this.#fail(BROWSER_ERROR);
      return false;
    }
    this.#context = context;
    this.#lead = { value: 0, at: -1, heard: 0 };
    this.#map.clear();
    if (isLive(context)) context.addEventListener("statechange", () => context === this.#context && this.#outputChanged());
    context.addEventListener("error", () => context === this.#context && this.#restart());
    this.#start(context).catch(() => {
      if (context !== this.#context) return;
      this.#rest(this.#place());
      this.#close();
      this.#fail(BROWSER_ERROR);
    });
    return true;
  }

  async #start(context: BaseAudioContext) {
    await context.audioWorklet.addModule(this.#options.workletUrl ?? "/audio/player-worklet.js");
    if (context !== this.#context) return;
    const node = new AudioWorkletNode(context, "fern-player", { numberOfInputs: 0, numberOfOutputs: 1, outputChannelCount: [2] });
    await new Promise<void>((resolve, reject) => {
      node.port.onmessage = ({ data }: MessageEvent<FromWorklet>) => (data.type === "failed" ? reject(new Error(data.message)) : resolve());
      node.onprocessorerror = () => reject(new Error("The audio worklet stopped."));
    });
    if (context !== this.#context) return;
    node.port.onmessage = ({ data }: MessageEvent<FromWorklet>) => node === this.#node && this.#heard(data);
    node.onprocessorerror = () => node === this.#node && this.#restart();
    node.connect(context.destination);
    this.#node = node;
    this.#sendSong();
    if (this.#weights.length) this.#post({ type: "weights", weights: this.#weights });
    if (this.#playing) this.#steer(this.#notStarted());
    this.#settle();
  }

  #close() {
    const context = this.#context;
    const node = this.#node;
    this.#node = null;
    this.#context = null;
    this.#jump = null;
    for (const [key, slot] of this.#slots) if (slot.kind === "sent") this.#slots.delete(key);
    if (!context) return;
    const close = () => {
      node?.disconnect();
      if (isLive(context) && context.state !== "closed") void context.close().catch(() => {});
    };
    if (!node) return close();
    // Closing right away would end in a click, and leave the chunks in the audio thread for a long time.
    node.port.onmessage = ({ data }: MessageEvent<FromWorklet>) => data.type === "disposed" && setTimeout(close, 150);
    node.port.postMessage({ type: "dispose" } satisfies ToWorklet);
    setTimeout(close, 1000);
  }

  /** A new output from the same place, after the old one broke. */
  #restart() {
    const now = performance.now();
    this.#restarts = [...this.#restarts.filter((t) => now - t < 30_000), now];
    this.#rest(this.#place());
    this.#close();
    if (this.#restarts.length > 3) return this.#fail(OUTPUT_ERROR);
    if (this.#playing) {
      this.#setWaiting(true);
      if (!this.#open()) return;
      this.#wake();
    }
    this.#settle();
  }

  #wake() {
    clearTimeout(this.#sleepTimer);
    if (this.#context && isLive(this.#context)) void this.#context.resume().catch(() => {});
  }

  /** An open but silent output keeps the computer awake, so it is let go after a pause. */
  #sleepLater() {
    clearTimeout(this.#sleepTimer);
    this.#sleepTimer = setTimeout(() => {
      if (this.#playing || !this.#context || !isLive(this.#context)) return;
      void this.#context.suspend().catch(() => {});
    }, SLEEP_AFTER_MS);
  }

  #outputChanged() {
    const { state } = this.#context!;
    if (state === "running") return;
    if (state === "closed") return this.#restart();
    if (!this.#playing) return;
    // Browsers suspend for a moment while the sound moves to another device, and a play can
    // overtake the sleep before it. If the output stays away, #checkOutput notices.
    if (state === "suspended") return this.#wake();
    // "interrupted": a phone call took the output. Stay paused, as other players do.
    this.pause();
  }

  /** A device that vanished can leave the context running with its clock stopped. */
  #checkOutput() {
    const context = this.#context;
    if (!context || !isLive(context)) return;
    this.#stuck = context.currentTime === this.#lastTime ? this.#stuck + 1 : 0;
    this.#lastTime = context.currentTime;
    if (this.#stuck < 2) return;
    this.#stuck = 0;
    if (context.state === "running") return this.#restart();
    // Not allowed to start: `play` did not come from a click or key press.
    this.#blocked = true;
    this.pause();
  }

  #post(message: ToWorklet, transfer: Transferable[] = []) {
    this.#node?.port.postMessage(message, transfer);
  }

  #sendSong() {
    if (this.#manifest) this.#post({ type: "song", totalFrames: this.#manifest.totalFrames, chunkFrames: this.#manifest.chunkFrames });
  }

  /** Tells the worklet everything it should do now. */
  #steer(jump: number | null) {
    if (!this.#node) return;
    this.#seq++;
    if (jump !== null) this.#jump = { seq: this.#seq, to: jump };
    this.#post({ type: "transport", seq: this.#seq, playing: this.#playing, rate: this.#speed, loop: this.#loop, jump });
  }

  #heard(message: FromWorklet) {
    if (message.type === "tick") this.#feed();
    else if (message.type === "dropped") {
      if (this.#spare.length < PARALLEL_LOADS && message.data.length === 2 * (this.#manifest?.chunkFrames ?? 0)) this.#spare.push(message.data);
    } else if (message.type === "map" && message.seq > this.#oldSeq) {
      const { frame, u, rate, loop } = message;
      this.#map.push({ frame, u, rate, loop });
      if (this.#jump && message.seq >= this.#jump.seq) {
        this.#jump = null;
        if (this.#held !== null && this.#playing) this.#heldUntil = frame;
      }
      if (!this.#playing) return;
      this.#setWaiting(message.waiting);
      if (message.ended && message.seq === this.#seq) {
        this.#playing = false;
        this.#ended = true;
      }
      this.#settle();
    }
  }

  // --- Levels ----------------------------------------------------------------

  #balance() {
    const plan = planMix(this.#manifest?.tracks ?? [], this.#tracks, this.#hidden, this.#volume, this.#maxStems());
    this.#approximated = plan.approximated;
    if (plan.weights.some((w, i) => w !== this.#weights[i])) {
      this.#weights = plan.weights;
      this.#post({ type: "weights", weights: plan.weights });
    }
    this.#feed();
    this.#publish();
  }

  #maxStems(): number {
    return (this.#options.maxStems ??= typeof navigator !== "undefined" && isPhone() ? 3 : STEMS.length);
  }

  // --- Chunks ----------------------------------------------------------------

  /** The tracks that sound now. A silent song still follows its mix. */
  #sounding(): TrackName[] {
    const on = TRACKS.filter((_, i) => this.#weights[i]);
    return on.length ? on : ["mix"];
  }

  #window() {
    const m = this.#manifest!;
    const at = this.#ended ? (this.#loop?.start ?? 0) : Math.floor(this.#headPlace());
    const limited = this.#maxStems() < STEMS.length;
    return wantedChunks(at, (limited ? 8 : 12) * SAMPLE_RATE * Math.max(1, this.#speed), BEHIND, this.#loop, m.totalFrames, m.chunkFrames);
  }

  /** True when play would start at once. */
  #ready(): boolean {
    const first = this.#window()[0];
    return !first || this.#sounding().every((t) => ["held", "sent"].includes(this.#slots.get(`${t}/${first.index}`)?.kind ?? ""));
  }

  /** Lets go of chunks far from the playhead and fetches the missing ones, the most urgent first. */
  #feed() {
    const m = this.#manifest;
    if (!m) return;
    const wanted = this.#window();
    const keep = new Set(wanted.map((w) => w.index));
    const sounding = this.#sounding();
    const limited = this.#maxStems() < STEMS.length;
    const tracks = limited ? sounding : m.tracks;
    let loading = 0;
    for (const [key, slot] of this.#slots) {
      const [track, index] = key.split("/") as [TrackName, string];
      const stays = keep.has(Number(index));
      if (stays && (slot.kind !== "loading" || tracks.includes(track))) {
        if (slot.kind === "loading") loading++;
        continue;
      }
      if (slot.kind === "loading") slot.abort.abort();
      else if (slot.kind === "sent") this.#post({ type: "drop", track: TRACKS.indexOf(track), index: Number(index) });
      this.#slots.delete(key);
    }
    if (this.#node) {
      for (const [key, slot] of this.#slots) if (slot.kind === "held") this.#send(key, slot.data);
    }

    const urgency = (w: { distance: number }, t: TrackName) => w.distance + (sounding.includes(t) ? 0 : LATER);
    const missing = wanted
      .flatMap((w) => tracks.map((t) => ({ track: t, index: w.index, urgency: urgency(w, t), slot: this.#slots.get(`${t}/${w.index}`) })))
      .filter(({ slot }) => !slot || slot.kind === "failed")
      .sort((a, b) => a.urgency - b.urgency);
    const now = performance.now();
    const stuckOn = missing.find(({ slot, track, urgency }) => slot && sounding.includes(track) && urgency <= START_FRAMES);
    if (stuckOn && !this.#error && (!this.#playing || this.#waitingSince !== null)) return this.#fail(LOAD_ERROR);
    for (const { track, index, slot } of missing) {
      if (loading >= PARALLEL_LOADS || this.#error) break;
      if (slot?.kind === "failed" && now - slot.at < REST_MS) continue;
      loading++;
      void this.#load(track, index);
    }
  }

  async #load(track: TrackName, index: number) {
    const key = `${track}/${index}`;
    const abort = new AbortController();
    const slot: Slot = { kind: "loading", abort };
    this.#slots.set(key, slot);
    const url = this.#urlFor(track, index);
    let result: Slot | null = null;
    for (let attempt = 0; !result; attempt++) {
      try {
        const response = await fetch(url, { signal: abort.signal, cache: attempt ? "reload" : "default" });
        if (!response.ok) throw new Error(`${response.status}`);
        const audio = await this.#decode(await response.arrayBuffer());
        if (abort.signal.aborted) return;
        result = { kind: "held", data: this.#pack(audio, index) };
      } catch {
        if (abort.signal.aborted) return;
        const pause = RETRY_AFTER_MS[attempt];
        if (pause === undefined) result = { kind: "failed", at: performance.now() };
        else if (!(await wait(pause, abort.signal).then(() => true, () => false))) return;
      }
    }
    if (this.#slots.get(key) !== slot) return;
    this.#slots.set(key, result);
    if (result.kind === "held" && this.#node) this.#send(key, result.data);
    if (result.kind === "failed") {
      clearTimeout(this.#retryTimer);
      this.#retryTimer = setTimeout(() => this.#playing && this.#feed(), REST_MS + 50);
    }
    this.#feed();
    this.#publish();
  }

  /** At the rate of the file, whatever the device uses, so no chunk is resampled on its own. */
  #decode(file: ArrayBuffer): Promise<AudioBuffer> {
    this.#decoder ??= new OfflineAudioContext(2, 1, SAMPLE_RATE);
    return this.#decoder.decodeAudioData(file);
  }

  /** Back to the 16 bits of the file, half the size of the decoded floats: the left channel, then the right. */
  #pack(audio: AudioBuffer, index: number): Int16Array {
    const { chunkFrames, totalFrames } = this.#manifest!;
    const frames = Math.min(chunkFrames, totalFrames - index * chunkFrames);
    if (audio.length < frames || audio.sampleRate !== SAMPLE_RATE) throw new Error("The chunk has the wrong length.");
    const at = this.#spare.findIndex((b) => b.length === 2 * frames);
    const data = at >= 0 ? this.#spare.splice(at, 1)[0]! : new Int16Array(2 * frames);
    for (let c = 0; c < 2; c++) {
      const from = audio.getChannelData(Math.min(c, audio.numberOfChannels - 1));
      for (let i = 0, o = c * frames; i < frames; i++, o++) data[o] = clamp(Math.round(from[i]! * 32768), -32768, 32767);
    }
    return data;
  }

  #send(key: string, data: Int16Array) {
    const [track, index] = key.split("/") as [TrackName, string];
    this.#slots.set(key, { kind: "sent", bytes: data.byteLength });
    this.#post({ type: "chunk", track: TRACKS.indexOf(track), index: Number(index), data }, [data.buffer]);
  }

  #clearFailures() {
    for (const [key, slot] of this.#slots) if (slot.kind === "failed") this.#slots.delete(key);
  }

  #forgetChunks() {
    for (const slot of this.#slots.values()) if (slot.kind === "loading") slot.abort.abort();
    this.#slots.clear();
    this.#spare = [];
  }
}

/** A context with a real device behind it, unlike the tests' offline ones. */
function isLive(context: BaseAudioContext): context is AudioContext {
  return !(context instanceof OfflineAudioContext);
}

function createOutput(): AudioContext {
  try {
    return new AudioContext({ sampleRate: SAMPLE_RATE, latencyHint: "interactive" });
  } catch {
    // The device refuses 44.1 kHz: take its own rate, and the worklet converts the finished sound.
    return new AudioContext({ latencyHint: "interactive" });
  }
}
