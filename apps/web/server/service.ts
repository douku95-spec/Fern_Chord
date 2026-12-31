import { randomBytes } from "node:crypto";
import { readFile } from "node:fs/promises";
import { setTimeout as sleep } from "node:timers/promises";
import type { ChartEdits, JobState, PlaybackManifest, ProjectMeta } from "../../../contracts/project.ts";
import { readConfig, RETENTION_DAYS, type Config } from "./config.ts";
import { ApiError, noSuchProject, NEXT_STEP } from "./errors.ts";
import { FileStore } from "./file-store.ts";
import { joinPath } from "./files.ts";
import { isActive, JobRunner, newJob, WHOLE } from "./jobs.ts";
import { TRACKS, type Draft, type ProjectRecord, type ProjectStore, type ResultName, type StoredChunk, type StoredFile } from "./store.ts";
import { receiveUpload, type Received } from "./upload.ts";
import { applyPatch, checkEdits, checkPatch, titleFrom } from "./validate.ts";
import { WorkerProcess, type WorkerLimits } from "./worker.ts";

const DAY = 24 * 60 * 60 * 1000;
const SWEEP_EVERY = DAY / 4;

export interface ServiceOptions extends Config {
  now?: () => Date;
  log?: (text: string) => void;
  workerLimits?: Partial<WorkerLimits>;
  heartbeatMs?: number;
  freeBytes?: () => Promise<number>;
}

/** When the audio of an unsaved song may go, or null when it stays or has gone. */
function audioEnd({ meta, source, unsavedSince }: ProjectRecord): number | null {
  return source && !meta.saved ? Date.parse(unsavedSince) + RETENTION_DAYS * DAY : null;
}

