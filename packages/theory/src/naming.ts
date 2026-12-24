import type { Chord, ChordReading } from "./contract.ts";
import { formatChord, type NotationStyle } from "./format.ts";
import { DEFAULT_PARAMS, type NamingParams } from "./params.ts";
import { mod12 } from "./pitch.ts";
import { hasMinorThird, type Key, type SpellingContext } from "./spelling.ts";
import { getQuality, QUALITIES, type Quality } from "./vocabulary.ts";

const Q = QUALITIES.length;
/** One state per root and chord type, numbered root * Q + type. */
export const STATES = 12 * Q;
const qualityIndex = new Map(QUALITIES.map((q, i) => [q.id, i]));

interface Templates {
  /** Q rows of 12: what each heard interval adds to the cost (negative for chord tones). */
  coefficient: Float64Array;
  /** Q rows of 12: cost of not hearing that chord tone; 0 where the interval is not in the chord. */
  missing: Float64Array;
  /** Q rows of 12: cost of having that interval in the bass, before any "foreign" extras. */
  bass: Float64Array;
  /** Cost of the chord with nothing heard, prior included. */
  silent: Float64Array;
  prior: Float64Array;
}

function roleCost(quality: Quality, interval: number, degree: string, p: NamingParams): number {
  const optional = quality.omit.includes(interval);
  if (interval === 0) return p.missing.root;
  if (degree === "3" || degree === "b3") return p.missing.third;
  if (degree === "4" || degree === "2") return p.missing.third;
  if (degree === "5") return optional ? p.missing.optionalFifth : p.missing.fifth;
  if (optional) return p.missing.optionalExtension;
  if (degree === "b5" || degree === "#5") return p.missing.alteredFifth;
  if (degree === "b7" || degree === "7" || degree === "bb7") return p.missing.seventh;
  if (degree === "6") return p.missing.sixth;
  return p.missing.extension;
}

function bassCost(degree: string | undefined, p: NamingParams): number {
  switch (degree) {
    case undefined: return p.bass.foreign;
    case "1": return 0;
    case "3": case "b3": return p.bass.third;
    case "5": case "b5": case "#5": return p.bass.fifth;
    case "7": case "b7": case "bb7": return p.bass.seventh;
    default: return p.bass.otherChordTone;
  }
}

const templateCache = new WeakMap<NamingParams, Templates>();

function templatesFor(p: NamingParams): Templates {
  let t = templateCache.get(p);
  if (t) return t;
  t = {
    coefficient: new Float64Array(Q * 12).fill(p.extra),
    missing: new Float64Array(Q * 12),
    bass: new Float64Array(Q * 12),
    silent: new Float64Array(Q),
    prior: new Float64Array(Q),
  };
  QUALITIES.forEach((quality, q) => {
    t!.prior[q] = p.quality[quality.id] ?? quality.tier * 0.5;
    t!.silent[q] = t!.prior[q]!;
    for (let i = 0; i < 12; i++) {
      const at = quality.intervals.indexOf(i);
      t!.bass[q * 12 + i] = bassCost(at < 0 ? undefined : quality.degrees[at], p);
      if (at < 0) continue;
      const cost = roleCost(quality, i, quality.degrees[at]!, p);
      t!.missing[q * 12 + i] = cost;
      t!.coefficient[q * 12 + i] = -cost;
      t!.silent[q]! += cost;
    }
  });
  templateCache.set(p, t);
  return t;
}

const ALT = qualityIndex.get("7alt")!;

/** Notes as the scorer sees them: 0 is absent, 1 is clearly there. */
export interface Presence {
  /** Above the bass, by pitch class. */
  upper: Float64Array;
  bass: number | null;
  /** 0 to 1: how far the bass note can be trusted. */
  bassCertainty: number;
  /** 0 to 1: how much of the bass time this note holds. */
  bassShare: number;
}

/** What the chord models say about a stretch: rows `from` and `to` of a running total, STATES wide. */
export interface SketchWindow {
  totals: Float64Array;
  from: number;
  to: number;
  weight: number;
}

/**
 * Fills `out` with what the evidence alone costs each state; `priorCosts` holds
 * the rest. The two are kept apart because in a long passage evidence grows with
 * time and the prior does not. `likelyRootsOnly` gives up on roots nobody plays.
 */
