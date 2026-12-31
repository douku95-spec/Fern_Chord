import {
  chordTones, formatChord, formatChordParts, getQuality, hasTwoNames, mod12, NO_CHORD, spellBass, spellNote, spellRoot, tonicName, toUnicodeAccidentals,
  transposeKey,
  type ChordSymbolParts, type Key, type NotationStyle, type SpellingContext,
} from "@fern/theory";
import type { Chord, KeyRegion } from "./contract.ts";

/** A chord name in every form a screen or a file needs. */
export interface ChordLabel {
  /** With true signs: "D♭maj7♯11/F". */
  text: string;
  /** In the usual notation with plain signs, whatever style is set: "Dbmaj7#11/F". For text boxes and files. */
  plain: string;
  /** The pieces of `text`: `root` and `base` on the line, `raised` above it, then a slash and `bass`. */
  root: string;
  base: string;
  raised: string;
  bass: string | null;
  /** For screen readers: "D flat major 7 sharp 11 over F". */
  spoken: string;
}

export interface ToneLabel {
  pc: number;
  /** "D♭" */
  name: string;
  /** "R", "♭3", "♯11" */
  degree: string;
}

export interface HeardNote {
  /** As shown: already moved by the transposition. */
  midi: number;
  /** "B♭3" */
  name: string;
  /** False for a note that is not part of the chord shown. */
  inChord: boolean;
}

export type NamedKey = KeyRegion & { tonicName: string };

const signWords = (name: string) =>
  name.replaceAll("##", " double sharp").replaceAll("bb", " double flat").replace("#", " sharp").replace(/^([A-G])b/, "$1 flat");

