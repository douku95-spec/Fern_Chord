/** Reads the words of a PDF back, the way a PDF reader does when text is copied out of it. */
import { decodePDFRawStream, PDFArray, PDFDict, PDFDocument, PDFName, PDFRawStream, type PDFObject } from "pdf-lib";

const contentOf = (stream: PDFObject | undefined): string =>
  stream instanceof PDFRawStream ? Buffer.from(decodePDFRawStream(stream).decode()).toString("latin1") : "";

/** The letters that the codes of a font stand for, by the code as it is written: "61" or "0001". */
function lettersOf(cmap: string): Map<string, string> {
  const letters = new Map<string, string>();
  const text = (hex: string) => Buffer.from(hex, "hex").swap16().toString("utf16le");
  for (const [, block] of cmap.matchAll(/beginbfchar([^]*?)endbfchar/g)) {
    for (const [, code, to] of block!.matchAll(/<([0-9A-Fa-f]+)>\s*<([0-9A-Fa-f]+)>/g)) letters.set(code!.toUpperCase(), text(to!));
  }
  return letters;
}

/** One line for each piece of text, page by page in the order it was written, and how many pictures there are. */
export async function pdfText(bytes: Uint8Array): Promise<{ lines: string[]; pictures: number }> {
  const doc = await PDFDocument.load(bytes);
  const lines: string[] = [];
  let pictures = 0;
  for (const page of doc.getPages()) {
    const resources = page.node.Resources()!;
    const fonts = new Map<string, Map<string, string>>();
    for (const [name, ref] of resources.lookup(PDFName.of("Font"), PDFDict).entries()) {
      const font = doc.context.lookup(ref, PDFDict);
      fonts.set(name.toString(), lettersOf(contentOf(font.lookup(PDFName.of("ToUnicode")))));
    }
    const contents = page.node.Contents();
    const streams = contents instanceof PDFArray ? contents.asArray().map((ref) => doc.context.lookup(ref)) : [contents];
    let font = new Map<string, string>();
    for (const token of streams.map(contentOf).join("\n").matchAll(/(\/\S+) [\d.]+ Tf|<([0-9A-Fa-f]+)> Tj|(\/\S+) Do/g)) {
      const [, name, hex, picture] = token;
      if (name) font = fonts.get(name) ?? new Map();
      if (picture) pictures += 1;
      if (!hex) continue;
      const digits = [...font.keys()][0]?.length ?? 2;
      const codes = Array.from({ length: hex.length / digits }, (_, i) => hex.slice(i * digits, (i + 1) * digits).toUpperCase());
      lines.push(codes.map((code) => font.get(code) ?? "?").join(""));
    }
  }
  return { lines, pictures };
}
