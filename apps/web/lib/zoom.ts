import type { ChartIndex } from "./chart-index.ts";

const STEP = 1.25;
const WIDEST = 400;
/** A chord at this quantile of length gets this many pixels, so most names have room and few songs start far zoomed out. */
const ROOMY = 60;

const clamp = (x: number, low: number, high: number) => Math.min(high, Math.max(low, x));

export interface Zoom {
  /** Pixels per second. */
  first: number;
  min: number;
  max: number;
}

/** Sizes for one song: a chord of one beat is readable at first, and zoomed out a chord is still wide enough to click. */
export function zoomFor(index: ChartIndex): Zoom {
  const lengths = index
    .events("combined")
    .map((e) => e.end - e.start)
    .sort((a, b) => a - b);
  const at = (share: number) => Math.max(0.1, lengths[Math.floor((lengths.length - 1) * share)] ?? 1);
  const min = clamp(18 / at(0.5), 6, 60);
  return { first: clamp(ROOMY / at(0.15), Math.max(min, 44), 160), min, max: WIDEST };
}

export const zoomBy = (now: number, steps: number, { min, max }: Zoom): number => clamp(now * STEP ** steps, min, max);
