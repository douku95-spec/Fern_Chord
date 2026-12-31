import type { Chord } from "./contract.ts";
import { formatChord } from "./format.ts";
import { mod12, pitchClassOf, toUnicodeAccidentals } from "./pitch.ts";
import { spellDegree } from "./spelling.ts";
import { matchIntervals, nearestQuality, type Quality } from "./vocabulary.ts";

export type ParseResult =
  | {
      ok: true;
      /** Null for "N.C.". */
      chord: Chord | null;
      /** The root and bass as typed, so C# is not shown back as Db. Null for "N.C.". */
      rootName: string | null;
      bassName: string | null;
      /** Ready to show when the chord is written another way or has a note more: "Written as Csus2, the same notes." */
      note?: string;
    }
  | {
      ok: false;
      message: string;
      /** The closest chord, as it can be typed. Absent when the text is no chord at all. */
      suggestion?: string;
    };

const NO_CHORD_WORDS = new Set(["n", "nc", "n.c", "n.c.", "no chord", "nochord"]);

function normalize(text: string): string {
  return text
    .trim()
    .replace(/[♭]/g, "b")
    .replace(/[♯＃]/g, "#")
    .replace(/[−–—]/g, "-")
    .replace(/[△▲∆^]/g, "Δ")
    .replace(/[º˚]/g, "°")
    .replace(/[Ø∅]/g, "ø");
}

