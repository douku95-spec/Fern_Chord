import type { StemName } from "../../../../contracts/evidence.ts";
import { TRACKS, type TrackName } from "./protocol.ts";

export interface TrackSetting {
  /** 1 is the level in the recording, 0 to 2. */
  gain: number;
  muted: boolean;
  /** While any stem is soloed, only soloed stems sound, muted or not. */
  solo: boolean;
}

export interface MixPlan {
  /** One factor per entry of TRACKS. */
  weights: number[];
  /** Stems whose level could not be followed because too many differ at once. They sound with the rest. */
  approximated: StemName[];
}

/**
 * Decides which tracks to play, and how loud, for the levels asked for.
 *
 * It starts from the mix at some base level and adds each stem's difference from
 * that level. With every stem at the same level that is the mix alone: the
 * recording, untouched. The base is the lowest level asked for, because separated
 * stems do not add up to the mix exactly: what is left over then fades with the
 * first stem turned down, instead of dropping out at the first touch, and is gone
 * once any stem is silent.
 *
 * When that needs more stems than `maxStems` (phones), the base is the level most
 * stems share, so muting one stem costs two tracks instead of five. Three stems
 * cover every combination of solo and mute.
 *
 * `hidden` stems have no control of their own. They follow Other, or, when Other
 * is hidden too, the loudest visible stem, and they are silent during a solo.
 */
export function planMix(
  available: readonly TrackName[],
  settings: Readonly<Record<StemName, TrackSetting>>,
  hidden: readonly StemName[],
  volume: number,
  maxStems: number,
): MixPlan {
  const stems = TRACKS.slice(1).filter((t) => available.includes(t)) as StemName[];
  const shown = stems.filter((t) => !hidden.includes(t));
  const solo = shown.some((t) => settings[t].solo);
  const own = (t: StemName) => (solo ? settings[t].solo : !settings[t].muted) ? settings[t].gain : 0;
  const rest = shown.includes("other") ? own("other") : solo ? 0 : Math.min(1, Math.max(0, ...shown.map(own)));
  const levels = stems.map((t) => (shown.length === 0 ? 1 : shown.includes(t) ? own(t) : rest));

  const build = (base: number, corrected: StemName[]): MixPlan => ({
    weights: TRACKS.map((t) => {
      if (t === "mix") return base * volume;
      return corrected.includes(t) ? (levels[stems.indexOf(t)]! - base) * volume : 0;
    }),
    approximated: shown.filter((t) => !corrected.includes(t) && levels[stems.indexOf(t)] !== base),
  });
  const differing = (base: number) => stems.filter((_, i) => levels[i] !== base);

  if (levels.length === 0) return build(1, []);
  const lowest = Math.min(...levels);
  if (differing(lowest).length <= maxStems) return build(lowest, differing(lowest));
  const base = levels.reduce((best, l) => (differing(l).length < differing(best).length ? l : best), 1);
  const furthest = differing(base).sort((a, b) => Math.abs(levels[stems.indexOf(b)]! - base) - Math.abs(levels[stems.indexOf(a)]! - base));
  return build(base, furthest.slice(0, maxStems));
}
