/**
 * The sound itself: mixes the tracks and stretches the mix. Runs inside the
 * audio worklet, and in Node for the tests, so it touches no browser API.
 *
 * At normal speed the samples pass through unchanged. At any other speed one
 * Signalsmith Stretch core turns the finished mix, so the tracks cannot drift
 * apart. Every jump or change of path starts a second voice and crossfades to
 * it, which is why a change is heard within a few milliseconds and never clicks.
 */
import { START_FRAMES, TRACKS, type FromWorklet, type ToWorklet } from "./protocol.ts";
import { TimeMap, wrap, type LoopFrames, type Segment } from "./time-map.ts";

export const QUANTUM = 128;
/** Quanta per crossfade: 512 frames, 11.6 ms. */
const FADE = 4;
/** Longest overlap where a loop closes, in frames. */
const JOINT = 512;
const HOP = 10 * QUANTUM;
const BLOCK = 4 * HOP;
/** The core compares each block with the one a hop earlier, so it reads one hop more. */
const WINDOW = BLOCK + HOP;
/** Blocks computed ahead so a new stretch voice starts at full level. */
const WARM_UP = 3;
/** A voice must have its audio this far ahead, which covers any crossfade. */
const GUARD = 10;
const TICK = 64;

/** The part of Signalsmith Stretch's WebAssembly interface used here. */
export interface StretchCore {
  HEAP8: Int8Array;
  _main(): void;
  _configure(channels: number, block: number, interval: number, split: number): void;
  _reset(): void;
  _setBuffers(channels: number, length: number): number;
  _setTransposeSemitones(semitones: number, tonality: number): void;
  _inputLatency(): number;
  _outputLatency(): number;
  _seek(inputSamples: number, rate: number): void;
  _process(inputSamples: number, outputSamples: number): void;
}

interface Voice {
  loop: LoopFrames | null;
  /** Writes one quantum. */
  render(left: Float32Array, right: Float32Array, frame: number): void;
  warm(): void;
  /** Place in the song heard at an output frame. */
  at(frame: number): number;
  /** What will be heard from an output frame on, as far as it is decided. */
  plan(frame: number): Segment[];
  /** The newest place already decided, and the output frame it belongs to. */
  head(frame: number): { frame: number; u: number };
  /** End of the audio needed to render the next `GUARD` quanta. */
  needs(): { from: number; to: number };
  /** Carries on from the head with a new loop or speed. */
  bend(frame: number, rate: number, loop: LoopFrames | null): void;
}

class Mixer {
  total = 0;
  chunkFrames = 1;
  chunks: Map<number, Int16Array>[] = TRACKS.map(() => new Map());
  gain = new Float32Array(TRACKS.length);
  #target = new Float32Array(TRACKS.length);
  #from = new Float32Array(TRACKS.length);
  #ramp = 0;
  #left = new Float32Array(WINDOW);
  #right = new Float32Array(WINDOW);

  setTarget(weights: ArrayLike<number>, now: boolean) {
    this.#target.set(weights);
    this.#ramp = now ? 0 : FADE;
    if (now) this.gain.set(weights);
  }

