import type { PdfFile, PdfOptions } from "./pdf.ts";
import type { Chart } from "./view.ts";

export type * from "./contract.ts";

export {
  barAt, barCells, barsBySection, buildChart, DEFAULT_VIEW, emptyEdits, eventAt, keyAtTime, laneOf, positionAt,
} from "./view.ts";
export type {
  BarCell, Chart, ChartBar, ChartEvent, ChartKey, ChartLane, ChartMeter, ChartReading, ChartSection, Position,
} from "./view.ts";
export type { ChordLabel, HeardNote, ToneLabel } from "./names.ts";
export { deriveSong } from "./song.ts";
export type { Song } from "./song.ts";

export { chooseAlternate, merge, moveBoundary, retype, revert, setVocals, split } from "./edit-chords.ts";
export type { EditResult } from "./edit-chords.ts";
export { changeMeter, resetRhythm, scaleTempo, setDownbeat, tapTempo } from "./edit-rhythm.ts";
export type { Meter } from "./rhythm.ts";
export { addSection, moveSection, removeSection, renameSection, resetKeys, setKey } from "./edit-structure.ts";
export { createHistory, record, redo, saved, undo } from "./history.ts";
export type { History } from "./history.ts";

export { toChordPro, toPlainText } from "./text.ts";
export type { ExportOptions } from "./sheet.ts";
export { toExplore } from "./explore.ts";
export type { ExploreHandoff } from "./explore.ts";

export type { PdfFile, PdfOptions };

/** The chart as a printable PDF. The PDF code and its fonts are loaded on first use, not with the page. */
export async function toPdf(chart: Chart, options: PdfOptions): Promise<PdfFile> {
  const { drawPdf } = await import("./pdf.ts");
  return drawPdf(chart, options);
}
