import type { JobState, UserError } from "../../../contracts/project.ts";
import { BYTES_PER_SECOND, KEEP_FREE_BYTES } from "./config.ts";
import { diskFull, NEXT_STEP, userErrorOf } from "./errors.ts";
import type { ProjectRecord, ProjectStore } from "./store.ts";
import type { Outcome, Progress, WorkerProcess } from "./worker.ts";

export const WHOLE: JobState = { stage: "done", fraction: 1, sketchReady: true, fullReady: true, error: null };
const STOPPED: UserError = { code: "stopped", what: "You stopped the analysis.", next: "Analyse the song again to get every instrument." };
export const newJob = (): JobState => ({ stage: "queued", fraction: null, sketchReady: false, fullReady: false, error: null });
export const isActive = (job: JobState) => job.stage !== "done" && job.stage !== "failed";

/** How a song rests when its analysis is stopped: with the chart it has. */
const atRest = (state: JobState): JobState => (state.fullReady ? WHOLE : { ...state, stage: "failed", fraction: null, error: STOPPED });

/** Null means the project is gone. */
type Listener = (state: JobState | null) => void;

interface Job {
  /** What the worker calls it. */
  name: string;
  finished: Promise<void>;
  /** What the passes so far have shown about the song. */
  learned: Partial<ProjectRecord["meta"]>;
  /** Once the full pass is published, nothing that happens to the worker can take it away. */
  whole: boolean;
  /** Somebody asked to stop and keep the chart as it is. */
  stopped: boolean;
  /** The end is stored, and a stop comes too late. */
  over: boolean;
}

interface Started {
  outcome: Promise<Outcome>;
  /** Resolves to what went wrong, if anything did, once all progress so far is stored. */
  settled: () => Promise<Error | null>;
}

const notStarted = (why: Error): Started => ({ outcome: Promise.resolve({ type: "cancelled" }), settled: async () => why });

interface RunnerOptions {
  store: ProjectStore;
  worker: WorkerProcess;
  log: (text: string) => void;
  now: () => Date;
  freeBytes: () => Promise<number>;
}

/** Hands songs to the worker and tells everyone who listens how they are going. */
export class JobRunner {
  #store: ProjectStore;
  #worker: WorkerProcess;
  #log: (text: string) => void;
  #now: () => Date;
  #freeBytes: () => Promise<number>;
  /** What the waiting and running songs may still write. */
  #reserved = new Map<string, number>();
  #jobs = new Map<string, Job>();
  /** Songs are handed over one by one, so they run in the order they were added. */
  #line: Promise<unknown> = Promise.resolve();
  #states = new Map<string, JobState>();
  #listeners = new Map<string, Set<Listener>>();
  #count = 0;
  #stopped = false;

  constructor(options: RunnerOptions) {
    this.#store = options.store;
    this.#worker = options.worker;
    this.#log = options.log;
    this.#now = options.now;
    this.#freeBytes = options.freeBytes;
  }

  /** The state of a waiting or running job, newer than what is stored. */
  state(id: string): JobState | null {
    return this.#states.get(id) ?? null;
  }

