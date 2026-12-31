import { atDetail, parseChord, sameChord, transpose } from "@fern/theory";
import type { Chord, ChartEdits, ChordOverride, LaneName, PitchedStem } from "./contract.ts";
import { EPS, Lattice } from "./rhythm.ts";
import { hasSound, isFound } from "./song.ts";
import type { Chart, ChartEvent, ChartReading } from "./view.ts";
import { laneOf } from "./view.ts";

/**
 * `message` is ready to show: what is wrong and what to do. So is `note`, for an
 * edit that worked but not quite as asked. `suggestion` is the closest chord
 * that can be typed instead. An edit that changes nothing gives back the same
 * `edits`.
 */
export type EditResult = { ok: true; edits: ChartEdits; note?: string } | { ok: false; message: string; suggestion?: string };

export const done = (edits: ChartEdits, note?: string): EditResult => ({ ok: true, edits, ...(note && { note }) });
export const refuse = (message: string): EditResult => ({ ok: false, message });

export function nextId(prefix: string, taken: readonly { id: string }[]): string {
  let highest = 0;
  for (const { id } of taken) if (id.startsWith(prefix)) highest = Math.max(highest, Number(id.slice(prefix.length)) || 0);
  return `${prefix}${highest + 1}`;
}

type Block = Pick<ChordOverride, "start" | "end" | "chord" | "origin">;

/**
 * Puts new blocks in a lane, back to back. Older overrides under them are cut
 * back or removed. They count where the chart shows them, which after a change
 * of tempo is not quite where they are stored, so no slivers are left behind.
 */
function place(edits: ChartEdits, chart: Chart, lane: LaneName, blocks: readonly Block[]): ChartEdits {
  const start = blocks[0]!.start;
  const end = blocks.at(-1)!.end;
  const shown = new Map(laneOf(chart, lane)?.events.flatMap((e) => (e.overrideId ? [[e.overrideId, e] as const] : [])));
  const overrides: ChordOverride[] = [];
  const add = (o: Omit<ChordOverride, "id">, id?: string) =>
    overrides.push({ id: id ?? nextId("c", [...edits.overrides, ...overrides]), ...o });
  for (const old of edits.overrides) {
    const at = shown.get(old.id) ?? old;
    const clear = (o: { start: number; end: number }) => o.end <= start + EPS || o.start >= end - EPS;
    if (old.lane !== lane || (clear(at) && clear(old))) {
      overrides.push(old);
      continue;
    }
    const { id, ...rest } = old;
    const left = { ...rest, start: at.start, end: Math.min(at.end, start) };
    const right = { ...rest, start: Math.max(at.start, end), end: at.end };
    const keepsLeft = left.end > left.start + EPS;
    if (keepsLeft) add(left, id);
    if (right.end > right.start + EPS) add(right, keepsLeft ? undefined : id);
  }
  for (const block of blocks) add({ lane, ...block });
  overrides.sort((a, b) => a.lane.localeCompare(b.lane) || a.start - b.start);
  return { ...edits, overrides };
}

/** The bass lane holds single notes. An override has no field for a note, so there it is stored as the root of a plain chord. */
const bassNote = (pc: number): Chord => ({ root: pc, quality: "maj", bass: pc });

const stored = (event: ChartEvent): Chord | null => (event.lane === "bass" && event.note !== null ? bassNote(event.note) : event.chord);

const latticeOf = (chart: Chart) => new Lattice(chart.song.rhythm, chart.durationSec);

/**
 * Types over a chord. The text is read as the chart shows it: transposed, and
 * with `as: "shape"` as the guitar shape above the capo. "N.C." clears the block.
 */
export function retype(edits: ChartEdits, chart: Chart, event: ChartEvent, text: string, options: { as?: "sounding" | "shape" } = {}): EditResult {
  if (!text.trim()) return refuse("Type a chord such as Dm7, or N.C. for no chord.");
  const read = parseChord(text);
  if (!read.ok) return read;
  const { transpose: up, capo } = chart.view;
  const chord = transpose(read.chord, (options.as === "shape" ? capo : 0) - up);
  if (event.lane === "bass") {
    if (chord && (chord.quality !== "maj" || chord.bass !== chord.root)) {
      return refuse("The bass lane holds single notes. Type a note such as Eb, or N.C. for silence.");
    }
    if ((chord?.root ?? null) === event.note) return done(edits);
  } else if (event.kind !== "note" && sameChord(chord, atDetail(event.chord, chart.view.detail))) return done(edits, read.note);
  return done(place(edits, chart, event.lane, [{ start: event.start, end: event.end, chord, origin: "typed" }]), read.note);
}

