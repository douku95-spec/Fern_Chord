import type { ChartEdits, Evidence, MeterRegion } from "./contract.ts";
import { done, refuse, type EditResult } from "./edit-chords.ts";
import { buildRhythm, EPS, hasPickup, lastAtOrBefore, median, type Meter, type RhythmBar } from "./rhythm.ts";
import { barAt, type Chart } from "./view.ts";

const byStart = (a: { start: number }, b: { start: number }) => a.start - b.start;

function meterOf(chart: Chart, time: number): Meter {
  const { beatsPerBar, beatUnit } = barAt(chart, time);
  return { beatsPerBar, beatUnit };
}

function nearestBeat(chart: Chart, time: number): number {
  const beats = chart.bars.flatMap((bar) => bar.beats);
  return beats.reduce((best, t) => (Math.abs(t - time) < Math.abs(best - time) ? t : best));
}

/**
 * Makes the beat closest to a time the first of a bar, and counts evenly from
 * there to the next marked meter or the end. `earlier` says what happens to the
 * bars before it: "keep" leaves them, so the bar before may come out short;
 * "recount" moves them too, for a song whose bar lines are all off by a beat.
 */
export function setDownbeat(edits: ChartEdits, chart: Chart, time: number, options: { earlier?: "keep" | "recount" } = {}): EditResult {
  if (chart.bars.length === 0) return refuse("There are no beats yet. Tap the tempo first.");
  const target = nearestBeat(chart, time);
  if (chart.bars.some((bar) => Math.abs(bar.start - target) <= EPS && bar.firstBeat === 1)) return done(edits);
  const meter = meterOf(chart, target);
  let start = target;
  let meters = edits.meters;
  if (options.earlier === "recount") {
    const from = chart.meters.findLast((m) => m.edited && m.start <= target + EPS)?.start ?? 0;
    const beats = chart.bars.flatMap((bar) => bar.beats).filter((t) => t >= from - EPS && t <= target + EPS);
    start = beats[(beats.length - 1) % meter.beatsPerBar]!;
    meters = meters.filter((m) => m.start < from - 0.1 || m.start > target + EPS);
  }
  return done({ ...edits, meters: [...meters, { start, ...meter }].sort(byStart) });
}

/** What a new time signature did to the bars, for a screen to tell. */
export interface MeterChange {
  /** Whole bars of the new meter, and where they end. */
  bars: number;
  end: number;
  /** The bar lines after them: where they were, moved, or none because the song or the next marked meter comes first. */
  later: "same" | "moved" | "none";
  /** A bar the change left shorter than its meter, with its length in beats. */
  shortBar: { start: number; beats: number } | null;
  /** All of this in a sentence or two, ready to show. */
  note: string;
}

export type MeterResult = { ok: true; edits: ChartEdits; change: MeterChange } | { ok: false; message: string };

/** Marks closer than this are one mark: tapping a new tempo moves bar lines a little. */
const SAME_PLACE = 0.1;

/**
 * Sets the time signature from the bar at `time` on: for a number of `bars`
 * counted in the new meter, for the whole number of bars that ends closest to
 * `until`, or else to the next marked meter. After a counted stretch the old
 * meter returns at once. `later` says what happens to the bar lines after it:
 * "recount" lets them follow on, up to the next meter a person marked; "keep"
 * leaves them where they are, with a short bar in the gap if there is one.
 */
