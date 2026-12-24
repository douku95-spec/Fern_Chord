import assert from "node:assert/strict";
import { test } from "node:test";
import { cents, clickLevel, findClicks, pitch } from "../check/measure.ts";
import { chunkSamples, noise, songs, type Signal } from "../check/signals.ts";
import { wrap } from "../time-map.ts";
import { rig } from "./rig.ts";

const S = 44100;
const db = (x: number) => Number(x.toFixed(1));

test("at normal speed the samples come out unchanged, across chunk edges", async () => {
  const song: Signal = { ...songs.noise, seconds: 3, chunkFrames: 10007 };
  const r = await rig(song, 2);
  r.set({ playing: true, jump: 0 });
  r.run(2);
  const mix = [0, 1, 2, 3, 4, 5, 6, 7, 8].flatMap((i) => Array.from(chunkSamples(song, 0, i)));
  for (let i = 512; i < r.left.length; i++) assert.equal(r.left[i], Math.fround(mix[i]! / 32768), `frame ${i}`);
});

test("six weighted stems stay aligned to the sample through seeks and loops", async () => {
  const song: Signal = { ...songs.noise, seconds: 20, chunkFrames: 88200 };
  const w = { vocals: 0.5, drums: 0.9, bass: 0.7, guitar: 1.1, piano: 0.3, other: 0.8 };
  const gains = [0, ...Object.values(w)];
  const r = await rig(song, 24);
  r.weights(w);
  r.set({ playing: true, jump: 0 });
  r.run(1);
  for (const [jump, loop] of [[5.5 * S, null], [100, { start: 4 * S, end: 4 * S + 7000 }], [4.1 * S, { start: 2 * S - 3, end: 5 * S + 11 }], [1.9 * S, null], [15 * S, { start: 14 * S, end: 15 * S + 999 }]] as const) {
    r.set({ jump, loop });
    r.run(2.3);
    r.set({ loop: { start: 8 * S + 5, end: 8 * S + 30000 } });
    r.run(2);
  }
  let checked = 0;
  let worst = 0;
  r.maps.forEach((m, i) => {
    const to = r.maps[i + 1]?.frame ?? r.frame();
    for (let f = m.frame + 512; f < to; f++) {
      const s = wrap(m.u + f - m.frame, m.loop);
      if (m.loop && s >= m.loop.end - 512) continue;
      let sum = 0;
      for (let t = 1; t < 7; t++) sum += gains[t]! * noise(s, t);
      worst = Math.max(worst, Math.abs(r.left[f]! * 32768 - sum));
      checked++;
    }
  });
  assert.ok(checked > 20 * S, `only ${checked} frames compared`);
  assert.ok(worst < 0.01, `worst difference ${worst} of 31 steps`);
});

test("tempo and pitch hold from 50% to 150%", async () => {
  for (const rate of [0.5, 0.75, 1.27, 1.5]) {
    const tones = await rig(songs.tones, 5);
    tones.set({ playing: true, rate, jump: S });
    tones.run(5);
    for (const hz of [110, 440, 1760]) {
      const off = cents(pitch(tones.left, S, hz), hz);
      assert.ok(Math.abs(off) < 2, `${hz} Hz at ${rate}: ${off} cents off`);
    }
    const clicks = await rig(songs.clicks, 8);
    clicks.set({ playing: true, rate, jump: 0 });
    clicks.run(8);
    const found = findClicks(clicks.left, (f) => clicks.map.at(f)! / S);
    const a = found[1]!;
    const b = found.at(-2)!;
    const tempo = ((b.song - a.song) * S) / (b.frame - a.frame);
    assert.ok(Math.abs(tempo / rate - 1) < 0.002, `tempo ${tempo} for ${rate}`);
    for (const c of found) assert.ok(Math.abs(clicks.map.at(c.frame)! / S - c.song) < 0.005, `click at ${c.song} s maps to ${clicks.map.at(c.frame)! / S}`);
  }
});

