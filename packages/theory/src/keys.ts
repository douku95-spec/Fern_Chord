import type { Chord, KeyRegion } from "./contract.ts";
import { mod12 } from "./pitch.ts";
import type { Key } from "./spelling.ts";
import { getQuality } from "./vocabulary.ts";

/** How strongly one beat of a chord speaks for a key. Judgement values, in "beats". */
const TONIC = 0.4;
/** A minor seventh chord is more often ii, iii or vi of a major key than a tonic. */
const TONIC_MINOR_SEVENTH = 0.25;
/** A key and its relative minor share all seven notes, so a tie goes to the major. */
const MINOR_KEY = -0.05;
const DOMINANT = 0.12;
const SUBDOMINANT = 0.06;
const FOREIGN_TONE = 0.45;
const CADENCE = 1.5;
const OPENING_OR_FINAL_TONIC = 2;
/** Beats of better fit a new key must show. Keeps secondary dominants from reading as key changes. */
const KEY_CHANGE = 11;
/** Per beat of a raised fourth in a stretch where the natural one is hardly heard. Any value from 0.5 to 3 gives the same keys. */
const ONLY_RAISED = 1;
/** A chord held longer than this proves no more than one of this length. */
const MOST_BEATS = 8;

const ALL_KEYS: Key[] = (["major", "minor"] as const).flatMap((mode) =>
  Array.from({ length: 12 }, (_, tonic) => ({ tonic, mode })),
);

const SCALES = {
  major: new Set([0, 2, 4, 5, 7, 9, 11]),
  minor: new Set([0, 2, 3, 5, 7, 8, 10]),
};

function fit(chord: Chord, key: Key): number {
  const quality = getQuality(chord.quality);
  const degree = mod12(chord.root - key.tonic);
  const scale = SCALES[key.mode];
  const has = (i: number) => quality.intervals.includes(i);
  const minorThird = has(3) && !has(4);
  let foreign = 0;
  for (const interval of quality.intervals) {
    const tone = mod12(degree + interval);
    if (scale.has(tone)) continue;
    // The leading tone belongs to V and vii in minor.
    if (key.mode === "minor" && tone === 11 && (degree === 7 || degree === 11)) continue;
    // Extensions and blue sevenths say less about the key than the triad does.
    foreign += interval === 0 ? 1.2 : interval <= 8 && interval >= 3 ? 1 : 0.5;
  }
  let score = -FOREIGN_TONE * Math.min(3, foreign);
  const tonicThird = key.mode === "major" ? has(4) && !has(10) : minorThird;
  if (key.mode === "minor") score += MINOR_KEY;
  if (degree === 0 && tonicThird) score += minorThird && has(10) ? TONIC_MINOR_SEVENTH : TONIC;
  if (degree === 7 && has(4)) score += DOMINANT;
  if (degree === 5 && (key.mode === "minor") === minorThird) score += SUBDOMINANT;
  return score;
}

export interface KeyInput {
  start: number;
  end: number;
  beats: number;
  chord: Chord | null;
}

type SoundingInput = KeyInput & { chord: Chord };

/**
 * A song that rests on its IV sounds like a song in that key whose fourth is
 * always raised: G major with a lot of C has F sharp and never F. No single
 * chord shows this, so it is judged over a whole stretch. For minor keys the
 * same tone is the sixth. Chords that borrow the tone say nothing: a V of V
 * that resolves, and in minor the major IV of the Dorian mode.
 */
function onlyRaised(chords: readonly SoundingInput[], from: number, to: number, key: Key): number {
  const natural = mod12(key.tonic + (key.mode === "major" ? 5 : 8));
  const raised = mod12(natural + 1);
  let balance = 0;
  for (let i = from; i < to; i++) {
    const { chord, beats } = chords[i]!;
    const { intervals } = getQuality(chord.quality);
    const next = chords[i + 1]?.chord;
    const borrows =
      intervals.includes(4) && mod12(chord.root + 4) === raised &&
      (key.mode === "minor" || (next !== undefined && mod12(chord.root - next.root) === 7));
    const has = (pc: number) => intervals.some((interval) => mod12(chord.root + interval) === pc);
    if (has(raised) && !borrows) balance += Math.min(beats, MOST_BEATS);
    if (has(natural)) balance -= 2 * Math.min(beats, MOST_BEATS);
  }
  return Math.max(0, balance);
}

/**
 * Two styles build on chords that leave the scale. In a blues the I and the IV
 * are dominant sevenths, and in the Dorian mode a minor tonic has a major IV.
 * Both show when that IV falls back to the I: a chain of dominants only moves
 * on. Returns what such chords lost for leaving the scale, and in a blues what
 * the I would have earned as a plain triad.
 */