export function changeMeter(
  edits: ChartEdits, chart: Chart, time: number, meter: Meter,
  options: { bars?: number; until?: number; later?: "keep" | "recount" } = {},
): MeterResult {
  const { beatsPerBar, beatUnit } = meter;
  const { bars, until, later = "recount" } = options;
  const no = (message: string): MeterResult => ({ ok: false, message });
  if (!Number.isInteger(beatsPerBar) || beatsPerBar < 1 || beatsPerBar > 32 || ![2, 4, 8, 16].includes(beatUnit)) {
    return no("Use 1 to 32 beats over 2, 4, 8 or 16, such as 7/8.");
  }
  if (chart.bars.length === 0) return no("There are no beats yet. Tap the tempo first.");
  if (bars !== undefined && !(Number.isInteger(bars) && bars > 0)) return no("Use a whole number of bars, 1 or more.");
  const { index, start } = barAt(chart, time);
  if (chart.durationSec - start < SAME_PLACE) return no("The song ends here. Choose an earlier bar.");
  const region: MeterRegion = { start, beatsPerBar, beatUnit };
  const before = edits.meters.filter((m) => m.start < start - SAME_PLACE);
  const rhythmOf = (meters: readonly MeterRegion[]) => buildRhythm(chart.song.evidence, { beats: edits.beats, meters: [...meters] }).bars;
  const finish = (after: readonly MeterRegion[], count: number): MeterResult => {
    const meters = [...before, region, ...after].sort(byStart);
    return { ok: true, edits: { ...edits, meters }, change: describe(chart.song.rhythm.bars, rhythmOf(meters), region, count, after) };
  };

  const isOpen = bars === undefined && (until === undefined || until >= chart.durationSec - EPS);
  if (isOpen) return finish(until === undefined ? edits.meters.filter((m) => m.start > start + SAME_PLACE) : [], Infinity);
  if (until !== undefined && until <= start + EPS) return no("The new meter has to end after it starts.");

  const lines = rhythmOf([...before, region]).map((bar) => bar.start).filter((t) => t > start + EPS);
  const near = (points: readonly number[], t: number) => points.reduce((best, p, i) => (Math.abs(p - t) < Math.abs(points[best]! - t) ? i : best), 0);
  let count = bars ?? near(lines, until!) + 1;
  if (bars === undefined && later === "keep") {
    // The stretch is fixed here, so only whole bars that fit in it count.
    count = lines.filter((t) => t <= until! + SAME_PLACE).length;
    if (count === 0) return no(`One bar of ${beatsPerBar}/${beatUnit} is longer than this stretch. Choose more bars.`);
  }
  const line = lines[count - 1];
  if (line === undefined) return finish([], count);

  const oldLines = [...chart.bars.map((bar) => bar.start), chart.durationSec];
  const oldEnd = bars === undefined ? oldLines[near(oldLines, until!)]! : (oldLines[index + bars] ?? chart.durationSec);
  const endAt = (end: number): MeterResult => {
    if (later === "keep") {
      const next = chart.song.rhythm.bars.findIndex((bar) => bar.start > end - SAME_PLACE);
      const rest = next < 0 ? [] : chart.song.rhythm.bars.slice(next);
      const gap = (rest[0]?.start ?? chart.durationSec) - end;
      const filler = gap > SAME_PLACE ? [{ start: end, ...meterOf(chart, end) }] : [];
      return finish([...filler, ...holdBars(rest, (marks) => rhythmOf([...before, region, ...filler, ...marks]))], count);
    }
    const from = Math.max(end, oldEnd);
    const old = meterOf(chart, from + SAME_PLACE / 2);
    const goesOn = old.beatsPerBar === beatsPerBar && old.beatUnit === beatUnit;
    return finish([...(goesOn ? [] : [{ start: end, ...old }]), ...edits.meters.filter((m) => m.start > from + SAME_PLACE)], count);
  };
  const first = endAt(line);
  const holds = (result: MeterResult) => result.ok && result.change.bars === count && !(later === "keep" && result.change.later === "moved");
  if (holds(first)) return first;
  // Where the tracked pulse stumbles, the last bar can lose a beat to its neighbour. An end a little to the side saves it.
  const beat = (line - (lines[count - 2] ?? start)) / beatsPerBar;
  for (const share of [0.25, -0.25, 0.5, -0.5, 0.75, -0.75, 1, -1]) {
    const other = endAt(line + share * beat);
    if (holds(other)) return other;
  }
  return first;
}

const barFrom = (bars: readonly RhythmBar[], time: number) => bars.find((bar) => Math.abs(bar.start - time) < SAME_PLACE);

/**
 * The marks that keep bars where they are. One mark is enough while they are
 * even; where a line would still move, the bar there gets a mark of its own.
 */
