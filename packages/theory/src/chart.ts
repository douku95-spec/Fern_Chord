import type {
  Chord, ChordEvent, ChordReading, DerivedChart, DeriveOptions, Evidence, KeyRegion, LaneName, NoteEvent, PitchedStem,
} from "./contract.ts";
import { formatChord, type NotationStyle } from "./format.ts";
import { buildGrid, nearestPoint, type Grid } from "./grid.ts";
import { estimateKeys, keyAt, overlayKeys } from "./keys.ts";
import { LaneReader, nameLane, type LaneInput, type NamedSegment } from "./lane.ts";
import { findLeadLines, refineGrid, stemGain, weighNotes } from "./listening.ts";
import { priorCosts, rankCandidates, sameChord, scoreStates, soundingMask, STATES, type Candidate, type Presence } from "./naming.ts";
import { DEFAULT_PARAMS, type TheoryParams } from "./params.ts";
import { readSketch, sketchedDuring, sketchTotals, type SketchTrack } from "./sketch.ts";

export interface ChartOptions extends DeriveOptions, NotationStyle {
  params?: TheoryParams;
  /** Keys that are known, for all or part of the song. They steer naming and spelling; the rest is estimated. */
  keys?: readonly KeyRegion[];
}

const HARMONY_STEMS = ["guitar", "piano", "other"] as const;

/** MIDI notes that belong to a stretch of time, per stem. Tails and pick-ups of the neighbours are left out. */
export function notesDuring(
  notes: Partial<Record<PitchedStem, NoteEvent[]>>, stems: readonly PitchedStem[], start: number, end: number,
): ChordEvent["notesHeard"] {
  const heard: ChordEvent["notesHeard"] = {};
  for (const stem of stems) {
    const found = new Set<number>();
    for (const n of notes[stem] ?? []) {
      const shared = Math.min(end, n.end) - Math.max(start, n.start);
      if (shared >= 0.05 && shared >= 0.4 * Math.min(n.end - n.start, end - start)) found.add(n.midi);
    }
    if (found.size) heard[stem] = [...found].sort((a, b) => a - b);
  }
  return heard;
}

interface RawEvent extends Omit<ChordEvent, "reading" | "alternates"> {
  readings: { chord: Chord | null; score: number }[];
}

/** A single note is no chord: the reading stays null, bassPc holds the note and the symbol names it. */
function noteSymbol(pc: number, key: KeyRegion, style: NotationStyle): string {
  return formatChord({ root: pc, quality: "maj", bass: pc }, { ...style, key });
}

/** Adds the symbols: spelling needs the key and the chord that follows. */
function writeEvents(raw: RawEvent[], keys: KeyRegion[], style: NotationStyle): ChordEvent[] {
  return raw.map(({ readings, ...event }, i) => {
    const key = keyAt(keys, event.start);
    const nextRoot = raw[i + 1]?.readings[0]?.chord?.root ?? null;
    const written: ChordReading[] = readings.map((r) => ({
      chord: r.chord,
      symbol: r.chord || event.bassPc === null ? formatChord(r.chord, { ...style, key, nextRoot }) : noteSymbol(event.bassPc, key, style),
      score: Math.round(r.score * 1000) / 1000,
    }));
    return {
      start: event.start,
      end: event.end,
      reading: written[0]!,
      alternates: written.slice(1),
      confidence: event.confidence,
      bassPc: event.bassPc,
      notesHeard: event.notesHeard,
    };
  });
}

function toRaw(
  named: NamedSegment[], grid: Grid, notes: Partial<Record<PitchedStem, NoteEvent[]>>, stems: readonly PitchedStem[],
): RawEvent[] {
  return named.map((s) => {
    const start = grid.times[s.from]!;
    const end = grid.times[s.to]!;
    return {
      start,
      end,
      readings: s.chord ? pickReadings(s) : [{ chord: null, score: 1 }],
      confidence: s.confidence,
      bassPc: s.bassPc,
      notesHeard: notesDuring(notes, stems, start, end),
    };
  });
}

function pickReadings(s: NamedSegment): Candidate[] {
  const main = s.candidates.find((c) => sameChord(c.chord, s.chord)) ?? s.candidates[0]!;
  const others = s.candidates.filter((c) => c !== main);
  const alternates = others.slice(0, 3);
  const mask = soundingMask(main.chord);
  const twin = others.find((c) => c.chord.root !== main.chord.root && soundingMask(c.chord) === mask);
  if (twin && !alternates.includes(twin)) alternates[2] = twin;
  return [main, ...alternates];
}

