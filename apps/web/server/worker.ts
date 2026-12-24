import { spawn, type ChildProcessWithoutNullStreams } from "node:child_process";
import type { JobStage, WorkerCommand, WorkerEvent } from "../../../contracts/project.ts";
import type { WorkerCommandLine } from "./config.ts";

export type Outcome =
  | { type: "done" }
  | { type: "cancelled" }
  | Extract<WorkerEvent, { type: "failed" }>
  /** The process ended, hung or never started. */
  | { type: "crashed"; started: boolean; detail: string };

/** News about a running job, in the order the worker sent it. */
export type Progress = Extract<WorkerEvent, { type: "stage" | "pass" }>;

export interface WorkerJob {
  job: string;
  audio: string;
  out: string;
}

export interface WorkerLimits {
  /** Without work for this long, the process ends and gives its memory back, about 1.7 GB. */
  idleMs: number;
  /** A worker with work that says nothing for this long is taken for stuck. */
  silenceMs: number;
  startMs: number;
  /** How long a cancelled job may take to stop by itself. */
  cancelMs: number;
}

const LIMITS: WorkerLimits = { idleMs: 4 * 60_000, silenceMs: 5 * 60_000, startMs: 60_000, cancelMs: 10_000 };

interface Pending {
  job: WorkerJob;
  onProgress: (event: Progress) => void;
  resolve: (outcome: Outcome) => void;
  /** The current process has been told about it. */
  given: boolean;
  cancelled: boolean;
}

interface Running {
  child: ChildProcessWithoutNullStreams;
  ready: boolean;
  /** The last lines it logged, for when it crashes. */
  said: string[];
  /** Set when this server ends it. Its job is only to blame when it got stuck. */
  ended: { why: string; stuck: boolean } | null;
  closed: Promise<void>;
}

const MAX_LINE = 1_000_000;
const STAGES: readonly JobStage[] = ["decode", "rhythm", "sketch", "stems", "notes", "store"];
const FAILURES = ["unsupported", "corrupt", "too-long", "too-large", "worker"];

/**
 * The one Python process that analyses songs. It starts when first needed. It
 * gets every waiting job at once: it runs them one after another, but checks
 * each file on arrival, so a bad one is refused while another song is running.
 */
export class WorkerProcess {
  #command: WorkerCommandLine;
  #log: (text: string) => void;
  #limits: WorkerLimits;
  #running: Running | null = null;
  /** In the order they were asked for, which is the order they run in. */
  #jobs = new Map<string, Pending>();
  #idle: NodeJS.Timeout | undefined;
  #watch: NodeJS.Timeout | undefined;
  #closed = false;

  constructor(command: WorkerCommandLine, log: (text: string) => void, limits: Partial<WorkerLimits> = {}) {
    this.#command = command;
    this.#log = log;
    this.#limits = { ...LIMITS, ...limits };
  }

  get pid(): number | null {
    return this.#running?.child.pid ?? null;
  }

