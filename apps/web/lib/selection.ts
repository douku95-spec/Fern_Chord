import type { ChartEvent } from "@fern/chart";
import type { LaneName } from "../../../contracts/evidence.ts";
import type { ChartIndex } from "./chart-index.ts";

export interface Stretch {
  start: number;
  end: number;
}

/**
 * Kept as times, not as chord ids, so it still points at the right music after
 * an edit, a new detail level or the second pass of the analysis.
 */
export interface Selection {
  lane: LaneName;
  /** Inside the chosen chord. */
  time: number;
  /** Several chords or whole bars, or null for just the chord. */
  range: Stretch | null;
  /** Where a range began, which stays put while it grows. */
  anchor: Stretch | null;
}

/** Times of a beat can differ in the last digits. */
export const isSame = (a: Stretch, b: Stretch) => Math.abs(a.start - b.start) < 0.002 && Math.abs(a.end - b.end) < 0.002;

const stretch = ({ start, end }: Stretch): Stretch => ({ start, end });
const both = (a: Stretch, b: Stretch): Stretch => ({ start: Math.min(a.start, b.start), end: Math.max(a.end, b.end) });

/** The chord a selection means now. A lane that went away gives its place to the whole band. */
export function chosen(index: ChartIndex, selection: Selection): ChartEvent | null {
  return index.event(index.has(selection.lane) ? selection.lane : "combined", selection.time);
}

/** What L loops and what a new key or section covers. */
export const covered = (index: ChartIndex, selection: Selection): Stretch | null => {
  const event = chosen(index, selection);
  return selection.range ?? (event && stretch(event));
};

/** What a song opens with: the first chord, not the silence before it. */
export function firstChord(index: ChartIndex): Selection {
  const events = index.events("combined");
  const event = events.find((e) => e.kind === "chord") ?? events[0];
  return event ? pick(event) : { lane: "combined", time: 0, range: null, anchor: null };
}

export function pick(event: ChartEvent): Selection {
  return { lane: event.lane, time: event.start, range: null, anchor: stretch(event) };
}

/** Everything from where the selection began to this chord or bar. */
export function extend(selection: Selection, to: Stretch, event: ChartEvent): Selection {
  const anchor = selection.anchor ?? stretch(to);
  return { lane: event.lane, time: event.start, range: both(anchor, to), anchor };
}

/** Whole bars: the chord that sounds at the start is the one the panel shows. */
export function pickBar(bar: Stretch, event: ChartEvent): Selection {
  return { lane: event.lane, time: Math.max(bar.start, event.start), range: stretch(bar), anchor: stretch(bar) };
}
