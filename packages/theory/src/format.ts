import type { Chord } from "./contract.ts";
import { toUnicodeAccidentals } from "./pitch.ts";
import { spellBass, spellRoot, type SpellingContext } from "./spelling.ts";
import { getQuality } from "./vocabulary.ts";

export interface NotationStyle {
  /** Cmaj7, CM7 or CΔ7. */
  major7?: "maj7" | "M7" | "Δ7";
  /** Cm7 or C-7. */
  minor?: "m" | "-";
  /** Cm7b5 or Cø. */
  halfDiminished?: "m7b5" | "ø";
  /** Plain b and #, or true ♭ and ♯. */
  accidentals?: "ascii" | "unicode";
}

export interface FormatOptions extends NotationStyle, SpellingContext {
  /** Use this spelling of the root instead of working it out, for example what the user typed. */
  rootName?: string;
}

export const NO_CHORD = "N.C.";

export interface ChordSymbolParts {
  root: string;
  /** Everything after the root and before the slash; may be empty. */
  quality: string;
  bass: string | null;
}

function styleQuality(id: string, style: NotationStyle): string {
  if (id === "m7b5" && style.halfDiminished === "ø") return "ø";
  let symbol = getQuality(id).symbol;
  if (style.major7 && style.major7 !== "maj7") symbol = symbol.replace("maj", style.major7[0]!);
  if (style.minor === "-") symbol = symbol.replace(/^m(?!aj)/, "-");
  if (style.accidentals === "unicode") {
    symbol = symbol.replace(/b(?=\d)/g, "♭").replace(/#(?=\d)/g, "♯");
  }
  return symbol;
}

/** The pieces of a chord symbol, for layouts that raise the extensions. */
export function formatChordParts(chord: Chord, options: FormatOptions = {}): ChordSymbolParts {
  const root = options.rootName ?? spellRoot(chord.root, chord.quality, options);
  const bass = chord.bass === chord.root ? null : spellBass(chord, root, options.key);
  const accidentals = (name: string) => (options.accidentals === "unicode" ? toUnicodeAccidentals(name) : name);
  return {
    root: accidentals(root),
    quality: styleQuality(chord.quality, options),
    bass: bass && accidentals(bass),
  };
}

export function formatChord(chord: Chord | null, options: FormatOptions = {}): string {
  if (!chord) return NO_CHORD;
  const { root, quality, bass } = formatChordParts(chord, options);
  return root + quality + (bass ? `/${bass}` : "");
}