export function scoreStates(
  presence: Presence,
  p: NamingParams,
  evidenceWeight: number,
  sketch: SketchWindow | null,
  out: Float64Array,
  likelyRootsOnly = false,
): void {
  const t = templatesFor(p);
  const { upper, bass, bassCertainty } = presence;
  const heard = upper;
  const bassHeard = bass === null ? 0 : Math.max(heard[bass]!, bassCertainty);
  const bassUpper = bass === null ? 0 : heard[bass]!;
  const bassGain = bassHeard - bassUpper;
  const shareCost = bass === null ? 0 : p.bass.share * (1 - presence.bassShare) * bassCertainty;
  const { coefficient, missing } = t;
  const sketchFrom = sketch ? sketch.from * STATES : 0;
  const sketchTo = sketch ? sketch.to * STATES : 0;
  for (let root = 0; root < 12; root++) {
    if (likelyRootsOnly && heard[root]! < 0.15 && root !== bass) {
      out.fill(Infinity, root * Q, (root + 1) * Q);
      continue;
    }
    const x0 = heard[root]!, x1 = heard[(root + 1) % 12]!, x2 = heard[(root + 2) % 12]!, x3 = heard[(root + 3) % 12]!;
    const x4 = heard[(root + 4) % 12]!, x5 = heard[(root + 5) % 12]!, x6 = heard[(root + 6) % 12]!;
    const x7 = heard[(root + 7) % 12]!, x8 = heard[(root + 8) % 12]!, x9 = heard[(root + 9) % 12]!;
    const x10 = heard[(root + 10) % 12]!, x11 = heard[(root + 11) % 12]!;
    const bassInterval = bass === null ? 0 : (bass - root + 12) % 12;
    for (let q = 0; q < Q; q++) {
      const k = q * 12;
      let cost =
        t.silent[q]! - t.prior[q]! +
        coefficient[k]! * x0 + coefficient[k + 1]! * x1 + coefficient[k + 2]! * x2 + coefficient[k + 3]! * x3 +
        coefficient[k + 4]! * x4 + coefficient[k + 5]! * x5 + coefficient[k + 6]! * x6 + coefficient[k + 7]! * x7 +
        coefficient[k + 8]! * x8 + coefficient[k + 9]! * x9 + coefficient[k + 10]! * x10 + coefficient[k + 11]! * x11;
      if (bass !== null) {
        const need = missing[k + bassInterval]!;
        cost += t.bass[k + bassInterval]! * bassCertainty + shareCost;
        if (need > 0) {
          cost -= need * bassGain;
          // Third, fifth and root are ordinary basses; a colour tone found only there is weak proof of itself.
          if (t.bass[k + bassInterval]! >= p.bass.seventh) cost += p.bass.colourOnlyInBass * bassGain;
        } else {
          cost += p.bass.foreignDoubled * bassUpper;
        }
      }
      if (q === ALT && (Math.max(x1, x3) < 0.4 || Math.max(x6, x8) < 0.4)) cost += p.altWithoutAlterations;
      const state = root * Q + q;
      cost *= evidenceWeight;
      if (sketch) cost -= (sketch.totals[sketchTo + state]! - sketch.totals[sketchFrom + state]!) * sketch.weight;
      out[state] = cost;
    }
  }
}

const priorTables = new WeakMap<NamingParams, Map<string, Float64Array>>();

/**
 * What each state costs before anything is heard: rare chord types and notes
 * outside the key. Dominants are let off lightly there: they are meant to leave it.
 */
export function priorCosts(key: Key | null, p: NamingParams): Float64Array {
  let tables = priorTables.get(p);
  if (!tables) priorTables.set(p, (tables = new Map()));
  const id = key ? `${key.mode}${key.tonic}` : "none";
  let table = tables.get(id);
  if (table) return table;
  const { prior } = templatesFor(p);
  table = Float64Array.from({ length: STATES }, (_, state) => prior[state % Q]!);
  tables.set(id, table);
  if (!key) return table;
  const scale = new Set(key.mode === "major" ? [0, 2, 4, 5, 7, 9, 11] : [0, 2, 3, 5, 7, 8, 10, 11]);
  for (let root = 0; root < 12; root++) {
    const degree = mod12(root - key.tonic);
    QUALITIES.forEach((quality, q) => {
      const foreign = quality.intervals.filter((i) => !scale.has(mod12(degree + i))).length;
      const dominant = quality.intervals.includes(10) && quality.intervals.includes(4);
      table![root * Q + q]! +=
        (scale.has(degree) ? 0 : p.key.foreignRoot) + foreign * p.key.foreignTone * (dominant ? 0.5 : 1);
    });
  }
  return table;
}

const chordMask = (root: number, quality: Quality) =>
  quality.intervals.reduce((mask, i) => mask | (1 << ((root + i) % 12)), 0);

const standardMasks = Array.from({ length: STATES }, (_, state) =>
  chordMask(Math.floor(state / Q), getQuality(QUALITIES[state % Q]!.standard)),
);

/** How far each state agrees with a chord model's label, as a saving in cost. */
export function agreement(label: Chord, p: NamingParams): Float64Array {
  const out = new Float64Array(STATES);
  const said = getQuality(getQuality(label.quality).standard);
  const saidMinor = hasMinorThird(said);
  const saidMask = chordMask(label.root, said);
  const full = p.sketch.root + p.sketch.third + p.sketch.seventh;
  for (let state = 0; state < STATES; state++) {
    const root = Math.floor(state / Q);
    const quality = QUALITIES[state % Q]!;
    let gain = 0;
    if (root === label.root) {
      gain = p.sketch.root;
      if (hasMinorThird(quality) === saidMinor && quality.intervals.includes(4) === said.intervals.includes(4)) {
        gain += p.sketch.third;
      }
      if (quality.standard === said.id) gain = full;
    } else if (said.intervals.length > 3 && standardMasks[state] === saidMask) gain = p.sketch.sameNotes;
    out[state] = gain;
  }
  return out;
}

