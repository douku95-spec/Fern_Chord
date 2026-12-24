import fontkit from "@pdf-lib/fontkit";
import {
  beginText, endText, moveText, PDFDocument, PDFHexString, popGraphicsState, pushGraphicsState, setFillingColor, setFontAndSize, showText,
  type PDFFont, type PDFName, type PDFPage, type RGB,
} from "pdf-lib";
import inter from "../assets/inter.json" with { type: "json" };
import { embedSigns, SIGN_CHARS, signCode, signWidth } from "./pdf-signs.ts";

export type Weight = "regular" | "bold";

const decode = (base64: string) => Uint8Array.from(atob(base64), (c) => c.charCodeAt(0));

/** Letters of one kind: written in Inter, as signs, or as empty boxes. */
interface Run {
  kind: "text" | "sign" | "box";
  text: string;
}

/** Writes text in Inter and in the signs font, picking the font letter by letter. */
export class Pen {
  readonly doc: PDFDocument;
  /** Letters Inter does not have, such as Chinese or emoji. They print as an empty box. */
  readonly missing = new Set<string>();
  private readonly fonts: Record<Weight, { font: PDFFont; letters: Set<number> }>;
  private readonly signs: ReturnType<typeof embedSigns>;
  private readonly signNames = new WeakMap<PDFPage, PDFName>();

  private constructor(doc: PDFDocument, fonts: Pen["fonts"]) {
    this.doc = doc;
    this.fonts = fonts;
    this.signs = embedSigns(doc);
  }

  static async create(): Promise<Pen> {
    const doc = await PDFDocument.create();
    doc.registerFontkit(fontkit);
    const embed = async (weight: Weight) => {
      const font = await doc.embedFont(decode(inter[weight]), { subset: true, customName: weight === "bold" ? "Inter-SemiBold" : "Inter-Regular" });
      return { font, letters: new Set(font.getCharacterSet()) };
    };
    return new Pen(doc, { regular: await embed("regular"), bold: await embed("bold") });
  }

  private runs(text: string, weight: Weight): Run[] {
    const runs: Run[] = [];
    for (const char of text) {
      const kind = SIGN_CHARS.includes(char) ? "sign" : this.fonts[weight].letters.has(char.codePointAt(0)!) ? "text" : "box";
      if (kind === "box") this.missing.add(char);
      const last = runs.at(-1);
      if (last?.kind === kind) last.text += char;
      else runs.push({ kind, text: char });
    }
    return runs;
  }

  private runWidth({ kind, text }: Run, size: number, weight: Weight): number {
    if (kind === "text") return this.fonts[weight].font.widthOfTextAtSize(text, size);
    return [...text].reduce((sum, c) => sum + (kind === "sign" ? signWidth(c, size) : 0.62 * size), 0);
  }

  width(text: string, size: number, weight: Weight = "regular"): number {
    return this.runs(text, weight).reduce((sum, run) => sum + this.runWidth(run, size, weight), 0);
  }

  /** Writes on the baseline `y` and returns the x after the last letter. */
  write(page: PDFPage, text: string, x: number, y: number, size: number, color: RGB, weight: Weight = "regular"): number {
    for (const run of this.runs(text, weight)) {
      if (run.kind === "text") page.drawText(run.text, { x, y, size, font: this.fonts[weight].font, color });
      else if (run.kind === "sign") this.writeSigns(page, run.text, x, y, size, color);
      else {
        [...run.text].forEach((_, i) =>
          page.drawRectangle({ x: x + (0.06 + 0.62 * i) * size, y, width: 0.5 * size, height: 0.7 * size, borderColor: color, borderWidth: 0.05 * size }),
        );
      }
      x += this.runWidth(run, size, weight);
    }
    return x;
  }

  private writeSigns(page: PDFPage, text: string, x: number, y: number, size: number, color: RGB): void {
    let name = this.signNames.get(page);
    if (!name) this.signNames.set(page, (name = page.node.newFontDictionary("Signs", this.signs)));
    page.pushOperators(
      pushGraphicsState(),
      setFillingColor(color),
      beginText(),
      setFontAndSize(name, size),
      moveText(x, y),
      showText(PDFHexString.of([...text].map(signCode).join(""))),
      endText(),
      popGraphicsState(),
    );
  }

  /** The text cut to a width, with an ellipsis when something had to go. */
  fit(text: string, width: number, size: number, weight: Weight = "regular"): string {
    if (this.width(text, size, weight) <= width) return text;
    const letters = [...text];
    while (letters.length && this.width(`${letters.join("").trimEnd()}…`, size, weight) > width) letters.pop();
    return `${letters.join("").trimEnd()}…`;
  }
}
