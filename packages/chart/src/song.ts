import { deriveChart, notesDuring, sameChord } from "@fern/theory";
import type {
  Chord, ChartEdits, ChordEvent, ChordOverride, ChordReading, Confidence, Evidence, KeyRegion, LaneName, PitchedStem,
} from "./contract.ts";
import { buildRhythm, EPS, Lattice, withRhythm, type Rhythm } from "./rhythm.ts";

export const LANES: readonly LaneName[] = ["combined", "guitar", "piano", "bass", "other", "vocals"];

/** What the engine makes of the evidence with the corrected beats, meters and keys. The slow part. */
export interface Song {
  evidence: Evidence;
  includeVocals: boolean;
  rhythm: Rhythm;
  /** At the original pitch. */
  keys: KeyRegion[];
  /** Also those of instruments that were judged absent: `isShown` decides what a person sees. */
  lanes: Partial<Record<LaneName, ChordEvent[]>>;
}

/** The part of the edits that changes what the engine hears. Chord and section edits do not. */
function engineInputs({ includeVocals, meters, beats, keys }: ChartEdits): string {
  return JSON.stringify([includeVocals, meters, beats, keys]);
}

const songs = new WeakMap<Evidence, Map<string, Song>>();
/** Enough for undo and redo of a rhythm edit and the vocals switch without a second wait. */
const REMEMBERED = 6;

/** Back to back stretches with their ends moved onto the lattice where they are close to it. */
function alignEnds<T extends { start: number; end: number }>(stretches: readonly T[], lattice: Lattice): T[] {
  const aligned: T[] = [];
  for (const s of stretches) {
    const start = aligned.at(-1)?.end ?? s.start;
    const end = lattice.align(s.end);
    if (end > start + EPS) aligned.push({ ...s, start, end });
  }
  return aligned;
}

/** Runs the engine, or returns the same Song as last time for the same evidence and rhythm, key and vocals edits. */
export function deriveSong(evidence: Evidence, edits: ChartEdits): Song {
  let known = songs.get(evidence);
  if (!known) songs.set(evidence, (known = new Map()));
  const inputs = engineInputs(edits);
  const found = known.get(inputs);
  if (found) {
    known.delete(inputs);
    known.set(inputs, found);
    return found;
  }
  const rhythm = buildRhythm(evidence, edits);
  const derived = deriveChart(withRhythm(evidence, rhythm), {
    includeVocals: edits.includeVocals,
    absentLanes: true,
    ...(edits.keys && { keys: edits.keys }),
  });
  const { lanes } = derived;
  let { keys } = derived;
  if (edits.meters.length || edits.beats) {
    // The engine listens on the tracked pulse, which wobbles a little around the corrected beats.
    const lattice = new Lattice(rhythm, evidence.source.durationSec);
    keys = alignEnds(keys, lattice);
    for (const lane of LANES) if (lanes[lane]) lanes[lane] = alignEnds(lanes[lane], lattice);
  }
  const song: Song = { evidence, includeVocals: edits.includeVocals, rhythm, keys, lanes };
  known.set(inputs, song);
  if (known.size > REMEMBERED) known.delete(known.keys().next().value!);
  return song;
}

/** One block in a lane at the original pitch and Deep detail: the engine's, or a person's. */
export interface LaidEvent {
  start: number;
  end: number;
  kind: "chord" | "note" | "none";
  chord: Chord | null;
  /** The single note of a "note" block, and the lowest note heard under a chord. */
  bassPc: number | null;
  confidence: Confidence | null;
  alternates: ChordReading[];
  notesHeard: ChordEvent["notesHeard"];
  override: ChordOverride | null;
}

export function kindOf(event: Pick<ChordEvent, "reading" | "bassPc">): LaidEvent["kind"] {
  return event.reading.chord ? "chord" : event.bassPc === null ? "none" : "note";
}

interface Range {
  start: number;
  end: number;
}

/** Moves the overrides of one lane onto the beats. Each keeps at least half a beat, and none overlap. */
function settleOverrides(overrides: readonly ChordOverride[], lattice: Lattice, duration: number): (Range & { override: ChordOverride })[] {
  const placed = overrides
    .filter((o) => o.end > o.start && o.start < duration)
    .sort((a, b) => a.start - b.start)
    .map((override) => ({ override, start: lattice.snap(override.start), end: lattice.snap(override.end) }));
  let free = 0;
  for (const p of placed) {
    p.start = Math.max(p.start, free);
    if (p.end <= p.start + EPS) p.end = lattice.step(p.start, 1);
    free = p.end;
  }
  let limit = duration;
  for (const p of placed.toReversed()) {
    p.end = Math.min(p.end, limit);
    if (p.start >= p.end - EPS) p.start = lattice.step(p.end, -1);
    limit = p.start;
  }
  return placed;
}

const overlap = (a: Range, b: Range) => Math.min(a.end, b.end) - Math.max(a.start, b.start);

/** What is left of a derived chord beside an override. Under a beat it is a sliver, not music. */
const SLIVER = 0.9;

