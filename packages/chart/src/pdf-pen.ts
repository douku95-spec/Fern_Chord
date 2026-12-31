import fontkit from "@pdf-lib/fontkit";
import {
  beginText, endText, moveText, PDFDocument, PDFHexString, popGraphicsState, pushGraphicsState, setFillingColor, setFontAndSize, showText,
  type PDFFont, type PDFImage, type PDFName, type PDFPage, type RGB,
} from "pdf-lib";
import inter from "../assets/inter.json" with { type: "json" };
import { embedSigns, SIGN_CHARS, signCode, signWidth } from "./pdf-signs.ts";

export type Weight = "regular" | "bold";

/** A piece of text that the fonts of the PDF cannot write, such as Chinese or emoji. */
export interface PictureRequest {
  text: string;
  /** Type size in points. */
  size: number;
  weight: Weight;
  /** As in CSS, "rgb(23, 38, 31)". */
  color: string;
}

export interface TextPicture {
  /** Without a background. Three or four pixels to a point print sharply. */
  png: Uint8Array;
  /** Of the whole picture, in points. The height follows from its shape. */
  width: number;
  /** How far the picture reaches below the baseline, in points. */
  below: number;
}

/** Null when the text cannot be drawn: it is then printed as empty boxes. */
export type DrawText = (request: PictureRequest) => Promise<TextPicture | null> | TextPicture | null;

const cssColor = ({ red, green, blue }: RGB) => `rgb(${[red, green, blue].map((c) => Math.round(c * 255)).join(", ")})`;

const byLetter = new Intl.Segmenter(undefined, { granularity: "grapheme" });
/** What a reader sees as one letter each: a flag or a family emoji is several characters. */
const lettersOf = (text: string) => Array.from(byLetter.segment(text), (s) => s.segment);

const decode = (base64: string) => Uint8Array.from(atob(base64), (c) => c.charCodeAt(0));

/** Letters of one kind: written in Inter, as signs, or missing from both. */
interface Run {
  kind: "text" | "sign" | "missing";
  text: string;
}

/**
 * Writes text in Inter and in the signs font, picking the font letter by letter.
 * Text that may hold other letters needs `prepare` before it is written.
 */
export class Pen {
  readonly doc: PDFDocument;
  /** Letters that were printed as an empty box. */
  readonly missing = new Set<string>();
  private readonly drawText: DrawText | undefined;
  private readonly pictures = new Map<string, (TextPicture & { image?: PDFImage }) | null>();
  private readonly fonts: Record<Weight, { font: PDFFont; letters: Set<number> }>;
  private readonly signs: ReturnType<typeof embedSigns>;
  private readonly signNames = new WeakMap<PDFPage, PDFName>();

  private constructor(doc: PDFDocument, fonts: Pen["fonts"], drawText: DrawText | undefined) {
    this.doc = doc;
    this.drawText = drawText;
    this.fonts = fonts;
    this.signs = embedSigns(doc);
  }

  static async create(drawText?: DrawText): Promise<Pen> {
    const doc = await PDFDocument.create();
    doc.registerFontkit(fontkit);
    const embed = async (weight: Weight) => {
      const font = await doc.embedFont(decode(inter[weight]), { subset: true, customName: weight === "bold" ? "Inter-SemiBold" : "Inter-Regular" });
      return { font, letters: new Set(font.getCharacterSet()) };
    };
    return new Pen(doc, { regular: await embed("regular"), bold: await embed("bold") }, drawText);
  }

  private runs(text: string, weight: Weight): Run[] {
    const runs: Run[] = [];
    const add = (kind: Run["kind"], letter: string) => {
      const last = runs.at(-1);
      const beforeLast = runs.at(-2);
      if (last?.kind === kind) last.text += letter;
      else if (kind === "missing" && beforeLast?.kind === kind && last?.text === " ") {
        // Words stay together, because some scripts run from right to left.
        beforeLast.text += ` ${letter}`;
        runs.pop();
      } else runs.push({ kind, text: letter });
    };
    for (const letter of lettersOf(text.normalize("NFC"))) {
      const chars = [...letter];
      const isSign = (char: string) => SIGN_CHARS.includes(char);
      if (chars.some((char) => !isSign(char) && !this.fonts[weight].letters.has(char.codePointAt(0)!))) add("missing", letter);
      else for (const char of chars) add(isSign(char) ? "sign" : "text", char);
    }
    return runs;
  }

  private pictureKey = (text: string, size: number, weight: Weight, color: RGB) => JSON.stringify([text, size, weight, cssColor(color)]);