function holdBars(bars: readonly RhythmBar[], rebuild: (marks: MeterRegion[]) => RhythmBar[]): MeterRegion[] {
  const meters = new Map<RhythmBar, number>();
  bars.forEach((bar, i) => {
    const before = bars[i - 1];
    if (!before || before.beatsPerBar !== bar.beatsPerBar || before.beatUnit !== bar.beatUnit) meters.set(bar, bar.beatsPerBar);
  });
  const marks = () => Array.from(meters, ([{ start, beatUnit }, beatsPerBar]): MeterRegion => ({ start, beatsPerBar, beatUnit })).sort(byStart);
  for (;;) {
    const now = rebuild(marks());
    const within = (bar: RhythmBar) => now.filter((b) => b.start > bar.start - SAME_PLACE && b.start < bar.end - SAME_PLACE);
    const at = bars.findIndex((bar) => !barFrom(now, bar.start) || within(bar).length > 1);
    if (at < 0) return marks();
    const moved = bars[at]!;
    const beats = barFrom(now, moved.start) ? Math.min(32, within(moved).reduce((n, bar) => n + bar.beats.length, 0)) : moved.beatsPerBar;
    if (meters.get(moved) === beats) return marks();
    meters.set(moved, beats);
    const next = bars[at + 1];
    if (next && !meters.has(next)) meters.set(next, next.beatsPerBar);
  }
}

const beatsInWords = (n: number) => {
  const half = n % 1 ? "½" : "";
  return n < 1 ? "half a beat" : `${Math.floor(n)}${half} beat${n === 1 ? "" : "s"}`;
};

/** The last beat of a bar may be cut short, so it is measured by the others, or by a bar of the same kind. */
function lengthInBeats(bar: RhythmBar, bars: readonly RhythmBar[]): number {
  const gaps = (b: RhythmBar) => b.beats.slice(1).map((beat, i) => beat.time - b.beats[i]!.time);
  const at = bars.indexOf(bar);
  const like = bar.beats.length > 1 ? bar : (bars.slice(at + 1).find((b) => b.beatUnit === bar.beatUnit && b.beats.length > 1) ?? bars.slice(0, at).findLast((b) => b.beatUnit === bar.beatUnit && b.beats.length > 1));
  return like ? bar.beats.length - 1 + (bar.end - bar.beats.at(-1)!.time) / median(gaps(like)) : bar.beats.length;
}

/** Compares the bars before and after a change of meter. */
function describe(
  old: readonly RhythmBar[], now: readonly RhythmBar[], region: MeterRegion, asked: number, after: readonly MeterRegion[],
): MeterChange {
  const name = `${region.beatsPerBar}/${region.beatUnit}`;
  const numberOf = (i: number) => i + (hasPickup(now) ? 0 : 1);
  const first = now.findIndex((bar) => bar.start > region.start - SAME_PLACE);
  const stop = after[0] ? after[0].start - SAME_PLACE : Infinity;
  let next = first;
  while (next < now.length && next - first < asked && now[next]!.start < stop) next++;
  const inside = now.slice(first, next);
  const rest = now.slice(next);
  const end = rest[0]?.start ?? now.at(-1)!.end;

  const cut = now.slice(first, -1).find((bar, i) => {
    // Where the tempo changes, the last beat of a whole bar is shorter than the others too.
    if (i < inside.length) return bar.beats.length < bar.beatsPerBar;
    const was = barFrom(old, bar.start);
    return lengthInBeats(bar, now) < bar.beatsPerBar - 0.4 && !(was && Math.abs(was.end - bar.end) < SAME_PLACE);
  });
  const shortBar = cut ? { start: cut.start, beats: Math.max(0.5, Math.round(lengthInBeats(cut, now) * 2) / 2) } : null;

  const beyond = (bars: readonly RhythmBar[]) => bars.filter((bar) => bar.start > end + SAME_PLACE);
  const stays = beyond(old).every((bar) => barFrom(now, bar.start)) && beyond(now).every((bar) => barFrom(old, bar.start));
  const later = rest.length === 0 ? "none" : stays ? "same" : "moved";

  const whole = inside.filter((bar) => bar !== cut).length;
  const [from, to] = [numberOf(first), numberOf(first + Math.max(1, whole) - 1)];
  const which = from === to ? (from === 0 ? "The first bar is" : `Bar ${from} is`) : from === 0 ? `Everything up to bar ${to} is` : `Bars ${from} to ${to} are`;
  const notes = [`${which} now ${name}${rest.length === 0 ? ", up to the end" : ""}.`];
  const short = shortBar && `${beatsInWords(shortBar.beats)}`;
  const marked = cut && after.find((m) => Math.abs(m.start - cut.end) < SAME_PLACE);
  if (later === "same") notes.push(short ? `A short bar of ${short} follows, so the bar lines after it stay where they were.` : "The bar lines after that stay where they were.");
  else if (later === "moved" && marked) {
    notes.push(`The bar lines after that moved along, up to the time signature at bar ${numberOf(now.findIndex((bar) => Math.abs(bar.start - marked.start) < SAME_PLACE))}. That one stays, so the bar before it has only ${short}.`);
  } else if (later === "moved") notes.push("The bar lines after that moved along.");
  return { bars: whole, end, later, shortBar, note: notes.join(" ") };
}

