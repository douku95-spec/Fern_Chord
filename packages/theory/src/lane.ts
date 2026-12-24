import type { Chord, Confidence, KeyRegion } from "./contract.ts";
import { runningTotals, type Grid } from "./grid.ts";
import { keyAt } from "./keys.ts";
import {
  priorCosts, rankCandidates, sameChord, scoreStates, soundingMask, STATES, toPresence, type Candidate, type Presence, type SketchWindow,
} from "./naming.ts";
import type { TheoryParams } from "./params.ts";
import { backs, sketchedDuring, type SketchTrack } from "./sketch.ts";

/** Everything one lane needs to be cut into chords and named. */
export interface LaneInput {
  /** slots x 12, all instruments of the lane together. */
  pitch: Float64Array;
  /** Each chordal instrument by itself, so a quiet one is not drowned by a loud one. Empty for a single instrument. */
  parts: { pitch: Float64Array; weight: number }[];
  /** Bass stem, slots x 12, or null when the lane is judged by its own lowest note. */
  bass: Float64Array | null;
  lowest: Float64Array;
  lowestWeight: Float64Array;
  /** (slots + 1) x STATES running total of what the chord models say, or null. */
  sketch: Float64Array | null;
  /** Running total of "no chord" votes, slots + 1. */
  sketchSilence: Float64Array | null;
}

const TYPES = STATES / 12;

interface Segment {
  from: number;
  to: number;
}

export interface NamedSegment extends Segment {
  candidates: Candidate[];
  chord: Chord | null;
  bassPc: number | null;
  confidence: Confidence;
}

interface Reading {
  silent: boolean;
  /** How many pitch classes are clearly there: one alone is a line, not a chord. */
  clearNotes: number;
  isChord: boolean;
  sets: { bass: number | null; costs: Float64Array }[];
  bass: number | null;
}

/** Looks at any stretch of a lane: which notes are there, what is lowest, and how much the sketch agrees. */
export class LaneReader {
  readonly lane: LaneInput;
  readonly grid: Grid;
  readonly params: TheoryParams;
  private readonly pitchTotals: Float64Array;
  private readonly bassTotals: Float64Array | null;
  private readonly partTotals: { totals: Float64Array; weight: number }[];
  private readonly beatTotals: Float64Array;
  /** Beats in which neither the chords nor the bass sound. */
  private readonly silentTotals: Float64Array;
  private readonly partWeights = new Float64Array(12);
  private readonly partPresence = new Float64Array(12);
  private readonly weights = new Float64Array(12);
  private readonly shares = new Float64Array(12);
  private readonly presence: Presence = { upper: new Float64Array(12), bass: null, bassCertainty: 0, bassShare: 0 };

  constructor(lane: LaneInput, grid: Grid, params: TheoryParams) {
    this.lane = lane;
    this.grid = grid;
    this.params = params;
    this.pitchTotals = runningTotals(lane.pitch, 12, grid.slots, grid.beats);
    this.bassTotals = lane.bass && runningTotals(lane.bass, 12, grid.slots, grid.beats);
    this.partTotals = lane.parts.map((part) => ({ totals: runningTotals(part.pitch, 12, grid.slots, grid.beats), weight: part.weight }));
    this.beatTotals = runningTotals(grid.beats, 1, grid.slots);
    const loudness = Float64Array.from(grid.beats, (_, slot) => {
      let sum = 0;
      for (let i = slot * 12; i < slot * 12 + 12; i++) sum += lane.pitch[i]! + (lane.bass ? lane.bass[i]! : 0);
      return sum;
    });
    // Tails and early pick-ups leave a trace in slots that are silent to the ear.
    const sounding = loudness.filter((x) => x > 0).sort();
    const quiet = Math.max(params.listening.silence, 0.1 * (sounding[sounding.length >> 1] ?? 0));
    const silentBeats = grid.beats.map((length, slot) => (loudness[slot]! < quiet ? length : 0));
    this.silentTotals = runningTotals(silentBeats, 1, grid.slots);
  }

  beats(from: number, to: number): number {
    return this.beatTotals[to]! - this.beatTotals[from]!;
  }

  /** Slots from the first sound to the last. Outside them neither notes nor sketch claim a chord. */
  soundingRange(): [number, number] {
    const { silentTotals, grid, lane } = this;
    const dead = (s: number) => {
      if (silentTotals[s + 1]! - silentTotals[s]! < grid.beats[s]! * 0.99) return false;
      const { sketch } = lane;
      return !sketch || !sketch.subarray((s + 1) * STATES, (s + 2) * STATES).some((x, i) => x > sketch[s * STATES + i]! + 1e-9);
    };
    let first = 0;
    let last = grid.slots;
    while (first < last && dead(first)) first++;
    while (last > first && dead(last - 1)) last--;
    return [first, last];
  }

