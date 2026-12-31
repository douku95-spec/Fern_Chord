import type { Chord, KeyRegion } from "./contract.ts";
import { letterOf, mod12, nameOnLetter, simplify } from "./pitch.ts";
import { getQuality, type Quality } from "./vocabulary.ts";

/** `spelling`, or `tonicName` before it, settles a key with two names, such as F# or Gb major. Without them the usual name is taken. */
export type Key = Pick<KeyRegion, "tonic" | "mode" | "spelling"> & { tonicName?: string };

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

/** The name of one degree above a root, such as "Db" for the b9 of C. */
export function spellDegree(rootName: string, degree: string, pc: number): string {
  return nameOnLetter(pc, letterOf(rootName) + Number(/\d+/.exec(degree)![0]) - 1);
}

/** Letter steps for a bass note that is not a chord tone. */
const BASS_STEPS = [0, 1, 1, 2, 2, 3, 3, 4, 5, 5, 6, 6];

/** F# or Gb major, and D# or Eb minor: six sharps or six flats. The other keys have one usual name. */
export function hasTwoNames(key: Pick<Key, "tonic" | "mode">): boolean {
  return mod12(key.tonic) === (key.mode === "major" ? 6 : 3);
}

export function tonicName(key: Key): string {
  if (!key.tonicName && key.spelling && hasTwoNames(key)) {
    const names = key.mode === "major" ? { sharp: "F#", flat: "Gb" } : { sharp: "D#", flat: "Eb" };
    return names[key.spelling];
  }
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
  /** Type of the following chord, if known. A minor chord before a dominant a fifth lower is written with the same sign: Abm7 Db7. */
  nextQuality?: string | null;
}

/** With three flats or more in the key, Cb stands beside Eb, Gb and Db where B would be a stranger. Fb is always written E. */
function writesCflat(key: Key): boolean {
  const relativeMajor = mod12(key.tonic + (key.mode === "minor" ? 3 : 0));
  return [1, 3, 6, 8].includes(relativeMajor) && !tonicName(key).includes("#");
}

/** The name of a major chord that is not in the key. */
function spellBorrowed(root: number, key: Key): string {
  const step = mod12(root - key.tonic);
  if (mod12(root) === 11 && step !== 11 && writesCflat(key)) return "Cb";
  return spellInKey(root, key, key.mode === "minor" ? LOWERED_STEPS_MINOR : LOWERED_STEPS);
}

/** The name of a dominant that resolves down a fifth: D#7 before G#m, Eb7 before Ab. */
function spellResolving(root: number, target: number, key: Key): string {
  const name = isDiatonic(target, key) ? spellInKey(target, key, LOWERED_STEPS) : spellBorrowed(target, key);
  return simplify(nameOnLetter(root, letterOf(name) + 4));
}

function spellMinor(root: number, { key, nextRoot, nextQuality }: SpellingContext & { key: Key }): string {
  let name = isDiatonic(root, key) ? spellInKey(root, key, LOWERED_STEPS) : MINOR_TONICS[mod12(root)]!;
  if (!isDiatonic(root, key) && nextRoot != null && mod12(nextRoot - root) === 5 && !(nextQuality && hasMinorThird(getQuality(nextQuality)))) {
    // The two of a two-five. Where the five resolves to is not known here, so it only counts when its name is the same either way.
    const five = spellBorrowed(nextRoot, key);
    if (five === spellResolving(nextRoot, nextRoot + 5, key)) name = nameOnLetter(root, letterOf(five) + 4);
  }
  // Nobody reads Cbm or E#m7.
  return simplify(name);
}

export function spellRoot(root: number, qualityId: string, context: SpellingContext = {}): string {
  const quality = getQuality(qualityId);
  const { key, nextRoot } = context;
  if (!key) return (hasMinorThird(quality) ? MINOR_TONICS : MAJOR_TONICS)[mod12(root)]!;
  if (isDiminished(quality)) return spellInKey(root, key, isDiatonic(root, key) ? LOWERED_STEPS : RAISED_STEPS);
  if (hasMinorThird(quality)) return spellMinor(root, { ...context, key });
  if (isDiatonic(root, key)) return spellInKey(root, key, LOWERED_STEPS);
  if (isDominant(quality)) {
    if (nextRoot != null && mod12(root - nextRoot) === 7) return spellResolving(root, nextRoot, key);
    return simplify(spellBorrowed(root, key));
  }
  return spellBorrowed(root, key);
}

/** A single note, as in a bass line. */
export function spellNote(pc: number, key: Key): string {
  const name = spellRoot(pc, "maj", { key });
  return isDiatonic(pc, key) ? name : simplify(name);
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