/** Back to the detected beats and bar lines. */
export function resetRhythm(edits: ChartEdits): EditResult {
  return done(edits.meters.length || edits.beats ? { ...edits, meters: [], beats: null } : edits);
}

const round = (time: number) => Math.round(time * 1e4) / 1e4;

/** Beats at `first`, `first + step` and so on, counted in beats of the old pulse. */
function resample(pulse: readonly number[], first: number, step: number): number[] {
  const last = pulse.length - 1;
  const beats: number[] = [];
  for (let k = Math.ceil((-first - 1e-6) / step); first + k * step <= last + 1e-6; k++) {
    const at = Math.min(last, Math.max(0, first + k * step));
    const i = Math.min(last - 1, Math.floor(at));
    beats.push(round(pulse[i]! + (at - i) * (pulse[i + 1]! - pulse[i]!)));
  }
  return beats;
}

/** Counts twice as fast, or half as fast, through the whole song. Halving keeps the beats that carry the most downbeats. */
export function scaleTempo(edits: ChartEdits, chart: Chart, factor: 2 | 0.5): EditResult {
  const { pulse } = chart.song.rhythm;
  const times = pulse.map((b) => b.time);
  if (factor === 2) return done({ ...edits, beats: resample(times, 0, 0.5) });
  if (times.length < 4) return refuse("There are too few beats to halve the tempo.");
  const odd = pulse.reduce((sum, b, i) => sum + (b.beatInBar === 1 ? (i % 2 ? 1 : -1) : 0), 0);
  return done({ ...edits, beats: resample(times, odd > 0 ? 1 : 0, 2) });
}

/**
 * How tapped beats may relate to the tracked pulse: numerator, denominator and
 * how far off the taps may be. The odd ratios lie close to many wrong tempos,
 * so they have to fit better.
 */
const RATIOS: readonly (readonly [number, number, number])[] = [
  [1, 1, 0.04], [2, 1, 0.04], [1, 2, 0.04], [4, 1, 0.04], [1, 4, 0.04], [3, 1, 0.03], [1, 3, 0.03],
  [3, 2, 0.02], [2, 3, 0.02], [4, 3, 0.015], [3, 4, 0.015],
];

/** Least squares line through points at whole-number steps: value = first + step * k. */
function fitLine(ks: readonly number[], values: readonly number[]): { first: number; step: number } {
  const n = ks.length;
  const meanK = ks.reduce((a, b) => a + b, 0) / n;
  const meanV = values.reduce((a, b) => a + b, 0) / n;
  let top = 0;
  let bottom = 0;
  ks.forEach((k, i) => {
    top += (k - meanK) * (values[i]! - meanV);
    bottom += (k - meanK) ** 2;
  });
  const step = top / bottom;
  return { first: meanV - step * meanK, step };
}

