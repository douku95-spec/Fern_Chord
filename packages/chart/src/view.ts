import { atDetail, hasTwoNames, transpose, type NotationStyle } from "@fern/theory";
import type {
  Chord, ChartEdits, ChordOverride, Confidence, Evidence, KeyRegion, LaneName, MeterRegion, PitchedStem, ViewSettings,
} from "./contract.ts";
import { keyLabel, nameKeys, Namer, type ChordLabel, type HeardNote, type NamedKey, type ToneLabel } from "./names.ts";
import { EPS, hasPickup, lastAtOrBefore, Lattice, type Rhythm } from "./rhythm.ts";
import { deriveSong, hasSound, INSTRUMENTS, isFound, isShown, LANES, layOverrides, type LaidEvent, type Song } from "./song.ts";

/** A place in the music, as a musician counts it. */
export interface Position {
  /** Printed bar number. 0 is a pickup bar. */
  bar: number;
  /** 1 is the downbeat; 2.5 is halfway through beat 2. */
  beat: number;
}

export interface ChartReading {
  /** Deep and at the original pitch: what an edit stores. */
  chord: Chord;
  label: ChordLabel;
  /** Guitar shape with the capo on, or null without a capo. */
  shape: ChordLabel | null;
  score: number;
}

export interface ChartEvent {
  /** Lane and start, "combined@12.480". The same after an edit or a new pass as long as the start stays. */
  id: string;
  lane: LaneName;
  start: number;
  end: number;
  /** Null before the first beat. */
  position: Position | null;
  /** Length in counted beats. */
  beats: number;
  /** "note" is a single held note, "none" is N.C. */
  kind: "chord" | "note" | "none";
  /** Deep and at the original pitch: what edits store. Null unless kind is "chord". */
  chord: Chord | null;
  /** The held note, 0 to 11 at the original pitch. Null unless kind is "note". */
  note: number | null;
  /** At the chosen detail level and transposition. For a "note" the name of the note. */
  label: ChordLabel;
  shape: ChordLabel | null;
  /** Tones of the chord as shown, root first. */
  tones: ToneLabel[];
  /** Lowest note heard, as shown. Null when nothing was. */
  bass: string | null;
  /** How sure the engine is of this chord. Null for a chord it did not come up with itself. */
  confidence: Confidence | null;
  /** How a person changed this block, or null. */
  edited: ChordOverride["origin"] | null;
  overrideId: string | null;
  /** Up to three, best first. After an edit the engine's own reading is among them. */
  alternates: ChartReading[];
  notesHeard: Partial<Record<PitchedStem, HeardNote[]>>;
}

export interface ChartLane {
  name: LaneName;
  /** Back to back, from the start of the song to its end. */
  events: ChartEvent[];
}

export interface ChartBar {
  /** Place in `chart.bars`. */
  index: number;
  /** As printed. 0 for a pickup. */
  number: number;
  start: number;
  end: number;
  /** Times of the beats. */
  beats: number[];
  /** Beat number of the first beat: above 1 only in a pickup. */
  firstBeat: number;
  /** The time signature. A pickup or a short bar has fewer beats than this. */
  beatsPerBar: number;
  beatUnit: MeterRegion["beatUnit"];
  /** True where the time signature is printed. */
  meterChange: boolean;
  /** The key that starts in this bar, if one does. */
  keyChange: ChartKey | null;
  /** The section that starts in this bar, if one does. */
  sectionStart: ChartSection | null;
}

export interface ChartMeter {
  start: number;
  end: number;
  beatsPerBar: number;
  beatUnit: MeterRegion["beatUnit"];
  /** True when a person set it, false when it was detected. */
  edited: boolean;
}

export interface ChartKey {
  start: number;
  end: number;
  /** Transposed, like everything shown. */
  tonic: number;
  mode: KeyRegion["mode"];
  /** Which name is shown where the key has two, such as F♯ or G♭ major. Absent for the other keys. */
  spelling?: KeyRegion["spelling"];
  /** "D♭ major" */
  text: string;
  /** "Db major" */
  plain: string;
  spoken: string;
  /** Key of the guitar shapes, "A major", or null without a capo. */
  shapes: string | null;
  edited: boolean;
}