export function chordOfState(state: number, bass: number | null): Chord {
  const root = Math.floor(state / Q);
  return { root, quality: QUALITIES[state % Q]!.id, bass: bass ?? root };
}

export function sameChord(a: Chord | null, b: Chord | null): boolean {
  if (!a || !b) return a === b;
  return a.root === b.root && a.quality === b.quality && a.bass === b.bass;
}

/** Pitch classes of a chord as a bit mask, slash bass included. */
export function soundingMask(chord: Chord): number {
  return chordMask(chord.root, getQuality(chord.quality)) | (1 << chord.bass);
}

export interface PitchEvidence {
  /** How strongly each pitch class sounds, C first, on any scale. Leave out what only the bass plays. */
  weights: readonly number[];
  /** Pitch class of the lowest note, or null when unknown. */
  bass?: number | null;
  /** 0 to 1. Lower it when the bass is a guess. */
  bassCertainty?: number;
}

export interface NameOptions extends NotationStyle, SpellingContext {
  /** Labels from chord models, used as a nudge. Weight runs from 0 to 1. */
  hints?: { chord: Chord; weight: number }[];
  /** How many readings to return. */
  limit?: number;
  params?: NamingParams;
}

/** Scales raw weights so that the chord's main notes sit near 1, whatever the texture or loudness. */
export function toPresence(weights: ArrayLike<number>, p: NamingParams, out: Float64Array = new Float64Array(12)): Float64Array {
  let a = 0, b = 0, c = 0;
  for (let i = 0; i < 12; i++) {
    const w = weights[i]!;
    if (w > a) { c = b; b = a; a = w; }
    else if (w > b) { c = b; b = w; }
    else if (w > c) c = w;
  }
  const reference = Math.max((a + b + c) / 3, a * 0.6);
  const { low, high } = p.presence;
  for (let i = 0; i < 12; i++) {
    out[i] = reference > 0 ? Math.min(1, Math.max(0, (weights[i]! / reference - low) / (high - low))) : 0;
  }
  return out;
}

export interface Candidate {
  chord: Chord;
  score: number;
}

/**
 * Turns costs into ranked candidates with scores that add up to at most 1. A
 * reading with exactly the same notes as the winner always gets a place:
 * C6 and Am7/C are one sound with two names, and the player should see both.
 */
export function rankCandidates(
  sets: { costs: Float64Array; bass: number | null }[],
  limit: number,
  p: NamingParams,
): Candidate[] {
  const all: { chord: Chord; cost: number }[] = [];
  for (const { costs, bass } of sets) {
    for (let state = 0; state < STATES; state++) all.push({ chord: chordOfState(state, bass), cost: costs[state]! });
  }
  all.sort((a, b) => a.cost - b.cost);
  const best = all[0]!;
  let total = 0;
  for (const c of all) total += Math.exp(-p.sharpness * (c.cost - best.cost));
  const top = all.slice(0, limit);
  if (limit > 1) {
    const mask = soundingMask(best.chord);
    const twin = all.find((c) => c !== best && c.chord.root !== best.chord.root && soundingMask(c.chord) === mask);
    if (twin && !top.includes(twin) && twin.cost - best.cost < 4) top[limit - 1] = twin;
  }
  return top.map((c) => ({ chord: c.chord, score: Math.exp(-p.sharpness * (c.cost - best.cost)) / total }));
}

/** Ranked readings of a set of notes, best first. Returns "no chord" when nothing sounds. */
export function nameChord(evidence: PitchEvidence, options: NameOptions = {}): ChordReading[] {
  const p = options.params ?? DEFAULT_PARAMS.naming;
  const bass = evidence.bass ?? null;
  if (!evidence.weights.some((w) => w > 0)) return [{ chord: null, symbol: formatChord(null), score: 1 }];
  const costs = new Float64Array(STATES);
  const presence: Presence = {
    upper: toPresence(evidence.weights, p),
    bass,
    bassCertainty: bass === null ? 0 : (evidence.bassCertainty ?? 1),
    bassShare: 1,
  };
  scoreStates(presence, p, 1, null, costs);
  const prior = priorCosts(options.key ?? null, p);
  for (let s = 0; s < STATES; s++) costs[s]! += prior[s]!;
  for (const { chord, weight } of options.hints ?? []) {
    const gain = agreement(chord, p);
    for (let s = 0; s < STATES; s++) costs[s]! -= gain[s]! * weight;
  }
  return rankCandidates([{ costs, bass }], options.limit ?? 8, p).map(({ chord, score }) => ({
    chord,
    symbol: formatChord(chord, options),
    score,
  }));
}