  enqueue({ meta: { id, job: state } }: ProjectRecord): void {
    if (this.#stopped || this.#jobs.has(id)) return;
    this.#show(id, state);
    const name = `${id}.${++this.#count}`;
    const job: Job = { name, finished: Promise.resolve(), learned: {}, whole: false, stopped: false, over: false };
    const started = this.#line.then(() => this.#begin(id, job)).catch(notStarted);
    this.#line = started;
    job.finished = started
      .then((s) => s && this.#finish(id, job, s))
      .catch((error: unknown) => {
        this.#log(`The job for project ${id} broke: ${(error as Error).stack}`);
        this.#states.delete(id);
      })
      .then(() => {
        this.#reserved.delete(id);
        this.#jobs.delete(id);
      });
    this.#jobs.set(id, job);
  }

  async #begin(id: string, job: Job): Promise<Started | null> {
    const record = await this.#store.get(id);
    if (!record?.source || this.#stopped || !this.#states.has(id)) return null;
    this.#reserved.set(id, (record.meta.durationSec ?? 0) * BYTES_PER_SECOND);
    const wanted = [...this.#reserved.values()].reduce((sum, bytes) => sum + bytes, KEEP_FREE_BYTES);
    const missing = wanted - (await this.#freeBytes());
    if (missing > 0) return notStarted(diskFull(missing, "analyse the song again"));

    // Publishing results takes a moment, and what the worker says next must wait for it.
    let handled = Promise.resolve();
    let trouble: Error | null = null;
    const onProgress = (event: Progress) => {
      handled = handled
        .then(() => (trouble ? undefined : this.#progress(id, job, event)))
        .catch((error: Error) => {
          trouble = error;
          this.#worker.cancel(job.name);
        });
    };
    const paths = await this.#store.workPaths(record);
    if (!this.#states.has(id)) return null;
    if (job.stopped) return notStarted(new Error("It was stopped."));
    const outcome = this.#worker.run({ job: job.name, ...paths }, onProgress);
    return { outcome, settled: () => handled.then(() => trouble) };
  }

  async #progress(id: string, job: Job, event: Progress): Promise<void> {
    const state = this.#states.get(id);
    if (!state || job.stopped) return;
    if (event.type === "stage") {
      const next = { ...state, stage: event.stage, fraction: event.fraction };
      if (event.stage === state.stage) this.#show(id, next);
      else await this.#keep(id, job, next);
      return;
    }
    // A new sketch is no gain for a song that has a full chart.
    if (event.pass === "sketch" && state.fullReady) return;
    const published = await this.#store.publish(id, event.pass);
    if (!published) return;
    job.learned = { durationSec: published.durationSec, audioAvailable: true };
    job.whole = event.pass === "full";
    await this.#keep(id, job, { ...state, sketchReady: true, fullReady: job.whole });
  }

  async #finish(id: string, job: Job, started: Started): Promise<void> {
    const outcome = await started.outcome;
    const trouble = await started.settled();
    await this.#store.clearWork(id).catch((error: Error) => this.#log(`Files of project ${id} go at the next start: ${error.message}`));
    const state = this.#states.get(id);
    if (!state || this.#stopped) return;
    if (!job.whole && !job.stopped) {
      const why = trouble?.message ?? ("message" in outcome ? outcome.message : "detail" in outcome ? outcome.detail : outcome.type);
      this.#log(`Project ${id} was not analysed: ${why}`);
    }
    const failed: JobState = { ...state, stage: "failed", fraction: null, error: userErrorOf(trouble)?.userError ?? errorFrom(outcome) };
    let stored: boolean;
    let stopped: boolean;
    // A stop can still come while the end is being stored.
    do {
      stopped = job.stopped;
      stored = await this.#keep(id, job, job.whole ? WHOLE : stopped ? atRest(state) : failed);
    } while (stopped !== job.stopped);
    job.over = true;
    // A result that could not be stored is remembered until the next start.
    if (stored) this.#states.delete(id);
  }

  /** Store the state, then show it. When it cannot be stored, it is still shown. */
  async #keep(id: string, job: Job, state: JobState): Promise<boolean> {
    if (!this.#states.has(id)) return false;
    let stored = true;
    try {
      const updatedAt = this.#now().toISOString();
      await this.#store.update(id, (r) => {
        const meta = { ...r.meta, ...job.learned, job: state, updatedAt };
        // After a stop, a file that was given back but never became playable goes again.
        const source = job.stopped && !isActive(state) && !meta.audioAvailable ? null : r.source;
        return { ...r, renewing: r.renewing && !job.whole, source, meta };
      });
    } catch (error) {
      stored = false;
      this.#log(`Could not store the progress of project ${id}: ${(error as Error).message}`);
    }
    if (this.#states.has(id)) this.#show(id, state);
    return stored;
  }

  #show(id: string, state: JobState): void {
    this.#states.set(id, state);
    this.#tell(id, state);
  }

  /** Stop the job and end every listener. Resolves when the worker has let go of the project's files. */
  async cancel(id: string): Promise<void> {
    this.#states.delete(id);
    this.#tell(id, null);
    const job = this.#jobs.get(id);
    if (!job) return;
    this.#worker.cancel(job.name);
    await job.finished;
  }

  /** Stop the job and keep what there is of the chart. False when there is no job, or nothing to keep yet. */
  async giveUp(id: string): Promise<boolean> {
    const job = this.#jobs.get(id);
    const state = this.#states.get(id);
    if (!job || job.over || !state?.sketchReady) return false;
    job.stopped = true;
    this.#worker.cancel(job.name);
    // The worker can take some seconds. Stored now, so that closing the app meanwhile does not bring the analysis back.
    await this.#store
      .update(id, (r) => (isActive(r.meta.job) ? { ...r, renewing: false, meta: { ...r.meta, job: atRest(state) } } : r))
      .catch((error: Error) => this.#log(`Could not store the stop of project ${id} yet: ${error.message}`));
    await job.finished;
    return true;
  }

  /** Resolves when no job of this project is being stopped any more. */
  async whenStopped(id: string): Promise<void> {
    const job = this.#jobs.get(id);
    if (job?.stopped) await job.finished;
  }

  listen(id: string, listener: Listener): () => void {
    const all = this.#listeners.get(id) ?? new Set();
    this.#listeners.set(id, all.add(listener));
    return () => {
      all.delete(listener);
      if (all.size === 0 && this.#listeners.get(id) === all) this.#listeners.delete(id);
    };
  }

  listenerCount(id: string): number {
    return this.#listeners.get(id)?.size ?? 0;
  }

  #tell(id: string, state: JobState | null): void {
    for (const listener of [...(this.#listeners.get(id) ?? [])]) listener(state);
  }

  async stop(): Promise<void> {
    this.#stopped = true;
    await this.#worker.close();
    await Promise.all([...this.#jobs.values()].map((job) => job.finished));
  }
}

function errorFrom(outcome: Outcome): UserError {
  if (outcome.type === "failed") {
    // The worker says what happened in its first sentence and what to do in the rest.
    const [, what, next] = /^\s*(.{5,300}?[.!])(?:\s+(.{5,300}))?\s*$/s.exec(outcome.message) ?? [];
    if (what) return { code: outcome.code, what, next: next ?? NEXT_STEP[outcome.code] };
    if (outcome.code !== "worker") return { code: outcome.code, what: "This file could not be read.", next: NEXT_STEP[outcome.code] };
  }
  if (outcome.type === "crashed" && !outcome.started) {
    return {
      code: "worker",
      what: "The analysis program could not start.",
      next: "Check that the worker is set up on this computer, then analyse the song again.",
    };
  }
  return { code: "worker", what: "The analysis stopped before it was finished.", next: NEXT_STEP.worker };
}
