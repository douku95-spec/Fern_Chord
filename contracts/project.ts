/**
 * Fern Chord shared contract for Phase 1 (Listen), version 1.
 *
 * Who writes what: the worker writes evidence, playback chunks and peaks. The
 * web server stores projects and edits, and relays progress. The chart package
 * turns Evidence plus ChartEdits into what the screen shows. Labels the engine
 * derives are never stored as edits, and edits are never mixed into evidence,
 * so either side can be renewed without losing the other.
 */

import type { Chord, DetailLevel, KeyRegion, LaneName, PitchedStem, StemName } from "./evidence.ts";

// --- Project -----------------------------------------------------------------

export interface ProjectMeta {
  schemaVersion: 1;
  /** URL-safe, made by the server, never from the file name. */
  id: string;
  title: string;
  kind: "audio" | "demo";
  createdAt: string;
  updatedAt: string;
  durationSec: number | null;
  /** True once the user keeps the song. Unsaved audio and stems go after 30 days. */
  saved: boolean;
  /** False after the audio was removed; the chart still opens. */
  audioAvailable: boolean;
  /** When the audio and stems of an unsaved song are due to be removed. Null when they are kept or already gone. Worked out by the server, never stored. */
  audioUntil: string | null;
  /** Something about the file the person should know although it could be analysed, such as a recording that is cut short. */
  warning?: { what: string; next: string } | null;
  job: JobState;
  view: ViewSettings;
}

/** Order of the stages as the user sees them. */
export type JobStage = "queued" | "decode" | "rhythm" | "sketch" | "stems" | "notes" | "store" | "done" | "failed";

export interface JobState {
  stage: JobStage;
  /** 0 to 1 within the stage, or null when unknown. */
  fraction: number | null;
  /** Evidence with sketches can be read. */
  sketchReady: boolean;
  /** Evidence with stems and notes, playback chunks and peaks can be read. */
  fullReady: boolean;
  error: UserError | null;
}

/** Every message a person sees says what happened and what to do next. */
export interface UserError {
  code: "unsupported" | "corrupt" | "too-long" | "too-large" | "worker" | "disk" | "not-found" | "conflict" | "bad-request" | "stopped";
  what: string;
  next: string;
}

export interface ViewSettings {
  detail: DetailLevel;
  /** Semitones, -12 to 12. Changes names only, not the sound. */
  transpose: number;
  /** Fret, 0 to 11. The guitar shapes are the sounding chords lowered by this. */
  capo: number;
}

// --- Edits (L3, L9, L10, L11, L19) -------------------------------------------

/**
 * The one way a chord is edited. Between start and end this lane shows this
 * chord, whatever the engine derives. Retype and choosing an alternate make one;
 * a split makes two; a merge makes one over both; dragging a boundary makes two
 * with the new times. Overrides in one lane never overlap. Undo and redo are
 * earlier and later ChartEdits values.
 */
export interface ChordOverride {
  id: string;
  lane: LaneName;
  /** Seconds, on a beat. Always at the original pitch, before transposing. */
  start: number;
  end: number;
  /** Null means N.C. */
  chord: Chord | null;
  origin: "typed" | "alternate" | "split" | "merge" | "drag";
}

export interface MeterRegion {
  /** Time of a downbeat. The region lasts until the next one or the end. */
  start: number;
  beatsPerBar: number;
  beatUnit: 2 | 4 | 8 | 16;
}

export interface Section {
  id: string;
  start: number;
  end: number;
  label: string;
}

export interface ChartEdits {
  schemaVersion: 1;
  /** Rises by one with each save. A save names the revision it replaces. */
  revision: number;
  /** L6. Off by default. */
  includeVocals: boolean;
  overrides: ChordOverride[];
  /** Empty means the detected meter. */
  meters: MeterRegion[];
  /** Beat times that replace the detected ones, after tapping the tempo. */
  beats: number[] | null;
  /** Null means the estimated keys. */
  keys: KeyRegion[] | null;
  sections: Section[];
  /** L8. Corrects which instruments were found: false hides a lane that is wrong, true shows one that was judged absent. */
  lanes?: Partial<Record<PitchedStem, boolean>>;
}

