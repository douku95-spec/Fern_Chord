import type { Chord, Evidence } from "./contract.ts";
import { runningTotals, type Grid } from "./grid.ts";
import { parseHarte } from "./harte.ts";
import { agreement, soundingMask, STATES } from "./naming.ts";
import type { TheoryParams } from "./params.ts";
import type { Timeline } from "./timeline.ts";

export interface SketchTrack {
  start: number;
  end: number;
  chord: Chord | null;
  confidence: number;
}

/** Used when a chord model gives no confidence of its own. */
const UNKNOWN_CONFIDENCE = 0.7;

export function readSketch(segments: Evidence["sketches"][number]["segments"]): SketchTrack[] {
  return segments.flatMap((s) => {
    const read = parseHarte(s.label);
    if (!read.ok || !(s.end > s.start)) return [];
    const confidence = Math.min(1, Math.max(0, s.confidence ?? UNKNOWN_CONFIDENCE));
    return [{ start: s.start, end: s.end, chord: read.chord, confidence }];
  });
}

/** What the chord models say about each slot, as running totals the segment search can difference. */
export function sketchTotals(tracks: SketchTrack[][], grid: Grid, params: TheoryParams) {
  const states = new Float64Array(grid.slots * STATES);
  const silence = new Float64Array(grid.slots);
  const cache = new Map<string, Float64Array>();
  for (const track of tracks) {
    let slot = 0;
    for (const { start, end, chord, confidence } of track) {
      while (slot > 0 && grid.times[slot]! > start) slot--;
      while (slot < grid.slots - 1 && grid.times[slot + 1]! <= start) slot++;
      for (let s = slot; s < grid.slots && grid.times[s]! < end; s++) {
        const length = grid.times[s + 1]! - grid.times[s]!;
        const share = Math.max(0, Math.min(end, grid.times[s + 1]!) - Math.max(start, grid.times[s]!)) / length;
        const weight = (share * confidence) / tracks.length;
        if (!chord) {
          silence[s]! += weight * params.naming.sketch.root * 2;
          continue;
        }
        const id = `${chord.root}:${chord.quality}`;
        let gain = cache.get(id);
        if (!gain) cache.set(id, (gain = agreement(chord, params.naming)));
        for (let k = 0; k < STATES; k++) states[s * STATES + k]! += gain[k]! * weight;
      }
    }
  }
  return {
    sketch: runningTotals(states, STATES, grid.slots, grid.beats),
    sketchSilence: runningTotals(silence, 1, grid.slots, grid.beats),
  };
}

export function sketchedDuring(tracks: readonly Timeline<SketchTrack>[], start: number, end: number): (Chord | null)[] {
  return tracks.flatMap((track) => {
    let best: SketchTrack | null = null;
    let most = 0;
    for (const s of track.around(start, end)) {
      const shared = Math.min(end, s.end) - Math.max(start, s.start);
      if (shared > most) {
        most = shared;
        best = s;
      }
    }
    return best ? [best.chord] : [];
  });
}

/** Whether a chord model heard the same root, or the same notes under another name. Without that a reading is never solid. */
export function backs(label: Chord | null, chord: Chord): boolean {
  return label !== null && (label.root === chord.root || soundingMask(label) === soundingMask(chord));
}