  run(job: WorkerJob, onProgress: (event: Progress) => void): Promise<Outcome> {
    if (this.#closed) return Promise.resolve({ type: "cancelled" });
    clearTimeout(this.#idle);
    return new Promise((resolve) => {
      this.#jobs.set(job.job, { job, onProgress, resolve, given: false, cancelled: false });
      void this.#wake();
    });
  }

  async #wake(): Promise<void> {
    // Never two at once: one that was told to stop has to be gone first.
    while (this.#running?.ended) await this.#running.closed;
    if (this.#jobs.size === 0 || this.#closed) return;
    if (!this.#running) this.#running = this.#start();
    else if (this.#running.ready) this.#give(this.#running);
  }

  #give(running: Running): void {
    for (const pending of this.#jobs.values()) {
      if (pending.given) continue;
      pending.given = true;
      this.#send(running, { type: "analyze", ...pending.job });
    }
    this.#expect(this.#limits.silenceMs, "It stopped answering.");
  }

  /** End the process unless something is heard within `ms`. */
  #expect(ms: number, why: string): void {
    clearTimeout(this.#watch);
    this.#watch = setTimeout(() => this.#end(why, true), ms);
  }

  #settle(pending: Pending, outcome: Outcome): void {
    if (!this.#jobs.delete(pending.job.job)) return;
    pending.resolve(pending.cancelled ? { type: "cancelled" } : outcome);
    if (this.#jobs.size > 0) return;
    clearTimeout(this.#watch);
    clearTimeout(this.#idle);
    this.#idle = setTimeout(() => void this.#stop("It was not needed any more."), this.#limits.idleMs);
    this.#idle.unref();
  }

  cancel(job: string): void {
    const pending = this.#jobs.get(job);
    if (!pending || pending.cancelled) return;
    pending.cancelled = true;
    const [first] = this.#jobs.values();
    if (pending.given) this.#send(this.#running!, { type: "cancel", job });
    // Only the first job is running. The others have no files open, so there is nothing to wait for.
    if (!pending.given || pending !== first) return this.#settle(pending, { type: "cancelled" });
    setTimeout(() => {
      if (this.#jobs.get(job) === pending) this.#end("It did not stop when asked.", false);
    }, this.#limits.cancelMs).unref();
  }

  /** End for good. Jobs that were waiting or running count as cancelled. */
  async close(): Promise<void> {
    this.#closed = true;
    await this.#stop("The app is closing.");
    for (const pending of [...this.#jobs.values()]) this.#settle(pending, { type: "cancelled" });
    clearTimeout(this.#idle);
  }

  /** Let the process end by itself, or end it after a few seconds. */
  async #stop(why: string): Promise<void> {
    const running = this.#running;
    if (!running) return;
    running.ended ??= { why, stuck: false };
    running.child.stdin.end();
    const late = setTimeout(() => endTree(running.child), 5000);
    await running.closed;
    clearTimeout(late);
  }

  #end(why: string, stuck: boolean): void {
    if (!this.#running) return;
    this.#running.ended ??= { why, stuck };
    endTree(this.#running.child);
  }

  #start(): Running {
    const { file, args, cwd } = this.#command;
    const child = spawn(file, args, { cwd, env: { ...process.env, PYTHONUTF8: "1", PYTHONUNBUFFERED: "1" }, windowsHide: true });
    let close = () => {};
    const running: Running = { child, ready: false, said: [], ended: null, closed: new Promise((r) => (close = r)) };

    let gone = false;
    const onGone = (detail: string) => {
      if (gone) return;
      gone = true;
      this.#running = null;
      clearTimeout(this.#watch);
      this.#afterEnd(running, detail);
      close();
    };
    child.on("error", (error) => onGone(error.message));
    child.on("close", (code) => onGone(`It ended with code ${code}.`));
    // A program the worker started can keep the pipes open after the worker is gone.
    child.on("exit", (code) => setTimeout(() => onGone(`It ended with code ${code}.`), 1000).unref());
    child.stdin.on("error", () => {});

    onLines(child.stdout, (line) => {
      const event = parseEvent(line);
      if (event) this.#hear(running, event);
      else this.#log(`Ignored a line from the worker that is not an event: ${line.slice(0, 200)}`);
    });
    onLines(child.stderr, (line) => {
      running.said.push(line.slice(0, 500));
      if (running.said.length > 20) running.said.shift();
    });
    this.#expect(this.#limits.startMs, "It did not start in time.");
    return running;
  }

  /** The job that was running takes the blame for a crash. The ones behind it go to a new process. */
  #afterEnd(running: Running, detail: string): void {
    for (const pending of [...this.#jobs.values()]) if (pending.cancelled) this.#settle(pending, { type: "cancelled" });
    if (!running.ended || running.ended.stuck) {
      const reason = [running.ended?.why ?? detail, ...running.said].join("\n");
      this.#log(`The worker stopped. ${reason}`);
      const blamed = running.ready ? [...this.#jobs.values()].slice(0, 1) : [...this.#jobs.values()];
      for (const pending of blamed) this.#settle(pending, { type: "crashed", started: running.ready, detail: reason });
    }
    for (const pending of this.#jobs.values()) pending.given = false;
    void this.#wake();
  }

  #send(running: Running, command: WorkerCommand): void {
    running.child.stdin.write(`${JSON.stringify(command)}\n`);
  }

  #hear(running: Running, event: WorkerEvent): void {
    if (running !== this.#running) return;
    if (event.type === "ready") {
      if (running.ready) return;
      running.ready = true;
      clearTimeout(this.#watch);
      if (this.#jobs.size > 0) this.#give(running);
      return;
    }
    const pending = this.#jobs.get(event.job);
    if (!pending?.given) return;
    this.#expect(this.#limits.silenceMs, "It stopped answering.");
    if (event.type === "stage" || event.type === "pass") {
      if (!pending.cancelled) pending.onProgress(event);
    } else if (event.type === "cancelled" && !pending.cancelled) {
      this.#settle(pending, { type: "crashed", started: true, detail: "It cancelled a job nobody asked it to cancel." });
    } else {
      this.#settle(pending, event);
    }
  }
}

/** The Python of a virtual environment is a small launcher, so its child has to end too. */
function endTree(child: ChildProcessWithoutNullStreams): void {
  if (child.pid === undefined || child.exitCode !== null) return;
  if (process.platform !== "win32") return void child.kill("SIGKILL");
  spawn("taskkill", ["/pid", String(child.pid), "/t", "/f"], { windowsHide: true, stdio: "ignore" })
    .on("error", () => child.kill())
    .on("exit", (code) => code && child.kill());
}

/** Calls back for each whole line. A line that never ends is dropped instead of filling the memory. */
function onLines(stream: NodeJS.ReadableStream, take: (line: string) => void): void {
  let rest = "";
  let dropping = false;
  stream.setEncoding("utf8");
  stream.on("data", (text: string) => {
    const lines = (rest + text).split("\n");
    rest = lines.pop()!;
    for (const line of lines) {
      if (dropping) dropping = false;
      else if (line.trim()) take(line.trim());
    }
    if (rest.length > MAX_LINE) {
      rest = "";
      dropping = true;
    }
  });
}

export function parseEvent(line: string): WorkerEvent | null {
  let e: Record<string, unknown>;
  try {
    e = JSON.parse(line) as Record<string, unknown>;
  } catch {
    return null;
  }
  if (typeof e !== "object" || e === null) return null;
  if (e.type === "ready") return { type: "ready" };
  if (typeof e.job !== "string") return null;
  switch (e.type) {
    case "stage": {
      if (!STAGES.includes(e.stage as JobStage)) return null;
      const fraction = typeof e.fraction === "number" && Number.isFinite(e.fraction) ? Math.min(1, Math.max(0, e.fraction)) : null;
      return { type: "stage", job: e.job, stage: e.stage as "decode", fraction };
    }
    case "pass":
      return e.pass === "sketch" || e.pass === "full" ? { type: "pass", job: e.job, pass: e.pass } : null;
    case "done":
    case "cancelled":
      return { type: e.type, job: e.job };
    case "failed":
      return FAILURES.includes(e.code as string)
        ? { type: "failed", job: e.job, code: e.code as "worker", message: typeof e.message === "string" ? e.message : "" }
        : null;
    default:
      return null;
  }
}
