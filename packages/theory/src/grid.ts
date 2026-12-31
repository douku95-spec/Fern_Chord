import type { Beat, Evidence } from "./contract.ts";
import type { SegmentParams } from "./params.ts";

/** Slots between neighbouring grid points. A slot is one beat, or half of one where the harmony moves off the beat. */
export interface Grid {
  /** slots + 1 times, from 0 to the end of the audio. */
  times: Float64Array;
  /** Cost of changing chord at the start of each slot. */
  changeCost: Float64Array;
  /** Length of each slot in beats. */
  beats: Float64Array;
  /** True where a slot starts a bar. Never true when the bar lines cannot be trusted. */
  downbeat: boolean[];
  slots: number;
}

function median(values: number[]): number {
  const sorted = [...values].sort((a, b) => a - b);
  return sorted[sorted.length >> 1]!;
}

function changeCost(beatInBar: number, barLength: number, p: SegmentParams): number {
  if (beatInBar === 1) return p.change.downbeat;
  if (barLength % 2 === 0 && beatInBar === barLength / 2 + 1) return p.change.middle;
  // Odd bars split unevenly: 7 as 4+3 or 3+4, 5 as 3+2 or 2+3.
  if (barLength >= 5 && barLength % 2 === 1 && Math.abs(beatInBar - 1 - barLength / 2) < 1) return p.change.middle;
  return p.change.other;
}

/** Bar lines are trusted when most bars are as long as a neighbour, so a change of meter does no harm. */
function hasSteadyBars(beats: readonly Beat[]): boolean {
  const starts = beats.flatMap((b, i) => (b.beatInBar === 1 ? [i] : []));
  const lengths = starts.slice(1).map((start, i) => start - starts[i]!);
  if (lengths.length === 0) return false;
  const steady = lengths.filter((n, i) => n > 1 && (lengths.length === 1 || n === lengths[i - 1] || n === lengths[i + 1]));
  return steady.length >= 0.6 * lengths.length;
}

/** The beats with the pulse carried to both ends of the audio, or an even half-second pulse when there are none. */
export function fullBeats(evidence: Evidence): Beat[] {
  const duration = evidence.source.durationSec;
  let beats = evidence.rhythm.beats
    .filter((b) => b.time >= 0 && b.time < duration)
    .sort((a, b) => a.time - b.time);
  beats = beats.filter((b, i) => i === 0 || b.time - beats[i - 1]!.time > 0.05);
  const barLength = Math.max(1, Math.round(evidence.rhythm.beatsPerBar) || 4);
  if (beats.length < 2) {
    // No usable beat: fall back to an even half-second grid so a chart still comes out.
    beats = Array.from({ length: Math.max(1, Math.ceil(duration / 0.5)) }, (_, i) => ({
      time: i * 0.5,
      beatInBar: (i % barLength) + 1,
    }));
  }
  const period = beatPeriod(beats);
  const before: typeof beats = [];
  let first = beats[0]!;
  while (first.time - period > 0.25 * period) {
    first = { time: first.time - period, beatInBar: first.beatInBar > 1 ? first.beatInBar - 1 : barLength };
    before.unshift(first);
  }
  const after: typeof beats = [];
  let last = beats.at(-1)!;
  while (duration - last.time > 1.25 * period) {
    last = { time: last.time + period, beatInBar: (last.beatInBar % barLength) + 1 };
    after.push(last);
  }
  return [...before, ...beats, ...after];
}

function beatPeriod(beats: readonly Beat[]): number {
  return median(beats.slice(1).map((b, i) => b.time - beats[i]!.time)) || 0.5;
}

