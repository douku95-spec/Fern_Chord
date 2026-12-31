import type { DrawText } from "@fern/chart";

/** Times larger than it is printed, so that it is sharp on paper. */
const SCALE = 4;

/** A picture of letters that the font of the PDF does not have, such as Chinese or emoji, in a font of this computer. */
export const drawText: DrawText = async ({ text, size, weight, color }) => {
  const canvas = document.createElement("canvas");
  const pen = canvas.getContext("2d");
  if (!pen) return null;
  const font = `${weight === "bold" ? 600 : 400} ${size * SCALE}px system-ui, sans-serif`;
  pen.font = font;
  const { width, actualBoundingBoxAscent, actualBoundingBoxDescent } = pen.measureText(text);
  const above = Math.ceil(Math.max(actualBoundingBoxAscent, size * SCALE)) + 2;
  const below = Math.ceil(Math.max(actualBoundingBoxDescent, size * SCALE * 0.25)) + 2;
  canvas.width = Math.ceil(width);
  canvas.height = above + below;
  // A new size wipes the settings too.
  pen.font = font;
  pen.fillStyle = color;
  pen.fillText(text, 0, above);
  const blob = await new Promise<Blob | null>((done) => canvas.toBlob(done, "image/png"));
  return blob && { png: new Uint8Array(await blob.arrayBuffer()), width: canvas.width / SCALE, below: below / SCALE };
};
