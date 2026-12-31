import { type Chart, type ChartEvent, type ChartReading, type EditResult, chooseAlternate, merge, moveBoundary, retype, revert, split } from "@fern/chart";
import type { ChartEdits } from "../../../../contracts/project.ts";
import { type ChartIndex, placeText } from "../../lib/chart-index.ts";
import { isSame, type Selection, type Stretch, pick } from "../../lib/selection.ts";
import { showsShape } from "../../lib/shown.ts";

interface Tools {
  edits: ChartEdits;
  chart: Chart;
  index: ChartIndex;
  event: ChartEvent | null;
  /** Seconds. */
  playhead: () => number;
  apply: (result: EditResult, said?: string) => string | null;
  choose: (selection: Selection) => void;
}

/** Just inside the end of a chord: still in it after its start has moved. */
const INSIDE = 0.01;

/** What can be done to the chosen chord. Each returns why it was refused, or null. */
export function chordEdits({ edits, chart, index, event, playhead, apply, choose }: Tools) {
  const change = (make: (event: ChartEvent) => EditResult, said: string, time?: (event: ChartEvent) => number): string | null => {
    if (!event) return "Choose a chord first.";
    const refused = apply(make(event), said);
    if (refused === null) choose({ ...pick(event), time: time?.(event) ?? event.start });
    return refused;
  };
  const where = event ? placeText(event.position) : "";

  const splitTime = (e: ChartEvent) => {
    const now = playhead();
    return now > e.start + 0.05 && now < e.end - 0.05 ? now : (e.start + e.end) / 2;
  };
  const moveEdge = (edge: "start" | "end", time: number) =>
    change((e) => moveBoundary(edits, chart, e, edge, time), `Moved the ${edge} of the chord`, (e) => (edge === "start" ? e.end - INSIDE : e.start));
  const neighbour = (by: -1 | 1) => (event ? index.events(event.lane)[index.eventIndex(event.lane, event.start) + by] : undefined);

  /**
   * The text is read as the chart shows it, so as a shape where shapes are shown.
   * It names the music between `at.start` and `at.end`, whatever chords are there by now.
   */
  const typed = (e: ChartEvent, at: Stretch, text: string): EditResult => {
    // Another stretch than the chord's own has no chord yet that the name could be the same as.
    const target: ChartEvent = isSame(at, e) ? e : { ...e, start: at.start, end: at.end, kind: "note", chord: null, note: -1 };
    return retype(edits, chart, target, text, { as: showsShape(e) ? "shape" : "sounding" });
  };

  return {
    retypeChord: (text: string, at: Stretch) => change((e) => typed(e, at, text), `${placeText(index.position(at.start))} is now ${text.trim()}`, () => at.start),
    /** The same without the change, for while a person types: what is wrong with it, what would do instead, or how it will be written. */
    checkChord: (text: string, at: Stretch): { problem?: string; suggestion?: string; note?: string } => {
      const result = event && typed(event, at, text);
      if (!result) return {};
      return result.ok ? { note: result.note } : { problem: result.message, suggestion: result.suggestion };
    },
    chooseReading: (reading: ChartReading) => change((e) => chooseAlternate(edits, chart, e, reading), `${where} is now ${(event && showsShape(event) && reading.shape ? reading.shape : reading.label).spoken}`),
    splitChord: () => change((e) => split(edits, chart, e, splitTime(e)), "Split in two. The second half is chosen", (e) => e.end - INSIDE),
    mergeChord: (by: -1 | 1) => {
      const other = neighbour(by);
      if (!other) return by < 0 ? "There is no chord before this one." : "There is no chord after this one.";
      return change((e) => merge(edits, chart, e, other), `Merged with the ${by < 0 ? "chord before" : "next chord"}`);
    },
    moveEdge,
    /** One beat earlier or later. */
    nudgeEdge: (edge: "start" | "end", by: -1 | 1) => (event ? moveEdge(edge, index.beatFrom(event[edge], by)) : "Choose a chord first."),
    revertChord: () => change((e) => revert(edits, e), "Back to what Fern Chord heard"),
    neighbour,
  };
}
