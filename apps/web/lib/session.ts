import { createHistory, emptyEdits, record, redo, saved, undo, type History } from "@fern/chart";
import type { Evidence } from "../../../contracts/evidence.ts";
import type { ChartEdits, JobState, Peaks, ProjectMeta, UserError, ViewSettings } from "../../../contracts/project.ts";
import * as api from "./api.ts";
import { ApiFailure, type Playback } from "./api.ts";

export type Api = Pick<typeof api, "getProject" | "getEvidence" | "getEdits" | "getPeaks" | "getPlayback" | "putEdits" | "patchProject" | "retryProject" | "watchJob">;

/** `conflict`: another window saved first. Nothing is sent until the person has decided. */
export type Saving = "saved" | "waiting" | "saving" | "failing" | "conflict";

export interface SessionState {
  project: ProjectMeta | null;
  job: JobState | null;
  /** The chart can be opened from here on. The same object until a new pass has been read, because the chart's cache hangs on it. */
  evidence: Evidence | null;
  playback: Playback | null;
  peaks: Peaks | null;
  /** Rises when a finished song has been analysed again and has other sound. */
  analysis: number;
  history: History;
  saving: Saving;
  /** Fills the page: the song cannot be opened. */
  problem: UserError | null;
  /** Shown beside the open chart: the instruments could not be loaded, or the last save failed. */
  trouble: UserError | null;
}

export interface Timing {
  saveAfter: number;
  viewAfter: number;
  retryAfter: readonly number[];
}

const TIMING: Timing = { saveAfter: 1000, viewAfter: 400, retryAfter: [2000, 5000, 15_000] };
/** Browsers refuse a keepalive request with a larger body. */
const KEEPALIVE_BYTES = 60_000;

const errorOf = (cause: unknown): UserError =>
  cause instanceof ApiFailure ? cause.error : { code: "worker", what: "The song could not be opened.", next: "Reload the page to try again." };

const active = (job: JobState) => job.stage !== "done" && job.stage !== "failed";

/**
 * One open song: loads it, follows its analysis, and keeps what a person
 * changes safe. Nothing here knows about the screen.
 */
