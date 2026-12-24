/**
 * Makes the two fonts the PDF export prints with, and packs them into one file
 * so the export needs no network and no file system. Inter comes as a variable
 * WOFF2 split by script. The PDF library can only embed plain fixed fonts, so
 * this draws every letter at one weight and writes a small TrueType font.
 * Run after updating Inter: node packages/chart/scripts/pack-fonts.ts
 */
import { copyFileSync, readFileSync, writeFileSync } from "node:fs";
import fontkit from "@pdf-lib/fontkit";

const inter = new URL("../../../node_modules/@fontsource-variable/inter/", import.meta.url);
const assets = new URL("../assets/", import.meta.url);

/** Small print is always plain English. Titles and section names can be in any script Inter has. */
const FONTS = {
  regular: { weight: 400, subsets: ["latin"] },
  bold: { weight: 640, subsets: ["latin", "latin-ext", "vietnamese", "greek", "greek-ext", "cyrillic", "cyrillic-ext"] },
};

interface Outline {
  advance: number;
  contours: { x: number; y: number; on: boolean }[][];
}

interface Point {
  x: number;
  y: number;
}

interface VariableFont {
  variationCoords: number[];
  _variationProcessor?: { transformPoints(glyph: number, points: Point[]): void } | null;
  _transformedGlyphs: { points?: Point[]; components?: { dx: number; dy: number }[] }[];
  getGlyph(id: number): unknown;
  unitsPerEm: number;
  ascent: number;
  descent: number;
  characterSet: number[];
  glyphForCodePoint(code: number): { advanceWidth: number; path: { commands: { command: string; args: number[] }[] } };
}

/**
 * Opens a variable WOFF2 at one weight. fontkit reads such files, but applies
 * the weight only to the widths, so the outlines are moved here.
 */
function openAt(file: URL, weight: number): VariableFont {
  const font = fontkit.create(readFileSync(file)) as unknown as VariableFont;
  // Reading the first letter unpacks all outlines, which fails while a weight is set.
  Object.defineProperty(font, "_variationProcessor", { value: null, configurable: true });
  font.getGlyph(0);
  delete font._variationProcessor;
  font.variationCoords = [weight];
  const point = fontkitPoint(font);
  font._transformedGlyphs.forEach((glyph, id) => {
    // The format counts four extra points after the real ones, for the widths.
    const extra = Array.from({ length: 4 }, () => point(0, 0));
    if (glyph.points) font._variationProcessor!.transformPoints(id, [...glyph.points, ...extra]);
    if (!glyph.components) return;
    const offsets = glyph.components.map((c) => point(c.dx, c.dy));
    font._variationProcessor!.transformPoints(id, [...offsets, ...extra]);
    glyph.components.forEach((c, i) => ([c.dx, c.dy] = [offsets[i]!.x, offsets[i]!.y]));
  });
  return font;
}

/** Makes points of the kind fontkit works with, which it does not export. */
function fontkitPoint(font: VariableFont): (x: number, y: number) => Point {
  const sample = font._transformedGlyphs.find((g) => g.points?.length)!.points![0]!;
  const Point = sample.constructor as new (onCurve: boolean, endContour: boolean, x: number, y: number) => Point;
  return (x, y) => new Point(true, true, x, y);
}

function outlineOf(glyph: ReturnType<VariableFont["glyphForCodePoint"]>): Outline {
  const contours: Outline["contours"] = [];
  const add = (x: number, y: number, on: boolean) => contours.at(-1)!.push({ x: Math.round(x), y: Math.round(y), on });
  for (const { command, args } of glyph.path.commands) {
    if (command === "moveTo") {
      contours.push([]);
      add(args[0]!, args[1]!, true);
    } else if (command === "lineTo") add(args[0]!, args[1]!, true);
    else if (command === "quadraticCurveTo") {
      add(args[0]!, args[1]!, false);
      add(args[2]!, args[3]!, true);
    } else if (command === "closePath") {
      const contour = contours.at(-1)!;
      const [first, last] = [contour[0]!, contour.at(-1)!];
      if (contour.length > 1 && last.on && first.x === last.x && first.y === last.y) contour.pop();
    } else throw new Error(`Unexpected outline command ${command}.`);
  }
  return { advance: Math.round(glyph.advanceWidth), contours: contours.filter((c) => c.length > 2) };
}

const u16 = (...values: number[]) => values.flatMap((v) => [(v >> 8) & 255, v & 255]);
const u32 = (...values: number[]) => values.flatMap((v) => [(v >>> 24) & 255, (v >>> 16) & 255, (v >>> 8) & 255, v & 255]);

function boundsOf(contours: Outline["contours"]): [number, number, number, number] {
  const points = contours.flat();
  if (points.length === 0) return [0, 0, 0, 0];
  const [xs, ys] = [points.map((p) => p.x), points.map((p) => p.y)];
  return [Math.min(...xs), Math.min(...ys), Math.max(...xs), Math.max(...ys)];
}

