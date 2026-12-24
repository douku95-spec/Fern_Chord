import type { ChordEvent, ChordReading, DerivedChart, Evidence, KeyRegion, LaneName } from "../../../contracts/evidence.ts";

/** What the workspace needs to open one song. In Phase 1 this comes from storage. */
export interface Song {
  title: string;
  source: Evidence["source"];
  rhythm: Evidence["rhythm"];
  chart: DerivedChart;
  /** Mix level over time, 0 to 1, at peaksPerSecond. */
  peaks: number[];
  peaksPerSecond: number;
}

export interface Selection {
  lane: LaneName;
  index: number;
}

export interface Position {
  bar: number;
  beat: number;
}

export const LANE_ORDER: LaneName[] = ["combined", "guitar", "piano", "bass", "other", "vocals"];

export const LANE_LABEL: Record<LaneName, string> = {
  combined: "Combined",
  guitar: "Guitar",
  piano: "Piano",
  bass: "Bass",
  other: "Other",
  vocals: "Vocals",
};

export const eventKey = (s: Selection) => `${s.lane}:${s.index}`;

/** Chords snap to beats, so a small tolerance absorbs rounding. */
export function positionAt(time: number, beats: Evidence["rhythm"]["beats"]): Position {
  let bar = 0;
  let beat = 1;
  for (const b of beats) {
    if (b.time > time + 0.02) break;
    if (b.beatInBar === 1) bar += 1;
    beat = b.beatInBar;
  }
  return { bar: Math.max(1, bar), beat };
}

export function keyAt(time: number, keys: KeyRegion[]): KeyRegion {
  return keys.findLast((k) => k.start <= time + 0.02) ?? keys[0]!;
}

export function indexAt(time: number, events: ChordEvent[]): number {
  return events.findIndex((e) => time >= e.start - 0.001 && time < e.end - 0.001);
}

/** The event nearest in time, for moving between lanes that change at different moments. */
export function nearestIndex(time: number, events: ChordEvent[]): number {
  const inside = indexAt(time, events);
  if (inside >= 0) return inside;
  let best = 0;
  events.forEach((e, i) => {
    if (Math.abs(e.start - time) < Math.abs(events[best]!.start - time)) best = i;
  });
  return best;
}

/** The main reading, or the alternate the user chose. */
export function chosenReading(event: ChordEvent, choice: number): ChordReading {
  return choice > 0 ? (event.alternates[choice - 1] ?? event.reading) : event.reading;
}

export function clock(seconds: number, tenths = false): string {
  const total = tenths ? Math.floor(seconds * 10 + 0.001) / 10 : Math.floor(seconds + 0.001);
  const m = Math.floor(total / 60);
  const s = total - m * 60;
  return `${m}:${tenths ? s.toFixed(1).padStart(4, "0") : String(s).padStart(2, "0")}`;
}
