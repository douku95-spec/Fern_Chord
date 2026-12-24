import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";
import type { StemName } from "../../../../../contracts/evidence.ts";
import { buildWorklet, WORKLET_FILE } from "../build-worklet.ts";
import { cents, clickLevel, level, pitch } from "../check/measure.ts";
import { STEMS } from "../check/signals.ts";
import { planMix, type TrackSetting } from "../mix-plan.ts";
import { TRACKS } from "../protocol.ts";
import { Resampler } from "../resampler.ts";
import { wantedChunks } from "../window.ts";

const settings = (change: Partial<Record<StemName, Partial<TrackSetting>>> = {}) =>
  Object.fromEntries(STEMS.map((t) => [t, { gain: 1, muted: false, solo: false, ...change[t] }])) as Record<StemName, TrackSetting>;
/** What each stem ends up at, given that the mix is the sum of the stems. */
const heard = (weights: number[]) => Object.fromEntries(STEMS.map((t, i) => [t, Number((weights[0]! + weights[i + 1]!).toFixed(6))]));
const used = (weights: number[]) => TRACKS.filter((_, i) => weights[i] !== 0);

test("the served worklet is the one built from the source", () => {
  assert.ok(readFileSync(WORKLET_FILE, "utf8") === buildWorklet(), "Run: node apps/web/lib/audio/build-worklet.ts");
});

test("untouched levels play the mix itself", () => {
  assert.deepEqual(used(planMix(TRACKS, settings(), [], 1, 6).weights), ["mix"]);
  assert.deepEqual(used(planMix(["mix"], settings({ vocals: { solo: true } }), [], 0.5, 6).weights), ["mix"]);
});

test("solo, mute and volume reach the stems", () => {
  assert.deepEqual(used(planMix(TRACKS, settings({ vocals: { muted: true } }), [], 1, 6).weights), STEMS.slice(1));
  assert.deepEqual(used(planMix(TRACKS, settings({ bass: { solo: true, muted: true }, piano: { solo: true } }), [], 1, 6).weights), ["bass", "piano"]);
  const { weights } = planMix(TRACKS, settings({ bass: { gain: 0.5 } }), [], 0.5, 6);
  assert.deepEqual(heard(weights), { vocals: 0.5, drums: 0.5, bass: 0.25, guitar: 0.5, piano: 0.5, other: 0.5 });
  const touched = planMix(TRACKS, settings({ bass: { gain: 0.99 } }), [], 1, 6).weights;
  assert.ok(touched[0] === 0.99, "a small change stays close to the mix");
});

test("with three stems at most, a phone still plays every solo and mute exactly", () => {
  for (let mask = 0; mask < 64; mask++) {
    const muted = settings(Object.fromEntries(STEMS.map((t, i) => [t, { muted: Boolean(mask & (1 << i)) }])));
    const plan = planMix(TRACKS, muted, [], 1, 3);
    assert.ok(used(plan.weights).filter((t) => t !== "mix").length <= 3);
    assert.deepEqual(plan.approximated, []);
    assert.deepEqual(heard(plan.weights), Object.fromEntries(STEMS.map((t, i) => [t, mask & (1 << i) ? 0 : 1])));
  }
  const many = planMix(TRACKS, settings({ vocals: { gain: 0.2 }, drums: { gain: 0.3 }, bass: { gain: 0.9 }, guitar: { gain: 0.4 }, piano: { gain: 1.8 } }), [], 1, 3);
  assert.deepEqual(used(many.weights), ["mix", "vocals", "drums", "piano"]);
  assert.deepEqual(many.approximated, ["bass", "guitar"], "the smallest differences give way, and are named");
});

test("hidden stems follow Other, or the visible stems when Other is hidden", () => {
  const level = (hidden: StemName[], change: Parameters<typeof settings>[0]) => heard(planMix(TRACKS, settings(change), hidden, 1, 6).weights);
  assert.equal(level(["piano"], { other: { muted: true } }).piano, 0);
  assert.equal(level(["piano"], { other: { solo: true } }).piano, 1);
  assert.equal(level(["piano"], { guitar: { solo: true } }).piano, 0);
  assert.equal(level(["other"], { vocals: { muted: true } }).other, 1);
  assert.equal(level(["other"], { guitar: { solo: true } }).other, 0);
  assert.equal(level(["other"], Object.fromEntries(STEMS.map((t) => [t, { muted: t !== "other" }]))).other, 0, "all visible stems muted is silence");
});

test("the chunks kept follow the playhead and the loop, and stay few", () => {
  const S = 44100;
  const list = (at: number, loop: { start: number; end: number } | null, total = 1200) => wantedChunks(at * S, 12 * S, 3 * S, loop && { start: loop.start * S, end: loop.end * S }, total * S, 5 * S).map((w) => w.index);
  assert.deepEqual(list(0, null), [0, 1, 2]);
  assert.deepEqual(list(101, null), [20, 21, 22, 19]);
  assert.deepEqual(list(1197, null), [239, 238]);
  assert.deepEqual(list(1200, null), [239]);
  assert.deepEqual(list(107, { start: 100, end: 110 }), [21, 20, 19], "a loop needs its own chunks and the lead-in to its start");
  assert.deepEqual(list(12, { start: 11.2, end: 11.9 }), [2, 3, 4, 1], "past the loop it no longer counts");
  assert.ok(list(100, { start: 11, end: 1100 }).includes(2), "the start of a long loop is ready before it closes");
});

test("at another device rate the output is one clean stream", () => {
  for (const rate of [48000, 96000, 16000]) {
    const step = (hz: number, f: number) => Math.sin((2 * Math.PI * hz * f) / 44100);
    const resampler = new Resampler(rate, (left, right, frame) => {
      for (let i = 0; i < left.length; i++) {
        left[i] = 0.5 * step(1000, frame + i);
        right[i] = 0.5 * step(5000, frame + i);
      }
    });
    const left = new Float32Array(rate * 2);
    const right = new Float32Array(rate * 2);
    for (let f = 0; f + 128 <= left.length; f += 128) resampler.process(left.subarray(f, f + 128), right.subarray(f, f + 128), f);
    assert.ok(Math.abs(cents(pitch(left, 0, 1000, rate), 1000)) < 0.01);
    assert.ok(Math.abs(level(right, 1000, 4096, 5000, rate) - 0.5) < 0.005);
    let worst = 0;
    for (let i = 0; i < left.length - 128; i++) worst = Math.max(worst, Math.abs(left[i]! - 0.5 * Math.sin((2 * Math.PI * 1000 * i) / rate)));
    assert.ok(worst < 0.0001, `off by ${worst} at ${rate}`);
    if (rate >= 48000) assert.ok(clickLevel(left, 0, left.length - 128) < -80);
  }
});
