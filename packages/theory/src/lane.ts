import type { Chord, Confidence, KeyRegion } from "./contract.ts";
import { runningTotals, type Grid } from "./grid.ts";
import { keyAt } from "./keys.ts";
import {
  chordOfState, priorCosts, rankCandidates, sameChord, scoreStates, soundingMask, STATES, toPresence, type Candidate, type Presence, type SketchWindow,
} from "./naming.ts";
import type { TheoryParams } from "./params.ts";
import { backs, sketchedDuring, type SketchTrack } from "./sketch.ts";
import type { Timeline } from "./timeline.ts";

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
  /** The cheapest chord, whether or not "no chord" is cheaper still. */
  best: Chord;
}

/** Looks at any stretch of a lane: which notes are there, what is lowest, and how much the sketch agrees. */
export class LaneReader {
  readonly lane: LaneInput;
  readonly grid: Grid;
  readonly params: TheoryParams;
  /** False when the bar lines cannot be trusted. */
  readonly hasBars: boolean;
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
    this.hasBars = grid.downbeat.includes(true);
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
      let best = 0;
      for (let s = 0; s < STATES; s++) {
        const said = sketch ? (sketch.totals[to * STATES + s]! - sketch.totals[from * STATES + s]!) / beats : 0;
        costs[s] = segment.chordInSilence - said + 0.05 * prior[s]!;
        if (costs[s]! < costs[best]!) best = s;
      }
      const isChord = costs[best]! < none;
      return { silent, clearNotes: 0, isChord, sets: [{ bass: null, costs }], bass: certainty > 0 ? ranked[0]! : null, best: chordOfState(best, null) };
    }
    const upper = this.hear(from, to, new Float64Array(12));
    const basses = certainty > 0 ? ranked.filter((pc, i) => i === 0 || (i === 1 && this.shares[pc]! > 0.2)) : [null];
    let least = Infinity;
    let best: { state: number; bass: number | null } = { state: 0, bass: null };
    const sets = basses.map((bass) => {
      const costs = new Float64Array(STATES);
      const presence = { upper, bass, bassCertainty: certainty, bassShare: bass === null ? 0 : this.shares[bass]! };
      scoreStates(presence, naming, 1, sketch, costs);
      for (let s = 0; s < STATES; s++) {
        const cost = costs[s]! + prior[s]!;
        costs[s] = cost;
        if (cost >= least) continue;
        least = cost;
        best = { state: s, bass };
      }
      return { bass, costs };
    });
    const clearNotes = upper.reduce((n, x) => n + (x > 0.4 ? 1 : 0), 0);
    return { silent, clearNotes, isChord: least < none, sets, bass: basses[0]!, best: chordOfState(best.state, best.bass) };
  }

}

