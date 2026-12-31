import type { UserError } from "../../../../contracts/project.ts";

/**
 * Reads the start of a file before it waits for its turn, so that a bad one is
 * named at once and not after the uploads ahead of it. It refuses only what the
 * server would refuse, in the same words (tests/file-look.test.ts compares them),
 * and says nothing when it is not sure. Rejects when the file cannot be read.
 */
export async function lookInside(file: Blob): Promise<UserError | null> {
  const bytes = async (at: number, length: number) => new Uint8Array(await file.slice(at, at + length).arrayBuffer());
  const head = await bytes(0, HEAD);
  if (["RIFF", "RF64"].includes(tag(head, 0)) && tag(head, 8) === "WAVE") return lookAtWav(file.size, (at) => bytes(at, 24));
  if (tag(head, 0, 3) === "ID3" && head.length >= 10) {
    // Some programs add a tag of their own before the one that is there.
    let after = 0;
    for (let b = head; tag(b, 0, 3) === "ID3" && b.length >= 10; b = await bytes(after, 10)) {
      after += 10 + ((b[6]! << 21) | (b[7]! << 14) | (b[8]! << 7) | b[9]!) + (b[5]! & 0x10 ? 10 : 0);
    }
    const part = await bytes(after, ENOUGH);
    if (tag(part, 0, 8) === "APETAGEX") return null;
    const isAll = after + part.length >= file.size;
    // Silence between the tag and the music is fine, so only other bytes count.
    return !hasFrames(part) && (isAll || part.reduce((n, b) => n + (b ? 1 : 0), 0) > PATIENCE) ? damaged() : null;
  }
  // Other formats go to the server, which can name most of them.
  return hasFrames(head) || KNOWN.some(([at, start]) => tag(head, at, start.length) === start)
    ? null
    : { code: "unsupported", what: "This is not an MP3 or WAV file, whatever its name says.", next: "Add an MP3 or WAV file." };
}

const HEAD = 64 * 1024;
/** The server gives up on an MP3 after this many bytes that are not music. */
const PATIENCE = 1 << 20;
const ENOUGH = PATIENCE + 64 * 1024;
const MAX_SECONDS = 20 * 60;
/** Programs that stream a WAV leave its length at zero or near the highest number of 32 or 31 bits. */
const UNKNOWN_FROM = 0x7fff0000;
const CHECK_COPY = "Play the file in a music player to check it, then add a good copy.";
const KNOWN: [at: number, start: string][] = [[0, "fLaC"], [0, "OggS"], [4, "ftyp"], [0, "FORM"], [0, "MThd"], [0, "%PDF"], [0, "PK\x03\x04"], [0, "MZ"], [0, "\x1a\x45\xdf\xa3"], [0, "\x30\x26\xb2\x75"], [0, "\x89PNG"], [0, "\xff\xd8\xff"]];

const corrupt = (what: string): UserError => ({ code: "corrupt", what, next: CHECK_COPY });
const damaged = () => corrupt("This file is damaged and cannot be read.");
const tag = (b: Uint8Array, at: number, length = 4) => String.fromCharCode(...b.subarray(at, at + length));

async function lookAtWav(size: number, read: (at: number) => Promise<Uint8Array>): Promise<UserError | null> {
  let perSecond = 0;
  for (let at = 12, parts = 0; at + 8 <= size && parts < 1000; parts++) {
    const part = await read(at);
    const view = new DataView(part.buffer);
    const length = view.getUint32(4, true);
    if (tag(part, 0) === "fmt " && length >= 16 && part.length >= 20) perSecond = view.getUint32(16, true);
    if (tag(part, 0) === "data") {
      if (!perSecond) return damaged();
      const there = size - at - 8;
      const known = length > 0 && length < UNKNOWN_FROM;
      const seconds = (known ? Math.min(length, there) : there) / perSecond;
      if (seconds > MAX_SECONDS + 0.5) {
        return { code: "too-long", what: `This song is ${Math.ceil(seconds / 60)} minutes long. The limit is 20 minutes.`, next: "Cut the song to 20 minutes or less, then add it again." };
      }
      if (seconds < 0.5) return corrupt("This file holds less than half a second of audio.");
      const stated = length / perSecond;
      return known && seconds < 0.5 * stated ? corrupt(`This file is cut short: it holds ${Math.round(seconds)} of ${Math.round(stated)} seconds.`) : null;
    }
    at += 8 + length + (length % 2);
  }
  return damaged();
}

const KBPS_MPEG1 = [0, 32, 40, 48, 56, 64, 80, 96, 112, 128, 160, 192, 224, 256, 320];
const KBPS_MPEG2 = [0, 8, 16, 24, 32, 40, 48, 56, 64, 80, 96, 112, 128, 144, 160];

/** The size and rate of the MPEG Layer III frame that starts here. */
function frameAt(b: Uint8Array, at: number): { bytes: number; rate: number } | null {
  if (at + 4 > b.length || b[at] !== 0xff || (b[at + 1]! & 0xe0) !== 0xe0) return null;
  const version = (b[at + 1]! >> 3) & 3;
  const bitrate = b[at + 2]! >> 4;
  const rateIndex = (b[at + 2]! >> 2) & 3;
  if (version === 1 || ((b[at + 1]! >> 1) & 3) !== 1 || bitrate === 0 || bitrate === 15 || rateIndex === 3) return null;
  const mpeg1 = version === 3;
  const rate = [44100, 48000, 32000][rateIndex]! / (mpeg1 ? 1 : version === 2 ? 2 : 4);
  const kbps = (mpeg1 ? KBPS_MPEG1 : KBPS_MPEG2)[bitrate]!;
  return { bytes: Math.floor((mpeg1 ? 144 : 72) * ((kbps * 1000) / rate)) + ((b[at + 2]! >> 1) & 1), rate };
}

/** One frame turns up in any bytes now and then; three in a row at one rate do not. */
function hasFrames(b: Uint8Array): boolean {
  for (let start = b.indexOf(0xff); start !== -1; start = b.indexOf(0xff, start + 1)) {
    const first = frameAt(b, start);
    const second = first && frameAt(b, start + first.bytes);
    const third = first && second && frameAt(b, start + first.bytes + second.bytes);
    if (third && first.rate === second.rate && second.rate === third.rate) return true;
  }
  return false;
}
