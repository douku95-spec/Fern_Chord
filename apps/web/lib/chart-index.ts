import type { Chart, ChartBar, ChartEvent, ChartKey, Position } from "@fern/chart";
import type { LaneName } from "../../../contracts/evidence.ts";

const EPS = 1e-3;

/** Index of the last entry at or before a time, or -1. */
export function lastAt(starts: readonly number[], time: number): number {
  let low = 0;
  let high = starts.length;
  while (low < high) {
    const mid = (low + high) >> 1;
    if (starts[mid]! <= time + EPS) low = mid + 1;
    else high = mid;
  }
  return low - 1;
}

/** Lookups fast enough for every animation frame. The chart's own ones go through whole lists. */
export class ChartIndex {
  readonly chart: Chart;
  /** Every beat of the song, in order. */
  readonly beats: readonly number[];
  readonly #lanes: Map<LaneName, { events: ChartEvent[]; starts: number[] }>;
  readonly #bars: number[];

  constructor(chart: Chart) {
    this.chart = chart;
    this.beats = chart.bars.flatMap((bar) => bar.beats);
    this.#lanes = new Map(chart.lanes.map((lane) => [lane.name, { events: lane.events, starts: lane.events.map((e) => e.start) }]));
    this.#bars = chart.bars.map((bar) => bar.start);
  }

  has(lane: LaneName): boolean {
    return this.#lanes.has(lane);
  }

  events(lane: LaneName): readonly ChartEvent[] {
    return this.#lanes.get(lane)?.events ?? [];
  }

  /** -1 when the lane is empty or not there. */
  eventIndex(lane: LaneName, time: number): number {
    const found = this.#lanes.get(lane);
    return found?.events.length ? Math.max(0, lastAt(found.starts, time)) : -1;
  }

  event(lane: LaneName, time: number): ChartEvent | null {
    return this.events(lane)[this.eventIndex(lane, time)] ?? null;
  }

  /** The blocks that touch a stretch of time, as [first, end) indexes. */
  slice(lane: LaneName, from: number, to: number): [number, number] {
    const found = this.#lanes.get(lane);
    if (!found?.events.length) return [0, 0];
    return [Math.max(0, lastAt(found.starts, from)), lastAt(found.starts, to) + 1];
  }

  /** -1 only when the song has no bars. */
  barIndex(time: number): number {
    return this.#bars.length ? Math.max(0, lastAt(this.#bars, time)) : -1;
  }

  bar(time: number): ChartBar | null {
    return this.chart.bars[this.barIndex(time)] ?? null;
  }

  /** The bar and the beat that sounds, in whole beats. Null before the first beat. */
  position(time: number): Position | null {
    const i = lastAt(this.#bars, time);
    const bar = this.chart.bars[i];
    return bar ? { bar: bar.number, beat: bar.firstBeat + Math.max(0, lastAt(bar.beats, time)) } : null;
  }

  key(time: number): ChartKey {
    const { keys } = this.chart;
    return keys.findLast((k) => k.start <= time + EPS) ?? keys[0]!;
  }

  nearestBeat(time: number): number {
    const i = lastAt(this.beats, time);
    const [before, after] = [this.beats[i] ?? 0, this.beats[i + 1] ?? this.chart.durationSec];
    return time - before <= after - time ? before : after;
  }

  /** The beat `by` steps from the one closest to a time. The ends of the song count as beats. */
  beatFrom(time: number, by: number): number {
    const here = this.nearestBeat(time);
    if (here === this.chart.durationSec && here !== this.beats.at(-1)) return by < 0 ? (this.beats.at(by) ?? 0) : here;
    const i = lastAt(this.beats, here) + by;
    return i < 0 ? 0 : (this.beats[i] ?? this.chart.durationSec);
  }
}

const count = (n: number) => String(Math.round(n * 100) / 100);

export const placeText = (position: Position | null): string => (position ? `Bar ${position.bar}, beat ${count(position.beat)}` : "Before the first beat");

/** 3:07, or 3:07.4 with tenths. */
export function clock(seconds: number, tenths = false): string {
  const total = Math.max(0, tenths ? Math.floor(seconds * 10 + 0.001) / 10 : Math.floor(seconds + 0.001));
  const minutes = Math.floor(total / 60);
  const rest = total - minutes * 60;
  return `${minutes}:${tenths ? rest.toFixed(1).padStart(4, "0") : String(rest).padStart(2, "0")}`;
}

/** "4 beats", "1.5 beats", "1 beat". */
export const beatsText = (beats: number): string => `${count(beats)} ${beats === 1 ? "beat" : "beats"}`;
