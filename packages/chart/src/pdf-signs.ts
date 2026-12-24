import type { PDFDocument, PDFRef } from "pdf-lib";

/**
 * Inter has no ♭ or ♯, so the PDF carries a font of three signs drawn here. As
 * real characters they can still be searched and copied. A thousandth of the
 * type size per unit, y upwards from the baseline.
 */
const SIGNS = [
  {
    char: "♭",
    width: 412,
    // Stem and bowl, then the opening in the bowl.
    draw: "36 785 m 118 785 l 118 412 l 152 450 200 474 250 474 c 334 474 384 422 384 340 c 384 206 244 96 36 -30 c h 118 100 m 224 172 286 246 286 326 c 286 372 264 396 230 396 c 188 396 146 370 118 330 c h f*",
  },
  {
    char: "♯",
    width: 460,
    draw: "118 -74 68 800 re f 274 -4 68 800 re f 44 146 m 416 268 l 416 376 l 44 254 l h f 44 418 m 416 540 l 416 648 l 44 526 l h f",
  },
  { char: "Δ", width: 660, draw: "30 0 m 630 0 l 330 700 l h 142 72 m 518 72 l 330 536 l h f*" },
] as const;

const FIRST_CODE = 97;

export const SIGN_CHARS: string = SIGNS.map((s) => s.char).join("");

export const signWidth = (char: string, size: number) => (SIGNS.find((s) => s.char === char)!.width / 1000) * size;

/** The byte that shows a sign, as hex. */
export const signCode = (char: string) => (FIRST_CODE + SIGN_CHARS.indexOf(char)).toString(16);

export function embedSigns(doc: PDFDocument): PDFRef {
  const { context } = doc;
  const glyphs = Object.fromEntries(
    SIGNS.map((s, i) => [`g${i}`, context.register(context.stream(`${s.width} 0 0 -100 ${s.width} 800 d1 ${s.draw}`))]),
  );
  const hex = (n: number, digits: number) => n.toString(16).toUpperCase().padStart(digits, "0");
  const toUnicode = [
    "/CIDInit /ProcSet findresource begin 12 dict begin begincmap",
    "/CIDSystemInfo << /Registry (Adobe) /Ordering (UCS) /Supplement 0 >> def /CMapName /Signs def /CMapType 2 def",
    "1 begincodespacerange <00> <FF> endcodespacerange",
    `${SIGNS.length} beginbfchar`,
    ...SIGNS.map((s, i) => `<${hex(FIRST_CODE + i, 2)}> <${hex(s.char.charCodeAt(0), 4)}>`),
    "endbfchar endcmap CMapName currentdict /CMap defineresource pop end end",
  ].join("\n");
  return context.register(
    context.obj({
      Type: "Font",
      Subtype: "Type3",
      FontBBox: [0, -100, 700, 800],
      FontMatrix: [0.001, 0, 0, 0.001, 0, 0],
      Resources: {},
      CharProcs: glyphs,
      Encoding: { Type: "Encoding", Differences: [FIRST_CODE, ...Object.keys(glyphs)] },
      FirstChar: FIRST_CODE,
      LastChar: FIRST_CODE + SIGNS.length - 1,
      Widths: SIGNS.map((s) => s.width),
      ToUnicode: context.register(context.stream(toUnicode)),
    }),
  );
}