/**
 * Sets the beats of the whole song from a few taps. `taps` are positions in the
 * song in seconds, not clock times, so tapping works at any playback speed.
 * When the taps fit the tracked pulse (twice as fast, half, three against two)
 * the new beats follow that pulse through the song. When they do not, the
 * tapped tempo is carried both ways and pulled onto the notes that were heard.
 */
export function tapTempo(edits: ChartEdits, chart: Chart, taps: readonly number[]): EditResult {
  const sorted = [...taps].filter((t) => Number.isFinite(t) && t >= 0 && t <= chart.durationSec).sort((a, b) => a - b);
  const clean = sorted.filter((t, i) => i === 0 || t - sorted[i - 1]! > 0.08);
  if (clean.length < 4) return refuse("Tap at least four beats along with the song.");
  const gap = median(clean.slice(1).map((t, i) => t - clean[i]!));
  if (gap > 3) return refuse("Those taps are too far apart. Tap on every beat.");
  // A missed tap leaves a gap of two beats.
  const ks = [0];
  clean.slice(1).forEach((t, i) => ks.push(ks[i]! + Math.max(1, Math.round((t - clean[i]!) / gap))));
  const line = fitLine(ks, clean);
  const worst = clean.map((t, i) => Math.abs(t - line.first - line.step * ks[i]!)).sort((a, b) => a - b)[Math.floor(clean.length * 0.8)]!;
  if (worst > 0.2 * line.step) return refuse("The taps were too uneven to follow. Try again, one tap on each beat.");

  const { evidence } = chart.song;
  const pulse = buildRhythm(evidence, { meters: [], beats: null }).pulse.map((b) => b.time);
  const inPulse = clean.map((t) => {
    const i = Math.min(pulse.length - 2, Math.max(0, lastAtOrBefore(pulse, t)));
    return i + (t - pulse[i]!) / (pulse[i + 1]! - pulse[i]!);
  });
  const { step } = fitLine(ks, inPulse);
  const ratio = RATIOS.find(([p, q, slack]) => Math.abs(step / (p / q) - 1) < slack);
  const spread = ratio ? inPulse.map((at, i) => at - ks[i]! * (ratio[0] / ratio[1])) : [];
  const first = median(spread);
  const follows = ratio && spread.every((x) => Math.abs(x - first) < 0.35 * (ratio[0] / ratio[1]));
  const beats = follows ? resample(pulse, settlePhase(first, ratio[1]), ratio[0] / ratio[1]) : followNotes(evidence, line);
  return done({ ...edits, beats });
}

/** Hands are a little early or late. The beats sit on the pulse, unless they were clearly tapped between it. */
function settlePhase(first: number, q: number): number {
  const on = Math.round(first * q) / q;
  return Math.abs(first - on) <= 0.3 / q ? on : Math.round(first * q * 2) / (q * 2);
}

/** Carries a tempo from the tapped stretch to both ends, nudged at each beat by the notes that start near it. */
function followNotes(evidence: Evidence, { first, step }: { first: number; step: number }): number[] {
  const onsets = evidence.notes ? Object.values(evidence.notes).flat().map((n) => n.start).sort((a, b) => a - b) : [];
  const duration = evidence.source.durationSec;
  const walk = (direction: 1 | -1): number[] => {
    const beats: number[] = [];
    let period = step;
    for (let time = first; time > -0.2 * period && time < duration; ) {
      const reach = 0.15 * period;
      let sum = 0;
      let count = 0;
      for (let i = Math.max(0, lastAtOrBefore(onsets, time - reach)); i < onsets.length && onsets[i]! <= time + reach; i++) {
        if (onsets[i]! < time - reach) continue;
        sum += onsets[i]! - time;
        count++;
      }
      const error = count ? sum / count : 0;
      period = Math.min(step * 1.1, Math.max(step * 0.9, period + direction * 0.05 * error));
      beats.push(round(Math.max(0, time + 0.4 * error)));
      time += 0.4 * error + direction * period;
    }
    return beats;
  };
  return [...walk(-1).slice(1).reverse(), ...walk(1)];
}
