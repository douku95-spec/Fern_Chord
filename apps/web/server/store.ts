import type { StemName } from "../../../contracts/evidence.ts";
import type { ChartEdits, PlaybackManifest, ProjectMeta } from "../../../contracts/project.ts";

export const TRACKS: readonly ("mix" | StemName)[] = ["mix", "vocals", "drums", "bass", "guitar", "piano", "other"];

export interface AudioSource {
  file: "source.mp3" | "source.wav";
  bytes: number;
}

/** What is kept about a project. Only `meta` leaves the server, with the date its audio goes added. */
export interface ProjectRecord {
  meta: Omit<ProjectMeta, "audioUntil">;
  /** Null for the demo, and after the audio was removed. */
  source: AudioSource | null;
  /** Of the uploaded file. Null for the demo. */
  sha256: string | null;
  /** The 30 days count from here: the upload, or the moment the song was last un-saved. */
  unsavedSince: string;
  /** How often the server stopped while this song was being analysed. */
  interruptions: number;
  /** The song is being analysed again, and its full chart is still the one from before. */
  renewing?: boolean;
  /** Hidden at once; the files go as soon as the worker lets go of them. */
  deleted: boolean;
}

export type ResultName = "evidence" | "playback" | "peaks";

export interface StoredFile {
  body: Buffer<ArrayBuffer>;
  etag: string;
}

export interface StoredChunk extends StoredFile {
  /** The etag of playback.json at the moment the chunk was read. */
  playback: string | null;
}

/** A new project under construction. Nobody sees it until it is committed. */
export interface Draft {
  id: string;
  folder: string;
  resultFolder: string;
}

/** Everything the server keeps. Only FileStore knows where and how. */
export interface ProjectStore {
  /** Clear what an earlier run left unfinished. */
  open(): Promise<void>;

  /** Newest first. Damaged projects are left out and logged. */
  list(): Promise<ProjectRecord[]>;
  get(id: string): Promise<ProjectRecord | null>;
  /**
   * Change a record in one step; changes to one project never overlap. Null when it is gone.
   * A change that sets `source` to null removes the uploaded file as well.
   */
  update(id: string, change: (record: ProjectRecord) => ProjectRecord): Promise<ProjectRecord | null>;

  draft(id: string): Promise<Draft>;
  commit(draft: Draft, record: ProjectRecord): Promise<void>;
  discard(draft: Draft): Promise<void>;
  /** Copy a finished analysis into a draft: from another project, or from a folder such as the demo's. */
  copyResults(from: { id: string } | { folder: string }, draft: Draft): Promise<void>;

  /** Remove the project and everything in it. */
  remove(id: string): Promise<void>;
  /** Remove audio, stems and playback, and keep the chart. Does nothing unless `when` holds at that moment. */
  removeAudio(id: string, when: (record: ProjectRecord) => boolean): Promise<boolean>;
  /**
   * Move the audio of a draft into a project, and the draft's results as well when `withResults` is set.
   * `change` gives the new record, or null to leave everything as it is.
   */
  giveAudio(id: string, draft: Draft, withResults: boolean, change: (record: ProjectRecord) => ProjectRecord | null): Promise<ProjectRecord | null>;

  readEdits(id: string): Promise<ChartEdits>;
  /** Returns the new revision, or null when `edits` was based on an older one. */
  saveEdits(id: string, edits: ChartEdits): Promise<number | null>;

  readResult(id: string, name: ResultName): Promise<StoredFile | null>;
  readChunk(id: string, track: PlaybackManifest["tracks"][number], index: number): Promise<StoredChunk | null>;
  /** Where the worker reads and writes: an empty folder of its own, so nobody ever reads a half-written pass. */
  workPaths(record: ProjectRecord): Promise<{ audio: string; out: string }>;
  /**
   * Put a finished pass in the place of the results, in one step. When that fails, the old ones are still there.
   * Null when the worker has written so much of the full pass already that the sketch is not whole any more.
   */
  publish(id: string, pass: "sketch" | "full"): Promise<{ durationSec: number } | null>;
  clearWork(id: string): Promise<void>;

  freeBytes(): Promise<number>;

  hasFlag(name: "demo-placed"): Promise<boolean>;
  setFlag(name: "demo-placed"): Promise<void>;
}

export const emptyEdits = (): ChartEdits => ({
  schemaVersion: 1,
  revision: 0,
  includeVocals: false,
  overrides: [],
  meters: [],
  beats: null,
  keys: null,
  sections: [],
});
