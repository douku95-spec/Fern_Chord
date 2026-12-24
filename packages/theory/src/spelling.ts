import type { Chord, KeyRegion } from "./contract.ts";
import { letterOf, mod12, nameOnLetter, simplify } from "./pitch.ts";
import { getQuality, type Quality } from "./vocabulary.ts";

/** `tonicName` settles a key with two names, such as F# or Gb major. Without it the usual name is taken. */
export type Key = Pick<KeyRegion, "tonic" | "mode"> & { tonicName?: string };

const MAJOR_TONICS = ["C", "Db", "D", "Eb", "E", "F", "Gb", "G", "Ab", "A", "Bb", "B"];
const MINOR_TONICS = ["C", "C#", "D", "Eb", "E", "F", "F#", "G", "G#", "A", "Bb", "B"];

const DIATONIC = {
  major: [0, 2, 4, 5, 7, 9, 11],
  /** Natural minor. The raised 6th and 7th are handled as chromatic steps on the same letter. */
  minor: [0, 2, 3, 5, 7, 8, 10],
} as const;

/** Letter steps above the tonic for each semitone, when a chord borrows or approaches from above. */
const LOWERED_STEPS = [0, 1, 1, 2, 2, 3, 4, 4, 5, 5, 6, 6];
/** In minor, a major chord a half step under the tonic is a flat one: Abmaj7 in A minor, not G#maj7. */
const LOWERED_STEPS_MINOR = [...LOWERED_STEPS.slice(0, 11), 7];
/** The same for chords that push upwards: leading-tone diminished and half-diminished chords. */
const RAISED_STEPS = [0, 0, 1, 1, 2, 3, 3, 4, 4, 5, 6, 6];

/** Letter steps above the root for each degree name in the catalog. */
const DEGREE_STEPS: Record<string, number> = {
  "1": 0, "b9": 1, "2": 1, "9": 1, "#9": 1, "b3": 2, "3": 2, "4": 3, "11": 3, "#11": 3,
  "b5": 4, "5": 4, "#5": 4, "6": 5, "b13": 5, "13": 5, "bb7": 6, "b7": 6, "7": 6,
};

/** Letter steps for a bass note that is not a chord tone. */
const BASS_STEPS = [0, 1, 1, 2, 2, 3, 3, 4, 5, 5, 6, 6];

export function tonicName(key: Key): string {
  return key.tonicName ?? (key.mode === "major" ? MAJOR_TONICS : MINOR_TONICS)[mod12(key.tonic)]!;
}

export function keyName(key: Key): string {
  return `${tonicName(key)} ${key.mode}`;
}

export function isDiatonic(pc: number, key: Key): boolean {
  return (DIATONIC[key.mode] as readonly number[]).includes(mod12(pc - key.tonic));
}

export function hasMinorThird(quality: Quality): boolean {
  return quality.intervals.includes(3) && !quality.intervals.includes(4);
}

function isDiminished(quality: Quality): boolean {
  return hasMinorThird(quality) && quality.intervals.includes(6);
}

function isDominant(quality: Quality): boolean {
  return quality.intervals.includes(10) && !hasMinorThird(quality);
}

/** A key's name for any note, the way a chart would write a chord on it. */
function spellInKey(pc: number, key: Key, steps: readonly number[]): string {
  const name = nameOnLetter(pc, letterOf(tonicName(key)) + steps[mod12(pc - key.tonic)]!);
  return isDiatonic(pc, key) ? name : simplify(name);
}

export interface SpellingContext {
  key?: Key | null;
  /** Root of the following chord. Settles F# or Gb for dominants, which resolve down a fifth or a half step. */
  nextRoot?: number | null;
}

export function spellRoot(root: number, qualityId: string, context: SpellingContext = {}): string {
  const quality = getQuality(qualityId);
  const { key, nextRoot } = context;
  if (!key) return (hasMinorThird(quality) ? MINOR_TONICS : MAJOR_TONICS)[mod12(root)]!;
  if (isDiatonic(root, key)) return spellInKey(root, key, LOWERED_STEPS);
  if (isDiminished(quality)) return spellInKey(root, key, RAISED_STEPS);
  if (isDominant(quality) && nextRoot != null && mod12(root - nextRoot) === 7) {
    const target = spellInKey(nextRoot, key, LOWERED_STEPS);
    return simplify(nameOnLetter(root, letterOf(target) + 4));
  }
  if (hasMinorThird(quality)) return MINOR_TONICS[mod12(root)]!;
  return spellInKey(root, key, key.mode === "minor" ? LOWERED_STEPS_MINOR : LOWERED_STEPS);
}

export interface ChordTone {
  pc: number;
  /** Spelled by letter from the root: the 3rd of D7 is F#, the b9 of C7 is Db. */
  name: string;
  degree: string;
  /** Semitones above the root. */
  interval: number;
}

/** Every tone of the chord in catalog order. A slash bass that is not a chord tone is not included. */
export function chordTones(chord: Chord, context: SpellingContext & { rootName?: string } = {}): ChordTone[] {
  const quality = getQuality(chord.quality);
  const rootLetter = letterOf(context.rootName ?? spellRoot(chord.root, chord.quality, context));
  return quality.intervals.map((interval, i) => {
    const pc = mod12(chord.root + interval);
    const degree = quality.degrees[i]!;
    return { pc, degree, interval, name: nameOnLetter(pc, rootLetter + DEGREE_STEPS[degree]!) };
  });
}

/** Chord tones keep their letter; other basses follow the key. Double accidentals are simplified. */
export function spellBass(chord: Chord, rootName: string, key?: Key | null): string {
  const interval = mod12(chord.bass - chord.root);
  const quality = getQuality(chord.quality);
  const index = quality.intervals.indexOf(interval);
  if (index < 0 && key && isDiatonic(chord.bass, key)) return spellInKey(chord.bass, key, LOWERED_STEPS);
  const steps = index < 0 ? BASS_STEPS[interval]! : DEGREE_STEPS[quality.degrees[index]!]!;
  const name = nameOnLetter(chord.bass, letterOf(rootName) + steps);
  return index < 0 || name.length > 2 ? simplify(name) : name;
}
