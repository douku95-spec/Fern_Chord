/** Test songs with known content. The server encodes them; the page and the tests know what to expect. */
import type { StemName } from "../../../../../contracts/evidence.ts";
import { TRACKS, type TrackName } from "../protocol.ts";

const RATE = 44100;
export const STEMS = TRACKS.slice(1) as StemName[];

/** The same whole number from -31 to 31 for a given frame and track, and unlike any neighbour's. */
export function noise(frame: number, track: number): number {
  let h = Math.imul(frame ^ (track * 0x9e3779b1), 0x85ebca6b);
  h = Math.imul(h ^ (h >>> 13), 0xc2b2ae35);
  return ((h ^ (h >>> 16)) >>> 0) % 63 - 31;
}

/** 5 ms bursts, one every quarter second, with a pitch that names the burst. */
export const CLICK_EVERY = RATE / 4;
export const CLICK_LENGTH = 220;
export const clickPitch = (k: number) => 1500 + (k % 16) * 250;
function clicks(frame: number): number {
  const k = Math.floor(frame / CLICK_EVERY);
  const n = frame - k * CLICK_EVERY;
  if (n >= CLICK_LENGTH) return 0;
  return 0.7 * Math.sin((Math.PI * n) / CLICK_LENGTH) ** 2 * Math.sin((2 * Math.PI * clickPitch(k) * (n - CLICK_LENGTH / 2)) / RATE);
}

const sine = (frame: number, hz: number) => Math.sin((2 * Math.PI * ((frame * hz) % RATE)) / RATE);

/** Rises 200 Hz each second, so its pitch tells the place in the song. */
export const SWEEP_START = 500;
export const SWEEP_SLOPE = 200;
function sweep(frame: number): number {
  const t = frame / RATE;
  return 0.4 * Math.sin(2 * Math.PI * ((SWEEP_START * t + (SWEEP_SLOPE / 2) * t * t) % 1));
}

export interface Signal {
  seconds: number;
  chunkFrames: number;
  /** Sample from -1 to 1. Both channels carry it. */
  sample: (frame: number, track: number) => number;
  tracks: readonly TrackName[];
  /** Chunks repeat after this many, to keep a long song cheap to make. */
  repeat?: number;
}

export const SONGS = {
  /** Every stem has its own noise, and the mix is their exact sum. */
  noise: {
    seconds: 240,
    chunkFrames: 220500,
    tracks: TRACKS,
    sample: (f, t) => (t === 0 ? STEMS.reduce((sum, _, i) => sum + noise(f, i + 1), 0) : noise(f, t)) / 32768,
  },
  tones: { seconds: 60, chunkFrames: 132300, tracks: ["mix"], sample: (f) => 0.25 * (sine(f, 110) + sine(f, 440) + sine(f, 1760)) },
  clicks: { seconds: 60, chunkFrames: 132300, tracks: ["mix"], sample: clicks },
  sweep: { seconds: 60, chunkFrames: 132300, tracks: ["mix"], sample: sweep },
  /** Mix and stems are different tones, so what sounds shows which tracks play. */
  band: { seconds: 60, chunkFrames: 220500, tracks: TRACKS, sample: (f, t) => (t === 0 ? 0.3 * sine(f, 300) : 0.12 * sine(f, 400 + 200 * t)) },
  /** Ends 0.7 s into its last chunk. */
  short: { seconds: 6.7, chunkFrames: 132300, tracks: TRACKS, sample: (f, t) => 0.1 * sine(f, 220 * (t + 1)) },
  long: { seconds: 1200, chunkFrames: 220500, tracks: TRACKS, repeat: 4, sample: (f, t) => 0.1 * sine(f, 100 * (t + 1)) },
} satisfies Record<string, Signal>;

export type SongName = keyof typeof SONGS;
export const songs: Record<SongName, Signal> = SONGS;

export function chunkSamples(song: Signal, track: number, index: number): Int16Array {
  const total = Math.round(song.seconds * RATE);
  const start = index * song.chunkFrames;
  const from = song.repeat ? (index % song.repeat) * song.chunkFrames : start;
  const out = new Int16Array(Math.min(song.chunkFrames, total - start));
  for (let i = 0; i < out.length; i++) out[i] = Math.max(-32768, Math.min(32767, Math.round(song.sample(from + i, track) * 32768)));
  return out;
}
