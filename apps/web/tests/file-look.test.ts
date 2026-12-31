import assert from "node:assert/strict";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { after, test } from "node:test";
import { lookInside } from "../components/shell/file-look.ts";
import { checkAudio, recogniseAudio } from "../server/audio-check.ts";
import { ApiError } from "../server/errors.ts";

const folder = mkdtempSync(path.join(tmpdir(), "fern-look-"));
after(() => rmSync(folder, { recursive: true, force: true }));

function wav(seconds: number, { cut = 1, perSecond = 16000, length }: { cut?: number; perSecond?: number; length?: number } = {}): Buffer {
  const n = Math.floor(seconds * perSecond);
  const b = Buffer.alloc(44 + Math.floor(n * cut), 1);
  b.write("RIFF", 0);
  b.writeUInt32LE(36 + n, 4);
  b.write("WAVEfmt ", 8);
  b.writeUInt32LE(16, 16);
  b.writeUInt16LE(1, 20);
  b.writeUInt16LE(1, 22);
  b.writeUInt32LE(8000, 24);
  b.writeUInt32LE(perSecond, 28);
  b.writeUInt16LE(2, 32);
  b.writeUInt16LE(16, 34);
  b.write("data", 36);
  b.writeUInt32LE(length ?? n, 40);
  return b;
}
/** MPEG 1 Layer III, 128 kbit/s at 44.1 kHz: 417 bytes a frame. */
const frames = (count: number) => Buffer.concat(Array.from({ length: count }, () => Buffer.concat([Buffer.from([0xff, 0xfb, 0x90, 0x00]), Buffer.alloc(413, 7)])));
const id3 = (size: number) => Buffer.concat([Buffer.from([0x49, 0x44, 0x33, 3, 0, 0, (size >> 21) & 127, (size >> 14) & 127, (size >> 7) & 127, size & 127]), Buffer.alloc(size, 9)]);
/** The same bytes on every run. */
const noise = (length: number) => Buffer.from(Uint32Array.from({ length: length >> 2 }, ((x) => () => (x = Math.imul(x ^ (x >>> 15), 0x2c1b3c6d) + 0x6d2b79f5) >>> 0)(7)).buffer);

const FILES: Record<string, Buffer> = {
  "a good WAV": wav(4),
  "a WAV with no stated length": wav(4, { length: 0 }),
  "a WAV with the longest length that 31 bits can hold": wav(4, { length: 0x7fffffff }),
  "a WAV with nearly that length": wav(4, { length: 0x7fff0000 }),
  "a WAV that states more than any upload can be": wav(4, { length: 0x7ffeffff }),
  "a WAV that is cut a little": wav(10, { cut: 0.8 }),
  "a WAV that is cut short": wav(30, { cut: 0.3 }),
  "a WAV that is too long": wav(1300, { perSecond: 2000 }),
  "a WAV of a moment": wav(0.2),
  "a WAV with no sound part": wav(4).subarray(0, 36),
  "a good MP3": frames(200),
  "an MP3 with a tag and a picture": Buffer.concat([id3(200_000), frames(200)]),
  "an MP3 with two tags, the second with a large picture": Buffer.concat([id3(100), id3(2_000_000), frames(200)]),
  "two tags and then noise": Buffer.concat([id3(100), id3(300_000), noise(3_000_000)]),
  "an MP3 with silence after the tag": Buffer.concat([id3(100), Buffer.alloc(1_500_000), frames(200)]),
  "a tag and then noise": Buffer.concat([id3(100), noise(3_000_000)]),
  "a tag and nothing else": id3(100),
  "words": Buffer.from("only words, no music ".repeat(5000)),
  "noise": noise(200_000),
};

async function server(bytes: Buffer) {
  try {
    const file = path.join(folder, "source");
    writeFileSync(file, bytes);
    await checkAudio(file, recogniseAudio(bytes.subarray(0, 64 * 1024)));
    return null;
  } catch (error) {
    assert.ok(error instanceof ApiError, String(error));
    return error.userError;
  }
}

for (const [name, bytes] of Object.entries(FILES)) {
  test(`${name}: the first look and the server agree`, async () => {
    const [mine, theirs] = [await lookInside(new Blob([new Uint8Array(bytes)])), await server(bytes)];
    assert.deepEqual(mine, theirs);
  });
}

test("what the server can name is left to the server", async () => {
  for (const start of ["fLaC", "OggS", "\x89PNG"]) assert.equal(await lookInside(new Blob([Uint8Array.from(start.padEnd(100, " "), (c) => c.charCodeAt(0))])), null);
});
