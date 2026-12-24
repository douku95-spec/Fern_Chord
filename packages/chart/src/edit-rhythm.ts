import type { ChartEdits, Evidence, MeterRegion } from "./contract.ts";
import { done, refuse, type EditResult } from "./edit-chords.ts";
import { buildRhythm, EPS, lastAtOrBefore, median, type Meter } from "./rhythm.ts";
import { barAt, type Chart } from "./view.ts";

const byStart = (a: { start: number }, b: { start: number }) => a.start - b.start;

function meterOf(chart: Chart, time: number): Meter {
  const { beatsPerBar, beatUnit } = barAt(chart, time);
  return { beatsPerBar, beatUnit };
}

function nearestBeat(chart: Chart, time: number): number {
  const beats = chart.bars.flatMap((bar) => bar.beats);
  return beats.reduce((best, t) => (Math.abs(t - time) < Math.abs(best - time) ? t : best));
}

/**
 * Makes the beat closest to a time the first of a bar, and counts evenly from
 * there to the next marked meter or the end. `earlier` says what happens to the
 * bars before it: "keep" leaves them, so the bar before may come out short;
 * "recount" moves them too, for a song whose bar lines are all off by a beat.
 */
export function setDownbeat(edits: ChartEdits, chart: Chart, time: number, options: { earlier?: "keep" | "recount" } = {}): EditResult {
  if (chart.bars.length === 0) return refuse("There are no beats yet. Tap the tempo first.");
  const target = nearestBeat(chart, time);
  if (chart.bars.some((bar) => Math.abs(bar.start - target) <= EPS && bar.firstBeat === 1)) return done(edits);
  const meter = meterOf(chart, target);
  let start = target;
  let meters = edits.meters;
  if (options.earlier === "recount") {
    const from = chart.meters.findLast((m) => m.edited && m.start <= target + EPS)?.start ?? 0;
    const beats = chart.bars.flatMap((bar) => bar.beats).filter((t) => t >= from - EPS && t <= target + EPS);
    start = beats[(beats.length - 1) % meter.beatsPerBar]!;
    meters = meters.filter((m) => m.start < from - 0.1 || m.start > target + EPS);
  }
  return done({ ...edits, meters: [...meters, { start, ...meter }].sort(byStart) });
}

/**
 * Sets the time signature from the bar at `time` on. It lasts until the next
 * marked meter, or until the bar line closest to `until`, where the old meter returns.
 */
export function changeMeter(edits: ChartEdits, chart: Chart, time: number, meter: Meter, options: { until?: number } = {}): EditResult {
  const { beatsPerBar, beatUnit } = meter;
  if (!Number.isInteger(beatsPerBar) || beatsPerBar < 1 || beatsPerBar > 32 || ![2, 4, 8, 16].includes(beatUnit)) {
    return refuse("Use 1 to 32 beats over 2, 4, 8 or 16, such as 7/8.");
  }
  if (chart.bars.length === 0) return refuse("There are no beats yet. Tap the tempo first.");
  const start = barAt(chart, time).start;
  const region: MeterRegion = { start, beatsPerBar, beatUnit };
  const { until } = options;
  if (until === undefined || until >= chart.durationSec - EPS) {
    const next = until === undefined ? edits.meters.find((m) => m.start > start + EPS)?.start : undefined;
    const others = edits.meters.filter((m) => m.start < start - EPS || (next !== undefined && m.start >= next));
    return done({ ...edits, meters: [...others, region].sort(byStart) });
  }
  if (until <= start + EPS) return refuse("The new meter has to end after it starts.");
  const kept = edits.meters.filter((m) => m.start < start - EPS || m.start > until + EPS);
  const bars = buildRhythm(chart.song.evidence, { beats: edits.beats, meters: [...kept, region].sort(byStart) }).bars;
  const lines = bars.map((bar) => bar.start).filter((t) => t > start + EPS);
  if (lines.length === 0) return done({ ...edits, meters: [...kept, region].sort(byStart) });
  const end = lines.reduce((best, t) => (Math.abs(t - until) < Math.abs(best - until) ? t : best));
  const after: MeterRegion = { start: end, ...meterOf(chart, until) };
  const meets = kept.some((m) => Math.abs(m.start - end) < 0.1);
  return done({ ...edits, meters: [...kept, region, ...(meets ? [] : [after])].sort(byStart) });
}

/** Back to the detected beats and bar lines. */
export function resetRhythm(edits: ChartEdits): EditResult {
  return done(edits.meters.length || edits.beats ? { ...edits, meters: [], beats: null } : edits);
}

const round = (time: number) => Math.round(time * 1e4) / 1e4;

/** Beats at `first`, `first + step` and so on, counted in beats of the old pulse. */
function resample(pulse: readonly number[], first: number, step: number): number[] {
  const last = pulse.length - 1;
  const beats: number[] = [];
  for (let k = Math.ceil((-first - 1e-6) / step); first + k * step <= last + 1e-6; k++) {
    const at = Math.min(last, Math.max(0, first + k * step));
    const i = Math.min(last - 1, Math.floor(at));
    beats.push(round(pulse[i]! + (at - i) * (pulse[i + 1]! - pulse[i]!)));
  }
  return beats;
}

/** Counts twice as fast, or half as fast, through the whole song. Halving keeps the beats that carry the most downbeats. */
export function scaleTempo(edits: ChartEdits, chart: Chart, factor: 2 | 0.5): EditResult {
  const { pulse } = chart.song.rhythm;
  const times = pulse.map((b) => b.time);
  if (factor === 2) return done({ ...edits, beats: resample(times, 0, 0.5) });
  if (times.length < 4) return refuse("There are too few beats to halve the tempo.");
  const odd = pulse.reduce((sum, b, i) => sum + (b.beatInBar === 1 ? (i % 2 ? 1 : -1) : 0), 0);
  return done({ ...edits, beats: resample(times, odd > 0 ? 1 : 0, 2) });
}

