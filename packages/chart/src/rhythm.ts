import { fullBeats } from "@fern/theory";
import type { Beat, ChartEdits, Evidence, MeterRegion } from "./contract.ts";

export type Meter = Pick<MeterRegion, "beatsPerBar" | "beatUnit">;

/** One beat as it is counted: an eighth in 7/8, a quarter in 4/4. */
export interface CountedBeat extends Beat {
  downbeat: boolean;
}

export interface RhythmBar extends Meter {
  start: number;
  end: number;
  beats: CountedBeat[];
  /** True when a person set this meter. */
  edited: boolean;
}

export interface Rhythm {
  /** The pulse before any meter is applied: tracked, or tapped. */
  pulse: Beat[];
  bars: RhythmBar[];
  /** Quarter notes per minute. */
  tempoBpm: number;
  /** What the engine is told to use as beats, or null while the evidence can be used as it is. */
  engineBeats: Beat[] | null;
}

export const EPS = 1e-3;

export function median(values: readonly number[]): number {
  const sorted = [...values].sort((a, b) => a - b);
  return sorted[sorted.length >> 1] ?? 0;
}

const gapsOf = (times: readonly number[]) => times.slice(1).map((t, i) => t - times[i]!);

/** How far a quarter note lies from 120 per minute, the pace people and trackers prefer. */
const offPace = (quarter: number) => Math.abs(Math.log(quarter / 0.5));

/** Index of the last point at or before a time, or -1. */
export function lastAtOrBefore(points: readonly number[], time: number): number {
  let low = -1;
  let high = points.length;
  while (high - low > 1) {
    const mid = (low + high) >> 1;
    if (points[mid]! <= time + EPS) low = mid;
    else high = mid;
  }
  return low;
}

/**
 * How many counted beats one pulse holds. A tracker follows a comfortable
 * pulse whatever the notation says: usually quarters in 7/8 and dotted quarters
 * in 6/8. Of the readings the meter allows, the one whose quarter note lies
 * closest to 120 per minute wins.
 */
function beatsPerPulse(pulse: number, { beatsPerBar, beatUnit }: Meter): number {
  const options =
    beatUnit === 4 ? [1]
    : beatUnit === 2 ? [1, 0.5]
    : beatUnit === 16 ? [1, 2, 4]
    : beatsPerBar > 3 && beatsPerBar % 3 === 0 ? [1, 3]
    : [1, 2];
  const distance = (n: number) => offPace(((pulse / n) * beatUnit) / 4);
  return options.reduce((best, n) => (distance(n) < distance(best) ? n : best));
}

/**
 * How long the pulse is around one gap. A gap that is no whole number of usual
 * pulses may be a change of tempo, so it is measured by the pulse before or
 * after it when that divides it more evenly. For a gap that is cut short only
 * its neighbours can tell. Neighbours that differ among themselves are a
 * stumble of the tracker and say nothing.
 */
function pulseAt(gaps: readonly number[], i: number, usual: number, isCut: boolean): number {
  const gap = gaps[i]!;
  const sides = [gaps.slice(Math.max(0, i - 4), i), gaps.slice(i + 1, i + 5)].flatMap((side) => {
    const pulse = median(side);
    const steady = side.filter((g) => Math.abs(g / pulse - 1) < 0.15).length;
    return side.length > 1 && steady >= 0.75 * side.length ? [pulse] : [];
  });
  if (isCut) return sides[0] ?? usual;
  const uneven = (pulse: number) => Math.abs(gap / pulse - Math.max(1, Math.round(gap / pulse)));
  // About half a beat is the tracker counting double for a moment.
  if (gap < 0.55 * usual || uneven(usual) < 0.2) return usual;
  return sides.reduce((best, pulse) => (uneven(pulse) < uneven(best) ? pulse : best), usual);
}

