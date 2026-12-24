import type { Chord } from "./contract.ts";
import { mod12, pitchClassOf } from "./pitch.ts";
import { spellRoot, type SpellingContext } from "./spelling.ts";
import { getQuality, nearestQuality, QUALITIES } from "./vocabulary.ts";

export type HarteResult =
  | {
      ok: true;
      /** Null for "N". */
      chord: Chord | null;
      /** False when the label had no exact match and the nearest catalog chord was used. */
      exact: boolean;
    }
  | { ok: false; message: string };

const BASS_DEGREES = ["1", "b2", "2", "b3", "3", "4", "b5", "5", "b6", "6", "b7", "7"] as const;
const DEGREE_INTERVALS = [0, 2, 4, 5, 7, 9, 11] as const;

/** Shorthands from the Harte paper and mir_eval, as semitones. */
const SHORTHANDS: Record<string, number[]> = {
  "": [0, 4, 7], maj: [0, 4, 7], min: [0, 3, 7], dim: [0, 3, 6], aug: [0, 4, 8],
  sus2: [0, 2, 7], sus4: [0, 5, 7], "1": [0], "5": [0, 7],
  maj6: [0, 4, 7, 9], min6: [0, 3, 7, 9], "6": [0, 4, 7, 9],
  maj7: [0, 4, 7, 11], min7: [0, 3, 7, 10], "7": [0, 4, 7, 10], minmaj7: [0, 3, 7, 11],
  dim7: [0, 3, 6, 9], hdim7: [0, 3, 6, 10], hdim: [0, 3, 6, 10],
  maj9: [0, 2, 4, 7, 11], min9: [0, 2, 3, 7, 10], "9": [0, 2, 4, 7, 10],
  maj11: [0, 2, 4, 7, 11], min11: [0, 2, 3, 5, 7, 10], "11": [0, 2, 4, 5, 7, 10],
  maj13: [0, 2, 4, 7, 9, 11], min13: [0, 2, 3, 5, 7, 9, 10], "13": [0, 2, 4, 7, 9, 10],
};

const byHarte = new Map(QUALITIES.map((q) => [q.harte, q.id]));

function degreeInterval(text: string): number | null {
  const match = /^([b#]*)(\d{1,2})$/.exec(text);
  if (!match) return null;
  const degree = Number(match[2]);
  if (degree < 1 || degree > 13) return null;
  const accidental = match[1]!;
  const shift = accidental.split("").reduce((sum, c) => sum + (c === "b" ? -1 : 1), 0);
  return mod12(DEGREE_INTERVALS[(degree - 1) % 7]! + shift);
}

export function toHarte(chord: Chord | null, context: SpellingContext = {}): string {
  if (!chord) return "N";
  const interval = mod12(chord.bass - chord.root);
  const bass = interval === 0 ? "" : `/${BASS_DEGREES[interval]}`;
  return `${spellRoot(chord.root, chord.quality, context)}:${getQuality(chord.quality).harte}${bass}`;
}

/** Read a chord model's label. Chords outside the catalog become the nearest one, marked inexact. */
export function parseHarte(label: string): HarteResult {
  const text = label.trim();
  if (text === "N" || text === "N.C.") return { ok: true, chord: null, exact: true };
  if (text === "X" || text === "") return { ok: false, message: "The label marks an unknown chord." };
  const match = /^([A-G][#b]*)(?::([^/]*))?(?:\/(.+))?$/.exec(text);
  const root = match && pitchClassOf(match[1]!);
  if (!match || root === null) return { ok: false, message: `"${label}" is not a Harte chord label.` };

  const bassInterval = match[3] === undefined ? 0 : degreeInterval(match[3]);
  if (bassInterval === null) return { ok: false, message: `"${match[3]}" in "${label}" is not a bass degree.` };
  const bass = mod12(root + bassInterval);

  const body = match[2] ?? "";
  const known = byHarte.get(body || "maj");
  if (known) return { ok: true, chord: { root, quality: known, bass }, exact: true };

  const parts = /^([a-z]*\d*)(?:\(([^)]*)\))?$/.exec(body);
  const base = parts && (parts[1] === "" && parts[2] !== undefined ? [0] : SHORTHANDS[parts[1]!]);
  if (!parts || !base) return { ok: false, message: `"${body}" in "${label}" is not a chord type Fern Chord knows.` };
  const intervals = new Set(base);
  for (const item of (parts[2] ?? "").split(",").map((s) => s.trim()).filter(Boolean)) {
    const omitted = item.startsWith("*");
    const interval = degreeInterval(omitted ? item.slice(1) : item);
    if (interval === null) return { ok: false, message: `"${item}" in "${label}" is not a chord degree.` };
    if (omitted) intervals.delete(interval);
    else intervals.add(interval);
  }
  const { quality, exact } = nearestQuality(intervals);
  return { ok: true, chord: { root, quality: quality.id, bass }, exact };
}
