import { rgb, type PDFPage, type RGB } from "pdf-lib";
import type { ChordLabel } from "./names.ts";
import { Pen, type DrawText } from "./pdf-pen.ts";
import { buildSheet, type ExportOptions, type SheetBar } from "./sheet.ts";
import type { Chart } from "./view.ts";

export interface PdfOptions extends ExportOptions {
  /** Default "a4". */
  paper?: "a4" | "letter";
  /**
   * Draws a piece of the title or of a section name that the fonts of the PDF
   * cannot write, such as Chinese or emoji. Only asked for such pieces. Without
   * it, or when it gives null, they are printed as empty boxes.
   */
  drawText?: DrawText;
}

export interface PdfFile {
  bytes: Uint8Array;
  /** Letters of the title or section names that were printed as empty boxes. Usually empty. */
  missingLetters: string[];
}

const PAPER = { a4: [595.28, 841.89], letter: [612, 792] } as const;
const MARGIN = 46;
const CHORD = 16;
/** Chord names shrink to this share before a line gets fewer bars. */
const SMALLEST = 0.75;
/** Least room between two chord names. */
const GAP = 6;
const BARS_PER_LINE = 4;
const BOX = 34;
/** Room between lines of bars, for bar numbers and key names. It shrinks to the second one to save a page that would hold a single line. */
const LINE_GAP = 16;
const TIGHT_GAP = 11;
const LABEL = 22;
const GROUP_GAP = 6;
const TITLE = 22;
const PAD = 7;

/** A chord name with the sizes and heights of its pieces, as multiples of the chord size. */
function pieces(label: ChordLabel): { text: string; size: number; lift: number; bold: boolean }[] {
  if (label.spoken === "no chord") return [{ text: label.text, size: 0.72, lift: 0, bold: false }];
  return [
    { text: label.root, size: 1, lift: 0, bold: true },
    { text: label.base, size: 0.76, lift: 0, bold: true },
    { text: label.raised, size: 0.66, lift: 0.36, bold: true },
    { text: label.bass ? `/${label.bass}` : "", size: 0.82, lift: 0, bold: true },
  ].filter((p) => p.text);
}

/** One line of bars. */
interface Row {
  /** The section name above it, or null. */
  label: string | null;
  bars: SheetBar[];
  /** Bars that would fill the line. */
  perLine: number;
  endsGroup: boolean;
}

type RowSize = Pick<Row, "label" | "endsGroup">;

/** Which row starts each page, given the room on the first page and on the others. */
function paginate(rows: readonly RowSize[], gap: number, firstRoom: number, room: number): number[] {
  const starts = [0];
  let left = firstRoom;
  rows.forEach((row, i) => {
    const height = (row.label ? LABEL : 0) + gap + BOX;
    if (height > left && i > starts.at(-1)!) {
      starts.push(i);
      left = room;
    }
    left -= height + (row.endsGroup ? GROUP_GAP : 0);
  });
  return starts;
}

/** Pages without a last one that holds a single line: the lines move closer together, or one more goes along. */
export function layPages(rows: readonly RowSize[], firstRoom: number, room: number): { gap: number; starts: number[] } {
  const starts = paginate(rows, LINE_GAP, firstRoom, room);
  if (starts.length === 1 || starts.at(-1)! < rows.length - 1) return { gap: LINE_GAP, starts };
  for (let gap = LINE_GAP - 1; gap >= TIGHT_GAP; gap--) {
    const closer = paginate(rows, gap, firstRoom, room);
    if (closer.length < starts.length) return { gap, starts: closer };
  }
  if (starts.at(-1)! - starts.at(-2)! > 2) starts[starts.length - 1]!--;
  return { gap: LINE_GAP, starts };
}

/**
 * The chart as a printable page: bars in a grid by section, with a dot for
 * every beat. A grey name is a chord held over from the bar before.
 */
