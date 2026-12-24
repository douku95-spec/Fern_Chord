import type { Chord, DetailLevel } from "./contract.ts";
import { getQuality } from "./vocabulary.ts";

/**
 * The chord as shown at a detail level. Always returns a new object: the Deep
 * chord is what gets stored, and lower levels are derived from it each time.
 * Slash basses appear from Standard up, so Simple drops them.
 */
export function atDetail(chord: Chord, level: DetailLevel): Chord;
export function atDetail(chord: Chord | null, level: DetailLevel): Chord | null;
export function atDetail(chord: Chord | null, level: DetailLevel): Chord | null {
  if (!chord) return null;
  if (level === "deep") return { ...chord };
  const quality = getQuality(chord.quality);
  if (level === "standard") return { ...chord, quality: quality.standard };
  return { root: chord.root, quality: quality.simple, bass: chord.root };
}
