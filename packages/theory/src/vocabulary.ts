import catalog from "../../../contracts/chord-qualities.json" with { type: "json" };

export interface Quality {
  readonly id: string;
  readonly tier: number;
  /** Suffix in the default notation, for example "m7b5". */
  readonly symbol: string;
  /** Semitones above the root, sorted, root included. */
  readonly intervals: readonly number[];
  /** Intervals a voicing may leave out and still carry this name. */
  readonly omit: readonly number[];
  readonly standard: string;
  readonly simple: string;
  readonly harte: string;
  /** The name of each interval, for example "3", "b9" or "13". Same order as intervals. */
  readonly degrees: readonly string[];
}

/**
 * The catalog stores semitones only. The same semitone has different names in
 * different chords: 8 above the root is #5 in C7#5 but b13 in C7b13.
 */
function degreeName(interval: number, id: string, intervals: readonly number[]): string {
  const hasSeventh = intervals.includes(10) || intervals.includes(11);
  switch (interval) {
    case 0: return "1";
    case 1: return "b9";
    case 2: return id === "sus2" ? "2" : "9";
    case 3: return intervals.includes(4) ? "#9" : "b3";
    case 4: return "3";
    case 5: return id.includes("sus") ? "4" : "11";
    case 6: return id.includes("#11") ? "#11" : "b5";
    case 7: return "5";
    case 8: return id === "aug" || id.includes("#5") ? "#5" : "b13";
    case 9: return id === "dim7" ? "bb7" : hasSeventh ? "13" : "6";
    case 10: return "b7";
    default: return "7";
  }
}

export const QUALITIES: readonly Quality[] = catalog.qualities.map((q) => ({
  ...q,
  degrees: q.intervals.map((interval) => degreeName(interval, q.id, q.intervals)),
}));

const byId = new Map(QUALITIES.map((q) => [q.id, q]));

/** Throws on an id that is not in the catalog: that is a programming error, not user input. */
export function getQuality(id: string): Quality {
  const quality = byId.get(id);
  if (!quality) throw new Error(`"${id}" is not a chord quality in contracts/chord-qualities.json.`);
  return quality;
}

export function isQualityId(id: string): boolean {
  return byId.has(id);
}

export interface QualityMatch {
  quality: Quality;
  /** False when notes had to be added or dropped to reach a catalog chord. */
  exact: boolean;
}

/** The catalog chord for a set of intervals, allowing the omissions the catalog allows. */
export function matchIntervals(intervals: Iterable<number>): Quality | null {
  const wanted = new Set(intervals);
  let best: Quality | null = null;
  let bestMissing = Infinity;
  for (const quality of QUALITIES) {
    if (![...wanted].every((i) => quality.intervals.includes(i))) continue;
    const missing = quality.intervals.filter((i) => !wanted.has(i));
    if (!missing.every((i) => quality.omit.includes(i))) continue;
    if (missing.length < bestMissing) {
      best = quality;
      bestMissing = missing.length;
    }
  }
  return best;
}

/**
 * The catalog chord that shares the most with a set of intervals. Third,
 * seventh and an altered fifth make a chord what it is, so they count most.
 * Then come alterations: two of them are no reason to suggest four.
 */
export function nearestQuality(intervals: Iterable<number>): QualityMatch {
  const wanted = new Set(intervals);
  const exact = matchIntervals(wanted);
  if (exact) return { quality: exact, exact: true };
  const isAltered = (i: number) => i === 1 || i === 6 || i === 8 || (i === 3 && wanted.has(4));
  const weight = (i: number) => {
    if ((i === 6 || i === 8) && !wanted.has(7)) return 2.2;
    return isAltered(i) ? 1.4 : i === 3 || i === 4 ? 3 : i === 10 || i === 11 ? 2.5 : i === 7 ? 0.5 : 1;
  };
  let best = QUALITIES[0]!;
  let bestCost = Infinity;
  for (const quality of QUALITIES) {
    let cost = quality.tier * 0.01;
    for (const i of wanted) if (!quality.intervals.includes(i)) cost += weight(i);
    for (const i of quality.intervals) {
      if (!wanted.has(i)) cost += quality.omit.includes(i) ? (isAltered(i) ? 0.6 : 0.3) : weight(i) * 1.2;
    }
    if (cost < bestCost) {
      best = quality;
      bestCost = cost;
    }
  }
  return { quality: best, exact: false };
}