/** Takes one of `event.alternates` as the chord. */
export function chooseAlternate(edits: ChartEdits, chart: Chart, event: ChartEvent, reading: ChartReading): EditResult {
  if (sameChord(reading.chord, event.chord)) return done(edits);
  return done(place(edits, chart, event.lane, [{ start: event.start, end: event.end, chord: reading.chord, origin: "alternate" }]));
}

/** Cuts a block in two at the beat closest to a time. Both halves keep the chord. */
export function split(edits: ChartEdits, chart: Chart, event: ChartEvent, time: number): EditResult {
  const places = latticeOf(chart).between(event.start, event.end);
  if (places.length === 0) return refuse("This chord is too short to split. Drag its edge to make it longer first.");
  const at = closest(places, time);
  const half = { chord: stored(event), origin: "split" as const };
  return done(place(edits, chart, event.lane, [{ ...half, start: event.start, end: at }, { ...half, start: at, end: event.end }]));
}

/** Makes one block from two, and from everything between them. The chord of `keep` stays. */
export function merge(edits: ChartEdits, chart: Chart, keep: ChartEvent, other: ChartEvent): EditResult {
  if (keep.lane !== other.lane) return refuse("Only chords in the same lane can be merged.");
  if (keep.id === other.id) return refuse("Choose two chords to merge.");
  const block = { start: Math.min(keep.start, other.start), end: Math.max(keep.end, other.end), chord: stored(keep), origin: "merge" as const };
  return done(place(edits, chart, keep.lane, [block]));
}

/**
 * Moves the line between a block and its neighbour to the closest beat on the
 * side it is dragged to. Both keep at least one beat, or half of one when there
 * is no beat between them.
 */
export function moveBoundary(edits: ChartEdits, chart: Chart, event: ChartEvent, edge: "start" | "end", time: number): EditResult {
  const events = laneOf(chart, event.lane)?.events ?? [];
  const i = events.findIndex((e) => e.id === event.id);
  const left = edge === "start" ? events[i - 1] : event;
  const right = edge === "start" ? event : events[i + 1];
  if (i < 0 || !left || !right) return refuse(edge === "start" ? "This is where the song starts." : "This is where the song ends.");
  // A chord that starts off the beat has beats on both sides of its line.
  const places = latticeOf(chart).between(left.start, right.end).filter((t) => (time < left.end ? t < left.end : t > left.end));
  const at = places.length ? closest([...places, left.end], time) : left.end;
  if (Math.abs(at - left.end) <= EPS) return done(edits);
  return done(
    place(edits, chart, event.lane, [
      { start: left.start, end: at, chord: stored(left), origin: "drag" },
      { start: at, end: right.end, chord: stored(right), origin: "drag" },
    ]),
  );
}

function closest(places: readonly number[], time: number): number {
  return places.reduce((best, t) => (Math.abs(t - time) < Math.abs(best - time) ? t : best));
}

/** Drops the edit on a block, so the chart shows what the engine hears again. */
export function revert(edits: ChartEdits, event: ChartEvent): EditResult {
  if (!event.overrideId) return done(edits);
  return done({ ...edits, overrides: edits.overrides.filter((o) => o.id !== event.overrideId) });
}

/** L6: whether the vocals count as harmony. */
export function setVocals(edits: ChartEdits, includeVocals: boolean): EditResult {
  return done(edits.includeVocals === includeVocals ? edits : { ...edits, includeVocals });
}

/**
 * L8: shows an instrument that was judged absent, or hides one that is wrong.
 * Null goes back to what was found. The combined lane stays the same, and the
 * edits in a hidden lane come back with it.
 */
export function showLane(edits: ChartEdits, chart: Chart, name: PitchedStem, on: boolean | null): EditResult {
  if (name === "vocals") return refuse("The vocals have their own switch. Count them as harmony to see their lane.");
  const { evidence } = chart.song;
  const found = isFound(evidence, name);
  if (on && !found) {
    if (!evidence.notes) return refuse("The instruments are still being read. Try again when that is done.");
    const instrument = name === "other" ? "other instruments" : name;
    if (!hasSound(chart.song, name)) return refuse(`No notes were heard from the ${instrument}, so there is no lane to show.`);
  }
  const { lanes: { [name]: before, ...others } = {}, ...rest } = edits;
  const after = on === found ? null : on;
  if ((before ?? null) === after) return done(edits);
  const lanes = after === null ? others : { ...others, [name]: after };
  return done(Object.keys(lanes).length ? { ...rest, lanes } : rest);
}
