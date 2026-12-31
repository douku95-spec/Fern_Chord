/**
 * Speaks the worker protocol without analysing anything. Run it with the path of
 * a JSON file that says how to behave; it is read again for each job.
 */
import { createHash } from "node:crypto";
import { appendFileSync, mkdirSync, readFileSync, renameSync, writeFileSync } from "node:fs";
import path from "node:path";
import { createInterface } from "node:readline";
import { setTimeout as sleep } from "node:timers/promises";
import type { Evidence } from "../../../../contracts/evidence.ts";
import type { Peaks, PlaybackManifest, WorkerCommand, WorkerEvent } from "../../../../contracts/project.ts";
import { whenFree } from "../files.ts";

export interface Behaviour {
  mode:
    | "good"
    | "crash"
    | "crash-after-sketch"
    | "crash-after-full"
    | "garbage"
    /** Does not react to a cancel. */
    | "deaf"
    /** Says nothing more once it has the job. */
    | "silent"
    /** Refuses the file on arrival. */
    | "corrupt"
    | "internal"
    /** Says it is done without having written anything. */
    | "empty-handed"
    | "no-start";
  /** Pause before each step. */
  stepMs: number;
  /** Goes into the sound and the evidence, to tell one analysis from another. */
  take: number;
}

const settings = process.argv[2]!;
const behaviour = () => ({ mode: "good", stepMs: 5, take: 0, ...JSON.parse(readFileSync(settings, "utf8")) }) as Behaviour;
const say = (event: WorkerEvent): void => void process.stdout.write(`${JSON.stringify(event)}\n`);
const cancelled = new Set<string>();
const CANCELLED = new Error("cancelled");
const note = (text: string) => appendFileSync(`${settings}.log`, `${text}\n`);

/** Like the real worker, it never changes a file but puts a new one in its place. */
async function write(out: string, name: string, content: string): Promise<void> {
  const part = path.join(out, `${name}.part`);
  writeFileSync(part, content);
  await whenFree(async () => renameSync(part, path.join(out, name)));
}

export async function writePass(out: string, sha256: string, full: boolean, take = 0): Promise<void> {
  const tracks: PlaybackManifest["tracks"] = full ? ["mix", "vocals", "drums", "bass", "guitar", "piano", "other"] : ["mix"];
  const seconds = 6;
  const stem = (name: string) => ({ present: name !== "piano", relativeDb: -6, file: null });
  const evidence: Evidence = {
    schemaVersion: 1,
    source: { fileName: "source.wav", sha256, durationSec: seconds, tuningCents: take },
    rhythm: { beats: Array.from({ length: 12 }, (_, i) => ({ time: i / 2, beatInBar: (i % 4) + 1 })), tempoBpm: 120, beatsPerBar: 4 },
    sketches: [{ model: "stand-in", segments: [{ start: 0, end: seconds, label: "C:maj", confidence: 0.9 }] }],
    stems: full
      ? { vocals: stem("vocals"), drums: stem("drums"), bass: stem("bass"), guitar: stem("guitar"), piano: stem("piano"), other: stem("other") }
      : null,
    notes: full ? { vocals: [], bass: [], guitar: [], piano: [], other: [] } : null,
    timings: [],
    warnings: [],
  };
  const playback: PlaybackManifest = { schemaVersion: 1, sampleRate: 44100, totalFrames: 264600, chunkFrames: 132300, chunkCount: 2, tracks };
  const peaks: Peaks = { schemaVersion: 1, perSecond: 2, tracks: Object.fromEntries(tracks.map((t) => [t, Array(12).fill(99)])) };
  for (const track of tracks) {
    mkdirSync(path.join(out, "playback", track), { recursive: true });
    for (const i of [0, 1]) await write(path.join(out, "playback", track), `000${i}.flac`, `fLaC ${track} ${i}${take ? ` take ${take}` : ""}`);
  }
  await write(out, "evidence.json", JSON.stringify(evidence));
  await write(out, "playback.json", JSON.stringify(playback));
  await write(out, "peaks.json", JSON.stringify(peaks));
}

async function analyse(job: string, audio: string, out: string): Promise<void> {
  const { mode, stepMs, take } = behaviour();
  if (cancelled.has(job)) return say({ type: "cancelled", job });
  note(`job ${path.basename(path.dirname(audio))}`);
  const step = async () => {
    await sleep(stepMs);
    if (cancelled.has(job) && mode !== "deaf") throw CANCELLED;
  };
  const sha256 = createHash("sha256").update(readFileSync(audio)).digest("hex");

  await step();
  if (mode === "silent") await sleep(60_000);
  if (mode === "garbage") {
    process.stdout.write('Loading the model...\n{"type":"stage","job":\n[1,2]\nnull\n{"type":"stage","job":"someone-else","stage":"notes","fraction":1}\n');
    process.stdout.write(`{"type":"stage","job":"${job}","stage":"singing","fraction":0.5}\n${"x".repeat(3_000_000)}\n`);
    process.stdout.write(`{"type":"stage","job":"${job}","stage":"decode","fraction":7}\r\n`);
  }
  if (mode === "internal") return say({ type: "failed", job, code: "worker", message: "Traceback" });
  say({ type: "stage", job, stage: "decode", fraction: null });
  await step();
  for (const fraction of [0, 0.5, 1]) {
    say({ type: "stage", job, stage: "sketch", fraction });
    await step();
  }
  if (mode === "crash") {
    process.stderr.write("Something terrible\n");
    process.exit(3);
  }
  if (mode === "empty-handed") return say({ type: "done", job });
  await writePass(out, sha256, false, take);
  say({ type: "pass", job, pass: "sketch" });
  await step();
  if (mode === "crash-after-sketch") process.exit(3);
  for (const fraction of [0, 0.5]) {
    say({ type: "stage", job, stage: "stems", fraction });
    await step();
  }
  say({ type: "stage", job, stage: "notes", fraction: null });
  await step();
  await writePass(out, sha256, true, take);
  say({ type: "pass", job, pass: "full" });
  await step();
  if (mode === "crash-after-full") process.exit(3);
  say({ type: "done", job });
}

if (import.meta.main) {
  note(`start ${process.pid}`);
  if (behaviour().mode === "no-start") process.exit(1);
  let last = Promise.resolve();
  const lines = createInterface({ input: process.stdin });
  lines.on("line", (line) => {
    const command = JSON.parse(line) as WorkerCommand;
    if (command.type === "cancel") return void cancelled.add(command.job);
    if (behaviour().mode === "corrupt") {
      return say({ type: "failed", job: command.job, code: "corrupt", message: "The file is damaged. Export it again or try another copy." });
    }
    const { job, audio, out } = command;
    last = last.then(() =>
      analyse(job, audio, out).catch((error: Error) =>
        say(error === CANCELLED ? { type: "cancelled", job } : { type: "failed", job, code: "worker", message: `The stand-in broke: ${error.message}.` }),
      ),
    );
  });
  lines.on("close", () => process.exit(0));
  say({ type: "ready" });
}