  /** Fills `shares` with each pitch class's hold on the bass. Returns how far to trust it. */
  private readBass(from: number, to: number, beats: number): number {
    const { shares, bassTotals, lane, grid } = this;
    const p = this.params.listening;
    if (bassTotals && lane.bass) {
      let total = 0;
      for (let i = 0; i < 12; i++) total += shares[i] = bassTotals[to * 12 + i]! - bassTotals[from * 12 + i]!;
      if (total / beats > p.silence) {
        // The first beat matters most: walking lines start on the root and then move.
        const first = p.bassOnFirstBeat * grid.beats[from]!;
        for (let i = 0; i < 12; i++) total += lane.bass[from * 12 + i]! * first;
        for (let i = 0; i < 12; i++) shares[i] = (shares[i]! + lane.bass[from * 12 + i]! * first) / total;
        return 1;
      }
    }
    let floor = Infinity;
    for (let s = from; s < to; s++) if (lane.lowest[s]! > 0) floor = Math.min(floor, lane.lowest[s]!);
    shares.fill(0);
    if (floor === Infinity) return 0;
    let total = 0;
    for (let s = from; s < to; s++) {
      const midi = lane.lowest[s]!;
      if (midi === 0) continue;
      const w = lane.lowestWeight[s]! * grid.beats[s]! * Math.exp((floor - midi) / p.lowestNoteFade);
      shares[midi % 12]! += w;
      total += w;
    }
    for (let i = 0; i < 12; i++) shares[i]! /= total;
    return bassTotals ? p.lowestNoteCertainty : 1;
  }

  /** Adds up the notes of a stretch. Returns true when nothing but the bass, or nothing at all, plays. */
  private listen(from: number, to: number, beats: number): boolean {
    const { weights, pitchTotals } = this;
    let activity = 0;
    for (let i = 0; i < 12; i++) activity += weights[i] = pitchTotals[to * 12 + i]! - pitchTotals[from * 12 + i]!;
    return activity / beats < this.params.listening.silence;
  }

  /** How present each pitch class is: as loud as in the whole band, or as in the instrument that plays it best. */
  private hear(from: number, to: number, out: Float64Array): Float64Array {
    const { naming, listening } = this.params;
    toPresence(this.weights, naming, out);
    for (const { totals, weight } of this.partTotals) {
      let sum = 0;
      for (let i = 0; i < 12; i++) sum += this.partWeights[i] = totals[to * 12 + i]! - totals[from * 12 + i]!;
      if (sum / this.beats(from, to) < listening.silence) continue;
      toPresence(this.partWeights, naming, this.partPresence);
      let clear = 0;
      for (let i = 0; i < 12; i++) if (this.partPresence[i]! > 0.4) clear++;
      // Fewer than three notes is a line or a fragment, which proves little about the chord.
      if (clear < 3) continue;
      for (let i = 0; i < 12; i++) out[i] = Math.max(out[i]!, this.partPresence[i]! * weight);
    }
    return out;
  }

  private sketchWindow(from: number, to: number, weight: number): SketchWindow | null {
    return this.lane.sketch && { totals: this.lane.sketch, from, to, weight };
  }

  /**
   * What a stretch costs under every chord, counted per beat, with "no chord" as
   * the last entry of `out`. Returns the bass note and whether it is held firmly.
   */
  weigh(from: number, to: number, out: Float64Array): { bass: number; firm: boolean } {
    const { naming, segment } = this.params;
    const beats = this.beats(from, to);
    const silentBeats = this.silentTotals[to]! - this.silentTotals[from]!;
    const { sketch, sketchSilence } = this.lane;
    const voted = sketchSilence ? sketchSilence[to]! - sketchSilence[from]! : 0;
    out[STATES] = (beats - silentBeats) * segment.noChord - voted;
    if (this.listen(from, to, beats)) {
      for (let s = 0; s < STATES; s++) {
        const said = sketch ? sketch[to * STATES + s]! - sketch[from * STATES + s]! : 0;
        out[s] = beats * segment.chordInSilence - said;
      }
      return { bass: -1, firm: false };
    }
    const { presence, shares } = this;
    this.hear(from, to, presence.upper);
    presence.bassCertainty = this.readBass(from, to, beats);
    let bass = 0;
    for (let i = 1; i < 12; i++) if (shares[i]! > shares[bass]!) bass = i;
    presence.bass = presence.bassCertainty > 0 ? bass : null;
    presence.bassShare = shares[bass]!;
    scoreStates(presence, naming, beats, this.sketchWindow(from, to, 1), out, true);
    if (silentBeats > 0) for (let s = 0; s < STATES; s++) out[s]! += silentBeats * segment.chordInSilence;
    return { bass, firm: presence.bassCertainty > 0 && shares[bass]! >= segment.firmBass };
  }

