import type { ChartEvent, ChordLabel, HeardNote } from "@fern/chart";
import type { Evidence, LaneName, PitchedStem, StemName } from "../../../contracts/evidence.ts";
import type { ChartEdits } from "../../../contracts/project.ts";
import { type ChartIndex, placeText } from "./chart-index.ts";
import { type HarmonicFunction, harmonicFunction } from "./harmony.ts";

export const LANE_NAME: Record<LaneName, string> = { combined: "Combined", guitar: "Guitar", piano: "Piano", bass: "Bass", other: "Other", vocals: "Vocals" };
export const STEM_NAME: Record<StemName, string> = { vocals: "Vocals", drums: "Drums", bass: "Bass", guitar: "Guitar", piano: "Piano", other: "Other" };

/** Stems that have no lane: judged absent, or hidden by the person. The player lets their sound follow Other. */
export function hiddenStems(evidence: Evidence | null, lanes: ChartEdits["lanes"]): StemName[] {
  const corrected: Partial<Record<StemName, boolean>> = lanes ?? {};
  return (Object.keys(evidence?.stems ?? {}) as StemName[]).filter((name) => !(corrected[name] ?? evidence!.stems![name].present));
}

/** With a capo on, the guitar and the whole band show the shapes to play. A bass or piano has no capo. */
export const showsShape = (event: ChartEvent): boolean => event.shape !== null && (event.lane === "combined" || event.lane === "guitar");

export const shownLabel = (event: ChartEvent): ChordLabel => (showsShape(event) ? event.shape! : event.label);

/** "Bar 5, beat 1, D minor 9, unsure" */
export function spokenEvent(event: ChartEvent): string {
  const label = shownLabel(event).spoken;
  const name = event.kind === "note" ? `note ${label}` : label;
  const unsure = event.confidence === "unsure" && !event.edited ? ", unsure" : "";
  return `${placeText(event.position)}, ${name}${unsure}${event.edited ? ", changed by you" : ""}`;
}

/** Role in the key, for the chords of the whole band. Chords are kept at the original pitch and keys as shown, so the key is moved back. */
export function functionOf(event: ChartEvent, index: ChartIndex): HarmonicFunction | null {
  if (event.lane !== "combined" || !event.chord) return null;
  const { tonic, mode } = index.key(event.start);
  return harmonicFunction(event.chord, { tonic: tonic - index.chart.view.transpose, mode });
}

/**
 * The bass note under a chord and who plays it: the note that the chord is named
 * from where the bass plays it, else the one that the engine decided on. An even
 * lower note is often the next chord's, played a little early.
 */
export function bassOf(event: ChartEvent): { stem: PitchedStem; note: HeardNote } | null {
  const heard = (Object.entries(event.notesHeard) as [PitchedStem, HeardNote[]][]).flatMap(([stem, notes]) => notes.map((note) => ({ stem, note })));
  // The chord is kept at the original pitch, the notes and the tones are as shown. The first tone is the root.
  const { chord, tones } = event;
  const pc = chord && tones[0] ? (chord.bass + tones[0].pc - chord.root + 12) % 12 : null;
  const own = heard.filter(({ stem, note }) => stem === "bass" && note.midi % 12 === pc);
  const named = own.length ? own : heard.filter(({ note }) => note.name.replace(/-?\d+$/, "") === event.bass);
  return (named.length ? named : heard).reduce<(typeof heard)[number] | null>((low, one) => (low && low.note.midi <= one.note.midi ? low : one), null);
}