/** Queued anew. What can be read of the song so far stays readable. */
function startOver(record: ProjectRecord, now: string): ProjectRecord {
  const { sketchReady, fullReady } = record.meta.job;
  return { ...record, interruptions: 0, renewing: fullReady, meta: { ...record.meta, updatedAt: now, job: { ...newJob(), sketchReady, fullReady } } };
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
    if (job.fullReady && !record.renewing) next = WHOLE;
    else if (interruptions > 1) {
      const what = "The app closed twice while this song was being analysed.";
      next = { ...job, stage: "failed", fraction: null, error: { code: "worker", what, next: NEXT_STEP.worker } };
    }
    const queued = await this.#store.update(record.meta.id, (r) => ({ ...r, interruptions, renewing: r.renewing && isActive(next), meta: { ...r.meta, job: next } }));
    if (queued && isActive(next)) this.#runner.enqueue(queued);
  }

  async #placeDemo(): Promise<void> {
    if (await this.#store.hasFlag("demo-placed")) return;
    const draft = await this.#store.draft("demo");
    try {
      await this.#store.copyResults({ folder: this.#demoDir }, draft);
      const { title, durationSec } = await describeDemo(this.#demoDir);
      await this.#store.commit(draft, this.#record("demo", { title, durationSec, kind: "demo", job: WHOLE }));
      await this.#store.setFlag("demo-placed");
    } catch (error) {
      this.#log(`The demo song was not added: ${(error as Error).message}`);
      await this.#store.discard(draft);
    }
  }

  #record(id: string, meta: Pick<ProjectMeta, "title" | "durationSec" | "kind" | "job" | "warning">): ProjectRecord {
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
    const until = audioEnd(record);
    return { ...record.meta, audioUntil: until === null ? null : new Date(until).toISOString(), job: this.#runner.state(record.meta.id) ?? record.meta.job };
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

  /** `isNew` is false when the file brought the audio back to a song that had lost it. */
  async add(request: Request): Promise<{ project: ProjectMeta; isNew: boolean }> {
    const draft = await this.#store.draft(randomBytes(10).toString("hex"));
    try {
      const received = await receiveUpload(request, draft.folder, await this.#freeBytes());
      const { source, sha256, durationSec, warning } = received;
      const reused = await this.#reuse(sha256, draft);
      const known = await this.#giveBack(draft, received, reused);
      if (known) return { project: this.#show(known), isNew: false };

      const title = titleFrom(request.headers.get("x-file-name"));
      const job = reused ? WHOLE : newJob();
      const record = { ...this.#record(draft.id, { title, durationSec, kind: "audio", warning, job }), source, sha256 };
      await this.#store.commit(draft, record);
      if (!reused) this.#runner.enqueue(record);
      return { project: this.#show(record), isNew: true };
    } finally {
      // Nothing is left of it when it became a project.
      await this.#store.discard(draft).catch((e: Error) => this.#log(`Could not clear an upload: ${e.message}`));
    }
  }

  /** The song that lost this very file after 30 days gets it back, and keeps its title, edits and chart. */
  async #giveBack(draft: Draft, { source, sha256, durationSec, warning }: Received, reused: boolean): Promise<ProjectRecord | null> {
    const isSilent = (r: ProjectRecord | null) => r?.sha256 === sha256 && !r.meta.audioAvailable;
    const silent = (await this.#store.list()).filter(isSilent).sort((a, b) => b.meta.updatedAt.localeCompare(a.meta.updatedAt));
    for (const { meta } of silent) {
      await this.#runner.whenStopped(meta.id);
      const now = this.#now().toISOString();
      const record = await this.#store.giveAudio(meta.id, draft, reused, (r) => {
        if (!isSilent(r) || isActive(r.meta.job)) return null;
        const next = reused ? { ...r, meta: { ...r.meta, updatedAt: now, job: WHOLE } } : startOver(r, now);
        // An old chart opens without sound until the new results are there. Without a chart, nothing opens before that.
        const audioAvailable = reused || !r.meta.job.sketchReady;
        return { ...next, source, unsavedSince: now, meta: { ...next.meta, warning, audioAvailable, durationSec: r.meta.durationSec ?? durationSec } };
      });
      if (record) {
        if (isActive(record.meta.job)) this.#runner.enqueue(record);
        return record;
      }
      // The same file arrived twice at once, and the other one was faster.
      const current = await this.#store.get(meta.id);
      if (isSilent(current)) return current;
    }
    return null;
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

  retry(id: string): Promise<ProjectMeta> {
    return this.#analyse(id, (job) => {
      if (job.stage !== "failed") {
        throw new ApiError("conflict", "This song does not need a retry.", "Reload the page to see how it is doing.");
      }
    });
  }

  /** Analyse a finished song again, with a worker that may have improved. Its edits stay, and its chart too until the new one is whole. */
  analyse(id: string): Promise<ProjectMeta> {
    return this.#analyse(id, (job) => {
      if (isActive(job)) {
        throw new ApiError("conflict", "This song is being analysed already.", "Wait until that is done.");
      }
    });
  }

  /**
   * Stop an analysis and keep the chart, whole: the one from before, or the new
   * one when it lands at this very moment. Waits until the worker has let go of the files.
   */
  async stopAnalysis(id: string): Promise<ProjectMeta> {
    const { job } = await this.get(id);
    if (isActive(job)) {
      if (await this.#runner.giveUp(id)) return this.get(id);
      if (!job.sketchReady) {
        throw new ApiError("conflict", "There are no chords of this song yet, so there is nothing to keep.", "Wait for the first chords, or delete the song.");
      }
    }
    throw new ApiError("conflict", "This song is not being analysed.", "Reload the page to see how it is doing.");
  }

  async #analyse(id: string, check: (job: JobState) => void): Promise<ProjectMeta> {
    const record = await this.#store.update(id, (r) => {
      const job = this.#runner.state(id) ?? r.meta.job;
      check(job);
      if (r.meta.kind === "demo") {
        throw new ApiError("conflict", "The demo song came without its recording, so it cannot be analysed again.", "Add a song of your own.");
      }
      if (!r.source) {
        throw new ApiError("conflict", "The audio of this song was removed after 30 days.", "Add the file again to analyse it.");
      }
      return startOver({ ...r, meta: { ...r.meta, job } }, this.#now().toISOString());
    });
    if (!record) throw noSuchProject();
    this.#runner.enqueue(record);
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
    const record = await this.#need(id);
    const meta = this.#show(record);
    if (name === "playback") needAudio(record);
    const file = meta.job.sketchReady ? await this.#store.readResult(id, name) : null;
    if (!file) throw new ApiError("not-found", "This song has not been read that far yet.", "Wait for the first chords, then try again.");
    return file;
  }

  async chunk(id: string, track: string, index: string): Promise<StoredChunk> {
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
    const now = this.#now().getTime();
    const isOver = (r: ProjectRecord) => {
      const until = audioEnd(r);
      return until !== null && until <= now && !isActive(this.#runner.state(r.meta.id) ?? r.meta.job);
    };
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

function needAudio({ meta, source }: ProjectRecord): void {
  if (meta.audioAvailable) return;
  if (source) {
    throw new ApiError("not-found", "The audio of this song cannot be played yet.", "Wait until the song has been analysed, or retry it if that failed.");
  }
  throw new ApiError("not-found", "The audio of this song was removed after 30 days.", "Add the file again to hear it. The chart is still here.");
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