export interface ChartSection {
  id: string;
  label: string;
  start: number;
  end: number;
}

/** An instrument that can have a lane, for a switch per instrument. The vocals have their own switch. */
export interface ChartInstrument {
  name: (typeof INSTRUMENTS)[number];
  /** Judged to play in the recording. */
  found: boolean;
  /** Its lane is in `lanes`. */
  shown: boolean;
  /** Something was heard, so the lane can be shown. */
  heard: boolean;
}

export interface Chart {
  durationSec: number;
  /** Quarter notes per minute. */
  tempoBpm: number;
  /** Offset of the recording from A440. */
  tuningCents: number;
  /** True until the instruments have been read: only the combined lane, from the quick sketch. */
  provisional: boolean;
  includeVocals: boolean;
  view: ViewSettings;
  /** Combined first. Lanes of instruments that are not there, or that a person hid, are left out. */
  lanes: ChartLane[];
  /** Empty while `provisional`. */
  instruments: ChartInstrument[];
  bars: ChartBar[];
  meters: ChartMeter[];
  keys: ChartKey[];
  sections: ChartSection[];
  /** Working data for the edit functions. Not for display, and not to be stored. */
  song: Song;
}

export function emptyEdits(): ChartEdits {
  return { schemaVersion: 1, revision: 0, includeVocals: false, overrides: [], meters: [], beats: null, keys: null, sections: [] };
}

export const DEFAULT_VIEW: ViewSettings = { detail: "deep", transpose: 0, capo: 0 };

const clamp = (n: number, low: number, high: number) => Math.min(high, Math.max(low, Math.round(n) || 0));

function buildMeters(rhythm: Rhythm): ChartMeter[] {
  const meters: ChartMeter[] = [];
  for (const { start, end, beatsPerBar, beatUnit, edited } of rhythm.bars) {
    const last = meters.at(-1);
    if (last && last.beatsPerBar === beatsPerBar && last.beatUnit === beatUnit && last.edited === edited) last.end = end;
    else meters.push({ start, end, beatsPerBar, beatUnit, edited });
  }
  return meters;
}

/** Puts sections on the bar lines and keeps them in order without overlaps. */
function buildSections(edits: ChartEdits, rhythm: Rhythm, duration: number): ChartSection[] {
  const lines = [...rhythm.bars.map((bar) => bar.start), duration];
  const nearest = (time: number) => lines.reduce((best, t) => (Math.abs(t - time) < Math.abs(best - time) ? t : best));
  const sections: ChartSection[] = [];
  for (const { id, label, start, end } of [...edits.sections].sort((a, b) => a.start - b.start)) {
    const from = Math.max(nearest(start), sections.at(-1)?.end ?? 0);
    // A section left without a bar after a change of meter keeps the bar it starts in.
    const to = Math.max(nearest(end), lines.find((t) => t > from + EPS) ?? duration);
    if (to > from + EPS) sections.push({ id, label, start: from, end: to });
  }
  return sections;
}

function buildBars(rhythm: Rhythm, keys: ChartKey[], sections: ChartSection[]): ChartBar[] {
  const pickup = hasPickup(rhythm.bars);
  const changes = keys.filter((k, i) => k.text !== keys[i - 1]?.text);
  return rhythm.bars.map((bar, index) => {
    const before = rhythm.bars[index - 1];
    const inside = (time: number) => (index === 0 || time >= bar.start - EPS) && time < bar.end - EPS;
    return {
      index,
      number: pickup ? index : index + 1,
      start: bar.start,
      end: bar.end,
      beats: bar.beats.map((b) => b.time),
      firstBeat: pickup && index === 0 ? bar.beatsPerBar - bar.beats.length + 1 : 1,
      beatsPerBar: bar.beatsPerBar,
      beatUnit: bar.beatUnit,
      meterChange: !before || before.beatsPerBar !== bar.beatsPerBar || before.beatUnit !== bar.beatUnit,
      keyChange: changes.findLast((k) => inside(k.start)) ?? null,
      sectionStart: sections.find((s) => inside(s.start)) ?? null,
    };
  });
}

