import assert from "node:assert/strict";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { after, test } from "node:test";
import { checkAudio, checkWavStart, HEAD_BYTES, recogniseAudio } from "./audio-check.ts";
import { userErrorOf } from "./errors.ts";
import { mp3, wav, wavHeader } from "./testing/kit.ts";

const dir = mkdtempSync(path.join(tmpdir(), "fern-audio-"));
after(() => rmSync(dir, { recursive: true, force: true }));

async function length(bytes: Buffer): Promise<number> {
  const format = recogniseAudio(bytes.subarray(0, HEAD_BYTES));
  const file = path.join(dir, `a.${format}`);
  writeFileSync(file, bytes);
  return checkAudio(file, format);
}

const refused = (bytes: Buffer, code: string, words: RegExp) =>
  assert.rejects(
    async () => length(bytes),
    (error) => {
      const found = userErrorOf(error)?.userError;
      assert.equal(found?.code, code);
      assert.match(found.what, words);
      return true;
    },
  );

const noise = (size: number) => {
  let x = 1;
  return Buffer.from(Array.from({ length: size }, () => (x = (x * 48271) % 2147483647) & 255));
};
const id3 = (size: number) => Buffer.concat([Buffer.from([0x49, 0x44, 0x33, 4, 0, 0, 0, 0, size >> 7, size & 127]), Buffer.alloc(size, 0xff)]);
const near = (actual: number, expected: number) => assert.ok(Math.abs(actual - expected) < 0.05, `${actual} is not near ${expected}`);

test("measures good files, whatever surrounds the sound", async () => {
  near(await length(wav(3)), 3);
  near(await length(mp3(3)), 3);
  near(await length(Buffer.concat([id3(9000), mp3(3)])), 3);
  near(await length(Buffer.concat([Buffer.alloc(5000), mp3(3), Buffer.from("TAG".padEnd(128))])), 3);
  // Longer than one window of the reader, with a damaged spot in the middle.
  near(await length(Buffer.concat([mp3(80), noise(3000), mp3(80)])), 160);
  const unknownLength = wavHeader(0xffffffff - 40);
  near(await length(Buffer.concat([unknownLength, Buffer.alloc(32000)])), 2);
});

test("names the kind of a file that is not MP3 or WAV", async () => {
  await refused(Buffer.from("fLaC and more"), "unsupported", /FLAC/);
  await refused(Buffer.from("\0\0\0\x20ftypM4A \0\0\0\0"), "unsupported", /M4A/);
  await refused(Buffer.from("OggS\0\0\0\0"), "unsupported", /OGG/);
  await refused(Buffer.from("just a text file ".repeat(100)), "unsupported", /not an MP3 or WAV/);
  await refused(noise(200_000), "unsupported", /not an MP3 or WAV/);
  await refused(Buffer.from("RIFF\0\0\0\0AVI LIST"), "unsupported", /not an MP3 or WAV/);
});

test("refuses damaged, cut and overlong files", async () => {
  await refused(Buffer.alloc(0), "corrupt", /empty/);
  await refused(Buffer.concat([id3(100), noise(200_000)]), "corrupt", /damaged/);
  await refused(Buffer.concat([mp3(1), noise(400_000)]), "corrupt", /damaged/);
  await refused(Buffer.from("RIFF\0\0\0\0WAVE"), "corrupt", /damaged/);
  await refused(Buffer.concat([wavHeader(160_000), Buffer.alloc(16_000)]), "corrupt", /cut short: it holds 1 of 10 seconds/);
  await refused(wav(0.2), "corrupt", /half a second/);
  await refused(mp3(1202), "too-long", /21 minutes/);
  const stated = mp3(5);
  stated.write("Xing", 36, "latin1");
  stated.writeUInt32BE(1, 40);
  stated.writeUInt32BE(1000, 44);
  await refused(stated, "corrupt", /cut short: it holds 5 of 26 seconds/);
});

test("judges a WAV by its start when that says enough", async () => {
  await checkWavStart(wav(3).subarray(0, 100), wav(3).length);
  await assert.rejects(checkWavStart(Buffer.concat([wavHeader(160_000), Buffer.alloc(100)]), 16_000), /cut short: it holds 1 of 10/);
  await assert.rejects(checkWavStart(Buffer.concat([wavHeader(40_000_000, 8000), Buffer.alloc(100)]), 40_000_044), /42 minutes/);
  await assert.rejects(checkWavStart(Buffer.concat([Buffer.from("RIFF\0\0\0\0WAVE"), Buffer.alloc(65_000)]), 300_000_000), /damaged/);
  const latePicture = Buffer.concat([Buffer.from("RIFF\0\0\0\0WAVELIST\xff\xff\x03\0", "latin1"), Buffer.alloc(60_000)]);
  await checkWavStart(latePicture, 9_000_000);
});

test("does not get stuck on a hostile file", async () => {
  const start = performance.now();
  await refused(Buffer.concat([id3(100), Buffer.alloc(30_000_000, 0xff)]), "corrupt", /damaged/);
  const endless = Buffer.concat([Buffer.from("RIFF\0\0\0\0WAVE"), Buffer.alloc(30_000_000)]);
  await refused(endless, "corrupt", /damaged/);
  assert.ok(performance.now() - start < 1500);
});