  /** Asks for the pictures of the letters the fonts do not have, once for each piece of text. */
  private async askPictures(text: string, size: number, weight: Weight, color: RGB): Promise<string[]> {
    if (!this.drawText) return [];
    const keys: string[] = [];
    for (const run of this.runs(text, weight)) {
      if (run.kind !== "missing") continue;
      const key = this.pictureKey(run.text, size, weight, color);
      keys.push(key);
      if (this.pictures.has(key)) continue;
      let picture: TextPicture | null = null;
      try {
        picture = await this.drawText({ text: run.text, size, weight, color: cssColor(color) });
      } catch {
        // A title in boxes is better than no PDF.
      }
      this.pictures.set(key, picture && picture.width > 0 && Number.isFinite(picture.width) ? { ...picture } : null);
    }
    return keys;
  }

  /** Gets a text with letters from outside the fonts ready for `write` with the same size, colour and weight. */
  async prepare(text: string, size: number, color: RGB, weight: Weight = "regular"): Promise<void> {
    for (const key of await this.askPictures(text, size, weight, color)) {
      const picture = this.pictures.get(key);
      if (!picture || picture.image) continue;
      try {
        picture.image = await this.doc.embedPng(picture.png);
      } catch {
        this.pictures.set(key, null);
      }
    }
  }

  private runWidth({ kind, text }: Run, size: number, weight: Weight, color?: RGB): number {
    if (kind === "text") return this.fonts[weight].font.widthOfTextAtSize(text, size);
    if (kind === "sign") return [...text].reduce((sum, c) => sum + signWidth(c, size), 0);
    const picture = color && this.pictures.get(this.pictureKey(text, size, weight, color));
    return picture ? picture.width : lettersOf(text).length * 0.62 * size;
  }

  width(text: string, size: number, weight: Weight = "regular", color?: RGB): number {
    return this.runs(text, weight).reduce((sum, run) => sum + this.runWidth(run, size, weight, color), 0);
  }

  /** Writes on the baseline `y` and returns the x after the last letter. */
  write(page: PDFPage, text: string, x: number, y: number, size: number, color: RGB, weight: Weight = "regular"): number {
    for (const run of this.runs(text, weight)) {
      if (run.kind === "text") page.drawText(run.text, { x, y, size, font: this.fonts[weight].font, color });
      else if (run.kind === "sign") this.writeSigns(page, run.text, x, y, size, color);
      else {
        const picture = this.pictures.get(this.pictureKey(run.text, size, weight, color));
        if (picture?.image) {
          const { image, width, below } = picture;
          page.drawImage(image, { x, y: y - below, width, height: (width * image.height) / image.width });
        } else {
          lettersOf(run.text).forEach((letter, i) => {
            if (letter === " ") return;
            this.missing.add(letter);
            page.drawRectangle({ x: x + (0.06 + 0.62 * i) * size, y, width: 0.5 * size, height: 0.7 * size, borderColor: color, borderWidth: 0.05 * size });
          });
        }
      }
      x += this.runWidth(run, size, weight, color);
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

  /**
   * The text in at most `lines` lines of a width, broken between words where that
   * is possible, with an ellipsis when something had to go. Ready to be written.
   */
  async wrap(text: string, width: number, lines: number, size: number, color: RGB, weight: Weight = "regular"): Promise<string[]> {
    const fits = async (line: string) => {
      await this.askPictures(line, size, weight, color);
      return this.width(line, size, weight, color) <= width;
    };
    const wrapped: string[] = [];
    let rest = text.trim();
    while (rest && !(await fits(rest))) {
      const isLast = wrapped.length === lines - 1;
      const letters = lettersOf(rest);
      const start = (count: number) => letters.slice(0, count).join("").trimEnd() + (isLast ? "…" : "");
      let [most, tooMany] = [1, letters.length + (isLast ? 1 : 0)];
      while (tooMany - most > 1) {
        const middle = (most + tooMany) >> 1;
        if (await fits(start(middle))) most = middle;
        else tooMany = middle;
      }
      if (!isLast) {
        // File names often have no spaces.
        const gap = letters.findLastIndex((letter, i) => i <= most && (letter === " " || /[-_]/.test(letters[i - 1] ?? "")));
        if (gap > most / 2) most = gap;
      }
      wrapped.push(start(most));
      rest = isLast ? "" : letters.slice(most).join("").trim();
    }
    if (rest) wrapped.push(rest);
    for (const line of wrapped) await this.prepare(line, size, color, weight);
    return wrapped;
  }
}