export function buildGrid(evidence: Evidence, p: SegmentParams): Grid {
  const duration = evidence.source.durationSec;
  const beats = fullBeats(evidence);
  const period = beatPeriod(beats);
  const steady = hasSteadyBars(beats);

  const times: number[] = [];
  const costs: number[] = [];
  const lengths: number[] = [];
  const downbeat: boolean[] = [];
  const bars = beats.flatMap((beat, i) => (beat.beatInBar === 1 ? [i] : []));
  let bar = Math.max(1, Math.round(evidence.rhythm.beatsPerBar) || 4);
  let past = 0;
  beats.forEach((beat, i) => {
    if (beat.beatInBar === 1) {
      past++;
      if (past < bars.length) bar = bars[past]! - i;
    }
    const end = beats[i + 1]?.time ?? duration;
    times.push(beat.time);
    costs.push(steady ? changeCost(beat.beatInBar, bar, p) : p.change.unknown);
    lengths.push((end - beat.time) / period > 0.6 ? 1 : (end - beat.time) / period);
    downbeat.push(steady && beat.beatInBar === 1);
  });
  if (times[0]! > 0.1 * period) {
    // The run-in before the first beat is a short slot of its own.
    lengths.unshift(times[0]! / period);
    times.unshift(0);
    costs.unshift(0);
    downbeat.unshift(false);
  } else times[0] = 0;
  times.push(duration);
  return {
    times: Float64Array.from(times),
    changeCost: Float64Array.from(costs),
    beats: Float64Array.from(lengths),
    downbeat,
    slots: costs.length,
  };
}

/** The same grid with every slot cut in two. */
export function halve(grid: Grid, offBeatCost: number): Grid {
  const { slots, times } = grid;
  const at = (i: number) => i >> 1;
  return {
    slots: slots * 2,
    times: Float64Array.from({ length: slots * 2 + 1 }, (_, i) =>
      i % 2 === 0 ? times[at(i)]! : (times[at(i)]! + times[at(i) + 1]!) / 2,
    ),
    changeCost: Float64Array.from({ length: slots * 2 }, (_, i) => (i % 2 === 0 ? grid.changeCost[at(i)]! : offBeatCost)),
    beats: Float64Array.from({ length: slots * 2 }, (_, i) => grid.beats[at(i)]! / 2),
    downbeat: Array.from({ length: slots * 2 }, (_, i) => i % 2 === 0 && grid.downbeat[at(i)]!),
  };
}

/** Rejoins the halves of every beat whose middle is not marked. */
export function keepOffBeats(halved: Grid, marked: (point: number) => boolean): Grid {
  const kept: number[] = [];
  for (let i = 0; i < halved.slots; i++) if (i % 2 === 0 || marked(i)) kept.push(i);
  return {
    slots: kept.length,
    times: Float64Array.from([...kept.map((i) => halved.times[i]!), halved.times[halved.slots]!]),
    changeCost: Float64Array.from(kept, (i) => halved.changeCost[i]!),
    beats: Float64Array.from(kept, (i, k) => {
      let sum = 0;
      for (let s = i; s < (kept[k + 1] ?? halved.slots); s++) sum += halved.beats[s]!;
      return sum;
    }),
    downbeat: kept.map((i) => halved.downbeat[i]!),
  };
}

/** Index of the grid point closest to a time. */
export function nearestPoint(grid: Grid, time: number): number {
  let low = 0;
  let high = grid.slots;
  while (high - low > 1) {
    const mid = (low + high) >> 1;
    if (grid.times[mid]! <= time) low = mid;
    else high = mid;
  }
  return time - grid.times[low]! <= grid.times[high]! - time ? low : high;
}

/** Running totals over slots, `width` values each, so any stretch can be summed with one subtraction. */
export function runningTotals(values: Float64Array, width: number, slots: number, scale?: Float64Array): Float64Array {
  const totals = new Float64Array((slots + 1) * width);
  for (let s = 0; s < slots; s++) {
    const k = scale ? scale[s]! : 1;
    for (let i = 0; i < width; i++) totals[(s + 1) * width + i] = totals[s * width + i]! + values[s * width + i]! * k;
  }
  return totals;
}