/** The bass lane shows single notes, never chords. */
function bassLane(bass: Float64Array, grid: Grid, notes: NoteEvent[], keys: KeyRegion[], silence: number, style: NotationStyle): ChordEvent[] {
  const lane: { from: number; to: number; pc: number | null }[] = [];
  for (let s = 0; s < grid.slots; s++) {
    let pc: number | null = null;
    let most = silence;
    for (let i = 0; i < 12; i++) {
      if (bass[s * 12 + i]! > most) {
        most = bass[s * 12 + i]!;
        pc = i;
      }
    }
    const last = lane.at(-1);
    if (last && last.pc === pc) last.to = s + 1;
    else lane.push({ from: s, to: s + 1, pc });
  }
  return lane.map(({ from, to, pc }) => {
    const start = grid.times[from]!;
    const end = grid.times[to]!;
    const symbol = pc === null ? formatChord(null) : noteSymbol(pc, keyAt(keys, start), style);
    return {
      start,
      end,
      reading: { chord: null, symbol, score: 1 },
      alternates: [],
      confidence: "likely",
      bassPc: pc,
      notesHeard: notesDuring({ bass: notes }, ["bass"], start, end),
    };
  });
}

function sketchChart(evidence: Evidence, grid: Grid, tracks: SketchTrack[][], style: NotationStyle, fixedKeys: readonly KeyRegion[]): DerivedChart {
  const duration = evidence.source.durationSec;
  const main = tracks[0] ?? [];
  const points = new Array<{ chord: Chord | null; confidence: number } | undefined>(grid.slots + 1);
  for (const s of main) points[nearestPoint(grid, s.start)] = s;
  const raw: RawEvent[] = [];
  for (let slot = 0; slot < grid.slots; slot++) {
    const change = points[slot];
    const last = raw.at(-1);
    const end = grid.times[slot + 1]!;
    if (last && (!change || sameChord(change.chord, last.readings[0]!.chord))) {
      last.end = end;
      continue;
    }
    const chord = change?.chord ?? null;
    raw.push({
      start: grid.times[slot]!,
      end,
      readings: [{ chord, score: change?.confidence ?? 0 }],
      confidence: "likely",
      bassPc: chord?.bass ?? null,
      notesHeard: {},
    });
  }
  for (const event of raw) {
    const reading = event.readings[0]!;
    const others = sketchedDuring(tracks.slice(1), event.start, event.end);
    const agree = others.filter((o) => sameChord(o, reading.chord)).length;
    if (reading.score < 0.45 || (others.length > 0 && agree === 0 && reading.score < 0.8)) event.confidence = "unsure";
    else if (others.length > 0 && agree === others.length && reading.score >= 0.6) event.confidence = "solid";
    const alternates = others.filter((o): o is Chord => o !== null && !sameChord(o, reading.chord));
    if (reading.chord) alternates.push(...equivalents(reading.chord));
    alternates
      .filter((c, i) => alternates.findIndex((d) => sameChord(c, d)) === i)
      .slice(0, 3)
      .forEach((chord, i) => event.readings.push({ chord, score: (reading.score || 0.5) * (0.5 - 0.1 * i) }));
  }
  const keys = overlayKeys(estimateKeys(raw.map((e) => ({ ...e, beats: beatsIn(grid, e), chord: e.readings[0]!.chord })), duration), fixedKeys);
  return { schemaVersion: 1, keys, lanes: { combined: writeEvents(raw, keys, style) } };
}

/** Other names for exactly the same notes over the same bass, such as Am7/C for C6. */
export function equivalents(chord: Chord): Chord[] {
  const mask = soundingMask(chord);
  const weights = Array.from({ length: 12 }, (_, pc) => ((mask >> pc) & 1 ? 1 : 0));
  const presence: Presence = { upper: Float64Array.from(weights), bass: chord.bass, bassCertainty: 1, bassShare: 1 };
  const costs = new Float64Array(STATES);
  scoreStates(presence, DEFAULT_PARAMS.naming, 1, null, costs);
  const prior = priorCosts(null, DEFAULT_PARAMS.naming);
  for (let s = 0; s < STATES; s++) costs[s]! += prior[s]!;
  return rankCandidates([{ costs, bass: chord.bass }], STATES, DEFAULT_PARAMS.naming)
    .map((c) => c.chord)
    .filter((c) => soundingMask(c) === mask && !sameChord(c, chord));
}

function beatsIn(grid: Grid, event: { start: number; end: number }): number {
  const from = nearestPoint(grid, event.start);
  const to = nearestPoint(grid, event.end);
  let beats = 0;
  for (let s = from; s < to; s++) beats += grid.beats[s]!;
  return beats;
}