test("loops, seeks, speed changes and pauses do not click", async () => {
  const bare = chunkSamples(songs.tones, 0, 0);
  const cut = new Float32Array(20000).map((_, i) => bare[i < 10000 ? i : i + 10057]! / 32768);
  const hard = clickLevel(cut, 0, cut.length);
  for (const rate of [1, 0.75]) {
    const r = await rig(songs.tones, 14);
    r.set({ playing: true, rate, jump: 2 * S });
    r.run(1);
    r.set({ loop: { start: 2 * S, end: Math.round(2.6 * S) + 17 } });
    r.run(3);
    r.set({ loop: { start: 9 * S, end: 9 * S + 4410 } });
    r.run(1);
    r.set({ loop: null, jump: Math.round(20.123 * S) });
    r.run(1);
    for (const speed of [0.5, 1, 1.5, 1.4, 1, 0.8, rate]) {
      r.set({ rate: speed });
      r.run(0.4);
    }
    r.set({ playing: false });
    r.run(0.5);
    r.set({ playing: true });
    r.run(0.9);
    r.clear();
    r.run(0.1);
    const level = clickLevel(r.left, 0, r.frame());
    assert.ok(level < hard - 25, `loudest click ${db(level)} dB, a hard cut gives ${db(hard)} dB`);
  }
});

test("a loop at any speed keeps its exact length", async () => {
  for (const rate of [1, 0.5, 1.5]) {
    const r = await rig(songs.clicks, 8);
    const loop = { start: 2 * S - 4410, end: Math.round(2.75 * S) - 4410 };
    r.set({ playing: true, rate, jump: loop.start, loop });
    r.run(8);
    const found = findClicks(r.left, (f) => r.map.at(f)! / S);
    assert.ok(found.length > (8 * rate) / 0.25 - 4);
    for (const c of found) {
      const off = r.map.at(c.frame)! / S - c.song;
      assert.ok(Math.abs(off) < 0.006, `${rate}: click ${c.song} is ${off * 1000} ms off`);
    }
  }
});

test("missing audio pauses the song in place and it goes on when the chunk comes", async () => {
  for (const rate of [1, 0.75]) {
    const song: Signal = { ...songs.tones, seconds: 9 };
    const r = await rig(song, 12, { loaded: false });
    r.set({ playing: true, rate, jump: 0 });
    r.run(0.5);
    assert.deepEqual(r.maps.map((m) => [m.u, m.rate, m.waiting]), [[0, 0, true]], "nothing plays without audio");
    r.chunk(0, 0);
    r.run(6);
    const stopped = r.maps.at(-1)!;
    assert.ok(stopped.waiting && stopped.u > 2.8 * S && stopped.u < 3 * S, `waits at ${stopped.u / S} s`);
    r.chunk(0, 1);
    r.run(1);
    const went = r.maps.at(-1)!;
    assert.ok(!went.waiting && went.rate === rate && Math.abs(went.u - stopped.u) <= 1);
    assert.ok(clickLevel(r.left, 0, r.frame()) < -80);
  }
});

test("a new balance waits for its stems while the old one keeps sounding", async () => {
  const song: Signal = { ...songs.band, seconds: 10 };
  const r = await rig(song, 4, { loaded: false });
  r.chunk(0, 0);
  r.set({ playing: true, jump: 0 });
  r.run(1);
  r.weights({ bass: 1 });
  r.run(1);
  const rms = (from: number) => Math.hypot(...r.left.subarray(from * S, from * S + 8820)) / Math.sqrt(8820);
  assert.ok(Math.abs(rms(1.5) - 0.3 / Math.SQRT2) < 0.01, "the mix goes on");
  r.chunk(3, 0);
  r.run(1);
  assert.ok(Math.abs(rms(2.5) - 0.12 / Math.SQRT2) < 0.01, "then the bass alone");
  assert.equal(r.maps.length, 1, "the song never stopped");
  assert.ok(clickLevel(r.left, 0, r.frame()) < -80);
});

test("the song ends once, at its end, and can start again", async () => {
  for (const rate of [1, 1.5]) {
    const r = await rig(songs.short, 9);
    r.set({ playing: true, rate, jump: Math.round(5 * S) });
    r.run(3);
    const ends = r.maps.filter((m) => m.ended);
    assert.equal(ends.length, 1);
    assert.equal(ends[0]!.u, Math.round(6.7 * S));
    assert.ok(Math.abs(ends[0]!.frame / S - 1.7 / rate) < 0.02);
    r.set({ playing: true, jump: 0 });
    r.run(1);
    assert.ok(r.maps.at(-1)!.rate === rate && r.maps.at(-1)!.u === 0);
  }
});