function glyphBytes({ contours }: Outline): number[] {
  if (contours.length === 0) return [];
  let end = -1;
  const ends = contours.map((c) => (end += c.length));
  const flags: number[] = [];
  const [xs, ys]: [number[], number[]] = [[], []];
  let [px, py] = [0, 0];
  for (const { x, y, on } of contours.flat()) {
    let flag = on ? 1 : 0;
    const delta = (d: number, short: number, same: number, out: number[]) => {
      if (d === 0) flag |= same;
      else if (Math.abs(d) < 256) {
        flag |= short | (d > 0 ? same : 0);
        out.push(Math.abs(d));
      } else out.push(...u16(d));
    };
    delta(x - px, 2, 16, xs);
    delta(y - py, 4, 32, ys);
    flags.push(flag);
    [px, py] = [x, y];
  }
  const bytes = [...u16(contours.length, ...boundsOf(contours), ...ends, 0), ...flags, ...xs, ...ys];
  while (bytes.length % 4) bytes.push(0);
  return bytes;
}

const COPYRIGHT = "Copyright 2016 The Inter Project Authors (https://github.com/rsms/inter)";
const LICENCE = "Licensed under the SIL Open Font License, Version 1.1: https://openfontlicense.org";

/** The font's own names, by their number in the format. */
function nameTable(names: [id: number, text: string][]): number[] {
  const texts = names.map(([, text]) => [...text].flatMap((c) => u16(c.charCodeAt(0))));
  let at = 0;
  const records = names.flatMap(([id], i) => {
    const record = u16(3, 1, 0x409, id, texts[i]!.length, at);
    at += texts[i]!.length;
    return record;
  });
  return [...u16(0, names.length, 6 + records.length), ...records, ...texts.flat()];
}

function buildFont(name: string, glyphs: Map<number, Outline>, like: VariableFont): Uint8Array {
  const codes = [...glyphs.keys()].sort((a, b) => a - b);
  const notdef: Outline = { advance: Math.round(like.unitsPerEm * 0.6), contours: [] };
  const all = [notdef, ...codes.map((c) => glyphs.get(c)!)];
  const glyf: number[] = [];
  const loca: number[] = [0];
  for (const glyph of all) {
    for (const byte of glyphBytes(glyph)) glyf.push(byte);
    loca.push(glyf.length);
  }
  const boxes = all.map((g) => boundsOf(g.contours));
  const box = [Math.min(...boxes.map((b) => b[0])), Math.min(...boxes.map((b) => b[1])), Math.max(...boxes.map((b) => b[2])), Math.max(...boxes.map((b) => b[3]))];
  const widest = Math.max(...all.map((g) => g.advance));
  const count = all.length;
  const points = Math.max(...all.map((g) => g.contours.flat().length));
  const tables: Record<string, number[]> = {
    cmap: [...u16(0, 1, 3, 10), ...u32(12), ...u16(12, 0), ...u32(16 + 12 * codes.length, 0, codes.length, ...codes.flatMap((c, i) => [c, c, i + 1]))],
    glyf,
    head: [...u32(0x00010000, 0x00010000, 0, 0x5f0f3cf5), ...u16(0, like.unitsPerEm), ...u32(0, 0, 0, 0), ...u16(...box, 0, 8, 2, 1, 0)],
    hhea: [...u32(0x00010000), ...u16(like.ascent, like.descent, 0, widest, 0, 0, widest, 1, 0, 0, 0, 0, 0, 0, 0, count)],
    hmtx: all.flatMap((g, i) => u16(g.advance, boxes[i]![0])),
    loca: u32(...loca),
    maxp: [...u32(0x00010000), ...u16(count, points, Math.max(...all.map((g) => g.contours.length)), 0, 0, 1, 0, 0, 0, 0, 0, 0, 0, 0)],
    name: nameTable([[0, COPYRIGHT], [1, "Inter"], [2, name], [4, `Inter ${name}`], [6, `Inter-${name}`], [13, LICENCE]]),
    post: [...u32(0x00030000, 0), ...u16(0, 0), ...u32(0, 0, 0, 0, 0)],
  };
  const names = Object.keys(tables);
  const directory = [...u32(0x00010000), ...u16(names.length, 128, 3, names.length * 16 - 128)];
  const body: number[] = [];
  for (const tag of names) {
    const data = tables[tag]!;
    const at = 12 + names.length * 16 + body.length;
    const padded = [...data, ...new Array<number>((4 - (data.length % 4)) % 4).fill(0)];
    let sum = 0;
    for (let i = 0; i < padded.length; i += 4) sum = (sum + ((padded[i]! << 24) | (padded[i + 1]! << 16) | (padded[i + 2]! << 8) | padded[i + 3]!)) >>> 0;
    directory.push(...[...tag].map((c) => c.charCodeAt(0)), ...u32(sum, at, data.length));
    for (const byte of padded) body.push(byte);
  }
  return Uint8Array.from([...directory, ...body]);
}

const packed = Object.fromEntries(
  Object.entries(FONTS).map(([name, { weight, subsets }]) => {
    const glyphs = new Map<number, Outline>();
    let like: VariableFont | undefined;
    for (const subset of subsets) {
      const font = openAt(new URL(`files/inter-${subset}-wght-normal.woff2`, inter), weight);
      like ??= font;
      for (const code of font.characterSet) if (!glyphs.has(code)) glyphs.set(code, outlineOf(font.glyphForCodePoint(code)));
    }
    const bytes = buildFont(name === "bold" ? "SemiBold" : "Regular", glyphs, like!);
    console.log(`${name}: ${glyphs.size} letters, ${Math.round(bytes.length / 1024)} KB`);
    return [name, Buffer.from(bytes).toString("base64")];
  }),
);
writeFileSync(new URL("inter.json", assets), JSON.stringify(packed));
copyFileSync(new URL("LICENSE", inter), new URL("inter-OFL.txt", assets));
