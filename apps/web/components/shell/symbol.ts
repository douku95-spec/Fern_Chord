import type { ChordLabel } from "@fern/chart";
import { formatChordParts, type NotationStyle, parseChord } from "@fern/theory";

/** Takes "Cmaj7" and gives the pieces `ChordName` draws, in the chosen notation. Put the name in words beside it. */
export function symbolOf(plain: string, style: NotationStyle = {}): ChordLabel {
  const read = parseChord(plain);
  if (!read.ok || !read.chord) throw new Error(`Not a chord: ${plain}`);
  const { root, quality, bass } = formatChordParts(read.chord, { ...style, rootName: read.rootName!, accidentals: "unicode" });
  const base = /^(?:maj|m(?!aj)|M|Δ|ø|-|dim|aug)?/.exec(quality)![0];
  return { text: root + quality + (bass ? `/${bass}` : ""), plain, root, base, raised: quality.slice(base.length), bass, spoken: plain };
}
