import type { ChordLabel } from "@fern/chart";

/** Roughly how wide a name is, in em of the root: enough to choose a size that fits. */
export function nameWidth({ root, base, raised, bass }: ChordLabel): number {
  const wide = (text: string) => [...text].reduce((sum, c) => sum + (/[♭♯()/1.]/.test(c) ? 0.42 : /[mMΔø]/.test(c) ? 0.86 : 0.64), 0);
  return wide(root) * 1.08 + wide(base) * 0.74 + wide(raised) * 0.66 + (bass ? wide(`/${bass}`) * 0.84 : 0);
}

export interface Fit {
  /** Font size in px. Below 9 nothing can be read, so nothing should be drawn. */
  size: number;
  /** The extension goes under the root. */
  stacked: boolean;
  /** What is drawn: the whole name, or its beginning with "…". */
  label: ChordLabel;
}

/** The largest way to write a name in `room` px: on one line, on two, or cut. "A…" is not mistaken for A major. */
export function fitName(label: ChordLabel, room: number, natural: number, { least = 12, tall = false }: { least?: number; tall?: boolean } = {}): Fit {
  const inline = room / nameWidth(label);
  if (inline >= least) return { size: Math.min(natural, Math.floor(inline)), stacked: false, label };
  if (tall) {
    const top = nameWidth({ ...label, raised: "", bass: null });
    const under = nameWidth({ ...label, root: "", base: "" }) * 1.1;
    const both = room / Math.max(top, under, 0.01);
    if (both >= 11) return { size: Math.min(18, Math.floor(both)), stacked: true, label };
  }
  const cut = (base: string, raised: string) => ({ ...label, base, raised, bass: null });
  const ways = [cut(label.base, "…"), cut("", "…"), cut("", "")];
  const best = ways.find((way) => room / nameWidth(way) >= 11) ?? ways[2]!;
  return { size: Math.min(natural, 15, Math.floor(room / nameWidth(best))), stacked: false, label: best };
}
