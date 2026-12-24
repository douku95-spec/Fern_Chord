export const LETTERS = ["C", "D", "E", "F", "G", "A", "B"] as const;
const NATURAL = [0, 2, 4, 5, 7, 9, 11] as const;

export function mod12(n: number): number {
  return ((n % 12) + 12) % 12;
}

/** Name a pitch class with a given letter (0 = C to 6 = B): pc 6 is "F#" on F and "Gb" on G. */
export function nameOnLetter(pc: number, letter: number): string {
  const index = ((letter % 7) + 7) % 7;
  const offset = mod12(pc - NATURAL[index]! + 6) - 6;
  return LETTERS[index]! + (offset >= 0 ? "#".repeat(offset) : "b".repeat(-offset));
}

export function letterOf(name: string): number {
  return LETTERS.indexOf(name[0] as (typeof LETTERS)[number]);
}

/** Accepts a letter plus any run of # or b. Returns null when it is not a note name. */
export function pitchClassOf(name: string): number | null {
  const match = /^([A-G])(#*|b*)$/.exec(name);
  if (!match) return null;
  const accidental = match[2]!;
  return mod12(NATURAL[letterOf(name)]! + (accidental[0] === "b" ? -1 : 1) * accidental.length);
}

export function toUnicodeAccidentals(name: string): string {
  return name.replaceAll("#", "♯").replaceAll("b", "♭");
}

const FLAT_NAMES = ["C", "Db", "D", "Eb", "E", "F", "Gb", "G", "Ab", "A", "Bb", "B"] as const;
const SHARP_NAMES = ["C", "C#", "D", "D#", "E", "F", "F#", "G", "G#", "A", "A#", "B"] as const;

/** Swap double accidentals, and names such as E# and Cb, for the plain name of the same pitch. */
export function simplify(name: string): string {
  const pc = pitchClassOf(name);
  if (pc === null) return name;
  if (name.length > 2) return name[1] === "b" ? FLAT_NAMES[pc]! : SHARP_NAMES[pc]!;
  return NATURAL.includes(pc as (typeof NATURAL)[number]) ? FLAT_NAMES[pc]! : name;
}
