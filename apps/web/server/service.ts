import { randomBytes } from "node:crypto";
import { readFile } from "node:fs/promises";
import { setTimeout as sleep } from "node:timers/promises";
import type { StemName } from "../../../contracts/evidence.ts";
import type { ChartEdits, JobState, PlaybackManifest, ProjectMeta } from "../../../contracts/project.ts";
import { readConfig, RETENTION_DAYS, type Config } from "./config.ts";
import { ApiError, noSuchProject, NEXT_STEP } from "./errors.ts";
import { FileStore } from "./file-store.ts";
import { joinPath } from "./files.ts";
import { isActive, JobRunner, newJob } from "./jobs.ts";
import type { Draft, ProjectRecord, ProjectStore, ResultName, StoredFile } from "./store.ts";
import { receiveUpload } from "./upload.ts";
import { applyPatch, checkEdits, checkPatch, titleFrom } from "./validate.ts";
import { WorkerProcess, type WorkerLimits } from "./worker.ts";

const DAY = 24 * 60 * 60 * 1000;
const SWEEP_EVERY = DAY / 4;
const TRACKS: readonly ("mix" | StemName)[] = ["mix", "vocals", "drums", "bass", "guitar", "piano", "other"];

export interface ServiceOptions extends Config {
  now?: () => Date;
  log?: (text: string) => void;
  workerLimits?: Partial<WorkerLimits>;
  heartbeatMs?: number;
  freeBytes?: () => Promise<number>;
}

export class Service {
  #store: ProjectStore;
  #runner: JobRunner;
  #worker: WorkerProcess;
  #demoDir: string;
  #now: () => Date;
  #log: (text: string) => void;
  #heartbeatMs: number;
  #freeBytes: () => Promise<number>;
  #sweeper: NodeJS.Timeout | undefined;

  static async start(options: ServiceOptions): Promise<Service> {
    const service = new Service(options);
    await service.#open();
    return service;
  }

  private constructor(options: ServiceOptions) {
    this.#now = options.now ?? (() => new Date());
    this.#log = options.log ?? ((text) => console.warn(`[fern] ${text}`));
    this.#demoDir = options.demoDir;
    this.#heartbeatMs = options.heartbeatMs ?? 15_000;
    this.#store = new FileStore(options.dataDir, this.#log);
    this.#worker = new WorkerProcess(options.worker, this.#log, options.workerLimits);
    this.#freeBytes = options.freeBytes ?? (() => this.#store.freeBytes());
    this.#runner = new JobRunner({ store: this.#store, worker: this.#worker, log: this.#log, now: this.#now, freeBytes: this.#freeBytes });
  }

  async #open(): Promise<void> {
    await this.#store.open();
    const records = await this.#store.list();
    if (records.length === 0) await this.#placeDemo();
    for (const record of records.toReversed()) {
      if (isActive(record.meta.job)) await this.#resume(record);
    }
    const sweep = () => void this.sweep().catch((error: Error) => this.#log(`The clean-up of old audio failed: ${error.message}`));
    sweep();
    this.#sweeper = setInterval(sweep, SWEEP_EVERY);
    this.#sweeper.unref();
  }

