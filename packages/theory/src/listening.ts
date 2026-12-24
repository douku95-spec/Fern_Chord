import type { Evidence, NoteEvent, PitchedStem } from "./contract.ts";
import { halve, keepOffBeats, runningTotals, type Grid } from "./grid.ts";
import { DEFAULT_PARAMS, type ListeningParams, type NamingParams, type TheoryParams } from "./params.ts";
import type { PitchEvidence } from "./naming.ts";

/**
 * Transcribers report quiet notes an octave, a twelfth or more above a real one:
 * they hear its overtones. Left alone, the twelfth above the third of a triad
 * turns C into Cmaj7. Returns how much of each note to keep, 0 to 1.
 */
export function ghostFactors(notes: readonly NoteEvent[], p: ListeningParams): Float64Array {
  const keep = new Float64Array(notes.length).fill(1);
  const byPitch = new Map<number, number[]>();
  const order = notes.map((_, i) => i).sort((a, b) => notes[a]!.start - notes[b]!.start);
  let longest = 0;
  for (const i of order) {
    const note = notes[i]!;
    longest = Math.max(longest, note.end - note.start);
    const list = byPitch.get(note.midi);
    if (list) list.push(i);
    else byPitch.set(note.midi, [i]);
  }
  notes.forEach((note, i) => {
    const length = Math.max(0.01, note.end - note.start);
    for (const { interval, ratio } of p.overtones) {
      const below = byPitch.get(note.midi - interval);
      if (!below) continue;
      let low = 0;
      let high = below.length;
      while (low < high) {
        const mid = (low + high) >> 1;
        if (notes[below[mid]!]!.start < note.start - longest) low = mid + 1;
        else high = mid;
      }
      for (let k = low; k < below.length; k++) {
        const source = notes[below[k]!]!;
        if (source.start > note.end) break;
        const shared = Math.min(note.end, source.end) - Math.max(note.start, source.start);
        // An overtone cannot start before its note does.
        if (shared < 0.6 * length || note.start < source.start - 0.06) continue;
        const loudness = note.velocity / Math.max(0.01, source.velocity);
        // Fades from "ghost" to "real note" over a band above the ratio.
        const real = Math.min(1, Math.max(0, (loudness - ratio) / 0.25));
        keep[i] = Math.min(keep[i]!, p.ghostWeight + (1 - p.ghostWeight) * real);
      }
    }
  });
  return keep;
}

export interface StemWeights {
  /** slots x 12: loudness of each pitch class in each slot. */
  pitch: Float64Array;
  /** Lowest clear note per slot, or 0 when silent, and its loudness. */
  lowest: Float64Array;
  lowestWeight: Float64Array;
}

/** Spreads notes over the grid, weighting each by loudness and by how much of the slot it fills. */
export function weighNotes(notes: readonly NoteEvent[], grid: Grid, gain: number, p: ListeningParams): StemWeights {
  const { slots, times } = grid;
  const pitch = new Float64Array(slots * 12);
  const lowest = new Float64Array(slots);
  const lowestWeight = new Float64Array(slots);
  const keep = ghostFactors(notes, p);
  const perSlot: { midi: number; weight: number }[][] = Array.from({ length: slots }, () => []);

  notes.forEach((note, n) => {
    if (!(note.end > note.start) || note.midi < 0) return;
    const loud = Math.pow(Math.min(1, Math.max(0, note.velocity)), p.velocityPower) * gain * keep[n]!;
    let low = 0;
    let high = slots - 1;
    while (low < high) {
      const mid = (low + high + 1) >> 1;
      if (times[mid]! <= note.start) low = mid;
      else high = mid - 1;
    }
    for (let slot = low; slot < slots && times[slot]! < note.end; slot++) {
      const start = times[slot]!;
      const end = times[slot + 1]!;
      const length = end - start;
      const share = (Math.min(end, note.end) - Math.max(start, note.start)) / length;
      if (share <= 0) continue;
      const ringsOver = note.start < start - 0.05 && note.end < end;
      const comesEarly = note.start > start && note.end > end + 0.3 * length;
      const spill = (ringsOver || comesEarly) && share < p.spillShare;
      perSlot[slot]!.push({ midi: Math.round(note.midi), weight: loud * Math.pow(share, p.sharePower) * (spill ? p.spillWeight : 1) });
    }
  });

  const power = p.doublingNorm;
  for (let slot = 0; slot < slots; slot++) {
    let peak = 0;
    for (const { midi, weight } of perSlot[slot]!) {
      pitch[slot * 12 + (midi % 12)]! += Math.pow(weight, power);
      peak = Math.max(peak, weight);
    }
    for (let i = 0; i < 12; i++) pitch[slot * 12 + i] = Math.pow(pitch[slot * 12 + i]!, 1 / power);
    let best = 0;
    for (const { midi, weight } of perSlot[slot]!) {
      if (weight >= 0.35 * peak && weight > 0 && (best === 0 || midi < best)) {
        best = midi;
        lowestWeight[slot] = weight;
      }
    }
    lowest[slot] = best;
  }
  return { pitch, lowest, lowestWeight };
}

