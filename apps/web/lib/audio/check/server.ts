/** Serves the test page, the engine's source with its types removed, and the test songs as FLAC chunks. */
import { spawn } from "node:child_process";
import { globSync, mkdirSync, readFileSync } from "node:fs";
import { createServer } from "node:http";
import { stripTypeScriptTypes } from "node:module";
import type { AddressInfo } from "node:net";
import path from "node:path";
import type { PlaybackManifest } from "../../../../../contracts/project.ts";
import { TRACKS } from "../protocol.ts";
import { chunkSamples, songs, type SongName } from "./signals.ts";

const repo = path.join(import.meta.dirname, "../../../../..");
const PAGE = `<!doctype html><meta charset="utf-8"><title>Audio check</title><link rel="icon" href="data:,"><button id="go">Go</button><script type="module" src="/apps/web/lib/audio/check/page.ts"></script>`;

/** The worker's Python, because its FLAC library also writes the real chunks. */
function python(): string {
  const found = process.env.FERN_PYTHON ?? globSync("{worker,benchmark}/.venv/{Scripts/python.exe,bin/python}", { cwd: repo }).map((f) => path.join(repo, f))[0];
  if (!found) throw new Error("No worker/.venv found. Set FERN_PYTHON to a Python that has soundfile.");
  return found;
}

const ENCODER = `
import sys, numpy as np, soundfile as sf
out, frames, index = sys.argv[1], int(sys.argv[2]), 0
while data := sys.stdin.buffer.read(frames * 2):
    x = np.frombuffer(data, np.int16)
    sf.write(f"{out}/{index:04d}.flac", np.stack([x, x], 1), 44100, format="FLAC", subtype="PCM_16", compression_level=0.2)
    index += 1
`;

/** Writes `<track>/<index>.flac` for one song. */
export async function encode(name: SongName, folder: string): Promise<void> {
  const song = songs[name];
  const count = song.repeat ?? Math.ceil((song.seconds * 44100) / song.chunkFrames);
  await Promise.all(
    song.tracks.map(async (track) => {
      const out = path.join(folder, name, track);
      mkdirSync(out, { recursive: true });
      const child = spawn(python(), ["-c", ENCODER, out, String(song.chunkFrames)], { stdio: ["pipe", "ignore", "inherit"] });
      const done = new Promise<void>((resolve, reject) => child.on("error", reject).on("exit", (code) => (code === 0 ? resolve() : reject(new Error(`The encoder ended with ${code}`)))));
      for (let i = 0; i < count; i++) {
        const mono = chunkSamples(song, TRACKS.indexOf(track), i);
        if (!child.stdin.write(Buffer.from(mono.buffer))) await new Promise((r) => child.stdin.once("drain", r));
      }
      child.stdin.end();
      await done;
    }),
  );
}

export function manifestOf(name: SongName): PlaybackManifest {
  const song = songs[name];
  const totalFrames = Math.round(song.seconds * 44100);
  return { schemaVersion: 1, sampleRate: 44100, totalFrames, chunkFrames: song.chunkFrames, chunkCount: Math.ceil(totalFrames / song.chunkFrames), tracks: [...song.tracks] };
}

export interface CheckServer {
  url: string;
  /** Answers 500 for paths that contain the key, this many times. */
  faults: Map<string, number>;
  /** What a page sent to /report/<name>, once it does. */
  report(name: string): Promise<any>;
  close(): void;
}

/** The samples of a 16-bit WAV file, without its header. */
function wavSamples(file: string): Buffer {
  const wav = readFileSync(file);
  let at = 12;
  while (wav.toString("latin1", at, at + 4) !== "data") at += 8 + wav.readUInt32LE(at + 4);
  return wav.subarray(at + 8, at + 8 + wav.readUInt32LE(at + 4));
}

/** `real` is a folder the worker made, with playback.json and playback/. `source` is the 16-bit 44.1 kHz WAV it was made from. */
export async function serve(folder: string, real: string | null, source: string | null): Promise<CheckServer> {
  const faults = new Map<string, number>();
  const reports = new Map<string, PromiseWithResolvers<any>>();
  const slot = (name: string) => reports.get(name) ?? reports.set(name, Promise.withResolvers()).get(name)!;
  const send = (file: string) => readFileSync(file);
  const server = createServer((request, response) => {
    const url = decodeURIComponent(new URL(request.url!, "http://x").pathname);
    const answer = (type: string, body: string | Buffer, cache = "no-store") => response.writeHead(200, { "content-type": type, "cache-control": cache }).end(body);
    try {
      if (url.includes("..")) throw new Error("bad path");
      for (const [key, left] of faults) {
        if (left > 0 && url.includes(key)) {
          faults.set(key, left - 1);
          return response.writeHead(500).end();
        }
      }
      const song = /^\/songs\/(\w+)\/(?:playback\.json|(\w+)\/(\d+))$/.exec(url);
      if (url === "/") answer("text/html", PAGE);
      else if (url === "/heal") {
        faults.clear();
        answer("text/plain", "ok");
      } else if (url.startsWith("/report/")) {
        let body = "";
        request.on("data", (d) => (body += d)).on("end", () => slot(url.slice(8)).resolve(JSON.parse(body)));
        answer("text/plain", "ok");
      } else if (url === "/source" && source) answer("application/octet-stream", wavSamples(source));
      else if (url.startsWith("/audio/")) answer("text/javascript", send(path.join(repo, "apps/web/public", url)));
      else if (url.endsWith(".ts")) answer("text/javascript", stripTypeScriptTypes(readFileSync(path.join(repo, url), "utf8")));
      else if (url.endsWith(".js")) answer("text/javascript", send(path.join(repo, url)));
      else if (song?.[1] === "real" && real) {
        if (song[2]) answer("audio/flac", send(path.join(real, "playback", song[2], `${song[3]!.padStart(4, "0")}.flac`)), "public, max-age=31536000, immutable");
        else answer("application/json", send(path.join(real, "playback.json")));
      } else if (song) {
        const name = song[1] as SongName;
        if (!song[2]) answer("application/json", JSON.stringify(manifestOf(name)));
        else answer("audio/flac", send(path.join(folder, name, song[2], `${String(Number(song[3]) % (songs[name].repeat ?? Infinity)).padStart(4, "0")}.flac`)), "public, max-age=31536000, immutable");
      } else throw new Error("unknown");
    } catch {
      response.writeHead(404).end();
    }
  });
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  return {
    url: `http://127.0.0.1:${(server.address() as AddressInfo).port}/`,
    faults,
    report: (name) => slot(name).promise,
    close() {
      server.closeAllConnections();
      server.close();
    },
  };
}