  /** The server stopped during this job. It is queued again, but a song that was interrupted twice waits for the user. */
  async #resume(record: ProjectRecord): Promise<void> {
    const { job } = record.meta;
    const interruptions = record.interruptions + (job.stage === "queued" ? 0 : 1);
    let next: JobState = { ...job, stage: "queued", fraction: null };
    if (job.fullReady) next = { ...job, stage: "done", fraction: 1 };
    else if (interruptions > 1) {
      const what = "The app closed twice while this song was being analysed.";
      next = { ...job, stage: "failed", fraction: null, error: { code: "worker", what, next: NEXT_STEP.worker } };
    }
    await this.#store.update(record.meta.id, (r) => ({ ...r, interruptions, meta: { ...r.meta, job: next } }));
    if (isActive(next)) this.#runner.enqueue(record.meta.id, next);
  }

  async #placeDemo(): Promise<void> {
    if (await this.#store.hasFlag("demo-placed")) return;
    const draft = await this.#store.draft("demo");
    try {
      await this.#store.copyResults({ folder: this.#demoDir }, draft);
      const { title, durationSec } = await describeDemo(this.#demoDir);
      const job: JobState = { stage: "done", fraction: 1, sketchReady: true, fullReady: true, error: null };
      await this.#store.commit(draft, this.#record("demo", { title, durationSec, kind: "demo", job }));
      await this.#store.setFlag("demo-placed");
    } catch (error) {
      this.#log(`The demo song was not added: ${(error as Error).message}`);
      await this.#store.discard(draft);
    }
  }

  #record(id: string, meta: Pick<ProjectMeta, "title" | "durationSec" | "kind" | "job">): ProjectRecord {
    const now = this.#now().toISOString();
    return {
      meta: {
        schemaVersion: 1,
        id,
        ...meta,
        createdAt: now,
        updatedAt: now,
        saved: false,
        audioAvailable: true,
        view: { detail: "simple", transpose: 0, capo: 0 },
      },
      source: null,
      sha256: null,
      unsavedSince: now,
      interruptions: 0,
      deleted: false,
    };
  }

  #show(record: ProjectRecord): ProjectMeta {
    return { ...record.meta, job: this.#runner.state(record.meta.id) ?? record.meta.job };
  }

  async #need(id: string): Promise<ProjectRecord> {
    const record = await this.#store.get(id);
    if (!record) throw noSuchProject();
    return record;
  }

  async list(): Promise<ProjectMeta[]> {
    return (await this.#store.list()).map((record) => this.#show(record));
  }

  async get(id: string): Promise<ProjectMeta> {
    return this.#show(await this.#need(id));
  }

  async add(request: Request): Promise<ProjectMeta> {
    const draft = await this.#store.draft(randomBytes(10).toString("hex"));
    try {
      const { file, bytes, sha256, durationSec } = await receiveUpload(request, draft.folder, await this.#freeBytes());
      const reused = await this.#reuse(sha256, draft);
      const job: JobState = reused ? { stage: "done", fraction: 1, sketchReady: true, fullReady: true, error: null } : newJob();
      const title = titleFrom(request.headers.get("x-file-name"));
      const record = { ...this.#record(draft.id, { title, durationSec, kind: "audio", job }), source: { file, bytes }, sha256 };
      await this.#store.commit(draft, record);
      if (!reused) this.#runner.enqueue(draft.id, job);
      return this.#show(record);
    } catch (error) {
      await this.#store.discard(draft).catch((e: Error) => this.#log(`Could not clear a refused upload: ${e.message}`));
      throw error;
    }
  }

  /** Take the finished analysis of the same file from another project. */
  async #reuse(sha256: string, draft: Draft): Promise<boolean> {
    const isWhole = (r: ProjectRecord | null) => r?.sha256 === sha256 && r.meta.audioAvailable && r.meta.job.stage === "done" && r.meta.job.fullReady;
    const twin = (await this.#store.list()).find(isWhole);
    if (!twin) return false;
    try {
      await this.#store.copyResults(twin.meta, draft);
      // Its audio may have been removed while it was being copied.
      if (isWhole(await this.#store.get(twin.meta.id))) return true;
    } catch (error) {
      this.#log(`Could not reuse the analysis of project ${twin.meta.id}: ${(error as Error).message}`);
    }
    return false;
  }

  async change(id: string, body: unknown): Promise<ProjectMeta> {
    const patch = checkPatch(body);
    const record = await this.#store.update(id, (r) => applyPatch(r, patch, this.#now().toISOString()));
    if (!record) throw noSuchProject();
    return this.#show(record);
  }

  async remove(id: string): Promise<void> {
    const record = await this.#store.update(id, (r) => ({ ...r, deleted: true }));
    if (!record) throw noSuchProject();
    const gone = this.#runner
      .cancel(id)
      .then(() => this.#store.remove(id))
      .catch((error: Error) => this.#log(`Project ${id} is hidden, and its last files go at the next start: ${error.message}`));
    // A running job can take some seconds to let go of the files, which is no reason to keep anyone waiting.
    await Promise.race([gone, sleep(500)]);
  }

  async retry(id: string): Promise<ProjectMeta> {
    const record = await this.#store.update(id, (r) => {
      const job = this.#runner.state(id) ?? r.meta.job;
      if (job.stage !== "failed") {
        throw new ApiError("conflict", "This song does not need a retry.", "Reload the page to see how it is doing.");
      }
      if (!r.source) {
        throw new ApiError("conflict", "The audio of this song was removed after 30 days.", "Add the file again to analyse it.");
      }
      return { ...r, interruptions: 0, meta: { ...r.meta, updatedAt: this.#now().toISOString(), job: { ...newJob(), sketchReady: job.sketchReady } } };
    });
    if (!record) throw noSuchProject();
    this.#runner.enqueue(id, record.meta.job);
    return this.#show(record);
  }

  /** A stream of JobState, the current one first. It ends when the listener leaves or the project is deleted. */
  async events(id: string, signal: AbortSignal): Promise<ReadableStream<Uint8Array>> {
    const text = new TextEncoder();
    let latest: JobState | null = null;
    let unsent = false;
    let out: ReadableStreamDefaultController<Uint8Array> | null = null;
    let heartbeat: NodeJS.Timeout | undefined;

    const send = () => {
      // Only the newest state matters, so a slow listener skips the ones in between.
      if (!out || !unsent || (out.desiredSize ?? 0) <= 0) return;
      unsent = false;
      out.enqueue(text.encode(`data: ${JSON.stringify(latest)}\n\n`));
    };
    const leave = () => {
      stopListening();
      clearInterval(heartbeat);
      signal.removeEventListener("abort", end);
      out = null;
    };
    const end = () => {
      const open = out;
      leave();
      open?.close();
    };
    // Listening starts before the project is read, so no change can fall in between.
    const stopListening = this.#runner.listen(id, (state) => {
      if (!state) return end();
      latest = state;
      unsent = true;
      send();
    });
    try {
      const current = await this.get(id);
      latest ??= current.job;
      unsent = true;
    } catch (error) {
      leave();
      throw error;
    }
    return new ReadableStream(
      {
        start: (controller) => {
          out = controller;
          if (signal.aborted) return end();
          signal.addEventListener("abort", end);
          heartbeat = setInterval(() => {
            if ((out?.desiredSize ?? 0) > 0) out?.enqueue(text.encode(": still here\n\n"));
          }, this.#heartbeatMs);
          heartbeat.unref();
          send();
        },
        pull: send,
        cancel: leave,
      },
      new CountQueuingStrategy({ highWaterMark: 8 }),
    );
  }

  listenerCount(id: string): number {
    return this.#runner.listenerCount(id);
  }

  async result(id: string, name: ResultName): Promise<StoredFile> {
    const meta = await this.get(id);
    if (name === "playback") needAudio(meta);
    const running = this.#runner.results(id);
    const file = meta.job.sketchReady ? (running ? running[name] : await this.#store.readResult(id, name)) : null;
    if (!file) throw new ApiError("not-found", "This song has not been read that far yet.", "Wait for the first chords, then try again.");
    return file;
  }

  async chunk(id: string, track: string, index: string): Promise<Buffer<ArrayBuffer>> {
    const manifest = JSON.parse((await this.result(id, "playback")).body.toString("utf8")) as PlaybackManifest;
    const known = TRACKS.find((t) => t === track && manifest.tracks.includes(t));
    const number = /^\d{1,6}$/.test(index) ? Number(index) : NaN;
    const chunk = known && number < manifest.chunkCount ? await this.#store.readChunk(id, known, number) : null;
    if (!chunk) throw new ApiError("not-found", "This part of the audio does not exist.", "Reload the page, then play the song again.");
    return chunk;
  }

  async edits(id: string): Promise<ChartEdits> {
    await this.#need(id);
    return this.#store.readEdits(id);
  }

  async saveEdits(id: string, body: unknown): Promise<number> {
    const edits = checkEdits(body);
    await this.#need(id);
    const revision = await this.#store.saveEdits(id, edits).catch((error: NodeJS.ErrnoException) => {
      // Deleted a moment ago.
      throw error.code === "ENOENT" ? noSuchProject() : error;
    });
    if (revision === null) {
      throw new ApiError("conflict", "This song was changed in another tab or window.", "Reload the page to get the newest version, then make the change again.");
    }
    await this.#store.update(id, (r) => ({ ...r, meta: { ...r.meta, updatedAt: this.#now().toISOString() } }));
    return revision;
  }

  /** Remove the audio of songs nobody saved within 30 days. */
  async sweep(): Promise<void> {
    const limit = this.#now().getTime() - RETENTION_DAYS * DAY;
    const isOver = (r: ProjectRecord) =>
      r.meta.kind === "audio" &&
      !r.meta.saved &&
      r.meta.audioAvailable &&
      !isActive(this.#runner.state(r.meta.id) ?? r.meta.job) &&
      Date.parse(r.unsavedSince) <= limit;
    for (const record of await this.#store.list()) {
      if (!isOver(record)) continue;
      await this.#store
        .removeAudio(record.meta.id, isOver)
        .catch((error: Error) => this.#log(`The audio of project ${record.meta.id} could not be removed yet: ${error.message}`));
    }
  }

  workerPid(): number | null {
    return this.#worker.pid;
  }

  async stop(): Promise<void> {
    clearInterval(this.#sweeper);
    await this.#runner.stop();
  }
}

function needAudio(meta: ProjectMeta): void {
  if (!meta.audioAvailable) {
    throw new ApiError("not-found", "The audio of this song was removed after 30 days.", "Add the file again to hear it. The chart is still here.");
  }
}

async function describeDemo(folder: string): Promise<{ title: string; durationSec: number }> {
  const read = async (name: string) => JSON.parse(await readFile(joinPath(folder, name), "utf8"));
  await Promise.all([read("playback.json"), read("peaks.json")]);
  const { source } = await read("evidence.json");
  const about = await read("demo.json").catch(() => ({}));
  return { title: typeof about.title === "string" ? about.title : "Demo song", durationSec: source.durationSec };
}

const KEY = Symbol.for("fern-chord.service");
const shared = globalThis as { [KEY]?: Promise<Service> };

/**
 * One service for the whole process. Next bundles each route apart and reloads
 * them in development, so it is kept outside the modules; otherwise each copy
 * would start its own worker. Restart the server after changing this folder.
 */
export function getService(): Promise<Service> {
  return (shared[KEY] ??= Service.start(readConfig()).catch((error: unknown) => {
    delete shared[KEY];
    throw error;
  }));
}

/** For tests. */
export function useService(service: Service): void {
  shared[KEY] = Promise.resolve(service);
}