/** Bar and beat of a time. Null before the first beat. */
function locate(bars: readonly ChartBar[], starts: readonly number[], time: number): Position | null {
  const bar = bars[lastAtOrBefore(starts, time)];
  if (!bar) return null;
  const i = lastAtOrBefore(bar.beats, time);
  const [a, b] = [bar.beats[i]!, bar.beats[i + 1] ?? bar.end];
  const share = Math.min(0.99, Math.max(0, (time - a) / (b - a)));
  return { bar: bar.number, beat: bar.firstBeat + i + (share < 0.02 ? 0 : Math.round(share * 100) / 100) };
}

/**
 * Everything the screens show, from the evidence, a person's edits and the view
 * settings. The same input always gives the same chart. Only a new evidence
 * object or an edit to the rhythm, the keys or the vocals switch runs the
 * engine again (about 0.15 s for a four-minute song); everything else,
 * transposing and the capo included, reuses what it found.
 */
export function buildChart(evidence: Evidence, edits: ChartEdits, view: ViewSettings, style: NotationStyle = {}): Chart {
  const song = deriveSong(evidence, edits);
  const laid = layOverrides(song, edits.overrides);
  const { rhythm } = song;
  const duration = evidence.source.durationSec;
  const semitones = clamp(view.transpose, -12, 12);
  const capo = clamp(view.capo, 0, 11);

  const named = nameKeys(song.keys, semitones);
  const shapeKeys = capo ? nameKeys(song.keys, semitones - capo) : null;
  const keys = named.map((k, i): ChartKey => ({
    start: k.start,
    end: k.end,
    tonic: k.tonic,
    mode: k.mode,
    ...(hasTwoNames(k) && { spelling: k.tonicName.endsWith("#") ? "sharp" : "flat" }),
    ...keyLabel(k),
    shapes: shapeKeys && keyLabel(shapeKeys[i]!).text,
    edited: (edits.keys ?? []).some((e) => Math.abs(e.start - k.start) <= EPS && Math.abs(e.end - k.end) <= EPS),
  }));
  const sections = buildSections(edits, rhythm, duration);
  const bars = buildBars(rhythm, keys, sections);
  const barStarts = bars.map((bar) => bar.start);
  const lattice = new Lattice(rhythm, duration);
  const namer = new Namer(style);

  const shown = (chord: Chord | null, by: number) => transpose(atDetail(chord, view.detail), by);
  const buildLane = (lane: LaneName, events: readonly LaidEvent[]): ChartEvent[] => {
    let keyIndex = 0;
    return events.map((e, i) => {
      while (keyIndex < named.length - 1 && named[keyIndex + 1]!.start <= e.start + EPS) keyIndex++;
      const key = named[keyIndex]!;
      const shapeKey = shapeKeys?.[keyIndex] ?? null;
      const next = (by: number) => transpose(events[i + 1]?.chord ?? null, by);
      const name = (chord: Chord | null, by: number, inKey: NamedKey): ChordLabel =>
        e.kind === "note" && !chord ? namer.note((((e.bassPc! + by) % 12) + 12) % 12, inKey) : namer.chord(shown(chord, by), inKey, next(by));
      const chord = shown(e.chord, semitones);
      const heard = namer.heard(chord, key, next(semitones));
      return {
        id: `${lane}@${e.start.toFixed(3)}`,
        lane,
        start: e.start,
        end: e.end,
        position: locate(bars, barStarts, e.start),
        beats: Math.round(lattice.length(e.start, e.end) * 100) / 100,
        kind: e.kind,
        chord: e.chord,
        note: e.kind === "note" ? e.bassPc : null,
        label: name(e.chord, semitones, key),
        shape: shapeKey && name(e.chord, semitones - capo, shapeKey),
        tones: chord ? namer.tones(chord, key, next(semitones)) : [],
        bass: e.bassPc === null ? null : namer.bassNote((((e.bassPc + semitones) % 12) + 12) % 12, chord, key, next(semitones)),
        confidence: e.confidence,
        edited: e.override?.origin ?? null,
        overrideId: e.override?.id ?? null,
        alternates: e.alternates.flatMap((r) =>
          r.chord
            ? [{
                chord: r.chord,
                label: namer.chord(shown(r.chord, semitones), key, next(semitones)),
                shape: shapeKey && namer.chord(shown(r.chord, semitones - capo), shapeKey, next(semitones - capo)),
                score: r.score,
              }]
            : [],
        ),
        notesHeard: Object.fromEntries(
          Object.entries(e.notesHeard).map(([stem, notes]) => [stem, notes.map((midi) => heard(midi + semitones))]),
        ),
      };
    });
  };

  return {
    durationSec: duration,
    tempoBpm: rhythm.tempoBpm,
    tuningCents: evidence.source.tuningCents,
    provisional: evidence.notes === null,
    includeVocals: edits.includeVocals,
    view: { detail: view.detail, transpose: semitones, capo },
    instruments: evidence.notes === null ? [] : INSTRUMENTS.map((name) => {
      const heard = hasSound(song, name);
      return { name, found: isFound(evidence, name), shown: heard && isShown(name, evidence, edits), heard };
    }),
    lanes: LANES.flatMap((name) => (laid[name] && isShown(name, evidence, edits) ? [{ name, events: buildLane(name, laid[name]) }] : [])),
    bars,
    meters: buildMeters(rhythm),
    keys,
    sections,
    song,
  };
}

