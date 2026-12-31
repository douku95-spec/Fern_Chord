/**
 * Decides from the bytes, never from the name, whether a file is an MP3 or WAV
 * worth giving to the worker. The worker still decodes it and has the last word.
 */
import { open, type FileHandle } from "node:fs/promises";
import type { ProjectMeta } from "../../../contracts/project.ts";
import { MAX_SECONDS } from "./config.ts";
import { ApiError, NEXT_STEP } from "./errors.ts";

export type AudioFormat = "mp3" | "wav";

/** Enough to find the first MP3 frames when something else comes before them. */
export const HEAD_BYTES = 64 * 1024;

const refuse = (code: "unsupported" | "corrupt" | "too-long", what: string) => new ApiError(code, what, NEXT_STEP[code]);
const damaged = () => refuse("corrupt", "This file is damaged and cannot be read.");
const tooShort = () => refuse("corrupt", "This file holds less than half a second of audio.");
const cutShort = (has: number, states: number) =>
  refuse("corrupt", `This file is cut short: it holds ${Math.round(has)} of ${Math.round(states)} seconds.`);

const OTHER_KINDS: [name: string, at: number, bytes: string][] = [
  ["a FLAC file", 0, "fLaC"],
  ["an OGG file", 0, "OggS"],
  ["an M4A or MP4 file", 4, "ftyp"],
  ["an AIFF file", 0, "FORM"],
  ["a MIDI file", 0, "MThd"],
  ["a PDF", 0, "%PDF"],
  ["a ZIP file", 0, "PK\x03\x04"],
  ["a program", 0, "MZ"],
  ["a video file", 0, "\x1a\x45\xdf\xa3"],
  ["a Windows Media file", 0, "\x30\x26\xb2\x75"],
  ["a picture", 0, "\x89PNG"],
  ["a picture", 0, "\xff\xd8\xff"],
];

const tag = (bytes: Buffer, at: number, length = 4) => bytes.toString("latin1", at, at + length);

/** `head` is the start of the file, or all of it when it is shorter than HEAD_BYTES. */
export function recogniseAudio(head: Buffer): AudioFormat {
  if (head.length === 0) throw refuse("corrupt", "This file is empty.");
  if (["RIFF", "RF64"].includes(tag(head, 0)) && tag(head, 8) === "WAVE") return "wav";
  if (tag(head, 0, 3) === "ID3") return "mp3";
  for (const [name, at, bytes] of OTHER_KINDS) {
    if (tag(head, at, bytes.length) === bytes) throw refuse("unsupported", `This is ${name}. Fern Chord reads MP3 and WAV files.`);
  }
  for (let at = 0; at < head.length - 4; at++) {
    if (startsFrames(head, at, 3)) return "mp3";
  }
  throw refuse("unsupported", "This is not an MP3 or WAV file, whatever its name says.");
}

interface Frame {
  bytes: number;
  samples: number;
  rate: number;
  mono: boolean;
  mpeg1: boolean;
}

const KBPS_MPEG1 = [0, 32, 40, 48, 56, 64, 80, 96, 112, 128, 160, 192, 224, 256, 320];
const KBPS_MPEG2 = [0, 8, 16, 24, 32, 40, 48, 56, 64, 80, 96, 112, 128, 144, 160];
const RATES = [44100, 48000, 32000];

/** Reads the four header bytes of an MPEG Layer III frame. */
function frameAt(b: Buffer, at: number): Frame | null {
  if (at + 4 > b.length || b[at] !== 0xff || (b[at + 1]! & 0xe0) !== 0xe0) return null;
  const version = (b[at + 1]! >> 3) & 3;
  const layer = (b[at + 1]! >> 1) & 3;
  const bitrate = b[at + 2]! >> 4;
  const rateIndex = (b[at + 2]! >> 2) & 3;
  if (version === 1 || layer !== 1 || bitrate === 0 || bitrate === 15 || rateIndex === 3) return null;
  const mpeg1 = version === 3;
  const rate = RATES[rateIndex]! / (mpeg1 ? 1 : version === 2 ? 2 : 4);
  const kbps = (mpeg1 ? KBPS_MPEG1 : KBPS_MPEG2)[bitrate]!;
  const samples = mpeg1 ? 1152 : 576;
  const padding = (b[at + 2]! >> 1) & 1;
  return { bytes: Math.floor((samples / 8) * ((kbps * 1000) / rate)) + padding, samples, rate, mono: b[at + 3]! >> 6 === 3, mpeg1 };
}

/** Random bytes look like one frame now and then, but not like several in a row at the same rate. */
function startsFrames(b: Buffer, at: number, count: number): boolean {
  let rate = 0;
  for (let i = 0; i < count; i++) {
    const frame = frameAt(b, at);
    if (!frame || (rate && frame.rate !== rate)) return false;
    rate = frame.rate;
    at += frame.bytes;
  }
  return true;
}

/** Returns the length, or throws when the file is clearly damaged or too long. */
export async function checkAudio(file: string, format: AudioFormat): Promise<Length> {
  const handle = await open(file, "r");
  try {
    const { size } = await handle.stat();
    if (format === "mp3") return judge(await measureMp3(handle, size));
    const length = await measureWav(size, async (at) => {
      const part = Buffer.alloc(24);
      await handle.read(part, 0, 24, at);
      return part;
    });
    if (!length) throw damaged();
    return judge(length);
  } finally {
    await handle.close();
  }
}

/** The start of a WAV and the size of the whole file say most of it, so a bad one is refused before it has arrived. */
export async function checkWavStart(head: Buffer, size: number): Promise<void> {
  const length = await measureWav(size, (at) => (at + 24 <= head.length ? head.subarray(at, at + 24) : null));
  if (length) judge(length);
}