export async function drawPdf(chart: Chart, options: PdfOptions): Promise<PdfFile> {
  const ink = rgb(0.09, 0.15, 0.12);
  const quiet = rgb(0.42, 0.48, 0.44);
  const line = rgb(0.72, 0.77, 0.73);
  const fern = rgb(0.18, 0.435, 0.29);

  const sheet = buildSheet(chart, options);
  const pen = await Pen.create(options.drawText);
  const { doc } = pen;
  doc.setTitle(sheet.title);
  doc.setCreator("Fern Chord");
  doc.setProducer("Fern Chord");
  doc.setLanguage("en");

  const [pageWidth, pageHeight] = PAPER[options.paper ?? "a4"];
  const content = pageWidth - 2 * MARGIN;
  let page: PDFPage = doc.addPage([pageWidth, pageHeight]);
  let y = pageHeight - MARGIN;

  // --- Heading ---
  y -= 20;
  const title = await pen.wrap(sheet.title, content, 2, TITLE, ink, "bold");
  title.forEach((text, i) => {
    if (i > 0) y -= 26;
    pen.write(page, text, MARGIN, y, TITLE, ink, "bold");
  });
  y -= 18;
  let x = MARGIN;
  for (const fact of sheet.facts) {
    const width = pen.width(`${fact.name} `, 9.5) + pen.width(fact.value, 9.5, "bold");
    if (x > MARGIN && x + width > MARGIN + content) {
      x = MARGIN;
      y -= 14;
    }
    x = pen.write(page, `${fact.name} `, x, y, 9.5, quiet);
    x = pen.write(page, fact.value, x, y, 9.5, ink, "bold") + 16;
  }
  y -= 14;
  page.drawLine({ start: { x: MARGIN, y }, end: { x: MARGIN + content, y }, thickness: 0.75, color: line });
  y -= 6;

  // --- Bars ---
  const labelWidth = (label: ChordLabel) => pieces(label).reduce((sum, p) => sum + pen.width(p.text, p.size * CHORD, p.bold ? "bold" : "regular"), 0);
  const meterWidth = (bar: SheetBar) => (bar.newMeter ? 18 : 0);
  /** Room for the chords of a bar, after the line, the time signature and the edges. */
  const innerWidth = (bar: SheetBar, width: number) => width - PAD - meterWidth(bar) - 4;
  const scaleOf = (bar: SheetBar, width: number) => {
    const names = bar.cells.reduce((sum, cell) => sum + labelWidth(cell.label), 0);
    return Math.min(1, (innerWidth(bar, width) - GAP * (bar.cells.length - 1)) / names);
  };

  /** Where each chord starts. A name that needs the room pushes the next one along, and the beats with it. */
  const placeCells = ({ bar, cells }: SheetBar, room: number, scale: number) => {
    const widths = cells.map((cell) => labelWidth(cell.label) * scale);
    const at: number[] = [];
    cells.forEach((cell, i) => at.push(Math.max((cell.at / (2 * bar.beats.length)) * room, i ? at[i - 1]! + widths[i - 1]! + GAP : 0)));
    let limit = room;
    for (let i = cells.length - 1; i > 0; i--) {
      at[i] = Math.min(at[i]!, limit - widths[i]!);
      limit = at[i]! - GAP;
    }
    return at;
  };

  const drawChord = (label: ChordLabel, at: number, baseline: number, scale: number, color: RGB) => {
    for (const p of pieces(label)) {
      at = pen.write(page, p.text, at, baseline + p.lift * CHORD * scale, p.size * CHORD * scale, color, p.bold ? "bold" : "regular");
    }
  };

  const drawBar = (sheetBar: SheetBar, left: number, width: number, top: number, scale: number) => {
    const { bar, cells, key } = sheetBar;
    page.drawLine({ start: { x: left, y: top }, end: { x: left, y: top - BOX }, thickness: 1, color: ink });
    const from = left + PAD + meterWidth(sheetBar);
    if (sheetBar.newMeter) {
      for (const [text, drop] of [[bar.beatsPerBar, 14], [bar.beatUnit, 27]] as const) {
        pen.write(page, String(text), left + PAD + 5 - pen.width(String(text), 13, "bold") / 2, top - drop, 13, fern, "bold");
      }
    }
    const room = innerWidth(sheetBar, width);
    const at = placeCells(sheetBar, room, scale);
    const anchors = [...cells.map((cell, i) => [cell.at / 2, at[i]!] as const), [bar.beats.length, room] as const];
    bar.beats.forEach((_, beat) => {
      const i = Math.max(0, anchors.findLastIndex(([b]) => b <= beat));
      const [[b0, x0], [b1, x1]] = [anchors[i]!, anchors[i + 1]!];
      const color = beat === 0 ? ink : quiet;
      page.drawCircle({ x: from + x0 + ((beat - b0) / (b1 - b0)) * (x1 - x0) + 1.2, y: top - BOX + 5, size: beat === 0 ? 1.3 : 0.8, color });
    });
    cells.forEach((cell, i) => {
      drawChord(cell.label, from + at[i]!, top - 21, scale, cell.held || cell.label.spoken === "no chord" ? quiet : ink);
    });
    if (key) pen.write(page, `Key ${sheet.keyName(key)}`, left + 16, top + 4, 8, fern, "bold");
  };

  const rows: Row[] = [];
  for (const { label, bars } of sheet.groups) {
    let i = 0;
    while (i < bars.length) {
      let count = Math.min(BARS_PER_LINE, bars.length - i);
      let perLine = BARS_PER_LINE;
      while (perLine > 1 && bars.slice(i, i + count).some((bar) => scaleOf(bar, content / perLine) < SMALLEST)) {
        perLine--;
        count = Math.min(perLine, count);
      }
      rows.push({ label: i === 0 ? label : null, bars: bars.slice(i, i + count), perLine, endsGroup: i + count >= bars.length });
      i += count;
    }
  }

  const floor = MARGIN + 14;
  const { gap, starts } = layPages(rows, y - floor, pageHeight - MARGIN - floor);
  for (const [index, row] of rows.entries()) {
    if (index > 0 && starts.includes(index)) {
      page = doc.addPage([pageWidth, pageHeight]);
      y = pageHeight - MARGIN;
    }
    if (row.label) {
      y -= LABEL;
      const [label = ""] = await pen.wrap(row.label, content, 1, 12, fern, "bold");
      pen.write(page, label, MARGIN, y, 12, fern, "bold");
    }
    y -= gap;
    const width = content / row.perLine;
    if (row.bars[0]!.bar.number > 0) pen.write(page, String(row.bars[0]!.bar.number), MARGIN, y + 4, 7, quiet);
    row.bars.forEach((bar, k) => drawBar(bar, MARGIN + k * width, width, y, scaleOf(bar, width)));
    const end = MARGIN + row.bars.length * width;
    page.drawLine({ start: { x: end, y }, end: { x: end, y: y - BOX }, thickness: 1, color: ink });
    page.drawLine({ start: { x: MARGIN, y: y - BOX }, end: { x: end, y: y - BOX }, thickness: 0.5, color: line });
    page.drawLine({ start: { x: MARGIN, y }, end: { x: end, y }, thickness: 0.5, color: line });
    y -= BOX + (row.endsGroup ? GROUP_GAP : 0);
  }

  const pages = doc.getPages();
  const [footer = ""] = pages.length > 1 ? await pen.wrap(sheet.title, content - 80, 1, 8, quiet, "bold") : [];
  pages.forEach((p, i) => {
    const text = `Page ${i + 1} of ${pages.length}`;
    pen.write(p, text, pageWidth - MARGIN - pen.width(text, 8), MARGIN - 18, 8, quiet);
    if (i === 0 && sheet.groups.some((g) => g.bars.some((b) => b.cells[0]?.held))) pen.write(p, "Grey: held from the bar before", MARGIN, MARGIN - 18, 8, quiet);
    if (i > 0) pen.write(p, footer, MARGIN, MARGIN - 18, 8, quiet, "bold");
  });
  return { bytes: await doc.save(), missingLetters: [...pen.missing] };
}
