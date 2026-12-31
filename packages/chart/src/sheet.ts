import type { LaneName } from "./contract.ts";
import type { ChordLabel } from "./names.ts";
import { barCells, barsBySection, keyAtTime, type Chart, type ChartBar, type ChartKey } from "./view.ts";

export interface ExportOptions {
  title: string;
  /** Default "combined". */
  lane?: LaneName;
  /** With a capo set: the guitar shapes (default) or the sounding chords. */
  names?: "shapes" | "sounding";
}

export interface SheetCell {
  label: ChordLabel;
  /** Half beats after the bar line. */
  at: number;
  /** Only the first cell of a bar can be held over from the bar before. */
  held: boolean;
}

export interface SheetBar {
  bar: ChartBar;
  /** One per chord, the first always on the bar line. */
  cells: SheetCell[];
  /** The key to print at this bar, or null when it goes on or stands in the heading. */
  key: ChartKey | null;
  /** True when the time signature is printed here. The first one stands in the heading. */
  newMeter: boolean;
}

/** A chart cut down to what goes on paper. */
export interface Sheet {
  title: string;
  /** As in the heading: the key of the first bar and the meter of the first full one. */
  key: ChartKey | null;
  meter: string;
  /** "Key", "Tempo" and so on, in printing order. */
  facts: { name: string; value: string }[];
  /** Fret of the capo when the names are shapes, else 0. */
  capo: number;
  /** A change of key, "A major" or with a capo "A major, shapes in F♯ major". */
  keyName: (key: ChartKey) => string;
  groups: { label: string | null; bars: SheetBar[] }[];
}

const signed = (n: number) => `${Math.abs(n)} semitone${Math.abs(n) === 1 ? "" : "s"} ${n > 0 ? "up" : "down"}`;

export function buildSheet(chart: Chart, options: ExportOptions): Sheet {
  const lane = options.lane ?? "combined";
  const { transpose } = chart.view;
  const capo = options.names === "sounding" ? 0 : chart.view.capo;
  const keyName = (key: ChartKey) => (capo ? `${key.text}, shapes in ${key.shapes}` : key.text);

  const groups = barsBySection(chart).map(({ section, bars }) => ({
    label: section?.label ?? null,
    bars: bars.map((bar): SheetBar => ({
      bar,
      cells: barCells(chart, bar, lane).map(({ event, offset, held }) => ({
        label: (capo && event.shape) || event.label,
        at: Math.round(offset * 2),
        held,
      })),
      key: bar.keyChange,
      newMeter: bar.meterChange,
    })),
  }));
  // Silence before the first full bar and after the last chord is not worth printing.
  const silent = ({ cells }: SheetBar) => cells.every((c) => c.label.spoken === "no chord");
  while (groups.length > 1 || (groups[0]?.bars.length ?? 0) > 1) {
    const last = groups.at(-1)!;
    if (last.label !== null || !silent(last.bars.at(-1)!)) break;
    last.bars.pop();
    if (last.bars.length === 0) groups.pop();
  }

  const opening = groups[0];
  if (opening && opening.label === null && opening.bars.length > 1 && opening.bars[0]!.bar.number === 0 && silent(opening.bars[0]!)) opening.bars.shift();

  const [first, second] = groups.flatMap((group) => group.bars);
  const full = first?.bar.number === 0 && second ? second : first;
  const key = first ? keyAtTime(chart, first.bar.start) : (chart.keys[0] ?? null);
  const meter = full ? `${full.bar.beatsPerBar}/${full.bar.beatUnit}` : "";
  if (first) Object.assign(first, { key: null, newMeter: false });
  if (full) full.newMeter = false;
  const facts = [
    { name: "Key", value: key?.text ?? "" },
    { name: "Tempo", value: String(Math.round(chart.tempoBpm)) },
    { name: "Time", value: meter },
    { name: "Capo", value: capo && key ? `${capo}, shapes in ${key.shapes}` : "" },
    { name: "Transposed", value: transpose ? signed(transpose) : "" },
    { name: "Part", value: lane === "combined" ? "" : lane[0]!.toUpperCase() + lane.slice(1) },
  ].filter((fact) => fact.value);
  return { title: options.title.replace(/\s+/g, " ").trim() || "Untitled", key, meter, facts, capo, keyName, groups };
}
