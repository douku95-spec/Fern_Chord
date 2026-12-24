/**
 * For a sound device that refuses 44.1 kHz. The renderer keeps working at
 * 44.1 kHz and its finished output is converted here as one unbroken stream, so
 * chunk edges and loops stay as clean as at the original rate.
 */
import { SAMPLE_RATE } from "./protocol.ts";

const PULL = 128;
const PHASES = 512;

export class Resampler {
  #step: number;
  #half: number;
  #table: Float32Array;
  #render: (left: Float32Array, right: Float32Array, frame: number) => void;
  #left: Float32Array;
  #right: Float32Array;
  /** Song-clock frame of the first sample in the buffers, and how many are filled. */
  #first = 0;
  #filled = 0;

  constructor(outputRate: number, render: (left: Float32Array, right: Float32Array, frame: number) => void) {
    this.#step = SAMPLE_RATE / outputRate;
    this.#render = render;
    const cutoff = 0.95 * Math.min(1, outputRate / SAMPLE_RATE);
    this.#half = Math.ceil(40 / cutoff);
    const width = 2 * this.#half;
    // One row of filter values per fraction of a frame, and one more row to interpolate towards.
    this.#table = new Float32Array((PHASES + 1) * width);
    for (let p = 0; p <= PHASES; p++) {
      let sum = 0;
      for (let k = 0; k < width; k++) {
        const x = k - this.#half + 1 - p / PHASES;
        const edge = x / this.#half;
        const sinc = x === 0 ? cutoff : Math.sin(Math.PI * cutoff * x) / (Math.PI * x);
        const v = Math.abs(edge) >= 1 ? 0 : sinc * (0.35875 + 0.48829 * Math.cos(Math.PI * edge) + 0.14128 * Math.cos(2 * Math.PI * edge) + 0.01168 * Math.cos(3 * Math.PI * edge));
        this.#table[p * width + k] = v;
        sum += v;
      }
      for (let k = 0; k < width; k++) this.#table[p * width + k]! /= sum;
    }
    const size = width + 16 * PULL + Math.ceil(PULL * this.#step);
    this.#left = new Float32Array(size);
    this.#right = new Float32Array(size);
  }

  /** `frame` counts at the output rate. Frame f here is second f / outputRate for the renderer too. */
  process(left: Float32Array, right: Float32Array, frame: number) {
    const half = this.#half;
    const width = 2 * half;
    if (this.#filled === 0) this.#first = Math.floor(frame * this.#step) - half + 1;
    for (let i = 0; i < left.length; i++) {
      const t = (frame + i) * this.#step;
      const whole = Math.floor(t);
      while (this.#first + this.#filled <= whole + half) this.#pull(whole - half);
      const start = whole - half + 1 - this.#first;
      const place = (t - whole) * PHASES;
      const row = Math.floor(place);
      const blend = place - row;
      let l = 0;
      let r = 0;
      for (let k = 0, a = row * width, b = a + width; k < width; k++, a++, b++) {
        const c = this.#table[a]! + (this.#table[b]! - this.#table[a]!) * blend;
        l += this.#left[start + k]! * c;
        r += this.#right[start + k]! * c;
      }
      left[i] = l;
      right[i] = r;
    }
  }

  #pull(keepFrom: number) {
    if (this.#filled + PULL > this.#left.length) {
      const drop = Math.max(0, keepFrom - this.#first);
      this.#left.copyWithin(0, drop, this.#filled);
      this.#right.copyWithin(0, drop, this.#filled);
      this.#first += drop;
      this.#filled -= drop;
    }
    const at = this.#filled;
    this.#render(this.#left.subarray(at, at + PULL), this.#right.subarray(at, at + PULL), this.#first + at);
    this.#filled += PULL;
  }
}
