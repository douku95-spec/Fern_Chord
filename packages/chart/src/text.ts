import { buildSheet, type ExportOptions, type Sheet, type SheetBar } from "./sheet.ts";
import type { Chart, ChartKey } from "./view.ts";

const BARS_PER_LINE = 4;

const plainSigns = (text: string) => text.replaceAll("♭", "b").replaceAll("♯", "#");

const meterText = ({ bar }: SheetBar) => `${bar.beatsPerBar}/${bar.beatUnit}`;

/** True when a chord starts between two beats, so the bar has to be written in half beats. */
const needsHalves = ({ cells }: SheetBar) => cells.some((c) => c.at % 2 === 1);

/** One entry per beat (or half beat): the chord that starts there, or a dot. */
function slots({ bar, cells }: SheetBar, halves: boolean, name: (cell: SheetBar["cells"][number]) => string): string[] {
  const row = new Array<string>(bar.beats.length * (halves ? 2 : 1)).fill(".");
  for (const cell of cells) row[Math.min(row.length - 1, halves ? cell.at : cell.at / 2)] = name(cell);
  return row;
}

interface Run {
  bars: SheetBar[];
  /** Printed before the run: the key or meter that starts with it. */
  key: ChartKey | null;
  meter: string | null;
}

/** Splits a section where the key or the time signature changes, because that starts a new line. */
function runsOf(bars: readonly SheetBar[]): Run[] {
  const runs: Run[] = [];
  for (const bar of bars) {
    const meter = bar.newMeter ? meterText(bar) : null;
    if (runs.length === 0 || meter || bar.key) runs.push({ bars: [], key: bar.key, meter });
    runs.at(-1)!.bars.push(bar);
  }
  return runs;
}

function chunk<T>(items: readonly T[], size: number): T[][] {
  return Array.from({ length: Math.ceil(items.length / size) }, (_, i) => items.slice(i * size, (i + 1) * size));
}

/** The chart as plain text: one bar per box, a dot for every beat the chord goes on. */
export function toPlainText(chart: Chart, options: ExportOptions): string {
  const sheet = buildSheet(chart, options);
  const lines = [sheet.title, sheet.facts.map((f) => `${f.name}: ${plainSigns(f.value)}`).join("   ")];
  for (const { label, bars } of sheet.groups) {
    lines.push("");
    if (label) lines.push(`[${label}]`);
    for (const run of runsOf(bars)) {
      if (run.key) lines.push(`Key: ${plainSigns(sheet.keyName(run.key))}`);
      if (run.meter) lines.push(`Time: ${run.meter}`);
      const texts = run.bars.map((bar) => slots(bar, needsHalves(bar), (c) => plainSigns(c.label.text)).join(" "));
      const rows = chunk(texts, BARS_PER_LINE);
      const widths = Array.from({ length: BARS_PER_LINE }, (_, i) => Math.max(...rows.map((row) => row[i]?.length ?? 0)));
      for (const row of rows) lines.push(`| ${row.map((text, i) => text.padEnd(widths[i]!)).join(" | ")} |`);
    }
  }
  return lines.join("\n") + "\n";
}

/** Braces would end a ChordPro directive early. */
const directive = (name: string, value: string) => `{${name}: ${value.replace(/[{}]/g, "").trim()}}`;

/** "D♭ major" is "Db" in ChordPro, "C♯ minor" is "C#m". With a capo it is the key of the shapes. */
const keyValue = (key: ChartKey, { capo }: Sheet) => plainSigns((capo && key.shapes) || key.text).replace(" major", "").replace(" minor", "m");

/**
 * The chart as ChordPro, with the bars in grids. With a capo the chords are the
 * shapes and the capo directive says where they sound, as the format expects.
 */
export function toChordPro(chart: Chart, options: ExportOptions): string {
  const sheet = buildSheet(chart, options);
  const lines = [directive("title", sheet.title)];
  if (sheet.key) lines.push(directive("key", keyValue(sheet.key, sheet)));
  lines.push(directive("tempo", String(Math.round(chart.tempoBpm))));
  if (sheet.meter) lines.push(directive("time", sheet.meter));
  if (sheet.capo) lines.push(directive("capo", String(sheet.capo)));
  for (const { label, bars } of sheet.groups) {
    lines.push("");
    if (label) lines.push(directive("comment", label));
    for (const run of runsOf(bars)) {
      if (run.key) lines.push(directive("key", keyValue(run.key, sheet)));
      if (run.meter) lines.push(directive("time", run.meter));
      const halves = run.bars.some(needsHalves);
      const widest = Math.max(...run.bars.map((b) => b.bar.beats.length)) * (halves ? 2 : 1);
      lines.push(directive("start_of_grid", `${BARS_PER_LINE}x${widest}`));
      for (const row of chunk(run.bars, BARS_PER_LINE)) {
        lines.push(`| ${row.map((bar) => slots(bar, halves, (c) => c.label.plain).join(" ")).join(" | ")} |`);
      }
      lines.push("{end_of_grid}");
    }
  }
  return lines.join("\n") + "\n";
}