/** Counts a marked region evenly from its start, following the pulse where that speeds up or slows down. */
function countRegion(pulse: readonly number[], start: number, end: number, meter: Meter): CountedBeat[] {
  const points = [start, ...pulse.filter((t) => t > start + EPS && t < end - EPS), end];
  const gaps = gapsOf(points);
  // Counted like the rest of the song, unless the tempo is clearly another from here on. Where the stretch
  // ends must not matter, or marking what comes after it would change the bars in it.
  // A scrap of sound with a single beat has no pulse but its own length.
  const usual = median(gapsOf(pulse)) || median(gaps);
  const own = median(gapsOf(pulse.filter((t) => t > start - EPS).slice(0, 17)));
  const typical = own === 0 || Math.abs(own / usual - 1) < 0.15 ? usual : own;
  const perPulse = beatsPerPulse(typical, meter);
  const step = Math.min(1, perPulse);
  // Where each pulse falls, counted in beats. Only an end between two pulses may cut a beat short.
  const isOff = (time: number) => time - (pulse[lastAtOrBefore(pulse, time)] ?? -Infinity) > EPS;
  const at = [0];
  gaps.forEach((gap, i) => {
    const isCut = (i === 0 && isOff(start)) || (i === gaps.length - 1 && isOff(end));
    const pulses = gap / pulseAt(gaps, i, typical, isCut);
    // A slower pulse is still one pulse, however many beats it holds.
    const isEven = !isCut && pulses > 0.75 && Math.abs(pulses - Math.round(pulses)) < 0.25;
    const n = (isEven ? Math.round(pulses) : pulses) * perPulse;
    const whole = Math.max(step, Math.round(n / step) * step);
    at.push(at[i]! + (isCut && Math.abs(n - whole) > 0.3 * step ? Math.max(0.25, Math.round(n * 4) / 4) : whole));
  });
  const beats: CountedBeat[] = [];
  let i = 0;
  // Even a scrap at the end of the song is a bar with a first beat.
  for (let n = 0; n === 0 || n < at.at(-1)! - 0.3; n++) {
    while (at[i + 1]! <= n) i++;
    const time = points[i]! + ((n - at[i]!) / (at[i + 1]! - at[i]!)) * gaps[i]!;
    beats.push({ time, beatInBar: (n % meter.beatsPerBar) + 1, downbeat: n % meter.beatsPerBar === 0 });
  }
  return beats;
}

/** Puts a downbeat back on the pulse, or halfway, after the pulse changed under it. */
function settle(pulse: readonly number[], time: number): number {
  const i = lastAtOrBefore(pulse, time);
  if (i < 0) return pulse[0]!;
  // Past the last beat a bar may still start half a beat on, where the next beat would have been halved.
  const next = pulse[i + 1] ?? pulse[i]! + (pulse[i]! - (pulse[i - 1] ?? pulse[i]! - 1));
  const share = (time - pulse[i]!) / (next - pulse[i]!);
  if (share < 0.15) return pulse[i]!;
  if (share > 0.85) return pulse[i + 1] ?? time;
  return Math.abs(share - 0.5) < 0.1 ? (pulse[i]! + next) / 2 : time;
}

/** Tapped beats carry no bar lines, so they are counted from where most detected downbeats fall. */
function countTapped(evidence: Evidence, times: readonly number[]): Beat[] {
  const beatsPerBar = Math.max(1, Math.round(evidence.rhythm.beatsPerBar) || 4);
  const sorted = times.filter((t) => Number.isFinite(t)).sort((a, b) => a - b);
  const beats = fullBeats({ ...evidence, rhythm: { ...evidence.rhythm, beats: sorted.map((time) => ({ time, beatInBar: 1 })) } });
  const grid = beats.map((b) => b.time);
  const votes = new Array<number>(beatsPerBar).fill(0);
  for (const b of evidence.rhythm.beats) {
    if (b.beatInBar !== 1) continue;
    const i = lastAtOrBefore(grid, b.time);
    const nearest = i >= 0 && b.time - grid[i]! <= (grid[i + 1] ?? Infinity) - b.time ? i : i + 1;
    votes[nearest % beatsPerBar]!++;
  }
  const phase = votes.indexOf(Math.max(...votes));
  return beats.map((b, i) => ({ time: b.time, beatInBar: ((i - phase + beatsPerBar * grid.length) % beatsPerBar) + 1 }));
}

