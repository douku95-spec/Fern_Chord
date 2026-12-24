/**
 * Chord display: names, spelling and harmonic function.
 *
 * Everything the interface shows about a chord goes through this file, so it can
 * be swapped for @fern/theory in Phase 1. Keep the exported signatures.
 */
import catalog from "../../../contracts/chord-qualities.json" with { type: "json" };
import type { Chord, DetailLevel, KeyRegion } from "../../../contracts/evidence.ts";

export interface NoteName {
  letter: string;
  /** -2 double flat, -1 flat, 0 natural, 1 sharp, 2 double sharp. */
  accidental: number;
}

export interface ChordView {
  root: NoteName;
  /** Set on the baseline after the root: "m", "maj", "dim" or "aug". */
  base: string;
  /** Set raised: "9", "7♭9", "13sus4". */
  raised: string;
  bass: NoteName | null;
  /** Plain text with true accidentals: "D♭maj7♯11/F". */
  text: string;
  /** For screen readers: "D flat major 7 sharp 11 over F". */
  spoken: string;
}

export interface ChordTone {
  pc: number;
  note: NoteName;
  /** "R", "♭3", "5", "♯11". */
  degree: string;
}

export type HarmonicFunction = "tonic" | "subdominant" | "dominant" | "other";

type Key = Pick<KeyRegion, "tonic" | "mode">;
type Quality = (typeof catalog.qualities)[number];

const qualities = new Map<string, Quality>(catalog.qualities.map((q) => [q.id, q]));
const LETTERS = ["C", "D", "E", "F", "G", "A", "B"];
const LETTER_PC = [0, 2, 4, 5, 7, 9, 11];
const SIGNS: Record<string, string> = { "-2": "♭♭", "-1": "♭", "0": "", "1": "♯", "2": "♯♯" };
const SIGN_WORDS: Record<string, string> = { "-2": " double flat", "-1": " flat", "0": "", "1": " sharp", "2": " double sharp" };

const mod12 = (n: number) => ((n % 12) + 12) % 12;

function quality(id: string): Quality {
  const found = qualities.get(id);
  if (!found) throw new Error(`Unknown chord quality: ${id}`);
  return found;
}

/** Name a pitch class with a given letter, for example 1 on "D" gives D♭. */
function onLetter(pc: number, letterIndex: number): NoteName {
  const i = ((letterIndex % 7) + 7) % 7;
  const diff = mod12(pc - LETTER_PC[i]! + 6) - 6;
  return { letter: LETTERS[i]!, accidental: diff };
}

const MAJOR_TONICS = ["C", "D♭", "D", "E♭", "E", "F", "F♯", "G", "A♭", "A", "B♭", "B"];
const MINOR_TONICS = ["C", "C♯", "D", "E♭", "E", "F", "F♯", "G", "G♯", "A", "B♭", "B"];
/** Letter steps above the tonic for each semitone: flats by default, ♯4 for the tritone. */
const KEY_STEPS = [0, 1, 1, 2, 2, 3, 3, 4, 5, 5, 6, 6];
/** Rising passing chords are spelled with sharps: C♯dim7 in C major, not D♭dim7. */
const RISING_STEPS = [0, 0, 1, 1, 2, 3, 3, 4, 4, 5, 6, 6];

function tonicLetter(key: Key): number {
  const names = key.mode === "major" ? MAJOR_TONICS : MINOR_TONICS;
  return LETTERS.indexOf(names[key.tonic]![0]!);
}

export function spellInKey(pc: number, key: Key, rising = false): NoteName {
  const rel = mod12(pc - key.tonic);
  const note = onLetter(pc, tonicLetter(key) + (rising ? RISING_STEPS : KEY_STEPS)[rel]!);
  const natural = LETTER_PC.indexOf(pc);
  return Math.abs(note.accidental) > 1 && natural >= 0 ? onLetter(pc, natural) : note;
}