/**
 * How tapped beats may relate to the tracked pulse: numerator, denominator and
 * how far off the taps may be. The odd ratios lie close to many wrong tempos,
 * so they have to fit better.
 */
const RATIOS: readonly (readonly [number, number, number])[] = [
  [1, 1, 0.04], [2, 1, 0.04], [1, 2, 0.04], [4, 1, 0.04], [1, 4, 0.04], [3, 1, 0.03], [1, 3, 0.03],
  [3, 2, 0.02], [2, 3, 0.02], [4, 3, 0.015], [3, 4, 0.015],
];

/** Least squares line through points at whole-number steps: value = first + step * k. */
function fitLine(ks: readonly number[], values: readonly number[]): { first: number; step: number } {
  const n = ks.length;
  const meanK = ks.reduce((a, b) => a + b, 0) / n;
  const meanV = values.reduce((a, b) => a + b, 0) / n;
  let top = 0;
  let bottom = 0;
  ks.forEach((k, i) => {
    top += (k - meanK) * (values[i]! - meanV);
    bottom += (k - meanK) ** 2;
  });
  const step = top / bottom;
  return { first: meanV - step * meanK, step };
}

/**
 * Sets the beats of the whole song from a few taps. `taps` are positions in the
 * song in seconds, not clock times, so tapping works at any playback speed.
 * When the taps fit the tracked pulse (twice as fast, half, three against two)
 * the new beats follow that pulse through the song. When they do not, the
 * tapped tempo is carried both ways and pulled onto the notes that were heard.
 */
export function tapTempo(edits: ChartEdits, chart: Chart, taps: readonly number[]): EditResult {
  const sorted = [...taps].filter((t) => Number.isFinite(t) && t >= 0 && t <= chart.durationSec).sort((a, b) => a - b);
  const clean = sorted.filter((t, i) => i === 0 || t - sorted[i - 1]! > 0.08);
  if (clean.length < 4) return refuse("Tap at least four beats along with the song.");
  const gap = median(clean.slice(1).map((t, i) => t - clean[i]!));
  if (gap > 3) return refuse("Those taps are too far apart. Tap on every beat.");
  // A missed tap leaves a gap of two beats.
  const ks = [0];
  clean.slice(1).forEach((t, i) => ks.push(ks[i]! + Math.max(1, Math.round((t - clean[i]!) / gap))));
  const line = fitLine(ks, clean);
  const worst = clean.map((t, i) => Math.abs(t - line.first - line.step * ks[i]!)).sort((a, b) => a - b)[Math.floor(clean.length * 0.8)]!;
  if (worst > 0.2 * line.step) return refuse("The taps were too uneven to follow. Try again, one tap on each beat.");

  const { evidence } = chart.song;
  const pulse = buildRhythm(evidence, { meters: [], beats: null }).pulse.map((b) => b.time);
  const inPulse = clean.map((t) => {
    const i = Math.min(pulse.length - 2, Math.max(0, lastAtOrBefore(pulse, t)));
    return i + (t - pulse[i]!) / (pulse[i + 1]! - pulse[i]!);
  });
  const { step } = fitLine(ks, inPulse);
  const ratio = RATIOS.find(([p, q, slack]) => Math.abs(step / (p / q) - 1) < slack);
  const spread = ratio ? inPulse.map((at, i) => at - ks[i]! * (ratio[0] / ratio[1])) : [];
  const first = median(spread);
  const follows = ratio && spread.every((x) => Math.abs(x - first) < 0.35 * (ratio[0] / ratio[1]));
  const beats = follows ? resample(pulse, settlePhase(first, ratio[1]), ratio[0] / ratio[1]) : followNotes(evidence, line);
  return done({ ...edits, beats });
}

/** Hands are a little early or late. The beats sit on the pulse, unless they were clearly tapped between it. */
function settlePhase(first: number, q: number): number {
  const on = Math.round(first * q) / q;
  return Math.abs(first - on) <= 0.3 / q ? on : Math.round(first * q * 2) / (q * 2);
}

/** Carries a tempo from the tapped stretch to both ends, nudged at each beat by the notes that start near it. */
function followNotes(evidence: Evidence, { first, step }: { first: number; step: number }): number[] {
  const onsets = evidence.notes ? Object.values(evidence.notes).flat().map((n) => n.start).sort((a, b) => a - b) : [];
  const duration = evidence.source.durationSec;
  const walk = (direction: 1 | -1): number[] => {
    const beats: number[] = [];
    let period = step;
    for (let time = first; time > -0.2 * period && time < duration; ) {
      const reach = 0.15 * period;
      let sum = 0;
      let count = 0;
      for (let i = Math.max(0, lastAtOrBefore(onsets, time - reach)); i < onsets.length && onsets[i]! <= time + reach; i++) {
        if (onsets[i]! < time - reach) continue;
        sum += onsets[i]! - time;
        count++;
      }
      const error = count ? sum / count : 0;
      period = Math.min(step * 1.1, Math.max(step * 0.9, period + direction * 0.05 * error));
      beats.push(round(Math.max(0, time + 0.4 * error)));
      time += 0.4 * error + direction * period;
    }
    return beats;
  };
  return [...walk(-1).slice(1).reverse(), ...walk(1)];
}
