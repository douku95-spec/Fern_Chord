import type { Evidence } from "../../../contracts/evidence.ts";
import type { JobState, UserError } from "../../../contracts/project.ts";
import { BYTES_PER_SECOND, KEEP_FREE_BYTES } from "./config.ts";
import { diskFull, NEXT_STEP, userErrorOf } from "./errors.ts";
import { readResults, type ProjectStore, type Results } from "./store.ts";
import type { Outcome, Progress, WorkerProcess } from "./worker.ts";

export const newJob = (): JobState => ({ stage: "queued", fraction: null, sketchReady: false, fullReady: false, error: null });
export const isActive = (job: JobState) => job.stage !== "done" && job.stage !== "failed";

/** Null means the project is gone. */
type Listener = (state: JobState | null) => void;

interface Started {
  outcome: Promise<Outcome>;
  /** Resolves to what went wrong, if anything did, once all progress so far is stored. */
  settled: () => Promise<Error | null>;
}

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
  #jobs = new Map<string, { job: string; finished: Promise<void> }>();
  /** Songs are handed over one by one, so they run in the order they were added. */
  #line: Promise<unknown> = Promise.resolve();
  #states = new Map<string, JobState>();
  /**
   * While a job waits or runs, its result files are served from here: on Windows
   * the worker cannot replace a file that this server is reading.
   */
  #results = new Map<string, Results>();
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

  results(id: string): Results | null {
    return this.#results.get(id) ?? null;
  }

  enqueue(id: string, state: JobState): void {
    if (this.#stopped || this.#jobs.has(id)) return;
    this.#show(id, state);
    const job = `${id}.${++this.#count}`;
    const started = this.#line.then(() => this.#begin(id, job));
    this.#line = started.catch(() => {});
    const finished = started
      .then((s) => s && this.#finish(id, s))
      .catch((error: unknown) => {
        this.#log(`The job for project ${id} broke: ${(error as Error).stack}`);
        this.#states.delete(id);
      })
      .then(() => {
        this.#results.delete(id);
        this.#reserved.delete(id);
        this.#jobs.delete(id);
      });
    this.#jobs.set(id, { job, finished });
  }

  async #begin(id: string, job: string): Promise<Started | null> {
    const record = await this.#store.get(id);
    const results = await readResults(this.#store, id);
    if (!record?.source || this.#stopped || !this.#states.has(id)) return null;
    this.#results.set(id, results);
    this.#reserved.set(id, (record.meta.durationSec ?? 0) * BYTES_PER_SECOND);
    const wanted = [...this.#reserved.values()].reduce((sum, bytes) => sum + bytes, KEEP_FREE_BYTES);
    const missing = wanted - (await this.#freeBytes());
    if (missing > 0) {
      const full = diskFull(missing, "retry the song");
      return { outcome: Promise.resolve({ type: "cancelled" }), settled: async () => full };
    }

    // Reading results takes a moment, and what the worker says next must wait for it.
    let handled = Promise.resolve();
    let trouble: Error | null = null;
    const onProgress = (event: Progress) => {
      handled = handled
        .then(() => (trouble ? undefined : this.#progress(id, event)))
        .catch((error: Error) => {
          trouble = error;
          this.#worker.cancel(job);
        });
    };
    const outcome = this.#worker.run({ job, ...this.#store.workPaths(record) }, onProgress);
    return { outcome, settled: () => handled.then(() => trouble) };
  }

  async #progress(id: string, event: Progress): Promise<void> {
    const state = this.#states.get(id);
    if (!state) return;
    if (event.type === "stage") {
      const next = { ...state, stage: event.stage, fraction: event.fraction };
      if (event.stage === state.stage) this.#show(id, next);
      else await this.#keep(id, next);
      return;
    }
    const results = await readResults(this.#store, id);
    if (!results.evidence || !results.playback || !results.peaks) throw new Error(`The ${event.pass} pass left files out.`);
    const { durationSec } = (JSON.parse(results.evidence.body.toString("utf8")) as Evidence).source;
    this.#results.set(id, results);
    const next = { ...state, sketchReady: true, fullReady: state.fullReady || event.pass === "full" };
    await this.#keep(id, next, { durationSec });
  }

  async #finish(id: string, started: Started): Promise<void> {
    const outcome = await started.outcome;
    const trouble = await started.settled();
    const state = this.#states.get(id);
    if (!state || this.#stopped) return;
    let last: JobState = { ...state, stage: "done", fraction: 1, error: null };
    // Once the full pass is written, nothing that happens to the worker can take it away.
    if (!state.fullReady) {
      const why = trouble?.message ?? ("message" in outcome ? outcome.message : "detail" in outcome ? outcome.detail : outcome.type);
      this.#log(`Project ${id} was not analysed: ${why}`);
      last = { ...state, stage: "failed", fraction: null, error: userErrorOf(trouble)?.userError ?? errorFrom(outcome) };
    }
    // A result that could not be stored is remembered until the next start.
    if (await this.#keep(id, last)) this.#states.delete(id);
  }

  /** Store the state, then show it. When it cannot be stored, it is still shown. */
  async #keep(id: string, job: JobState, more: { durationSec?: number } = {}): Promise<boolean> {
    if (!this.#states.has(id)) return false;
    let stored = true;
    try {
      await this.#store.update(id, (r) => ({ ...r, meta: { ...r.meta, ...more, job, updatedAt: this.#now().toISOString() } }));
    } catch (error) {
      stored = false;
      this.#log(`Could not store the progress of project ${id}: ${(error as Error).message}`);
    }
    if (this.#states.has(id)) this.#show(id, job);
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
    const entry = this.#jobs.get(id);
    if (!entry) return;
    this.#worker.cancel(entry.job);
    await entry.finished;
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
    await Promise.all([...this.#jobs.values()].map((entry) => entry.finished));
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
      next: "Check that the worker is set up on this computer, then retry the song.",
    };
  }
  return { code: "worker", what: "The analysis stopped before it was finished.", next: NEXT_STEP.worker };
}
