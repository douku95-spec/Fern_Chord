/** Finds what overlaps a stretch of time without going through the whole list. */
export class Timeline<T extends { start: number; end: number }> {
  readonly items: readonly T[];
  /** The latest end among the items up to each one. Null when the items are not in order of their start. */
  private readonly reach: Float64Array | null;

  constructor(items: readonly T[]) {
    this.items = items;
    if (items.some((item, i) => i > 0 && !(item.start >= items[i - 1]!.start))) {
      this.reach = null;
      return;
    }
    this.reach = new Float64Array(items.length);
    let latest = -Infinity;
    items.forEach((item, i) => (this.reach![i] = latest = Math.max(latest, item.end)));
  }

  /** The items that may overlap a stretch, in their own order. Some at the near end may not. */
  around(start: number, end: number): readonly T[] {
    const { items, reach } = this;
    if (!reach) return items;
    const first = firstWhere(items.length, (i) => reach[i]! > start);
    return items.slice(first, firstWhere(items.length, (i) => items[i]!.start >= end));
  }
}

/** The first index for which a test holds that stays true once it is true, or the length. */
function firstWhere(length: number, test: (i: number) => boolean): number {
  let low = 0;
  let high = length;
  while (low < high) {
    const mid = (low + high) >> 1;
    if (test(mid)) high = mid;
    else low = mid + 1;
  }
  return low;
}