/**
 * The engine weighs what it hears per beat, so its beats must keep their length
 * when a person counts the same music in eighths or at half the tempo. It gets
 * the pulse with the corrected bar lines on it, not the beats as counted.
 */
function beatsForEngine(evidence: Evidence, edits: Pick<ChartEdits, "meters" | "beats">, counted: readonly Beat[], bars: readonly RhythmBar[]): Beat[] | null {
  if (!edits.meters.length && !edits.beats) return null;
  let pulse = counted.map((b) => b.time);
  if (edits.beats) {
    const tracked = fullBeats(evidence).map((b) => b.time);
    const [now, before] = [median(gapsOf(pulse)), median(gapsOf(tracked))];
    const isOctave = Math.abs(Math.abs(Math.log2(now / before)) - 1) < 0.15;
    if (isOctave && offPace(before) < offPace(now)) {
      if (!edits.meters.length) return null;
      pulse = tracked;
    }
  }
  const lines = bars.map((bar) => bar.start);
  const close = 0.2 * median(gapsOf(pulse));
  const between = pulse.filter((t) => !lines.some((line) => Math.abs(line - t) < close));
  let beatInBar = 0;
  return [...lines, ...between]
    .sort((a, b) => a - b)
    .map((time) => ({ time, beatInBar: (beatInBar = lines.includes(time) ? 1 : beatInBar + 1) }));
}

export function buildRhythm(evidence: Evidence, edits: Pick<ChartEdits, "meters" | "beats">): Rhythm {
  const duration = evidence.source.durationSec;
  const pulse = edits.beats && edits.beats.length > 1 ? countTapped(evidence, edits.beats) : fullBeats(evidence);
  const times = pulse.map((b) => b.time);

  const marked: MeterRegion[] = [];
  for (const m of [...edits.meters].sort((a, b) => a.start - b.start)) {
    const start = settle(times, m.start);
    if (duration - start < 0.1) continue;
    if (marked.length && start - marked.at(-1)!.start < 0.1) marked.pop();
    marked.push({ ...m, start });
  }
  const firstMark = marked[0]?.start ?? duration;

  const bars: RhythmBar[] = [];
  const add = (beats: readonly CountedBeat[], meter: Meter | null) => {
    beats.forEach((beat, i) => {
      if (i === 0 || beat.downbeat) {
        bars.push({ start: beat.time, end: duration, beats: [], beatsPerBar: meter?.beatsPerBar ?? 0, beatUnit: meter?.beatUnit ?? 4, edited: meter !== null });
      }
      bars.at(-1)!.beats.push(beat);
    });
  };
  add(pulse.filter((b) => b.time < firstMark - EPS).map((b) => ({ ...b, downbeat: b.beatInBar === 1 })), null);
  marked.forEach((m, i) => add(countRegion(times, m.start, marked[i + 1]?.start ?? duration, m), m));
  bars.forEach((bar, i) => (bar.end = bars[i + 1]?.start ?? duration));

  // One odd bar among even ones is a slip of the tracker or a short bar, not a new meter.
  let usual = Math.max(1, Math.round(evidence.rhythm.beatsPerBar) || 4);
  bars.forEach((bar, i) => {
    if (bar.edited) return;
    const n = bar.beats.length;
    const same = (other: RhythmBar | undefined) => other && !other.edited && other.beats.length === n;
    if (n > 1 && (same(bars[i - 1]) || same(bars[i + 1]))) usual = n;
    bar.beatsPerBar = usual;
  });

  const engineBeats = beatsForEngine(evidence, edits, pulse, bars);
  const edited = marked.length > 0 || edits.beats !== null;
  // Whole bars, because trackers place single beats a frame early or late.
  const quarters = bars.slice(0, -1).map((bar) => ((bar.end - bar.start) / bar.beats.length) * (bar.beatUnit / 4));
  const tempoBpm = edited && quarters.length ? Math.round(600 / median(quarters)) / 10 : evidence.rhythm.tempoBpm;
  return { pulse, bars, tempoBpm, engineBeats };
}