/**
 * Turns evidence into a chart. The same evidence and options always give the
 * same chart. "auto" uses the notes with the sketch as a nudge, "notes" uses
 * the notes alone, and "sketch" the chord model alone. "auto" falls back to
 * the sketch while the notes are missing; "notes" then throws.
 */
export function deriveChart(evidence: Evidence, options: ChartOptions = {}): DerivedChart {
  const params = options.params ?? DEFAULT_PARAMS;
  const source = options.source ?? "auto";
  const fixedKeys = options.keys ?? [];
  const beatGrid = buildGrid(evidence, params.segment);
  const tracks = evidence.sketches.map((s) => readSketch(s.segments)).filter((t) => t.length > 0);
  const { notes } = evidence;
  if (source === "notes" && !notes) throw new Error("This evidence has no notes yet. Use the sketch, or run the full pass first.");
  if (source === "sketch" || !notes) return sketchChart(evidence, beatGrid, tracks, options, fixedKeys);

  const stems: PitchedStem[] = [...HARMONY_STEMS, ...(options.includeVocals ? (["vocals"] as const) : [])];
  const audible = ["bass" as const, ...stems].flatMap((stem) => (stemGain(evidence, stem, params.listening) > 0 ? (notes[stem] ?? []) : []));
  const grid = refineGrid(beatGrid, audible, params);
  const { slots } = grid;
  const pitch = new Float64Array(slots * 12);
  const lowest = new Float64Array(slots);
  const lowestWeight = new Float64Array(slots);
  const lanes = new Map<LaneName, LaneInput>();
  const { silence, bassIntoChord } = params.listening;
  const parts: LaneInput["parts"] = [];
  const leadLines = findLeadLines(notes, stems, params.listening);

  for (const stem of stems) {
    const gain = stemGain(evidence, stem, params.listening);
    if (gain === 0 || !notes[stem]?.length) continue;
    const w = weighNotes(notes[stem], grid, 1, params.listening);
    const line = leadLines.has(stem) ? params.listening.leadLine : 1;
    if (line === 1) parts.push({ pitch: w.pitch, weight: gain * params.listening.soloPresence });
    lanes.set(stem, { pitch: w.pitch, parts: [], bass: null, lowest: w.lowest, lowestWeight: w.lowestWeight, sketch: null, sketchSilence: null });
    for (let i = 0; i < pitch.length; i++) pitch[i]! += w.pitch[i]! * gain * line;
    for (let s = 0; s < slots; s++) {
      const weight = w.lowestWeight[s]! * gain;
      if (w.lowest[s]! > 0 && weight >= 0.35 * lowestWeight[s]! && (lowest[s] === 0 || w.lowest[s]! < lowest[s]!)) {
        lowest[s] = w.lowest[s]!;
        lowestWeight[s] = weight;
      }
    }
  }
  const hasBass = stemGain(evidence, "bass", params.listening) > 0 && notes.bass.length > 0;
  const bass = hasBass ? weighNotes(notes.bass, grid, 1, params.listening).pitch : null;
  if (bass) for (let i = 0; i < pitch.length; i++) pitch[i]! += bass[i]! * bassIntoChord;

  const used = source === "notes" ? [] : tracks;
  const said = used.length ? sketchTotals(used, grid, params) : { sketch: null, sketchSilence: null };
  const combined = new LaneReader({ pitch, parts, bass, lowest, lowestWeight, ...said }, grid, params);

  const draft = nameLane(combined, null, used);
  const keysOf = (named: NamedSegment[]) =>
    overlayKeys(
      estimateKeys(
        named.map((s) => ({ start: grid.times[s.from]!, end: grid.times[s.to]!, beats: combined.beats(s.from, s.to), chord: s.chord })),
        evidence.source.durationSec,
      ),
      fixedKeys,
    );
  const final = nameLane(combined, keysOf(draft), used);
  const keys = keysOf(final);

  const chart: DerivedChart = {
    schemaVersion: 1,
    keys,
    lanes: { combined: writeEvents(toRaw(final, grid, notes, [...(bass ? (["bass"] as const) : []), ...stems]), keys, options) },
  };
  for (const [name, lane] of lanes) {
    const named = nameLane(new LaneReader(lane, grid, params), keys, []);
    chart.lanes[name] = writeEvents(toRaw(named, grid, notes, [name as PitchedStem]), keys, options);
  }
  if (bass) chart.lanes.bass = bassLane(bass, grid, notes.bass, keys, silence, options);
  return chart;
}
