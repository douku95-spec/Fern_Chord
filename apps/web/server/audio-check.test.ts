import assert from "node:assert/strict";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { after, test } from "node:test";
import { checkAudio, checkWavStart, cutShortWarning, HEAD_BYTES, recogniseAudio } from "./audio-check.ts";
import { userErrorOf } from "./errors.ts";
import { mp3, wav, wavHeader } from "./testing/kit.ts";

const dir = mkdtempSync(path.join(tmpdir(), "fern-audio-"));
after(() => rmSync(dir, { recursive: true, force: true }));

async function measure(bytes: Buffer) {
  const format = recogniseAudio(bytes.subarray(0, HEAD_BYTES));
  const file = path.join(dir, `a.${format}`);
  writeFileSync(file, bytes);
  return checkAudio(file, format);
}
const length = async (bytes: Buffer) => (await measure(bytes)).seconds;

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

/** `mp3` with a first frame that states how many there are. */
function withCount(bytes: Buffer, frames: number): Buffer {
  bytes.write("Info", 36, "latin1");
  bytes.writeUInt32BE(1, 40);
  bytes.writeUInt32BE(frames, 44);
  return bytes;
}

test("warns about a recording that is clearly cut short, and about no other", async () => {
  const warning = async (bytes: Buffer) => cutShortWarning(await measure(bytes))?.what ?? null;
  const frames = Math.ceil((90 * 44100) / 1152);
  assert.equal(await warning(withCount(mp3(63), frames)), "This recording seems to be cut short: 1:03 of 1:30 is there.");
  assert.equal(await warning(Buffer.concat([wavHeader(16_000 * 60), Buffer.alloc(16_000 * 42)])), "This recording seems to be cut short: 0:42 of 1:00 is there.");

  // Encoders count the frame with the number in it, or do not, and some are a few off.
  for (const off of [-3, 0, 1, 3]) assert.equal(await warning(withCount(mp3(90), frames + off)), null);
  assert.equal(await warning(mp3(90)), null);
  assert.equal(await warning(Buffer.concat([wavHeader(16_000 * 60), Buffer.alloc(16_000 * 60 - 500)])), null);
  // More than stated, such as a list of tags behind the sound.
  assert.equal(await warning(Buffer.concat([wav(60), Buffer.alloc(5000)])), null);
  // What recorders and streams write when they do not know the length.
  for (const size of [0, 0xffffffff, 0xffffffff - 44, 0xffff0000, 0x7fffffff, 0x7fffffff - 36, 0x7ffff000, 0x7fff0000, 0x80000000]) {
    const header = wavHeader(0);
    header.writeUInt32LE(size, 40);
    assert.equal(await warning(Buffer.concat([header, Buffer.alloc(16_000 * 20)])), null, size.toString(16));
  }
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
  // Processor time, because other programs may keep the computer busy.
  const start = process.cpuUsage();
  await refused(Buffer.concat([id3(100), Buffer.alloc(30_000_000, 0xff)]), "corrupt", /damaged/);
  const endless = Buffer.concat([Buffer.from("RIFF\0\0\0\0WAVE"), Buffer.alloc(30_000_000)]);
  await refused(endless, "corrupt", /damaged/);
  const { user, system } = process.cpuUsage(start);
  assert.ok((user + system) / 1000 < 1500, `${(user + system) / 1000} ms`);
});