/** [name, pattern], tried in order at the current position. Case matters: M is major, m is minor. */
const TOKENS: [string, RegExp][] = [
  ["skip", /^(?:[\s(),\[\]]+|\/(?=maj|Maj|MAJ|M7|Δ|[b#]\d))/],
  ["halfDim", /^(?:ø|half-?dim(?:inished)?|hdim)/i],
  ["add", /^add([b#+-]?)(2|4|9|11|13)/i],
  ["omit", /^(?:no|omit)\s*(3|5)(?:rd|th)?/i],
  ["sus", /^sus(?:pended)?(24|2|4)?/i],
  ["alt", /^alt(?:ered)?/i],
  ["dom", /^dom(?:inant)?/i],
  ["maj", /^(?:major|maj|ma(?!j|dd)|Δ|j(?=7|9|11|13|$))/i],
  ["maj", /^M(?![iI])/],
  ["min", /^(?:minor|min|mi)/i],
  ["min", /^m/],
  ["aug", /^aug(?:mented)?/i],
  ["dim", /^(?:dim(?:inished)?|°|o)/i],
  ["sixNine", /^(?:6\s*[/,]?\s*9|6\(9\))/],
  ["alter", /^([b#+-])(5|9|11|13)/],
  ["plus", /^\+/],
  ["minus", /^-/],
  ["number", /^(13|11|9|7|6|5|4|2)/],
];

type Tones = Map<string, number>;

const NATURAL_INTERVAL: Record<string, number> = { "2": 2, "4": 5, "5": 7, "9": 2, "11": 5, "13": 9 };

const DEGREE_NAMES: Record<string, string> = { "3:3": "b3", "5:6": "b5", "5:8": "#5", "7:9": "bb7", "7:10": "b7" };

/** Reads the part after the root into degrees and their intervals. Returns the unread text on failure. */
function readQuality(text: string): { tones: Tones } | { unread: string } {
  // Keyed by degree so that b9 can replace 9 while #9 sits beside b9.
  const tones: Tones = new Map([["1", 0], ["3", 4], ["5", 7]]);
  let rest = text;
  let previous = "";
  let major = false;
  let minor = false;
  let diminished = false;
  let suspended = false;
  let altered = false;
  let seventh = false;

  const setSeventh = () => {
    seventh = true;
    tones.set("7", major ? 11 : diminished ? 9 : 10);
  };
  const alter = (sign: string, degree: string) => {
    const interval = NATURAL_INTERVAL[degree]! + (sign === "b" || sign === "-" ? -1 : 1);
    if (degree === "5") tones.set("5", interval);
    else {
      tones.delete(degree);
      tones.set(sign === "b" || sign === "-" ? `b${degree}` : `#${degree}`, interval);
    }
  };

  while (rest) {
    let matched: { name: string; match: RegExpExecArray } | null = null;
    for (const [name, pattern] of TOKENS) {
      // At the start "-9" is a minor ninth chord and "+7" an augmented seventh.
      if (name === "alter" && previous === "" && /^[+-]/.test(rest)) continue;
      const match = pattern.exec(rest);
      if (match) {
        matched = { name, match };
        break;
      }
    }
    if (!matched) return { unread: rest };
    const { name, match } = matched;
    switch (name) {
      case "skip":
        break;
      case "halfDim":
        tones.set("3", 3).set("5", 6).set("7", 10);
        seventh = true;
        minor = true;
        break;
      case "add":
        if (match[1]) alter(match[1], match[2]!);
        else tones.set(match[2]!, NATURAL_INTERVAL[match[2]!]!);
        break;
      case "omit":
        tones.delete(match[1]!);
        break;
      case "sus":
        suspended = true;
        tones.delete("3");
        if (match[1] === "2" || match[1] === "24") tones.set("2", 2);
        if (match[1] !== "2") tones.set("4", 5);
        break;
      case "alt":
        altered = true;
        break;
      case "dom":
        if (!/^\s*(7|9|11|13)/.test(rest.slice(match[0].length))) setSeventh();
        break;
      case "maj":
        major = true;
        // "CΔ" alone is a major seventh, and "C7M" is how some charts write Cmaj7.
        if (match[0] === "Δ" || seventh) setSeventh();
        break;
      case "min":
      case "minus":
        if (seventh || tones.has("6")) return { unread: rest };
        minor = true;
        tones.set("3", 3);
        break;
      case "plus":
      case "aug":
        tones.set("5", 8);
        break;
      case "dim":
        diminished = true;
        tones.set("3", 3).set("5", 6);
        break;
      case "sixNine":
        tones.set("6", 9).set("9", 2);
        break;
      case "alter":
        alter(match[1]!, match[2]!);
        break;
      case "number": {
        const n = match[1]!;
        if (n === "5") {
          if (previous !== "") return { unread: rest };
          tones.delete("3");
        } else if (n === "2" || n === "4") {
          if (suspended) return { unread: rest };
          if (n === "2") tones.set("9", 2);
          else {
            tones.delete("3");
            tones.set("4", 5);
          }
        } else if (n === "6") tones.set("6", 9);
        else {
          if (tones.has("6") && n === "9") tones.set("9", 2);
          else {
            setSeventh();
            if (n !== "7") tones.set("9", 2);
            if (n === "11" || (n === "13" && minor)) tones.set("11", 5);
            if (n === "13") tones.set("13", 9);
          }
        }
        break;
      }
    }
    previous = name === "skip" ? previous || "skip" : name;
    rest = rest.slice(match[0].length);
  }
  if (altered) return { tones: new Map([["1", 0], ["b9", 1], ["#9", 3], ["3", 4], ["b5", 6], ["b13", 8], ["b7", 10]]) };
  return { tones: new Map(Array.from(tones, ([degree, interval]) => [DEGREE_NAMES[`${degree}:${interval}`] ?? degree, interval])) };
}

const withArticle = (name: string) => `${/^[AEF]/.test(name) ? "an" : "a"} ${name}`;
const inARow = (names: readonly string[]) => (names.length < 2 ? names.join() : `${names.slice(0, -1).join(", ")} and ${names.at(-1)}`);

/** The notes that are only in the typed chord, and those that are only in a catalog chord. */
function compare(tones: Tones, quality: Quality, root: number, rootName: string): { missing: string[]; added: string[]; clashes: boolean } {
  const typed = [...tones];
  const spell = (degree: string, interval: number) => spellDegree(rootName, degree, mod12(root + interval));
  const extra = quality.intervals.flatMap((interval, i) => (typed.some(([, t]) => t === interval) ? [] : [{ interval, degree: quality.degrees[i]! }]));
  return {
    missing: typed.filter(([, interval]) => !quality.intervals.includes(interval)).map(([degree, interval]) => spell(degree, interval)),
    added: extra.map(({ interval, degree }) => withArticle(spell(degree, interval))),
    // A plain fifth beside an altered one, or an altered note nobody asked for, makes another chord.
    clashes: extra.some(({ interval, degree }) => (interval === 7 ? tones.has("b5") || tones.has("#5") : /^[b#](?:5|9|11|13)/.test(degree))),
  };
}

/** True flats and sharps in a sentence that holds note and chord names. */
const toSigns = (text: string) => text.replace(/\b[A-G](?:b+|#+)|[b#](?=\d)/g, toUnicodeAccidentals);

/**
 * Read a chord symbol as musicians type it. Never throws; a failure says what
 * went wrong. A chord the catalog cannot hold note for note is refused with the
 * closest one and the difference, rather than changed.
 */
export function parseChord(text: string): ParseResult {
  const input = normalize(text);
  if (!input) return { ok: false, message: "Type a chord, for example Cmaj9 or D/F#." };
  if (NO_CHORD_WORDS.has(input.toLowerCase())) return { ok: true, chord: null, rootName: null, bassName: null };

  const start = /^([A-Ga-g])(##|bb|#|b)?/.exec(input);
  if (!start) {
    return { ok: false, message: `"${text}" does not start with a note name. A chord starts with a letter from A to G.` };
  }
  const rootName = start[1]!.toUpperCase() + (start[2] ?? "");
  const root = pitchClassOf(rootName)!;
  let body = input.slice(start[0].length);

  // Only a note name after the last slash is a bass: the slash in "C6/9" belongs to the chord type.
  let bassName: string | null = null;
  const slash = /\/\s*([A-Ga-g])(##|bb|#|b)?\s*$/.exec(body);
  if (slash) {
    bassName = slash[1]!.toUpperCase() + (slash[2] ?? "");
    body = body.slice(0, slash.index);
  }

  const read = readQuality(body);
  if ("unread" in read) {
    const badBass = /^\/(.*)$/.exec(read.unread);
    return {
      ok: false,
      message: badBass
        ? `"${badBass[1]}" is not a bass note. After the slash, write a single note such as ${rootName}/E.`
        : `The part "${read.unread}" in "${text}" is not a chord type Fern Chord knows.`,
    };
  }
  const { tones } = read;
  const slashBass = bassName === null ? "" : `/${bassName}`;
  const nameWith = ({ id }: Quality) => formatChord({ root, quality: id, bass: root }, { rootName }) + slashBass;
  const quality = matchIntervals(tones.values());
  const found = quality && compare(tones, quality, root, rootName);
  if (!found || found.clashes) {
    const near = quality ?? nearestQuality(tones.values()).quality;
    const { missing, added } = compare(tones, near, root, rootName);
    const suggestion = nameWith(near);
    const difference = !added.length ? `without the ${inARow(missing)}`
      : missing.length ? `with ${inARow(added)} instead of the ${inARow(missing)}`
      : `with ${inARow(added)} as well`;
    return { ok: false, message: `"${text}" is not in the chord list. The closest chord is ${suggestion}, ${difference}.`, suggestion };
  }
  const chord = { root, quality: quality.id, bass: bassName === null ? root : pitchClassOf(bassName)! };
  const isSame = quality.degrees.every((degree) => tones.has(degree));
  if (isSame) return { ok: true, chord, rootName, bassName };
  const end = found.added.length ? `which also has ${inARow(found.added)}` : "the same notes";
  return { ok: true, chord, rootName, bassName, note: toSigns(`Written as ${nameWith(quality)}, ${end}.`) };
}
