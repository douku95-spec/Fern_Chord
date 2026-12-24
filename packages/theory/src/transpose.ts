import type { Chord } from "./contract.ts";
import { mod12 } from "./pitch.ts";
import type { Key } from "./spelling.ts";

export function transpose(chord: Chord, semitones: number): Chord;
export function transpose(chord: Chord | null, semitones: number): Chord | null;
export function transpose(chord: Chord | null, semitones: number): Chord | null {
  if (!chord) return null;
  return { ...chord, root: mod12(chord.root + semitones), bass: mod12(chord.bass + semitones) };
}

export function transposeKey<K extends Key>(key: K, semitones: number): K {
  const moved = { ...key, tonic: mod12(key.tonic + semitones) };
  // The old name belongs to the old tonic.
  if (moved.tonic !== key.tonic) delete moved.tonicName;
  return moved;
}