// --- Playback files (written by the worker) ----------------------------------

/**
 * `playback.json`. Audio is cut into chunks that are each a complete 16-bit
 * stereo FLAC file, so the browser decodes a few seconds at a time instead of
 * whole songs (the PRD's memory risk). Chunks are sample-exact: joined, they
 * equal the decoded song. File: `playback/<track>/<index, 4 digits>.flac`.
 */
export interface PlaybackManifest {
  schemaVersion: 1;
  sampleRate: 44100;
  totalFrames: number;
  /** Every chunk but the last has this many frames. */
  chunkFrames: number;
  chunkCount: number;
  /** "mix" is there from the sketch pass on; stems join after the full pass. */
  tracks: ("mix" | StemName)[];
}

/** `peaks.json`. Loudest absolute sample per step, scaled to 0-255. */
export interface Peaks {
  schemaVersion: 1;
  perSecond: number;
  tracks: Partial<Record<"mix" | StemName, number[]>>;
}

// --- Worker process ----------------------------------------------------------

/**
 * `python -m fern_worker serve` reads one WorkerCommand per line on stdin and
 * writes one WorkerEvent per line on stdout, UTF-8 JSON. Logs go to stderr.
 * One job runs at a time; more commands wait their turn. End of stdin stops it.
 */
export type WorkerCommand =
  | { type: "analyze"; job: string; audio: string; out: string }
  | { type: "cancel"; job: string };

export type WorkerEvent =
  | { type: "ready" }
  | { type: "stage"; job: string; stage: Exclude<JobStage, "queued" | "done" | "failed">; fraction: number | null }
  /** evidence.json, playback.json and peaks.json in `out` are complete for this pass. */
  | { type: "pass"; job: string; pass: "sketch" | "full" }
  | { type: "done"; job: string }
  | { type: "cancelled"; job: string }
  | { type: "failed"; job: string; code: "unsupported" | "corrupt" | "too-long" | "too-large" | "worker"; message: string };

// --- HTTP API (same origin, JSON unless noted) -------------------------------
//
// Errors use the matching HTTP status and the body { error: UserError }.
//
// GET    /api/projects                        { projects: ProjectMeta[] }, newest first
// POST   /api/projects                        body = the file's bytes; header X-File-Name = encodeURIComponent(name)
//                                             201 { project }, or 200 { project } when the file brought the
//                                             audio back to a song that had lost it; its chart and edits stay
// GET    /api/projects/:id                    { project }
// PATCH  /api/projects/:id                    { title?, saved?, view? } -> { project }
// DELETE /api/projects/:id                    204; also cancels a running job
// POST   /api/projects/:id/retry              202 { project }; after a failed job
// POST   /api/projects/:id/analyse            202 { project }; analyses a finished or failed song again. The old chart
//                                             stays until the new one is whole, and the edits stay. 409 while it is
//                                             being analysed, without audio, and for the demo
// DELETE /api/projects/:id/analyse            200 { project }; stops the analysis of a song that has something to keep
//                                             (sketchReady), and keeps its chart, edits and what audio it had. A song
//                                             with a full chart goes back to "done". One with only a sketch rests as
//                                             "failed" with the code "stopped", and can be analysed again. 409 when
//                                             there is nothing to stop, or no sketch yet: then deleting is the way
// GET    /api/projects/:id/events             text/event-stream; each `data:` is a JobState, the first one at once
// GET    /api/projects/:id/evidence           Evidence, as far as it has come
// GET    /api/projects/:id/edits              ChartEdits (revision 0 and empty when never saved)
// PUT    /api/projects/:id/edits              ChartEdits whose revision is the one being replaced
//                                             -> { revision }; 409 with code "conflict" when it is stale
// GET    /api/projects/:id/peaks              Peaks
// GET    /api/projects/:id/playback           PlaybackManifest
// GET    /api/projects/:id/playback/:track/:index    audio/flac, cacheable for good when asked for with ?v=<ETag of /playback>, checked each time without it