  /** Every reading of one finished stretch, for each likely bass note. Length no longer matters. */
  read(from: number, to: number, prior: Float64Array): Reading {
    const { naming, segment } = this.params;
    const beats = this.beats(from, to);
    const silentShare = (this.silentTotals[to]! - this.silentTotals[from]!) / beats;
    const votes = this.lane.sketchSilence;
    const none = (1 - silentShare) * segment.noChord - (votes ? (votes[to]! - votes[from]!) / beats : 0);
    const sketch = this.sketchWindow(from, to, 1 / beats);
    const silent = this.listen(from, to, beats);
    const certainty = this.readBass(from, to, beats);
    const ranked = [...this.shares.keys()].sort((a, b) => this.shares[b]! - this.shares[a]!);
    if (silent) {
      const costs = new Float64Array(STATES);
      let chord = Infinity;
      for (let s = 0; s < STATES; s++) {
        const said = sketch ? (sketch.totals[to * STATES + s]! - sketch.totals[from * STATES + s]!) / beats : 0;
        costs[s] = segment.chordInSilence - said + 0.05 * prior[s]!;
        chord = Math.min(chord, costs[s]!);
      }
      return { silent, clearNotes: 0, isChord: chord < none, sets: [{ bass: null, costs }], bass: certainty > 0 ? ranked[0]! : null };
    }
    const upper = this.hear(from, to, new Float64Array(12));
    const basses = certainty > 0 ? ranked.filter((pc, i) => i === 0 || (i === 1 && this.shares[pc]! > 0.2)) : [null];
    let chord = Infinity;
    const sets = basses.map((bass) => {
      const costs = new Float64Array(STATES);
      const presence = { upper, bass, bassCertainty: certainty, bassShare: bass === null ? 0 : this.shares[bass]! };
      scoreStates(presence, naming, 1, sketch, costs);
      for (let s = 0; s < STATES; s++) chord = Math.min(chord, (costs[s]! += prior[s]!));
      return { bass, costs };
    });
    const clearNotes = upper.reduce((n, x) => n + (x > 0.4 ? 1 : 0), 0);
    return { silent, clearNotes, isChord: chord < none, sets, bass: basses[0]! };
  }

}

/**
 * Splits a lane where the total cost of its chords and changes is lowest. The
 * lane is covered by short windows, each either holding the chord before it or
 * changing to a new one. A held chord must fit every window by itself; judged
 * over several bars at once, a thirteenth chord would swallow a whole progression.
 */
function findSegments(reader: LaneReader, priors: Float64Array[]): Segment[] {
  const { grid, params } = reader;
  const [first, slots] = reader.soundingRange();
  const { hold, bassMove, maxBeats } = params.segment;
  const width = STATES + 1;
  const best = new Float64Array((slots + 1) * width).fill(Infinity);
  const windowStart = new Int32Array((slots + 1) * width);
  const held = new Uint8Array((slots + 1) * width);
  const bassOf = new Int8Array((slots + 1) * width);
  const lowest = new Float64Array(slots + 1).fill(Infinity);
  const lowestState = new Int32Array(slots + 1);
  const costs = new Float64Array(width);
  lowest[first] = 0;
  for (let to = first + 1; to <= slots; to++) {
    const row = to * width;
    for (let from = to - 1; from >= first && (from === to - 1 || reader.beats(from, to) <= maxBeats + 1e-9); from--) {
      const { bass, firm } = reader.weigh(from, to, costs);
      const before = from * width;
      const prior = priors[from]!;
      const start = lowest[from]! + (from === first ? 0 : grid.changeCost[from]!);
      for (let s = 0; s < width; s++) {
        const cost = costs[s]!;
        if (cost === Infinity) continue;
        const fresh = start + (s < STATES ? prior[s]! : 0);
        const lastBass = bassOf[before + s]!;
        // Root and fifth in alternation is a bass pattern; only a new bar turns it into a slash chord.
        const pattern = bass === (((s / TYPES) | 0) + 7) % 12 && !grid.downbeat[from];
        const moved = firm && s < STATES && lastBass !== bass && !pattern;
        const kept = best[before + s]! + (moved ? bassMove * grid.changeCost[from]! : hold);
        const total = Math.min(fresh, kept) + cost;
        if (total < best[row + s]!) {
          best[row + s] = total;
          windowStart[row + s] = from;
          held[row + s] = kept < fresh ? (moved ? 1 : 2) : 0;
          bassOf[row + s] = kept < fresh && !moved ? lastBass : bass;
        }
      }
    }
    for (let s = 0; s < width; s++) {
      if (best[row + s]! < lowest[to]!) {
        lowest[to] = best[row + s]!;
        lowestState[to] = s;
      }
    }
  }
  const segments: Segment[] = [];
  let to = slots;
  let end = slots;
  let state = lowestState[slots]!;
  if (slots < grid.slots) segments.unshift({ from: slots, to: grid.slots });
  while (to > first) {
    const at = to * width + state;
    const from = windowStart[at]!;
    if (held[at] !== 2 || from === first) {
      segments.unshift({ from, to: end });
      end = from;
    }
    if (held[at] === 0) state = lowestState[from]!;
    to = from;
  }
  if (first > 0) segments.unshift({ from: 0, to: first });
  return segments;
}

