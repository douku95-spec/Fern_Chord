import type { ChordEvent, ChordReading, DetailLevel, KeyRegion, LaneName } from "../../../contracts/evidence.ts";
import { type ChordView, type HarmonicFunction, type NoteName, harmonicFunction, noteSpoken, spellInKey, viewChord } from "./chords.ts";
import { type Position, type Song, LANE_ORDER, chosenReading, eventKey, keyAt, positionAt } from "./song.ts";

/** Which reading the user picked, by event: 0 is the engine's own, 1 to 3 the alternates. */
export type Choices = Record<string, number>;

/** One chord as the chart draws it, at the current detail level. */
export interface ChordItem {
  id: string;
  lane: LaneName;
  index: number;
  event: ChordEvent;
  key: KeyRegion;
  position: Position;
  reading: ChordReading;
  view: ChordView | null;
  /** A single held note: the contract has no chord for it, only a bass pitch class. */
  held: NoteName | null;
  fn: HarmonicFunction | null;
  unsure: boolean;
  edited: boolean;
  /** "Bar 5, beat 1, D minor 9" */
  label: string;
}

export interface Lane {
  name: LaneName;
  items: ChordItem[];
}

function toItem(song: Song, lane: LaneName, index: number, event: ChordEvent, level: DetailLevel, choices: Choices): ChordItem {
  const id = eventKey({ lane, index });
  const key = keyAt(event.start, song.chart.keys);
  const position = positionAt(event.start, song.rhythm.beats);
  const choice = choices[id] ?? 0;
  const reading = chosenReading(event, choice);
  const { chord } = reading;
  const view = chord ? viewChord(chord, key, level) : null;
  const held = !chord && event.bassPc !== null ? spellInKey(event.bassPc, key) : null;
  const edited = choice > 0;
  const unsure = event.confidence === "unsure" && !edited;
  const name = view?.spoken ?? (held ? `note ${noteSpoken(held)}` : "no chord");
  return {
    id,
    lane,
    index,
    event,
    key,
    position,
    reading,
    view,
    held,
    fn: lane === "combined" && chord ? harmonicFunction(chord, key) : null,
    unsure,
    edited,
    label: `Bar ${position.bar}, beat ${position.beat}, ${name}${unsure ? ", unsure" : ""}${edited ? ", changed by you" : ""}`,
  };
}

export function buildLanes(song: Song, level: DetailLevel, choices: Choices): Lane[] {
  return LANE_ORDER.flatMap((name) => {
    const events = song.chart.lanes[name];
    return events ? [{ name, items: events.map((e, i) => toItem(song, name, i, e, level, choices)) }] : [];
  });
}
