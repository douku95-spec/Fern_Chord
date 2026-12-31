import { getQuality } from "@fern/theory";
import type { Chord } from "../../../contracts/evidence.ts";
import type { TermId } from "./glossary.ts";

export type HarmonicFunction = "tonic" | "subdominant" | "dominant" | "other";

const mod12 = (n: number) => ((n % 12) + 12) % 12;

/** Notes of the key, counted from the tonic. In minor without the raised seventh. */
const SCALE = { major: [0, 2, 4, 5, 7, 9, 11], minor: [0, 2, 3, 5, 7, 8, 10] };

/** The third a chord has, or for power chords and suspended ones the third that the key would give it. Null when the chord does not fit the key. */
function thirdOf(q: ReturnType<typeof getQuality>, degree: number, scale: readonly number[]): "maj" | "min" | "dim" | null {
  if (q.intervals.includes(3) || q.intervals.includes(4)) return q.simple === "min" ? "min" : q.simple === "dim" ? "dim" : "maj";
  const inKey = (interval: number) => scale.includes(mod12(degree + interval));
  if (![0, 7, 10].filter((i) => q.intervals.includes(i)).every(inKey)) return null;
  return inKey(4) ? "maj" : "min";
}

/** Plain diatonic reading. Chords from outside the key are "other". */
export function harmonicFunction(chord: Chord, key: { tonic: number; mode: "major" | "minor" }): HarmonicFunction {
  const degree = mod12(chord.root - key.tonic);
  const q = getQuality(chord.quality);
  // G♯dim7, Bdim7, Ddim7 and Fdim7 are the same four notes: a dominant without its root.
  if (/^dim7?$/.test(q.id)) {
    const notes = q.intervals.map((i) => mod12(degree + i));
    if (notes.includes(11) && notes.every((n) => [2, 5, 8, 11].includes(n))) return "dominant";
  }
  const third = thirdOf(q, degree, SCALE[key.mode]);
  if (!third) return "other";
  const dominantSeventh = third === "maj" && q.standard.startsWith("7");
  const at = `${degree}${third}`;
  if (key.mode === "major") {
    if (["0maj", "4min", "9min"].includes(at) && !dominantSeventh) return "tonic";
    if (["2min", "2dim", "5maj", "5min"].includes(at) && !dominantSeventh) return "subdominant";
    if (["7maj", "11dim"].includes(at)) return "dominant";
    return "other";
  }
  if (["0min", "3maj"].includes(at) && !dominantSeventh) return "tonic";
  if (["2dim", "5min", "8maj"].includes(at) && !dominantSeventh) return "subdominant";
  if (["7maj", "7min", "10maj", "11dim"].includes(at) || (degree === 11 && q.simple === "aug")) return "dominant";
  return "other";
}

export interface ChordKind {
  id: TermId;
  name: string;
}

/** What sort of chord this is, in glossary words. */
export function chordKinds(chord: Chord): ChordKind[] {
  const { id, tier, intervals } = getQuality(chord.quality);
  const kinds: ChordKind[] = [];
  if (id === "5") kinds.push({ id: "power-chord", name: "Power chord" });
  else if (id.includes("sus")) kinds.push({ id: "suspended", name: "Suspended chord" });
  else if (tier === 1) kinds.push({ id: "triad", name: "Triad" });
  else if (!intervals.includes(10) && !intervals.includes(11) && id !== "dim7") kinds.push({ id: "added-note", name: "Added-note chord" });
  else if (tier === 2) kinds.push({ id: "seventh", name: "Seventh chord" });
  else kinds.push({ id: "extension", name: "Extended chord" });
  if (chord.bass !== chord.root) kinds.push({ id: "slash-chord", name: "Slash chord" });
  return kinds;
}