/** True when the song starts with part of a bar, which is then not counted. */
export function hasPickup([first, second]: readonly RhythmBar[]): boolean {
  return first !== undefined && second !== undefined && !first.edited && first.beats.length < first.beatsPerBar;
}

/** The evidence with the corrected rhythm in place, ready for the engine. */
export function withRhythm(evidence: Evidence, { engineBeats: beats, tempoBpm }: Rhythm): Evidence {
  if (!beats) return evidence;
  const ends = beats.filter((_, i) => beats[i + 1]?.beatInBar === 1);
  return { ...evidence, rhythm: { beats, beatsPerBar: median(ends.map((b) => b.beatInBar)) || beats.length, tempoBpm } };
}

/**
 * Every place a chord may start: the ends of the song, the beats and the middle
 * of each beat. The engine uses the middles too, where the harmony moves off the beat.
 */
export class Lattice {
  readonly beats: readonly number[];

  constructor(rhythm: Rhythm, duration: number) {
    const inner = rhythm.bars.flatMap((bar) => bar.beats.map((b) => b.time)).filter((t) => t > EPS && t < duration - EPS);
    this.beats = [0, ...inner, duration];
  }

  /** The beat closest to a time. */
  beat(time: number): number {
    const i = Math.max(0, lastAtOrBefore(this.beats, time));
    const next = this.beats[i + 1] ?? this.beats[i]!;
    return time - this.beats[i]! <= next - time ? this.beats[i]! : next;
  }

  /** The closest beat, or the middle of a beat for a time that sits near one. */
  snap(time: number): number {
    const i = Math.min(this.beats.length - 2, Math.max(0, lastAtOrBefore(this.beats, time)));
    const [a, b] = [this.beats[i]!, this.beats[i + 1]!];
    const share = (time - a) / (b - a);
    return share <= 0.3 ? a : share >= 0.7 ? b : (a + b) / 2;
  }

  /** The place next to a time when it is as good as there, or else the time itself. */
  align(time: number): number {
    const i = Math.min(this.beats.length - 2, Math.max(0, lastAtOrBefore(this.beats, time)));
    const place = this.snap(time);
    return Math.abs(place - time) < 0.1 * (this.beats[i + 1]! - this.beats[i]!) ? place : time;
  }

  /** Beats strictly between two times, or the middles of beats when no beat lies there. */
  between(start: number, end: number): number[] {
    const inside = (t: number) => t > start + EPS && t < end - EPS;
    const beats = this.beats.filter(inside);
    if (beats.length) return beats;
    return this.beats.slice(1).map((b, i) => (this.beats[i]! + b) / 2).filter(inside);
  }

  /** The next half beat after a time on the lattice, or the one before it. */
  step(time: number, direction: 1 | -1): number {
    const i = Math.max(0, lastAtOrBefore(this.beats, time));
    const onBeat = Math.abs(this.beats[i]! - time) <= EPS;
    if (direction === 1) {
      const next = this.beats[i + 1];
      return next === undefined ? time : onBeat ? (this.beats[i]! + next) / 2 : next;
    }
    if (!onBeat) return this.beats[i]!;
    return i === 0 ? time : (this.beats[i - 1]! + this.beats[i]!) / 2;
  }

  /** Length of a stretch in beats. */
  length(start: number, end: number): number {
    return this.position(end) - this.position(start);
  }

  private position(time: number): number {
    const i = Math.min(this.beats.length - 2, Math.max(0, lastAtOrBefore(this.beats, time)));
    return i + (time - this.beats[i]!) / (this.beats[i + 1]! - this.beats[i]!);
  }
}