  /** Moves the gains one quantum on. */
  step() {
    this.#from.set(this.gain);
    if (this.#ramp === 0) return;
    for (let t = 0; t < this.gain.length; t++) this.gain[t] = this.gain[t]! + (this.#target[t]! - this.gain[t]!) / this.#ramp;
    if (--this.#ramp === 0) this.gain.set(this.#target);
  }

  /** True when every track with weight has the audio of [from, to), following the loop. */
  covers(weights: ArrayLike<number>, from: number, to: number, loop: LoopFrames | null): boolean {
    let u = Math.max(0, Math.floor(from));
    const closes = loop && u < loop.end && to > loop.end - JOINT;
    if (closes && !this.#has(weights, Math.max(0, loop.start - JOINT))) return false;
    while (u < to) {
      const s = wrap(u, loop);
      if (s >= this.total) return true;
      if (!this.#has(weights, s)) return false;
      const end = Math.min((Math.floor(s / this.chunkFrames) + 1) * this.chunkFrames, loop && s < loop.end ? loop.end : Infinity);
      u += end - s;
    }
    return true;
  }

  #has(weights: ArrayLike<number>, s: number): boolean {
    const index = Math.floor(s / this.chunkFrames);
    for (let t = 0; t < weights.length; t++) if (weights[t] !== 0 && !this.chunks[t]!.has(index)) return false;
    return true;
  }

  /** Mixes `count` frames from the unrolled place `u`. `ramping` follows the gains across this quantum. */
  mix(u: number, count: number, loop: LoopFrames | null, left: Float32Array, right: Float32Array, ramping: boolean) {
    left.fill(0, 0, count);
    right.fill(0, 0, count);
    let done = 0;
    while (done < count) {
      const s = wrap(u + done, loop);
      let n = count - done;
      if (!loop || s >= loop.end) {
        this.#add(s, n, left, right, done, count, ramping);
        return;
      }
      const length = loop.end - loop.start;
      const joint = Math.min(JOINT, length >> 2);
      const jointStart = loop.end - joint;
      if (s < jointStart) {
        n = Math.min(n, jointStart - s);
        this.#add(s, n, left, right, done, count, ramping);
      } else {
        // The end fades out while the lead-in to the start fades in, so the first beat of the loop is untouched.
        n = Math.min(n, loop.end - s);
        this.#add(s, n, left, right, done, count, ramping);
        this.#left.fill(0, done, done + n);
        this.#right.fill(0, done, done + n);
        this.#add(s - length, n, this.#left, this.#right, done, count, ramping);
        for (let i = done; i < done + n; i++) {
          const a = fadeIn((s - jointStart + (i - done) + 0.5) / joint);
          left[i] = left[i]! * (1 - a) + this.#left[i]! * a;
          right[i] = right[i]! * (1 - a) + this.#right[i]! * a;
        }
      }
      done += n;
    }
  }

  #add(s: number, n: number, left: Float32Array, right: Float32Array, at: number, count: number, ramping: boolean) {
    if (s < 0) {
      at -= s;
      n += s;
      s = 0;
    }
    n = Math.min(n, this.total - s);
    while (n > 0) {
      const index = Math.floor(s / this.chunkFrames);
      const offset = s - index * this.chunkFrames;
      const run = Math.min(n, this.chunkFrames - offset);
      for (let t = 0; t < this.gain.length; t++) {
        const to = this.gain[t]!;
        const from = ramping ? this.#from[t]! : to;
        if (from === 0 && to === 0) continue;
        const data = this.chunks[t]!.get(index);
        if (!data) continue;
        const half = data.length >> 1;
        const slope = (to - from) / count / 32768;
        let g = from / 32768 + slope * at;
        for (let i = 0; i < run; i++) {
          left[at + i] = left[at + i]! + data[offset + i]! * g;
          right[at + i] = right[at + i]! + data[half + offset + i]! * g;
          g += slope;
        }
      }
      s += run;
      at += run;
      n -= run;
    }
  }
}

/** Smooth 0 to 1, and with its mirror image always adds up to 1. */
function fadeIn(x: number): number {
  return 0.5 - 0.5 * Math.cos(Math.PI * x);
}

class DirectVoice implements Voice {
  loop: LoopFrames | null;
  #mixer: Mixer;
  /** The place in the song that output frame `#frame` will play. */
  #u: number;
  #frame: number;

  constructor(mixer: Mixer, frame: number, u: number, loop: LoopFrames | null) {
    this.#mixer = mixer;
    this.#frame = frame;
    this.#u = u;
    this.loop = loop;
  }
  render(left: Float32Array, right: Float32Array) {
    this.#mixer.mix(this.#u, QUANTUM, this.loop, left, right, true);
    this.#u += QUANTUM;
    this.#frame += QUANTUM;
  }
  warm() {}
  at(frame: number) {
    return wrap(this.#u + frame - this.#frame, this.loop);
  }
  plan(frame: number) {
    return [{ frame, u: this.at(frame), rate: 1, loop: this.loop }];
  }
  head(frame: number) {
    return { frame, u: this.at(frame) };
  }
  needs() {
    return { from: this.#u, to: this.#u + GUARD * QUANTUM };
  }
  bend(frame: number, _rate: number, loop: LoopFrames | null) {
    this.#u = this.at(frame);
    this.loop = loop;
  }
}

class StretchVoice implements Voice {
  loop: LoopFrames | null = null;
  readonly core: StretchCore;
  #mixer: Mixer;
  #pointer: number;
  #lead: number;
  #delay: number;
  #left = new Float32Array(WINDOW);
  #right = new Float32Array(WINDOW);
  #map = new TimeMap();
  #rate = 1;
  #next = 0;
  #last = { frame: 0, u: 0 };
  #quantaToBlock = 0;
  #warmUps: number[] = [];

  constructor(core: StretchCore, mixer: Mixer) {
    this.core = core;
    this.#mixer = mixer;
    core._configure(2, BLOCK, HOP, 0);
    core._setTransposeSemitones(0, 0);
    this.#pointer = core._setBuffers(2, WINDOW);
    this.#lead = core._inputLatency();
    this.#delay = core._outputLatency();
  }

  /** Sounds from `u` at output frame `frame`, after `WARM_UP` calls to `warm`. `before` is the speed heard until then. */
  begin(frame: number, u: number, rate: number, before: number, loop: LoopFrames | null) {
    this.core._reset();
    this.loop = loop;
    this.#rate = rate;
    this.#map.clear();
    this.#map.push({ frame, u, rate, loop });
    this.#warmUps = [];
    for (let k = -WARM_UP; k < 0; k++) {
      const centre = k * HOP + this.#delay;
      this.#warmUps.push(u + centre * (centre < 0 ? before : rate));
    }
    this.#next = u + this.#delay * rate;
    this.#last = { frame, u };
    this.#quantaToBlock = 0;
  }
  warm() {
    this.#analyse(this.#warmUps.shift()!);
    this.core._process(0, HOP);
  }
  render(left: Float32Array, right: Float32Array, frame: number) {
    if (this.#quantaToBlock === 0) {
      this.#analyse(this.#next);
      this.#last = { frame: frame + this.#delay, u: this.#next };
      this.#next += HOP * this.#rate;
      this.#quantaToBlock = HOP / QUANTUM;
    }
    this.#quantaToBlock--;
    this.core._process(0, QUANTUM);
    const { buffer } = this.core.HEAP8;
    left.set(new Float32Array(buffer, this.#pointer + 2 * WINDOW * 4, QUANTUM));
    right.set(new Float32Array(buffer, this.#pointer + 3 * WINDOW * 4, QUANTUM));
  }
  at(frame: number) {
    return this.#map.at(frame)!;
  }
  plan(frame: number) {
    return this.#map.from(frame);
  }
  head() {
    return { frame: this.#last.frame, u: wrap(this.#last.u, this.loop) };
  }
  needs() {
    // What was heard until now may be gone already, so only the audio ahead counts.
    return { from: this.#next, to: this.#next + HOP * this.#rate + this.#lead };
  }
  bend(_frame: number, rate: number, loop: LoopFrames | null) {
    const { frame, u } = this.head();
    this.#rate = rate;
    this.loop = loop;
    this.#last = { frame, u };
    this.#next = u + HOP * rate;
    this.#map.push({ frame, u, rate, loop });
  }

  #analyse(u: number) {
    this.#mixer.mix(Math.round(u) + this.#lead - WINDOW, WINDOW, this.loop, this.#left, this.#right, false);
    const { buffer } = this.core.HEAP8;
    new Float32Array(buffer, this.#pointer, WINDOW).set(this.#left);
    new Float32Array(buffer, this.#pointer + WINDOW * 4, WINDOW).set(this.#right);
    this.core._seek(WINDOW, this.#rate);
  }
}

interface Wish {
  seq: number;
  playing: boolean;
  rate: number;
  loop: LoopFrames | null;
  jump: number | null;
}

export class Renderer {
  #post: (message: FromWorklet, transfer?: ArrayBufferLike[]) => void;
  #mixer = new Mixer();
  #stretch: StretchVoice[];
  #wish: Wish = { seq: 0, playing: false, rate: 1, loop: null, jump: null };
  #weights = new Float32Array(TRACKS.length);
  #newWeights: Float32Array<ArrayBuffer> | null = null;
  #rate = 1;
  #loop: LoopFrames | null = null;
  #voice: Voice | null = null;
  #change: { to: Voice | null; warm: number; step: number } | null = null;
  /** Where the song rests while nothing sounds. */
  #rest = 0;
  #waiting = false;
  #left = new Float32Array(QUANTUM);
  #right = new Float32Array(QUANTUM);
  #ticks = 0;
  /** The last samples sent out, and how far they are still being let down after a cut. */
  #last = [0, 0];
  #tail = { from: [0, 0], frames: 0 };

  /** `process` must be called with frames that follow each other. Two cores, so one stretched passage can fade into another. */
  constructor(cores: [StretchCore, StretchCore], post: (message: FromWorklet, transfer?: ArrayBufferLike[]) => void) {
    this.#post = post;
    this.#stretch = cores.map((core) => new StretchVoice(core, this.#mixer));
  }

  handle(message: ToWorklet) {
    const mixer = this.#mixer;
    switch (message.type) {
      case "song":
        this.clear();
        mixer.total = message.totalFrames;
        mixer.chunkFrames = message.chunkFrames;
        break;
      case "chunk":
        mixer.chunks[message.track]!.set(message.index, message.data);
        break;
      case "drop": {
        const data = mixer.chunks[message.track]!.get(message.index);
        if (!data) break;
        mixer.chunks[message.track]!.delete(message.index);
        this.#post({ type: "dropped", data }, [data.buffer]);
        break;
      }
      case "weights":
        this.#newWeights = Float32Array.from(message.weights);
        break;
      case "transport":
        // A jump that has not been carried out yet still counts, unless a newer one replaces it.
        this.#wish = { ...message, jump: message.jump ?? this.#wish.jump };
        break;
    }
  }

  /**
   * Ends the song and hands every chunk back: the audio thread cleans up so
   * rarely that they would pile up here.
   */
  clear() {
    this.#cut();
    this.#change = null;
    this.#waiting = false;
    this.#rest = 0;
    this.#wish = { ...this.#wish, playing: false, jump: null, loop: null };
    for (const track of this.#mixer.chunks) {
      for (const data of track.values()) this.#post({ type: "dropped", data }, [data.buffer]);
      track.clear();
    }
  }

  process(left: Float32Array, right: Float32Array, frame: number) {
    if (!this.#change) this.#follow(frame);
    this.#mixer.step();
    if (this.#voice) this.#voice.render(left, right, frame);
    else {
      left.fill(0);
      right.fill(0);
    }
    if (this.#change) this.#crossfade(left, right, frame);
    if (this.#tail.frames > 0) this.#letDown(left, right);
    this.#last = [left[QUANTUM - 1]!, right[QUANTUM - 1]!];
    if (this.#wish.playing && ++this.#ticks >= TICK) {
      this.#ticks = 0;
      this.#post({ type: "tick" });
    }
  }

  /** Silence at once, where the audio itself is over: a new song, or a recording that stops mid-note. */
  #cut() {
    this.#voice = null;
    this.#tail = { from: this.#last, frames: FADE * QUANTUM };
  }

  #letDown(left: Float32Array, right: Float32Array) {
    const { from, frames } = this.#tail;
    for (let i = 0; i < QUANTUM; i++) {
      const a = fadeIn((frames - i - 0.5) / (FADE * QUANTUM));
      left[i] = left[i]! + from[0]! * a;
      right[i] = right[i]! + from[1]! * a;
    }
    this.#tail.frames -= QUANTUM;
  }

  #crossfade(left: Float32Array, right: Float32Array, frame: number) {
    const change = this.#change!;
    if (change.warm > 0) {
      change.to!.warm();
      change.warm--;
      return;
    }
    if (change.to) change.to.render(this.#left, this.#right, frame);
    else {
      this.#left.fill(0);
      this.#right.fill(0);
    }
    for (let i = 0; i < QUANTUM; i++) {
      const a = fadeIn((change.step * QUANTUM + i + 0.5) / (FADE * QUANTUM));
      left[i] = left[i]! * (1 - a) + this.#left[i]! * a;
      right[i] = right[i]! * (1 - a) + this.#right[i]! * a;
    }
    if (++change.step === FADE) {
      this.#voice = change.to;
      this.#change = null;
    }
  }

  /** Tells the page again what is playing, for a frame whose clock time has changed. */
  restate(frame: number) {
    const voice = this.#change ? this.#change.to : this.#voice;
    for (const s of voice?.plan(frame) ?? []) this.#report(s.frame, s.u, s.rate, s.loop);
  }

  /** Brings what sounds in line with what was asked for, one crossfade at a time. */
  #follow(frame: number) {
    const wish = this.#wish;
    const voice = this.#voice;
    this.#takeWeights();
    if (!wish.playing) {
      if (voice) this.#stop(frame, wish.jump ?? voice.at(frame));
      else if (wish.jump !== null || this.#waiting) this.#stop(frame, wish.jump ?? this.#rest);
      wish.jump = null;
      this.#rate = wish.rate;
      this.#loop = wish.loop;
      return;
    }
    const { rate, loop } = wish;
    const loopChanged = loop?.start !== this.#loop?.start || loop?.end !== this.#loop?.end;
    const rateChanged = rate !== this.#rate;
    const before = this.#rate;
    let target = wish.jump;
    wish.jump = null;
    this.#rate = rate;
    this.#loop = loop;

    if (!voice) {
      this.#start(frame, target ?? this.#rest, rate, rate);
      return;
    }
    if (target === null && loopChanged && loop) {
      const { u } = voice.head(frame);
      if (u < loop.start || u >= loop.end) target = loop.start;
    }
    if (target !== null) {
      this.#start(frame, target, rate, rate);
      return;
    }
    if (rateChanged && (rate === 1 || before === 1)) {
      this.#start(frame, null, rate, before);
      return;
    }
    if (loopChanged || rateChanged) {
      const head = voice.head(frame);
      voice.bend(frame, rate, loop && head.u < loop.end ? loop : null);
      this.#report(head.frame, head.u, rate, voice.loop);
    }
    if (!voice.loop && voice.at(frame) >= this.#mixer.total) {
      this.#cut();
      wish.playing = false;
      this.#rest = this.#mixer.total;
      this.#report(frame, this.#rest, 0, null, false, true);
      return;
    }
    const { from, to } = voice.needs();
    if (!this.#mixer.covers(this.#weights, from, to, voice.loop)) this.#wait(frame, voice.at(frame));
  }

  /** `target` null keeps the place in the song and only changes how it is played. */
  #start(frame: number, target: number | null, rate: number, before: number) {
    const warm = rate === 1 ? 0 : WARM_UP;
    const begins = frame + warm * QUANTUM;
    const old = this.#voice;
    const place = Math.min(this.#mixer.total, Math.max(0, Math.round(target ?? old!.at(begins))));
    const loop = this.#loop && place < this.#loop.end ? this.#loop : null;
    if (!old && this.#newWeights) this.#setWeights(this.#newWeights, true);
    if (!this.#mixer.covers(this.#weights, place, place + START_FRAMES, loop)) {
      this.#wait(frame, place);
      return;
    }
    let voice: Voice;
    if (rate === 1) voice = new DirectVoice(this.#mixer, begins, place, loop);
    else {
      const free = this.#stretch.find((s) => s !== old)!;
      free.begin(begins, place, rate, before, loop);
      voice = free;
    }
    this.#change = { to: voice, warm, step: 0 };
    this.#waiting = false;
    this.#report(begins, place, rate, loop);
  }

  #stop(frame: number, at: number) {
    this.#rest = at;
    this.#waiting = false;
    if (this.#voice) this.#change = { to: null, warm: 0, step: 0 };
    this.#report(frame, at, 0, null);
  }

  #wait(frame: number, at: number) {
    const known = this.#waiting && this.#rest === at && !this.#voice;
    this.#rest = at;
    this.#waiting = true;
    if (this.#voice) this.#change = { to: null, warm: 0, step: 0 };
    if (!known) this.#report(frame, at, 0, null, true);
  }

  #report(frame: number, u: number, rate: number, loop: LoopFrames | null, waiting = false, ended = false) {
    this.#post({ type: "map", seq: this.#wish.seq, frame, u, rate, loop, waiting, ended });
  }

  #takeWeights() {
    const next = this.#newWeights;
    if (!next) return;
    if (!this.#voice) return this.#setWeights(next, true);
    const { from, to } = this.#voice.needs();
    if (this.#mixer.covers(next, from, to, this.#voice.loop)) this.#setWeights(next, false);
  }

  #setWeights(weights: Float32Array<ArrayBuffer>, now: boolean) {
    this.#weights = weights;
    this.#newWeights = null;
    this.#mixer.setTarget(weights, now);
  }
}
