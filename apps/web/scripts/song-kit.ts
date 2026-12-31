/** Made-up songs and a server of its own, for checking the song page in a browser. */
import { type ChildProcess, spawn } from "node:child_process";
import { copyFileSync, cpSync, existsSync, linkSync, mkdirSync, readFileSync, readdirSync, writeFileSync } from "node:fs";
import path from "node:path";
import { setTimeout as wait } from "node:timers/promises";
import type { Evidence, NoteEvent, StemName } from "../../../contracts/evidence.ts";
import type { JobState, Peaks, PlaybackManifest, ProjectMeta } from "../../../contracts/project.ts";
import type { Behaviour } from "../server/testing/stand-in-worker.ts";

const web = path.join(import.meta.dirname, "..");
const DEMO = path.join(web, "../../worker/demo");
const RATE = 44_100;

const ROOTS: Record<string, number> = { C: 0, "C#": 1, Db: 1, D: 2, Eb: 3, E: 4, F: 5, "F#": 6, Gb: 6, G: 7, "G#": 8, Ab: 8, A: 9, Bb: 10, B: 11 };
const TONES: Record<string, number[]> = { maj: [0, 4, 7], min: [0, 3, 7], "7": [0, 4, 7, 10], maj7: [0, 4, 7, 11], min7: [0, 3, 7, 10] };

export interface MadeUp {
  id: string;
  title: string;
  bpm: number;
  /** Harte labels, repeated until the song is full. */
  chords: string[];
  beatsPerChord: number;
  beats: number;
  tuningCents?: number;
  /** Instruments that play. Null leaves the song at the first pass. */
  stems?: StemName[] | null;
  sound?: "tone" | "demo" | "none";
  job?: Partial<JobState>;
  warning?: ProjectMeta["warning"];
}

/** Evidence in which every instrument plays the chord it is given, on the beat. */
export function evidenceOf({ bpm, chords, beatsPerChord, beats, tuningCents = 0, stems = ["bass", "guitar"], title }: MadeUp): Evidence {
  const beat = 60 / bpm;
  const seconds = beats * beat;
  const segments = Array.from({ length: Math.ceil(beats / beatsPerChord) }, (_, i) => ({
    start: i * beatsPerChord * beat, end: Math.min(seconds, (i + 1) * beatsPerChord * beat), label: chords[i % chords.length]!, confidence: 0.95,
  }));
  const notes = (octave: number, only?: number): NoteEvent[] =>
    segments.flatMap(({ start, end, label }) => {
      const [root, quality] = label.split(":") as [string, string];
      return TONES[quality]!.slice(0, only).map((tone) => ({ start: start + 0.005, end: end - 0.01, midi: octave * 12 + ROOTS[root]! + tone, velocity: 0.8 }));
    });
  const has = (name: StemName) => stems?.includes(name) ?? false;
  const stem = (name: StemName) => ({ present: has(name), relativeDb: has(name) ? -8 : -70, file: null });
  return {
    schemaVersion: 1,
    source: { fileName: `${title}.wav`, sha256: "0".repeat(64), durationSec: seconds, tuningCents },
    rhythm: { beats: Array.from({ length: beats }, (_, i) => ({ time: i * beat, beatInBar: (i % 4) + 1 })), tempoBpm: bpm, beatsPerBar: 4 },
    sketches: [{ model: "made-up", segments }],
    stems: stems && { vocals: stem("vocals"), drums: stem("drums"), bass: stem("bass"), guitar: stem("guitar"), piano: stem("piano"), other: stem("other") },
    notes: stems && {
      vocals: has("vocals") ? notes(5, 1) : [], bass: has("bass") ? notes(3, 1) : [], guitar: has("guitar") ? notes(4) : [],
      piano: has("piano") ? notes(5) : [], other: has("other") ? notes(5) : [],
    },
    timings: [],
    warnings: [],
  };
}

/** A tone as a WAV file. The browser goes by what is in a file, not by its name. */
export function tone(seconds: number): Buffer {
  const frames = Math.round(seconds * RATE);
  const b = Buffer.alloc(44 + frames * 4);
  b.write("RIFF", 0);
  b.writeUInt32LE(36 + frames * 4, 4);
  b.write("WAVEfmt ", 8);
  for (const [value, at, size] of [[16, 16, 4], [1, 20, 2], [2, 22, 2], [RATE, 24, 4], [RATE * 4, 28, 4], [4, 32, 2], [16, 34, 2]] as const) b.writeUIntLE(value, at, size);
  b.write("data", 36);
  b.writeUInt32LE(frames * 4, 40);
  for (let i = 0; i < frames; i++) b.writeInt32LE(((Math.round(3000 * Math.sin((2 * Math.PI * 220 * i) / RATE)) & 0xffff) * 0x10001) | 0, 44 + i * 4);
  return b;
}