/** Scores at which a reading counts as solid or likely. On the dev songs solid readings were right 8 to 9 times in 10. */
const SOLID = 0.8;
const LIKELY = 0.45;

/** Share of the score held by the winning notes. Two names for the same notes do not count against each other. */
function certaintyOf(candidates: Candidate[]): number {
  const mask = soundingMask(candidates[0]!.chord);
  return candidates.reduce((sum, { chord, score }) => sum + (soundingMask(chord) === mask ? score : 0), 0);
}

function nameSegment(reader: LaneReader, segment: Segment, prior: Float64Array, sketched: (Chord | null)[]): NamedSegment {
  const { silent, clearNotes, isChord, sets, bass } = reader.read(segment.from, segment.to, prior);
  const lone = !silent && clearNotes < 2 && !reader.lane.sketch;
  if (!isChord || lone) {
    return { ...segment, candidates: [], chord: null, bassPc: lone && isChord ? bass : null, confidence: silent ? "likely" : "unsure" };
  }
  const candidates = rankCandidates(sets, 40, reader.params.naming);
  const chord = candidates[0]!.chord;
  const certainty = certaintyOf(candidates);
  let level = silent ? 0 : certainty >= SOLID ? 2 : certainty >= LIKELY ? 1 : 0;
  if (sketched.some((label) => !backs(label, chord))) level = Math.min(level, 1);
  return { ...segment, candidates, chord, bassPc: bass, confidence: (["unsure", "likely", "solid"] as const)[level]! };
}

/** One chord holds every note of the other over the same root and bass: an arpeggio still unfolding. */
function partOfSameChord(a: Chord | null, b: Chord | null): boolean {
  if (!a || !b || a.root !== b.root || a.bass !== b.bass) return false;
  const [x, y] = [soundingMask(a), soundingMask(b)];
  return (x & y) === x || (x & y) === y;
}

function withinOneBar(reader: LaneReader, a: Segment, b: Segment): boolean {
  const { downbeat } = reader.grid;
  if (!downbeat.includes(true)) return reader.beats(a.from, b.to) <= reader.params.segment.arpeggioBeats;
  for (let s = a.from + 1; s < b.to; s++) if (downbeat[s]) return false;
  return true;
}

export function nameLane(reader: LaneReader, keys: KeyRegion[] | null, tracks: SketchTrack[][]): NamedSegment[] {
  const { grid, params } = reader;
  const table = (slot: number) => priorCosts(keys && keyAt(keys, grid.times[slot]!), params.naming);
  const name = (s: Segment) =>
    nameSegment(reader, s, table(s.from), sketchedDuring(tracks, grid.times[s.from]!, grid.times[s.to]!));
  const named: NamedSegment[] = [];
  for (const segment of findSegments(reader, Array.from({ length: grid.slots }, (_, s) => table(s)))) {
    const next = name(segment);
    const last = named.at(-1);
    if (last && partOfSameChord(last.chord, next.chord) && withinOneBar(reader, last, next)) {
      named[named.length - 1] = name({ from: last.from, to: next.to });
    } else if (last && sameChord(last.chord, next.chord) && (last.chord || last.bassPc === next.bassPc)) {
      const joined = name({ from: last.from, to: next.to });
      // Keep the shared name even if the joined evidence would now lean elsewhere.
      if (sameChord(joined.chord, last.chord)) named[named.length - 1] = joined;
      else last.to = next.to;
    } else named.push(next);
  }
  return named;
}