function borrowedByStyle(chords: readonly SoundingInput[], from: number, to: number, key: Key): number {
  const stretch = chords.slice(from, to).map(({ chord, beats }) => {
    const has = (i: number) => getQuality(chord.quality).intervals.includes(i);
    const type = has(4) ? (has(10) ? "dominant" : "major") : has(3) ? (has(6) ? "diminished" : "minor") : "other";
    return { degree: mod12(chord.root - key.tonic), type, beats: Math.min(beats, MOST_BEATS) };
  });
  const [one, four] = key.mode === "major" ? ["dominant", "dominant"] : ["minor", "major"];
  const isOne = (i: number) => stretch[i]?.degree === 0 && stretch[i].type === one;
  const isFour = (i: number) => stretch[i]?.degree === 5 && stretch[i].type === four;
  // In a jazz blues a diminished chord may lead from the IV back to the I.
  const fallsBack = stretch.some((_, i) => isFour(i) && isOne(stretch[i + 1]?.type === "diminished" ? i + 2 : i + 1));
  if (!fallsBack) return 0;
  return stretch.reduce((sum, { beats }, i) => {
    if (key.mode === "major") return sum + beats * ((isOne(i) ? TONIC : 0) + (isOne(i) || isFour(i) ? FOREIGN_TONE / 2 : 0));
    // A major IV that goes on to the VII is the V of the relative major.
    return sum + (isFour(i) && stretch[i + 1]?.degree !== 10 ? beats * FOREIGN_TONE : 0);
  }, 0);
}

/** Finds the key of each stretch of a chart. Always returns at least one region. */
export function estimateKeys(events: readonly KeyInput[], duration: number): KeyRegion[] {
  const chords = events.filter((e): e is SoundingInput => e.chord !== null);
  if (chords.length === 0) return [{ start: 0, end: duration, tonic: 0, mode: "major" }];

  const count = ALL_KEYS.length;
  let previous = new Float64Array(count);
  const from: Int8Array[] = [];
  const gains: Float64Array[] = [];
  chords.forEach((event, i) => {
    const current = new Float64Array(count);
    const back = new Int8Array(count);
    const gained = new Float64Array(count);
    let bestBefore = 0;
    for (let k = 1; k < count; k++) if (previous[k]! > previous[bestBefore]!) bestBefore = k;
    ALL_KEYS.forEach((key, k) => {
      let gain = fit(event.chord, key) * Math.min(event.beats, MOST_BEATS);
      const quality = getQuality(event.chord.quality);
      const isTonic =
        event.chord.root === key.tonic &&
        quality.intervals.includes(key.mode === "major" ? 4 : 3) &&
        !(key.mode === "minor" && quality.intervals.includes(4));
      if (isTonic) {
        const before = chords[i - 1]?.chord;
        const v = before && getQuality(before.quality).intervals;
        if (v && mod12(before.root - event.chord.root) === 7 && v.includes(4) && v.includes(10)) gain += CADENCE;
        if (i === 0 || i === chords.length - 1) gain += OPENING_OR_FINAL_TONIC;
      }
      const stay = previous[k]!;
      const move = previous[bestBefore]! - (i === 0 ? 0 : KEY_CHANGE);
      back[k] = stay >= move ? k : bestBefore;
      current[k] = Math.max(stay, move) + gain;
      gained[k] = gain;
    });
    from.push(back);
    gains.push(gained);
    previous = current;
  });

  let k = previous.indexOf(Math.max(...previous));
  const path = new Array<number>(chords.length);
  for (let i = chords.length - 1; i >= 0; i--) {
    path[i] = k;
    k = from[i]![k]!;
  }
  const regions: KeyRegion[] = [];
  for (let first = 0, next; first < chords.length; first = next) {
    next = first + 1;
    while (next < chords.length && path[next] === path[first]) next++;
    let best = -Infinity;
    let key = ALL_KEYS[path[first]!]!;
    ALL_KEYS.forEach((candidate, k) => {
      let score = borrowedByStyle(chords, first, next!, candidate) - ONLY_RAISED * onlyRaised(chords, first, next!, candidate);
      for (let i = first; i < next!; i++) score += gains[i]![k]!;
      if (score > best + 1e-9) [best, key] = [score, candidate];
    });
    const last = regions.at(-1);
    if (last && last.tonic === key.tonic && last.mode === key.mode) continue;
    if (last) last.end = chords[first]!.start;
    regions.push({ start: last ? chords[first]!.start : 0, end: duration, ...key });
  }
  return regions;
}

/** Keys a person has set win over the estimated ones. The estimate fills the rest. */
export function overlayKeys(estimated: readonly KeyRegion[], fixed: readonly KeyRegion[]): KeyRegion[] {
  const free = fixed.reduce<KeyRegion[]>(
    (rest, f) =>
      rest.flatMap((k) =>
        [{ ...k, end: Math.min(k.end, f.start) }, { ...k, start: Math.max(k.start, f.end) }].filter((part) => part.end - part.start > 1e-6),
      ),
    [...estimated],
  );
  return [...free, ...fixed].sort((a, b) => a.start - b.start);
}

export function keyAt(keys: readonly KeyRegion[], time: number): KeyRegion {
  return keys.findLast((k) => k.start <= time + 1e-6) ?? keys[0]!;
}