/**
 * Beats, plus the middle of a beat where the notes change more than on the
 * beats around it. Beat trackers often follow every second pulse of an odd
 * meter, which leaves half of the bar lines between two beats.
 */
export function refineGrid(grid: Grid, notes: readonly NoteEvent[], params: TheoryParams): Grid {
  const halved = halve(grid, params.segment.change.offBeat);
  const totals = runningTotals(weighNotes(notes, halved, 1, params.listening).pitch, 12, halved.slots, halved.beats);
  const novelty = (point: number) => {
    const [a, b] = [Math.max(0, point - 2), Math.min(halved.slots, point + 2)];
    let dot = 0, before = 0, after = 0;
    for (let i = 0; i < 12; i++) {
      const x = totals[point * 12 + i]! - totals[a * 12 + i]!;
      const y = totals[b * 12 + i]! - totals[point * 12 + i]!;
      dot += x * y;
      before += x * x;
      after += y * y;
    }
    return before > 0 && after > 0 ? 1 - dot / Math.sqrt(before * after) : 0;
  };
  return keepOffBeats(halved, (point) => {
    const here = novelty(point);
    return here > params.segment.offBeatNovelty && here > novelty(point - 1) && here > novelty(point + 1);
  });
}

/** A stem's say in the combined chord: quiet stems are mostly bleed from the others. */
export function stemGain(evidence: Evidence, stem: PitchedStem, p: ListeningParams): number {
  const info = evidence.stems?.[stem];
  if (!info) return 1;
  if (!info.present) return 0;
  return 1 / (1 + Math.pow(10, (p.halfWeightDb - info.relativeDb) / 20));
}

/** Average number of notes sounding at once while the stem plays. */
function polyphony(notes: readonly NoteEvent[]): number {
  const sorted = [...notes].sort((a, b) => a.start - b.start);
  let sounding = 0;
  let active = 0;
  let reach = -Infinity;
  for (const { start, end } of sorted) {
    if (!(end > start)) continue;
    sounding += end - start;
    active += Math.max(0, end - Math.max(start, reach));
    reach = Math.max(reach, end);
  }
  return active > 0 ? sounding / active : 0;
}

/**
 * Stems that play one note at a time while another plays chords: a saxophone
 * over a piano. Their notes are melody, so they say less about the harmony.
 */
export function findLeadLines(
  notes: Partial<Record<PitchedStem, NoteEvent[]>>, stems: readonly PitchedStem[], p: ListeningParams,
): Set<PitchedStem> {
  const voices = stems.map((stem) => ({ stem, count: polyphony(notes[stem] ?? []) }));
  if (!voices.some((v) => v.count >= p.chordalPolyphony)) return new Set();
  return new Set(voices.filter((v) => v.count > 0 && v.count < p.linePolyphony).map((v) => v.stem));
}

/** Pitch evidence for a loose set of notes, with ghosts turned down. For naming one chord by itself. */
export function evidenceFromNotes(
  notes: readonly NoteEvent[],
  options: { bassNotes?: readonly NoteEvent[]; listening?: ListeningParams; naming?: NamingParams } = {},
): PitchEvidence {
  const p = options.listening ?? DEFAULT_PARAMS.listening;
  const all = [...notes, ...(options.bassNotes ?? [])];
  if (all.length === 0) return { weights: new Array(12).fill(0), bass: null };
  const start = Math.min(...all.map((n) => n.start));
  const end = Math.max(...all.map((n) => n.end));
  const grid: Grid = {
    times: Float64Array.of(start, end),
    changeCost: Float64Array.of(0),
    beats: Float64Array.of(1),
    downbeat: [true],
    slots: 1,
  };
  const weights = weighNotes(notes, grid, 1, p);
  const bass = options.bassNotes?.length ? weighNotes(options.bassNotes, grid, 1, p) : null;
  if (bass) {
    let best = 0;
    for (let i = 1; i < 12; i++) if (bass.pitch[i]! > bass.pitch[best]!) best = i;
    return { weights: [...weights.pitch], bass: best, bassCertainty: 1 };
  }
  return { weights: [...weights.pitch], bass: weights.lowest[0]! % 12, bassCertainty: 1 };
}
