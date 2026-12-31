import { createHash } from "node:crypto";
import { open } from "node:fs/promises";
import type { ProjectMeta } from "../../../contracts/project.ts";
import { checkAudio, checkWavStart, cutShortWarning, HEAD_BYTES, recogniseAudio, type AudioFormat } from "./audio-check.ts";
import { KEEP_FREE_BYTES, MAX_UPLOAD_BYTES } from "./config.ts";
import { ApiError, diskFull, NEXT_STEP } from "./errors.ts";
import { joinPath } from "./files.ts";
import type { AudioSource } from "./store.ts";

export interface Received {
  source: AudioSource;
  sha256: string;
  durationSec: number;
  warning: ProjectMeta["warning"];
}

const tooLarge = () => new ApiError("too-large", "This file is larger than 350 MB, which is the limit.", NEXT_STEP["too-large"]);

/** Writes the request body into `folder` as it arrives, and refuses it as soon as something is wrong. */
export async function receiveUpload(request: Request, folder: string, freeBytes: number): Promise<Received> {
  const length = Number(request.headers.get("content-length") ?? 0);
  const reader = request.body?.getReader();
  try {
    if (length > MAX_UPLOAD_BYTES) throw tooLarge();
    const missing = length + KEEP_FREE_BYTES - freeBytes;
    if (missing > 0) throw diskFull(missing, "add the file again");
    return await store(reader, folder, length);
  } catch (error) {
    if (reader) void drain(reader);
    throw error;
  }
}

/** `length` is what the sender says, or 0. */
async function store(reader: ReadableStreamDefaultReader<Uint8Array> | undefined, folder: string, length: number): Promise<Received> {
  const hash = createHash("sha256");
  let bytes = 0;
  const next = async (): Promise<Buffer | null> => {
    const chunk = await reader?.read();
    if (!chunk || chunk.done) return null;
    bytes += chunk.value.length;
    if (bytes > MAX_UPLOAD_BYTES) throw tooLarge();
    return Buffer.from(chunk.value.buffer, chunk.value.byteOffset, chunk.value.length);
  };

  let head: Buffer = Buffer.alloc(0);
  while (head.length < HEAD_BYTES) {
    const chunk = await next();
    if (!chunk) break;
    head = Buffer.concat([head, chunk]);
  }
  const format: AudioFormat = recogniseAudio(head);
  if (format === "wav" && length) await checkWavStart(head, length);
  const name = `source.${format}` as const;
  const file = joinPath(folder, name);
  const handle = await open(file, "wx");
  try {
    for (let chunk: Buffer | null = head; chunk; chunk = await next()) {
      hash.update(chunk);
      await handle.writeFile(chunk);
    }
  } finally {
    await handle.close();
  }
  const measured = await checkAudio(file, format);
  return { source: { file: name, bytes }, sha256: hash.digest("hex"), durationSec: measured.seconds, warning: cutShortWarning(measured) };
}

/**
 * Browsers send the whole file before they read the answer, and closing the
 * connection on them loses the message. So the rest is read and thrown away.
 */
async function drain(reader: ReadableStreamDefaultReader<Uint8Array>): Promise<void> {
  const end = Date.now() + 30_000;
  try {
    while (!(await reader.read()).done) {
      if (Date.now() > end) return await reader.cancel();
    }
  } catch {
    // The sender left, which is fine: nothing of this file is kept.
  }
}