function layLane(lane: LaneName, derived: readonly ChordEvent[], overrides: readonly ChordOverride[], song: Song, lattice: Lattice): LaidEvent[] {
  const fromEngine = (e: ChordEvent, range: Range): LaidEvent => ({
    start: range.start,
    end: range.end,
    kind: kindOf(e),
    chord: e.reading.chord,
    bassPc: e.bassPc,
    confidence: e.confidence,
    alternates: e.alternates,
    notesHeard: e.notesHeard,
    override: null,
  });
  if (overrides.length === 0) return derived.map((e) => fromEngine(e, e));

  const placed = settleOverrides(overrides, lattice, song.evidence.source.durationSec);
  const kept: (Range & { event: ChordEvent })[] = [];
  for (const event of derived) {
    let start = event.start;
    const pieces: Range[] = [];
    for (const p of placed) {
      if (overlap(p, event) <= EPS) continue;
      if (p.start > start + EPS) pieces.push({ start, end: p.start });
      start = Math.max(start, p.end);
    }
    if (event.end > start + EPS) pieces.push({ start, end: event.end });
    for (const piece of pieces) {
      const whole = piece.end - piece.start > event.end - event.start - EPS;
      if (whole || lattice.length(piece.start, piece.end) >= SLIVER) {
        kept.push({ ...piece, event });
        continue;
      }
      const before = placed.find((p) => Math.abs(p.end - piece.start) <= EPS);
      if (before) before.end = piece.end;
      else placed.find((p) => Math.abs(p.start - piece.end) <= EPS)!.start = piece.start;
    }
  }

  const stems = heardStems(lane, song);
  const laid = placed.map(({ override, start, end }): LaidEvent => {
    const under = derived.filter((e) => overlap(e, { start, end }) > EPS).sort((a, b) => overlap(b, { start, end }) - overlap(a, { start, end }));
    const main = under[0];
    // An edit cannot store a single note in a chord lane, so a moved or split one is read from the evidence again.
    const note = override.chord || override.origin === "typed" ? undefined : under.find((e) => kindOf(e) === "note");
    const isNote = lane === "bass" ? override.chord !== null : note !== undefined;
    const readings = main ? [main.reading, ...main.alternates] : [];
    return {
      start,
      end,
      kind: isNote ? "note" : override.chord ? "chord" : "none",
      chord: isNote ? null : override.chord,
      bassPc: lane === "bass" ? (override.chord?.bass ?? null) : note ? note.bassPc : (main?.bassPc ?? null),
      confidence: main && sameChord(main.reading.chord, override.chord) ? main.confidence : null,
      alternates: readings.filter((r) => r.chord && !sameChord(r.chord, override.chord)).slice(0, 3),
      notesHeard: song.evidence.notes ? notesDuring(song.evidence.notes, stems, start, end) : {},
      override,
    };
  });
  return [...laid, ...kept.map((k) => fromEngine(k.event, k))].sort((a, b) => a.start - b.start);
}

function heardStems(lane: LaneName, song: Song): PitchedStem[] {
  if (lane !== "combined") return [lane];
  const { stems } = song.evidence;
  return (["bass", "guitar", "piano", "other", "vocals"] as const).filter(
    (stem) => (stem !== "vocals" || song.includeVocals) && (stems === null || stems[stem].present),
  );
}

export const INSTRUMENTS = ["guitar", "piano", "bass", "other"] as const;

export const isFound = (evidence: Evidence, stem: PitchedStem): boolean => evidence.stems?.[stem].present ?? true;

/** Whether a lane is shown: as judged from the recording, unless a person corrected it. The vocals have their own switch. */
export function isShown(lane: LaneName, evidence: Evidence, edits: ChartEdits): boolean {
  if (lane === "combined") return true;
  return (lane === "vocals" ? undefined : edits.lanes?.[lane]) ?? isFound(evidence, lane);
}

/** Whether anything sounds in a lane, so that there is something to show. */
export const hasSound = (song: Song, lane: LaneName): boolean => song.lanes[lane]?.some((e) => kindOf(e) !== "none") ?? false;

export type LaidLanes = Partial<Record<LaneName, LaidEvent[]>>;

const laidSongs = new WeakMap<Song, { overrides: ChartEdits["overrides"]; lanes: LaidLanes }>();

/** Lays the edited chords over the derived ones. Lanes in which nothing ever sounds are left out. */
export function layOverrides(song: Song, overrides: ChartEdits["overrides"]): LaidLanes {
  const known = laidSongs.get(song);
  if (known && known.overrides === overrides) return known.lanes;
  const lattice = new Lattice(song.rhythm, song.evidence.source.durationSec);
  const lanes: LaidLanes = {};
  for (const lane of LANES) {
    const derived = song.lanes[lane];
    if (!derived || (lane !== "combined" && !hasSound(song, lane))) continue;
    lanes[lane] = layLane(lane, derived, overrides.filter((o) => o.lane === lane), song, lattice);
  }
  laidSongs.set(song, { overrides, lanes });
  return lanes;
}