export class SongSession {
  readonly id: string;
  #api: Api;
  #timing: Timing;
  #state: SessionState = {
    project: null, job: null, evidence: null, playback: null, peaks: null, analysis: 0,
    history: createHistory(emptyEdits()), saving: "saved", problem: null, trouble: null,
  };
  #listeners = new Set<() => void>();

  /** Rises with each start and stop, so late answers of an earlier visit are dropped. */
  #visit = 0;
  #stopWatching: () => void = () => {};
  #loaded: "nothing" | "sketch" | "full" = "nothing";
  #loading = false;
  #edited = false;
  /** Rises with each edit, to see whether one came in while a save was on its way. */
  #changes = 0;
  #sent = 0;
  #inFlight: Promise<void> | null = null;
  #failures = 0;
  #saveTimer: ReturnType<typeof setTimeout> | undefined;
  #viewTimer: ReturnType<typeof setTimeout> | undefined;
  #viewUnsent = false;

  constructor(id: string, api_: Api = api, timing: Partial<Timing> = {}) {
    this.id = id;
    this.#api = api_;
    this.#timing = { ...TIMING, ...timing };
  }

  state = (): SessionState => this.#state;

  subscribe = (listener: () => void): (() => void) => {
    this.#listeners.add(listener);
    return () => this.#listeners.delete(listener);
  };

  #set(change: Partial<SessionState>) {
    this.#state = { ...this.#state, ...change };
    this.#listeners.forEach((l) => l());
  }

  /** Opens the song. Returns the way to leave it; it can be started again after that. */
  start(): () => void {
    const visit = ++this.#visit;
    void this.#open(visit);
    return () => {
      this.leave();
      this.#visit++;
      this.#stopWatching();
      this.#stopWatching = () => {};
      this.#loading = false;
    };
  }

  /** After `problem`, `trouble` or a failed analysis. */
  async retry(): Promise<void> {
    const visit = this.#visit;
    const { problem, job } = this.#state;
    if (problem || !job) return this.#open(visit);
    this.#set({ trouble: null });
    if (this.#state.saving === "failing") return void this.save();
    if (job.stage !== "failed") return this.#read(visit);
    try {
      const project = await this.#api.retryProject(this.id);
      if (visit !== this.#visit) return;
      this.#take(project);
      this.#watch(visit);
    } catch (cause) {
      if (visit === this.#visit) this.#set({ trouble: errorOf(cause) });
    }
  }

  async #open(visit: number) {
    this.#set({ problem: null, trouble: null });
    try {
      const project = await this.#api.getProject(this.id);
      if (visit !== this.#visit) return;
      this.#take(project);
      if (active(project.job)) this.#watch(visit);
      else void this.#load(visit);
    } catch (cause) {
      if (visit === this.#visit) this.#set({ problem: errorOf(cause) });
    }
  }

  /** The view in this window is newer than the server's while a change to it waits to be sent. */
  #take(project: ProjectMeta) {
    const view = this.#viewUnsent && this.#state.project ? this.#state.project.view : project.view;
    this.#set({ project: { ...project, view }, job: project.job });
  }

  #watch(visit: number) {
    this.#stopWatching();
    this.#stopWatching = this.#api.watchJob(this.id, (job) => {
      if (visit !== this.#visit) return;
      const ended = active(this.#state.job!) && !active(job);
      this.#set({ job });
      // A chart that was whole before the end can be the one of an earlier analysis.
      if (this.#loaded !== "full" || ended) void this.#read(visit);
    });
  }

  #read(visit: number): Promise<void> {
    return this.#loaded === "full" ? this.#reload(visit) : this.#load(visit);
  }

  /** Someone started the analysis from elsewhere: again, after a stop, or to bring the sound back. The chart stays until there is a better one. */
  async follow(): Promise<void> {
    const visit = this.#visit;
    const { job } = this.#state;
    if (!job || active(job)) return;
    try {
      const project = await this.#api.getProject(this.id);
      if (visit !== this.#visit) return;
      this.#take(project);
      if (active(project.job)) this.#watch(visit);
      else await this.#read(visit);
    } catch (cause) {
      if (visit === this.#visit) this.#set({ trouble: errorOf(cause) });
    }
  }

  /** What is there after an analysis has ended. The edits stay. When the results are the ones already open, as after a stop, nothing changes. */
  async #reload(visit: number) {
    const { id } = this;
    try {
      const project = await this.#api.getProject(id);
      if (visit !== this.#visit) return;
      const playback = project.audioAvailable ? await this.#api.getPlayback(id) : null;
      const same = playback?.version === this.#state.playback?.version;
      const [evidence, peaks] = same ? [this.#state.evidence, this.#state.peaks] : await Promise.all([this.#api.getEvidence(id), playback && this.#api.getPeaks(id)]);
      if (visit !== this.#visit) return;
      this.#take(project);
      if (!same) this.#set({ evidence, playback, peaks, trouble: null, analysis: this.#state.analysis + 1 });
    } catch (cause) {
      if (visit === this.#visit) this.#set({ trouble: errorOf(cause) });
    }
  }

  /** Reads the results as far as the analysis has come. The second pass takes the place of the first; edits stay. */
  async #load(visit: number) {
    const { job } = this.#state;
    if (this.#loading || !job?.sketchReady) return;
    const pass = job.fullReady ? "full" : "sketch";
    if (this.#loaded === "full" || this.#loaded === pass) return;
    this.#loading = true;
    try {
      const { id } = this;
      const audio = this.#state.project!.audioAvailable;
      // First, because its version tells `#reload` what is open. New results can land between these requests, and
      // then the version must be the older one, so that everything is read again.
      const playback = audio ? await this.#api.getPlayback(id) : null;
      const [evidence, peaks, edits] = await Promise.all([
        this.#api.getEvidence(id),
        audio ? this.#api.getPeaks(id) : null,
        this.#edited || this.#loaded !== "nothing" ? null : this.#api.getEdits(id),
      ]);
      if (visit !== this.#visit) return;
      this.#loaded = pass;
      this.#set({ evidence, playback, peaks, trouble: null, ...(edits && { history: createHistory(edits) }) });
    } catch (cause) {
      if (visit !== this.#visit) return;
      this.#set(this.#loaded === "nothing" ? { problem: errorOf(cause) } : { trouble: errorOf(cause) });
      return;
    } finally {
      if (visit === this.#visit) this.#loading = false;
    }
    // The analysis can have come further while this was being read: to the second pass, or to its end.
    if (this.#loaded !== "full" || (active(job) && !active(this.#state.job!))) void this.#read(visit);
  }

  // --- Changes ---------------------------------------------------------------

  /** Takes the result of an edit function. The same edits again are no change. */
  edit(edits: ChartEdits): void {
    this.#step(record(this.#state.history, edits));
  }

  undo(): void {
    this.#step(undo(this.#state.history));
  }

  redo(): void {
    this.#step(redo(this.#state.history));
  }

  #step(history: History) {
    if (history === this.#state.history) return;
    this.#edited = true;
    this.#changes++;
    const conflict = this.#state.saving === "conflict";
    this.#set({ history, saving: conflict ? "conflict" : "waiting" });
    if (!conflict) this.#saveSoon(this.#timing.saveAfter);
  }

  #saveSoon(after: number) {
    clearTimeout(this.#saveTimer);
    this.#saveTimer = setTimeout(() => void this.save(), after);
  }

  get #unsaved(): boolean {
    return this.#changes > this.#sent;
  }

  /** Sends what is not saved yet, and resolves when nothing is left or it cannot be done. */
  async save(options: { leaving?: boolean } = {}): Promise<void> {
    clearTimeout(this.#saveTimer);
    // Several callers can wait here; each looks again, because the first of them sends.
    while (this.#inFlight) await this.#inFlight;
    if (!this.#unsaved || this.#state.saving === "conflict") return;
    this.#inFlight = this.#send(options.leaving ?? false);
    await this.#inFlight;
    this.#inFlight = null;
    if (this.#unsaved && this.#state.saving === "waiting") return this.save(options);
  }

  async #send(leaving: boolean) {
    const edits = this.#state.history.present;
    const upTo = this.#changes;
    const keepalive = leaving && JSON.stringify(edits).length < KEEPALIVE_BYTES;
    this.#set({ saving: "saving" });
    try {
      const revision = await this.#api.putEdits(this.id, edits, { keepalive });
      this.#sent = upTo;
      this.#failures = 0;
      this.#set({ history: saved(this.#state.history, revision), saving: this.#unsaved ? "waiting" : "saved", trouble: null });
    } catch (cause) {
      if (cause instanceof ApiFailure && cause.status === 409) return this.#set({ saving: "conflict", trouble: null });
      const { retryAfter } = this.#timing;
      const pause = retryAfter[Math.min(this.#failures++, retryAfter.length - 1)]!;
      this.#set({ saving: "failing", trouble: errorOf(cause) });
      this.#saveSoon(pause);
    }
  }

  /**
   * After a conflict: takes the version of the other window, and drops what was
   * not saved here. Undo starts anew, because a step back past this point would
   * save this window's old version over the other one.
   */
  async useTheirs(): Promise<boolean> {
    try {
      const theirs = await this.#api.getEdits(this.id);
      this.#sent = this.#changes;
      this.#set({ history: createHistory(theirs), saving: "saved", trouble: null });
      return true;
    } catch (cause) {
      this.#set({ trouble: errorOf(cause) });
      return false;
    }
  }

  /** After a conflict: saves this window's version in place of the other one. */
  async keepMine(): Promise<boolean> {
    try {
      const { revision } = await this.#api.getEdits(this.id);
      this.#set({ history: saved(this.#state.history, revision), saving: "waiting", trouble: null });
    } catch (cause) {
      this.#set({ trouble: errorOf(cause) });
      return false;
    }
    await this.save();
    return !this.#unsaved;
  }

  setView(change: Partial<ViewSettings>): void {
    const { project } = this.#state;
    if (!project) return;
    this.#set({ project: { ...project, view: { ...project.view, ...change } } });
    this.#viewUnsent = true;
    clearTimeout(this.#viewTimer);
    this.#viewTimer = setTimeout(() => void this.#sendView(), this.#timing.viewAfter);
  }

  async #sendView() {
    clearTimeout(this.#viewTimer);
    const { project } = this.#state;
    if (!this.#viewUnsent || !project) return;
    this.#viewUnsent = false;
    // How a chart is looked at is not worth a message when it cannot be saved. The next change tries again.
    await this.#api.patchProject(this.id, { view: project.view }).catch(() => (this.#viewUnsent = true));
  }

  /** Before another page reads this song from the server. False when something could not be saved. */
  async settle(): Promise<boolean> {
    await Promise.all([this.save(), this.#sendView()]);
    return !this.#unsaved;
  }

  /** The page is being hidden or closed: everything goes out now. */
  leave(): void {
    void this.save({ leaving: true });
    void this.#sendView();
  }

  /** True when closing the window would lose something. */
  atRisk(): boolean {
    return this.#unsaved && (this.#state.saving === "failing" || this.#state.saving === "conflict");
  }
}