/** Puts a song into the data folder the way the server keeps it. */
export function placeSong(data: string, song: MadeUp): void {
  const folder = path.join(data, "projects", song.id);
  const result = path.join(folder, "result");
  const evidence = evidenceOf(song);
  const seconds = evidence.source.durationSec;
  const tracks: PlaybackManifest["tracks"] = ["mix", ...(song.sound === "demo" ? [] : (song.stems ?? []))];
  const demo = JSON.parse(readFileSync(path.join(DEMO, "playback.json"), "utf8")) as PlaybackManifest;
  const totalFrames = Math.round(seconds * RATE);
  const chunkFrames = song.sound === "demo" ? demo.chunkFrames : totalFrames;
  const chunkCount = Math.ceil(totalFrames / chunkFrames);
  const playback: PlaybackManifest = { schemaVersion: 1, sampleRate: RATE, totalFrames, chunkFrames, chunkCount, tracks };
  const perSecond = 20;
  const wave = Array.from({ length: Math.ceil(seconds * perSecond) }, (_, i) => 90 + ((i * 37) % 120));
  const peaks: Peaks = { schemaVersion: 1, perSecond, tracks: Object.fromEntries(tracks.map((t) => [t, wave])) };
  const audioAvailable = song.sound !== "none";
  const meta: Omit<ProjectMeta, "audioUntil"> = {
    schemaVersion: 1, id: song.id, title: song.title, kind: "audio", createdAt: new Date().toISOString(), updatedAt: new Date().toISOString(), durationSec: seconds, saved: true, audioAvailable,
    job: { stage: "done", fraction: 1, sketchReady: true, fullReady: song.stems !== null, error: null, ...song.job }, ...(song.warning && { warning: song.warning }), view: { detail: "simple", transpose: 0, capo: 0 },
  };

  mkdirSync(result, { recursive: true });
  const write = (file: string, value: unknown) => writeFileSync(file, JSON.stringify(value));
  write(path.join(folder, "project.json"), { meta, source: { file: "source.wav", bytes: 44 }, sha256: song.id.padEnd(64, "0"), unsavedSince: meta.createdAt, interruptions: 0, deleted: false });
  write(path.join(result, "evidence.json"), evidence);
  if (!audioAvailable) return;
  writeFileSync(path.join(folder, "source.wav"), tone(0.1));
  write(path.join(result, "playback.json"), playback);
  write(path.join(result, "peaks.json"), peaks);
  for (const track of tracks) {
    const to = path.join(result, "playback", track);
    mkdirSync(to, { recursive: true });
    const whole = song.sound === "demo" ? null : tone(seconds);
    const first = path.join(to, "0000.flac");
    if (whole) writeFileSync(first, whole);
    else copyFileSync(path.join(DEMO, "playback", "mix", "0000.flac"), first);
    for (let i = 1; i < chunkCount; i++) linkSync(first, path.join(to, `${String(i).padStart(4, "0")}.flac`));
  }
}

export class AppServer {
  readonly base: string;
  readonly data: string;
  #port: number;
  #settings: string;
  #built: boolean;
  #process: ChildProcess | null = null;

  constructor(folder: string, port: number, built: boolean) {
    this.base = `http://127.0.0.1:${port}`;
    this.data = path.join(folder, "data");
    this.#port = port;
    this.#settings = path.join(folder, "worker.json");
    this.#built = built;
    mkdirSync(path.join(this.data, "projects"), { recursive: true });
    this.behave({});
  }

  /** How the stand-in for the analysis program acts from the next song on. */
  behave(behaviour: Partial<Behaviour>): void {
    writeFileSync(this.#settings, JSON.stringify(behaviour));
  }

  /** Copies songs that were analysed for real, when a folder with them is at hand. */
  copySongs(from: string): void {
    for (const id of readdirSync(path.join(from, "projects"))) {
      const to = path.join(this.data, "projects", id);
      if (!existsSync(to)) cpSync(path.join(from, "projects", id), to, { recursive: true });
    }
  }

  async start(): Promise<void> {
    this.#process = spawn(process.execPath, [path.join(web, "../../node_modules/next/dist/bin/next"), this.#built ? "start" : "dev", "-H", "127.0.0.1", "-p", String(this.#port)], {
      cwd: web,
      stdio: "ignore",
      env: {
        ...process.env,
        FERN_DIST_DIR: process.env.FERN_DIST_DIR ?? ".next-workspace",
        FERN_DATA_DIR: this.data,
        FERN_WORKER: JSON.stringify(["node", path.join(web, "server/testing/stand-in-worker.ts"), this.#settings]),
        NEXT_TELEMETRY_DISABLED: "1",
      },
    });
    for (let i = 0; i < 160; i++) {
      if (await fetch(`${this.base}/api/projects`).then((r) => r.ok, () => false)) return;
      await wait(250);
    }
    throw new Error("The server did not start.");
  }

  async stop(): Promise<void> {
    const server = this.#process;
    if (!server?.pid) return;
    const gone = new Promise((resolve) => server.once("exit", resolve));
    // "next dev" runs the pages in a child process, which has to go as well.
    if (process.platform === "win32") spawn("taskkill", ["/pid", String(server.pid), "/t", "/f"], { stdio: "ignore" });
    else server.kill();
    await gone;
    this.#process = null;
    await wait(300);
  }
}