/** A new chord, the same one over a new bass, or the same one held. */
const [FRESH, MOVED, HELD] = [0, 1, 2];
const STEP_BITS = 3;
const BASS_BITS = 15 << 2;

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
  // Costs are only looked up as far back as one window reaches, so their rows are used in turn.
  const inReach = (from: number, to: number) => from === to - 1 || reader.beats(from, to) <= maxBeats + 1e-9;
  let rows = 1;
  for (let from = first, to = first + 1; to <= slots; to++) {
    while (!inReach(from, to)) from++;
    rows = Math.max(rows, to - from + 1);
  }
  const best = new Float64Array(rows * width).fill(Infinity);
  // How each state was reached, in one number because this loop runs tens of millions of times: the start of its
  // window from bit 6 up, its bass (0 for none, then C as 1) in bits 2 to 5, and the step in the lowest two.
  const traces = new Int32Array((slots + 1) * width);
  const lowest = new Float64Array(slots + 1).fill(Infinity);
  const lowestState = new Int32Array(slots + 1);
  const costs = new Float64Array(width);
  lowest[first] = 0;
  for (let to = first + 1; to <= slots; to++) {
    const row = (to % rows) * width;
    const traceRow = to * width;
    best.fill(Infinity, row, row + width);
    for (let from = to - 1; from >= first && inReach(from, to); from--) {
      const { bass, firm } = reader.weigh(from, to, costs);
      const bassBits = (bass + 1) << 2;
      const isFirst = from === to - 1;
      const before = (from % rows) * width;
      const traceBefore = from * width;
      const prior = priors[from]!;
      const start = lowest[from]! + (from === first ? 0 : grid.changeCost[from]!);
      const move = bassMove * grid.changeCost[from]!;
      for (let root = 0; root <= 12; root++) {
        const s0 = root * TYPES;
        // Roots nobody plays are ruled out as a whole. The last "root" is the single state "no chord".
        if (costs[s0] === Infinity) continue;
        // Root and fifth in alternation is a bass pattern; only a new bar turns it into a slash chord.
        const pattern = bass === (root + 7) % 12 && !grid.downbeat[from];
        const canMove = firm && root < 12 && !pattern;
        const end = root < 12 ? s0 + TYPES : width;
        for (let s = s0; s < end; s++) {
          const fresh = start + prior[s]!;
          const lastBass = traces[traceBefore + s]! & BASS_BITS;
          const moved = canMove && lastBass !== bassBits;
          const kept = best[before + s]! + (moved ? move : hold);
          const isKept = kept < fresh;
          const total = (isKept ? kept : fresh) + costs[s]!;
          if (isFirst || total < best[row + s]!) {
            best[row + s] = total;
            traces[traceRow + s] = (from << 6) | (isKept ? (moved ? bassBits | MOVED : lastBass | HELD) : bassBits | FRESH);
          }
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
    const from = traces[at]! >> 6;
    const step = traces[at]! & STEP_BITS;
    if (step !== HELD || from === first) {
      segments.unshift({ from, to: end });
      end = from;
    }
    if (step === FRESH) state = lowestState[from]!;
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

/** A stretch with its chord, before the other readings are ranked. */
interface Piece extends Segment {
  chord: Chord | null;
  bassPc: number | null;
  reading: Reading;
  /** End of the stretch the reading was made of. */
  readTo: number;
}

function readPiece(reader: LaneReader, { from, to }: Segment, prior: Float64Array): Piece {
  const reading = reader.read(from, to, prior);
  const lone = isLone(reader, reading);
  const chord = reading.isChord && !lone ? reading.best : null;
  return { from, to, chord, bassPc: chord || (lone && reading.isChord) ? reading.bass : null, reading, readTo: to };
}

/** One note alone is a line, not a chord. The chord models may still hear one. */
const isLone = (reader: LaneReader, { silent, clearNotes }: Reading) => !silent && clearNotes < 2 && !reader.lane.sketch;

function rankPiece(reader: LaneReader, { from, to, chord, bassPc, reading, readTo }: Piece, tracks: readonly Timeline<SketchTrack>[]): NamedSegment {
  const { silent, sets } = reading;
  if (!chord) return { from, to, candidates: [], chord, bassPc, confidence: silent ? "likely" : "unsure" };
  const { times } = reader.grid;
  const candidates = rankCandidates(sets, 4, reader.params.naming, 40);
  const certainty = certaintyOf(candidates);
  let level = silent ? 0 : certainty >= SOLID ? 2 : certainty >= LIKELY ? 1 : 0;
  if (sketchedDuring(tracks, times[from]!, times[readTo]!).some((label) => !backs(label, chord))) level = Math.min(level, 1);
  return { from, to, candidates, chord, bassPc, confidence: (["unsure", "likely", "solid"] as const)[level]! };
}

/** One chord holds every note of the other over the same root and bass: an arpeggio still unfolding. */
function partOfSameChord(a: Chord | null, b: Chord | null): boolean {
  if (!a || !b || a.root !== b.root || a.bass !== b.bass) return false;
  const [x, y] = [soundingMask(a), soundingMask(b)];
  return (x & y) === x || (x & y) === y;
}

function withinOneBar(reader: LaneReader, a: Segment, b: Segment): boolean {
  const { downbeat } = reader.grid;
  if (!reader.hasBars) return reader.beats(a.from, b.to) <= reader.params.segment.arpeggioBeats;
  for (let s = a.from + 1; s < b.to; s++) if (downbeat[s]) return false;
  return true;
}

/** Cuts a lane into chords, one after the other. */
function* cutLane(reader: LaneReader, keys: readonly KeyRegion[] | null): Generator<Piece> {
  const { grid, params } = reader;
  const priors = Array.from({ length: grid.slots }, (_, slot) => priorCosts(keys && keyAt(keys, grid.times[slot]!), params.naming));
  const read = (s: Segment) => readPiece(reader, s, priors[s.from]!);
  let last: Piece | null = null;
  for (const segment of findSegments(reader, priors)) {
    const next = read(segment);
    if (last && partOfSameChord(last.chord, next.chord) && withinOneBar(reader, last, next)) {
      last = read({ from: last.from, to: next.to });
    } else if (last && sameChord(last.chord, next.chord) && (last.chord || last.bassPc === next.bassPc)) {
      const joined = read({ from: last.from, to: next.to });
      // Keep the shared name even if the joined evidence would now lean elsewhere.
      if (sameChord(joined.chord, last.chord)) last = joined;
      else last.to = next.to;
    } else {
      if (last) yield last;
      last = next;
    }
  }
  if (last) yield last;
}

/** The chords alone, for a first look at the key. */
export function outlineLane(reader: LaneReader): Pick<NamedSegment, "from" | "to" | "chord">[] {
  return Array.from(cutLane(reader, null), ({ from, to, chord }) => ({ from, to, chord }));
}

export function nameLane(reader: LaneReader, keys: readonly KeyRegion[], tracks: readonly Timeline<SketchTrack>[]): NamedSegment[] {
  return Array.from(cutLane(reader, keys), (piece) => rankPiece(reader, piece, tracks));
}