// --- Looking things up -------------------------------------------------------

export function laneOf(chart: Chart, name: LaneName): ChartLane | null {
  return chart.lanes.find((lane) => lane.name === name) ?? null;
}

/** The block that sounds at a time, or null when the lane is not there. */
export function eventAt(chart: Chart, lane: LaneName, time: number): ChartEvent | null {
  const events = laneOf(chart, lane)?.events;
  if (!events?.length) return null;
  return events[Math.max(0, lastAtOrBefore(events.map((e) => e.start), time))]!;
}

export function barAt(chart: Chart, time: number): ChartBar {
  return chart.bars[Math.max(0, lastAtOrBefore(chart.bars.map((bar) => bar.start), time))]!;
}

export function positionAt(chart: Chart, time: number): Position | null {
  return locate(chart.bars, chart.bars.map((bar) => bar.start), time);
}

export function keyAtTime(chart: Chart, time: number): ChartKey {
  return chart.keys.findLast((k) => k.start <= time + EPS) ?? chart.keys[0]!;
}

/** What a bar holds, for drawing it: one entry per chord that sounds in it. */
export interface BarCell {
  event: ChartEvent;
  /** Beats after the bar line, 0 for a chord on the bar line. */
  offset: number;
  /** Length within this bar, in beats. */
  beats: number;
  /** True when the chord started in an earlier bar. */
  held: boolean;
}

export function barCells(chart: Chart, bar: ChartBar, lane: LaneName = "combined"): BarCell[] {
  const events = laneOf(chart, lane)?.events ?? [];
  const at = (time: number) => {
    const i = Math.max(0, lastAtOrBefore(bar.beats, time));
    const [a, b] = [bar.beats[i]!, bar.beats[i + 1] ?? bar.end];
    return i + Math.round(Math.min(1, Math.max(0, (time - a) / (b - a))) * 100) / 100;
  };
  const cells: BarCell[] = [];
  for (const event of events) {
    if (event.end <= bar.start + EPS) continue;
    if (event.start >= bar.end - EPS) break;
    const held = event.start < bar.start - EPS;
    const offset = held ? 0 : at(event.start);
    cells.push({ event, offset, beats: (event.end >= bar.end - EPS ? bar.beats.length : at(event.end)) - offset, held });
  }
  return cells;
}

/** The bars split where a section starts or ends. Bars outside every section come with `section: null`. */
export function barsBySection(chart: Chart): { section: ChartSection | null; bars: ChartBar[] }[] {
  const groups: { section: ChartSection | null; bars: ChartBar[] }[] = [];
  for (const bar of chart.bars) {
    const section = chart.sections.find((s) => bar.start >= s.start - EPS && bar.start < s.end - EPS) ?? null;
    const last = groups.at(-1);
    if (last && last.section === section) last.bars.push(bar);
    else groups.push({ section, bars: [bar] });
  }
  return groups;
}