function spokenQuality(id: string): string {
  if (id === "maj") return "major";
  if (id === "5") return "power chord";
  return getQuality(id).symbol
    .replace(/[()]/g, " ")
    .replace("/", " ")
    .replace(/maj/g, " major ")
    .replace(/^m(?!a)/, "minor ")
    .replace("dim", "diminished ")
    .replace("aug", "augmented ")
    .replace("sus", " suspended ")
    .replace("add", " add ")
    .replace("alt", " altered")
    .replace(/b(?=\d)/g, " flat ")
    .replace(/#(?=\d)/g, " sharp ")
    .replace(/\s+/g, " ")
    .trim();
}

const NONE: ChordLabel = { text: NO_CHORD, plain: NO_CHORD, root: NO_CHORD, base: "", raised: "", bass: null, spoken: "no chord" };

function label(chord: Chord, parts: ChordSymbolParts, plain: string): ChordLabel {
  const quality = parts.quality.replace(/b(?=\d)/g, "♭").replace(/#(?=\d)/g, "♯");
  const base = /^(?:maj|m(?!aj)|M|Δ|ø|-|dim|aug)?/.exec(quality)![0];
  const root = toUnicodeAccidentals(parts.root);
  const bass = parts.bass && toUnicodeAccidentals(parts.bass);
  return {
    text: root + quality + (bass ? `/${bass}` : ""),
    plain,
    root,
    base,
    raised: quality.slice(base.length),
    bass,
    spoken: `${signWords(parts.root)} ${spokenQuality(chord.quality)}${parts.bass ? ` over ${signWords(parts.bass)}` : ""}`,
  };
}

const idOf = (chord: Chord | null, key: NamedKey, next: Chord | null) =>
  `${chord?.root},${chord?.quality},${chord?.bass},${key.tonicName},${key.mode},${next?.root},${next?.quality}`;

const contextOf = (key: NamedKey, next: Chord | null): SpellingContext => ({ key, nextRoot: next?.root ?? null, nextQuality: next?.quality ?? null });

/** Names chords and notes in one key style. Remembers what it has named, since songs repeat. */
export class Namer {
  private readonly style: NotationStyle;
  private readonly labels = new Map<string, ChordLabel>();
  private readonly toneLists = new Map<string, ToneLabel[]>();
  private readonly notes = new Map<string, Map<number, HeardNote>>();

  constructor(style: NotationStyle) {
    this.style = { ...style, accidentals: "ascii" };
  }

  chord(chord: Chord | null, key: NamedKey, next: Chord | null): ChordLabel {
    if (!chord) return NONE;
    const id = idOf(chord, key, next);
    let found = this.labels.get(id);
    if (!found) this.labels.set(id, (found = this.name(chord, contextOf(key, next))));
    return found;
  }

  private name(chord: Chord, context: SpellingContext): ChordLabel {
    return label(chord, formatChordParts(chord, { ...this.style, ...context }), formatChord(chord, context));
  }

  /** A single note in a lane, spelled for the key. */
  note(pc: number, key: NamedKey): ChordLabel {
    const plain = spellNote(pc, key);
    const text = toUnicodeAccidentals(plain);
    return { text, plain, root: text, base: "", raised: "", bass: null, spoken: signWords(plain) };
  }

  tones(chord: Chord, key: NamedKey, next: Chord | null): ToneLabel[] {
    const id = idOf(chord, key, next);
    let found = this.toneLists.get(id);
    if (!found) {
      found = chordTones(chord, contextOf(key, next)).map((t) => ({
        pc: t.pc,
        name: toUnicodeAccidentals(t.name),
        degree: t.degree === "1" ? "R" : t.degree.replaceAll("b", "♭").replaceAll("#", "♯"),
      }));
      this.toneLists.set(id, found);
    }
    return found;
  }

  /** Chord tones keep the letter they have in the chord; other notes follow the key. */
  private spell(pc: number, chord: Chord | null, key: NamedKey, next: Chord | null): string {
    if (!chord) return spellNote(pc, key);
    return spellBass({ ...chord, bass: pc }, spellRoot(chord.root, chord.quality, contextOf(key, next)), key);
  }

  bassNote(pc: number, chord: Chord | null, key: NamedKey, next: Chord | null): string {
    return toUnicodeAccidentals(this.spell(pc, chord, key, next));
  }

  /** Names the notes heard under one chord. */
  heard(chord: Chord | null, key: NamedKey, next: Chord | null): (midi: number) => HeardNote {
    const id = idOf(chord, key, next);
    let known = this.notes.get(id);
    if (!known) this.notes.set(id, (known = new Map()));
    return (midi) => {
      let found = known.get(midi);
      if (!found) known.set(midi, (found = this.nameHeard(midi, chord, key, next)));
      return found;
    };
  }

  private nameHeard(midi: number, chord: Chord | null, key: NamedKey, next: Chord | null): HeardNote {
    const pc = mod12(midi);
    const name = this.spell(pc, chord, key, next);
    // C♭4 is written an octave above the B3 it sounds like.
    const shift = name.includes("b") ? 1 - name.length : name.length - 1;
    const inChord = chord !== null && (pc === chord.bass || getQuality(chord.quality).intervals.includes(mod12(pc - chord.root)));
    return { midi, name: `${toUnicodeAccidentals(name)}${Math.floor((midi - shift) / 12) - 1}`, inChord };
  }
}

/** Sharps (positive) or flats (negative) in the signature. 6 means both spellings are equal. */
function signature({ tonic, mode }: Key): number {
  const fifths = mod12((mode === "major" ? tonic : tonic + 3) * 7);
  return fifths > 6 ? fifths - 12 : fifths;
}

/**
 * Moves the keys and gives each its name. Only F♯/G♭ major and D♯/E♭ minor are
 * open: they take the spelling a person chose, or else follow the other keys of
 * the song, then the side the key came from, then the direction it moved.
 */
export function nameKeys(keys: readonly KeyRegion[], semitones: number): NamedKey[] {
  const moved = keys.map((k) => transposeKey(k, semitones));
  let lean = 0;
  for (const k of moved) {
    const side = !hasTwoNames(k) ? Math.sign(signature(k)) : k.spelling ? (k.spelling === "sharp" ? 1 : -1) : 0;
    lean += side * (k.end - k.start);
  }
  return moved.map((k, i) => {
    if (!hasTwoNames(k) || k.spelling) return { ...k, tonicName: tonicName(k) };
    let sharp = false;
    if (lean !== 0) sharp = lean > 0;
    else if (semitones % 12 !== 0) sharp = (Math.sign(signature(keys[i]!)) || Math.sign(semitones)) > 0;
    return { ...k, tonicName: tonicName({ ...k, spelling: sharp ? "sharp" : "flat" }) };
  });
}

export function keyLabel(key: NamedKey): { text: string; plain: string; spoken: string } {
  return {
    text: `${toUnicodeAccidentals(key.tonicName)} ${key.mode}`,
    plain: `${key.tonicName} ${key.mode}`,
    spoken: `${signWords(key.tonicName)} ${key.mode}`,
  };
}
