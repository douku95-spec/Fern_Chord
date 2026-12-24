/** Measurements on captured audio, used in the page and in Node. */
import { CLICK_EVERY, CLICK_LENGTH, clickPitch } from "./signals.ts";

const RATE = 44100;

/** Strength of one pitch around a place, with a smooth window. */
function strength(x: Float32Array, from: number, length: number, hz: number, rate: number): { re: number; im: number } {
  let re = 0;
  let im = 0;
  for (let i = 0; i < length; i++) {
    const v = (x[from + i] ?? 0) * (0.5 - 0.5 * Math.cos((2 * Math.PI * (i + 0.5)) / length));
    const p = (2 * Math.PI * hz * i) / rate;
    re += v * Math.cos(p);
    im -= v * Math.sin(p);
  }
  return { re, im };
}

export function level(x: Float32Array, from: number, length: number, hz: number, rate = RATE): number {
  const { re, im } = strength(x, from, length, hz, rate);
  return (4 * Math.hypot(re, im)) / length;
}

/** Exact pitch near `guess`, from how the phase turns over ever longer gaps. */
export function pitch(x: Float32Array, from: number, guess: number, rate = RATE, window = 8192, gaps = [441, 4410, 44100]): number {
  let hz = guess;
  for (const gap of gaps) {
    const a = strength(x, from, window, hz, rate);
    const b = strength(x, from + gap, window, hz, rate);
    const expected = (hz * gap) / rate;
    const measured = (Math.atan2(b.im, b.re) - Math.atan2(a.im, a.re)) / (2 * Math.PI);
    hz = ((expected + (measured - expected - Math.round(measured - expected))) * rate) / gap;
  }
  return hz;
}

export const cents = (a: number, b: number) => 1200 * Math.log2(a / b);

export interface FoundClick {
  /** Output frame of its middle. */
  frame: number;
  /** Seconds in the song where it belongs. */
  song: number;
}

/** Finds the bursts of the clicks song and names each by its pitch. `near` gives the rough place in the song. */
export function findClicks(x: Float32Array, near: (frame: number) => number): FoundClick[] {
  const found: FoundClick[] = [];
  const step = 64;
  const reach = 3000;
  const power: number[] = [];
  for (let i = 0; i + step <= x.length; i += step) {
    let e = 0;
    for (let k = 0; k < step; k++) e += x[i + k]! ** 2;
    power.push(e / step);
  }
  const loud = power.reduce((a, b) => Math.max(a, b), 0) * 0.1;
  for (let i = 1; i < power.length - 1; i++) {
    if (power[i]! < loud) continue;
    let peak = i;
    while (i < power.length && i * step < peak * step + reach) {
      if (power[i]! > power[peak]!) peak = i;
      i++;
    }
    const centre = peak * step + step / 2;
    if (centre < reach || centre + reach > x.length) continue;
    let sum = 0;
    let moment = 0;
    for (let n = centre - reach; n < centre + reach; n++) {
      const e = x[n]! ** 2;
      sum += e;
      moment += e * n;
    }
    const frame = moment / sum;
    const tones = Array.from({ length: 16 }, (_, k) => level(x, Math.round(frame) - 330, 660, clickPitch(k)));
    const name = tones.indexOf(Math.max(...tones));
    const cycle = (16 * CLICK_EVERY) / RATE;
    const at = (name * CLICK_EVERY + CLICK_LENGTH / 2) / RATE;
    found.push({ frame, song: at + Math.round((near(frame) - at) / cycle) * cycle });
  }
  return found;
}

/**
 * How much a click would stand out: the loudest energy near the top of the
 * spectrum in any 128 frames, in dB relative to full scale. Smooth low tones
 * have next to none.
 */
export function clickLevel(x: Float32Array, from: number, to: number): number {
  let worst = 0;
  for (let i = Math.max(from, 8); i + 128 < to; i += 64) {
    let e = 0;
    for (let k = i; k < i + 128; k++) {
      // Eighth difference: a steep high-pass, scaled to 1 at half the sample rate.
      const d = x[k]! - 8 * x[k - 1]! + 28 * x[k - 2]! - 56 * x[k - 3]! + 70 * x[k - 4]! - 56 * x[k - 5]! + 28 * x[k - 6]! - 8 * x[k - 7]! + x[k - 8]!;
      e += (d / 256) ** 2;
    }
    worst = Math.max(worst, e / 128);
  }
  return 10 * Math.log10(worst + 1e-16);
}