function judge(length: Length): Length {
  const { seconds, stated } = length;
  if (seconds > MAX_SECONDS + 0.5) {
    throw refuse("too-long", `This song is ${Math.ceil(seconds / 60)} minutes long. The limit is 20 minutes.`);
  }
  if (seconds < 0.5) throw tooShort();
  if (stated && seconds < 0.5 * stated) throw cutShort(seconds, stated);
  return length;
}

const clock = (seconds: number) => `${Math.floor(Math.round(seconds) / 60)}:${String(Math.round(seconds) % 60).padStart(2, "0")}`;

/** Only when it is plain to hear: whole files can be a few frames off what they say about themselves. */
export function cutShortWarning({ seconds, stated }: Length): ProjectMeta["warning"] {
  if (!stated || stated - seconds < Math.max(2, 0.02 * stated)) return null;
  return {
    what: `This recording seems to be cut short: ${clock(seconds)} of ${clock(stated)} is there.`,
    next: "If that is not right, copy the file again and add it once more.",
  };
}

export interface Length {
  /** What is really there. */
  seconds: number;
  /** What the file says about itself, or null. */
  stated: number | null;
}

/**
 * Programs that stream a WAV cannot go back to fill in the length. They leave it
 * at zero, or near the highest number of 32 or 31 bits. No upload is that large.
 */
const UNKNOWN_FROM = 0x7fff0000;

/** `read` gives 24 bytes from a position. When it gives null, that part is not here yet, and neither is an answer. */
async function measureWav(size: number, read: (at: number) => Promise<Buffer> | Buffer | null): Promise<Length | null> {
  let bytesPerSecond = 0;
  // A sane file has a handful of parts before the sound; the limit stops a hostile one.
  for (let at = 12, parts = 0; at + 8 <= size && parts < 1000; parts++) {
    const head = await read(at);
    if (!head) return null;
    const length = head.readUInt32LE(4);
    if (tag(head, 0) === "fmt " && length >= 16) {
      const channels = head.readUInt16LE(10);
      const rate = head.readUInt32LE(12);
      bytesPerSecond = head.readUInt32LE(16);
      if (channels < 1 || channels > 32 || rate < 1000 || rate > 768_000 || bytesPerSecond === 0) throw damaged();
    }
    if (tag(head, 0) === "data") {
      if (!bytesPerSecond) throw damaged();
      const there = size - at - 8;
      const known = length > 0 && length < UNKNOWN_FROM;
      return { seconds: (known ? Math.min(length, there) : there) / bytesPerSecond, stated: known ? length / bytesPerSecond : null };
    }
    at += 8 + length + (length % 2);
  }
  throw damaged();
}

const WINDOW = 1 << 20;
/** Longer than three of the longest frames, so a frame is always judged with the ones after it. */
const MARGIN = 8192;

async function measureMp3(handle: FileHandle, size: number): Promise<Length> {
  const buffer = Buffer.alloc(WINDOW);
  let from = 0;
  let filled = 0;
  /** Bytes of the file from `at` on; at least MARGIN of them unless the file ends first. */
  const load = async (at: number): Promise<Buffer> => {
    from = at;
    filled = 0;
    while (filled < WINDOW) {
      const { bytesRead } = await handle.read(buffer, filled, WINDOW - filled, from + filled);
      if (bytesRead === 0) break;
      filled += bytesRead;
    }
    return buffer.subarray(0, filled);
  };
  const loaded = (at: number): Buffer | null =>
    at + MARGIN > from + filled && from + filled < size ? null : buffer.subarray(Math.min(at - from, filled), filled);

  let at = 0;
  for (let b = await load(0); tag(b, 0, 3) === "ID3" && b.length >= 10; b = await load(at)) {
    const length = (b[6]! << 21) | (b[7]! << 14) | (b[8]! << 7) | b[9]!;
    at += 10 + length + (b[5]! & 0x10 ? 10 : 0);
  }

  let rate = 0;
  let seconds = 0;
  let good = 0;
  let bad = 0;
  let stated: number | null = null;
  let inStep = false;
  while (at < size) {
    const b = loaded(at) ?? (await load(at));
    if (b.length < 4) break;
    const frame = frameAt(b, 0);
    if (frame && ((inStep && frame.rate === rate) || startsFrames(b, 0, 3))) {
      if (!rate) stated = statedSeconds(b, frame);
      rate = frame.rate;
      inStep = true;
      seconds += frame.samples / frame.rate;
      good += frame.bytes;
      at += frame.bytes;
      continue;
    }
    inStep = false;
    if (size - at <= 128 && tag(b, 0, 3) === "TAG") break;
    if (tag(b, 0, 8) === "APETAGEX") {
      const length = b.readUInt32LE(12) + 32;
      at += length;
      continue;
    }
    // On to the next byte that could start a frame.
    const next = b.indexOf(0xff, 1);
    const step = next === -1 ? b.length : next;
    if (b.subarray(0, step).some((byte) => byte !== 0)) bad += step;
    at += step;
    if (bad > good + WINDOW) throw damaged();
  }
  if (!rate || bad > good) throw damaged();
  return { seconds, stated };
}

/** Encoders write the number of frames into the first one ("Xing" or "Info"). */
function statedSeconds(b: Buffer, frame: Frame): number | null {
  const at = 4 + (frame.mpeg1 ? (frame.mono ? 17 : 32) : frame.mono ? 9 : 17);
  if (!["Xing", "Info"].includes(tag(b, at)) || !(b[at + 7]! & 1) || b.length < at + 12) return null;
  return (b.readUInt32BE(at + 8) * frame.samples) / frame.rate;
}