/** Letter steps above the root, and the degree label, for one interval of a quality. */
function degreeOf(interval: number, q: Quality): { steps: number; degree: string } {
  const has = (n: number) => q.intervals.includes(n);
  switch (interval) {
    case 0: return { steps: 0, degree: "R" };
    case 1: return { steps: 1, degree: "♭9" };
    case 2: return { steps: 1, degree: q.id === "sus2" ? "2" : "9" };
    case 3: return has(4) ? { steps: 1, degree: "♯9" } : { steps: 2, degree: "♭3" };
    case 4: return { steps: 2, degree: "3" };
    case 5: return { steps: 3, degree: q.symbol.includes("sus4") ? "4" : "11" };
    case 6: return has(7) ? { steps: 3, degree: "♯11" } : { steps: 4, degree: "♭5" };
    case 7: return { steps: 4, degree: "5" };
    case 8: return has(7) || q.id.includes("b13") || q.id === "7alt" ? { steps: 5, degree: "♭13" } : { steps: 4, degree: "♯5" };
    case 9:
      if (q.id === "dim7") return { steps: 6, degree: "♭♭7" };
      return { steps: 5, degree: q.id.includes("13") ? "13" : "6" };
    case 10: return { steps: 6, degree: "♭7" };
    default: return { steps: 6, degree: "7" };
  }
}

const signed = (symbol: string) => symbol.replace(/b(?=\d)/g, "♭").replace(/#(?=\d)/g, "♯");
export const noteText = (n: NoteName) => n.letter + SIGNS[n.accidental];
export const noteSpoken = (n: NoteName) => n.letter + SIGN_WORDS[n.accidental];

function qualitySpoken(q: Quality): string {
  if (q.id === "maj") return "major";
  if (q.id === "5") return "power chord";
  return q.symbol
    .replace(/[()]/g, " ")
    .replace("/", " ")
    .replace(/maj/g, " major ")
    .replace(/^m(?!a)/, "minor ")
    .replace("dim", "diminished ")
    .replace("aug", "augmented ")
    .replace("sus", " sus ")
    .replace("add", " add ")
    .replace("alt", " altered")
    .replace(/b(?=\d)/g, " flat ")
    .replace(/#(?=\d)/g, " sharp ")
    .replace(/\s+/g, " ")
    .trim();
}

export function chordTones(chord: Chord, key: Key): ChordTone[] {
  const q = quality(chord.quality);
  const root = spellInKey(chord.root, key, q.simple === "dim");
  const rootLetter = LETTERS.indexOf(root.letter);
  const order = (degree: string) => (degree === "R" ? 1 : Number(degree.replace(/\D/g, "")));
  return q.intervals
    .map((interval) => {
      const { steps, degree } = degreeOf(interval, q);
      const pc = mod12(chord.root + interval);
      return { pc, note: onLetter(pc, rootLetter + steps), degree };
    })
    .sort((a, b) => order(a.degree) - order(b.degree));
}

/** The chord as it reads at a detail level. Nothing is stored: Deep is always recoverable. */
export function atDetail(chord: Chord, level: DetailLevel): Chord {
  if (level === "deep") return chord;
  const q = quality(chord.quality);
  if (level === "standard") return { ...chord, quality: q.standard };
  return { root: chord.root, quality: q.simple, bass: chord.root };
}

export function viewChord(chord: Chord, key: Key, level: DetailLevel = "deep"): ChordView {
  const shown = atDetail(chord, level);
  const q = quality(shown.quality);
  const tones = chordTones(shown, key);
  const root = tones[0]!.note;
  const bass = shown.bass === shown.root ? null : (tones.find((t) => t.pc === shown.bass)?.note ?? spellInKey(shown.bass, key));
  const symbol = signed(q.symbol);
  const base = /^(maj|m(?!aj)|dim|aug)?/.exec(symbol)?.[0] ?? "";
  return {
    root,
    base,
    raised: symbol.slice(base.length),
    bass,
    text: noteText(root) + symbol + (bass ? `/${noteText(bass)}` : ""),
    spoken: `${noteSpoken(root)} ${qualitySpoken(q)}${bass ? ` over ${noteSpoken(bass)}` : ""}`,
  };
}

/** MIDI note as text, "B♭3", spelled as a tone of the chord when it is one. */
export function midiName(midi: number, key: Key, tones: ChordTone[] = []): { note: NoteName; octave: number } {
  const pc = mod12(midi);
  const note = tones.find((t) => t.pc === pc)?.note ?? spellInKey(pc, key);
  return { note, octave: Math.floor((midi - note.accidental) / 12) - 1 };
}

/** Plain diatonic reading; chords from outside the key are "other". */
export function harmonicFunction(chord: Chord, key: Key): HarmonicFunction {
  const degree = mod12(chord.root - key.tonic);
  const q = quality(chord.quality);
  const third = q.simple === "min" ? "min" : q.simple === "dim" ? "dim" : "maj";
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
  if (["7maj", "7min", "10maj", "11dim"].includes(at)) return "dominant";
  return "other";
}

export const keyText = (key: Key) => `${noteText(spellInKey(key.tonic, key))} ${key.mode}`;
