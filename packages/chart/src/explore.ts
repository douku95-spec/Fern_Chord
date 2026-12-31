import type { Chord, KeyRegion, MeterRegion } from "./contract.ts";
import { EPS, lastAtOrBefore } from "./rhythm.ts";
import { barCells, laneOf, type Chart } from "./view.ts";

/**
 * A chart on its way to Explore: plain data that survives JSON. Chords and keys
 * are Deep and at the original pitch, so nothing is lost at a lower detail
 * level. Show them moved by `transpose`, as Listen did.
 */
export interface ExploreHandoff {
  schemaVersion: 1;
  title: string;
  projectId: string | null;
  tempoBpm: number;
  transpose: number;
  keys: KeyRegion[];
  /** `firstBar` and `barCount` point into `bars`. */
  sections: { id: string; label: string; start: number; end: number; firstBar: number; barCount: number }[];
  bars: { number: number; start: number; end: number; beats: number[]; beatsPerBar: number; beatUnit: MeterRegion["beatUnit"] }[];
  /** The combined lane, back to back. */
  chords: {
    /** Null for N.C. */
    chord: Chord | null;
    start: number;
    end: number;
    /** Index into `bars` of the bar the chord starts in, and how many beats after the bar line. */
    bar: number;
    offset: number;
    /** Length in counted beats. */
    beats: number;
    /** True when a person typed or chose it. */
    edited: boolean;
  }[];
}

export function toExplore(chart: Chart, from: { title: string; projectId?: string }): ExploreHandoff {
  const starts = chart.bars.map((bar) => bar.start);
  const indexAt = (time: number) => Math.max(0, lastAtOrBefore(starts, time));
  return {
    schemaVersion: 1,
    title: from.title,
    projectId: from.projectId ?? null,
    tempoBpm: chart.tempoBpm,
    transpose: chart.view.transpose,
    keys: chart.song.keys.map(({ start, end, tonic, mode, spelling }) => ({ start, end, tonic, mode, ...(spelling && { spelling }) })),
    sections: chart.sections.map(({ id, label, start, end }) => ({
      id, label, start, end,
      firstBar: indexAt(start),
      barCount: chart.bars.filter((bar) => bar.start >= start - EPS && bar.start < end - EPS).length,
    })),
    bars: chart.bars.map(({ number, start, end, beats, beatsPerBar, beatUnit }) => ({ number, start, end, beats: [...beats], beatsPerBar, beatUnit })),
    chords: (laneOf(chart, "combined")?.events ?? []).map((event) => {
      const bar = indexAt(event.start);
      const cell = chart.bars[bar] && barCells(chart, chart.bars[bar]!).find((c) => c.event === event);
      return {
        chord: event.chord && { ...event.chord },
        start: event.start,
        end: event.end,
        bar,
        offset: cell?.offset ?? 0,
        beats: event.beats,
        edited: event.edited !== null,
      };
    }),
  };
}
