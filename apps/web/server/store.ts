import type { ChartEdits, PlaybackManifest, ProjectMeta } from "../../../contracts/project.ts";

/** What is kept about a project. Only `meta` leaves the server. */
export interface ProjectRecord {
  meta: ProjectMeta;
  /** Null for the demo, and after the audio was removed. */
  source: { file: "source.mp3" | "source.wav"; bytes: number } | null;
  /** Of the uploaded file. Null for the demo. */
  sha256: string | null;
  /** The 30 days count from here: the upload, or the moment the song was last un-saved. */
  unsavedSince: string;
  /** How often the server stopped while this song was being analysed. */
  interruptions: number;
  /** Hidden at once; the files go as soon as the worker lets go of them. */
  deleted: boolean;
}

export type ResultName = "evidence" | "playback" | "peaks";

export interface StoredFile {
  body: Buffer<ArrayBuffer>;
  etag: string;
}

export type Results = Record<ResultName, StoredFile | null>;

/** The three files a running job replaces, read together. */
export async function readResults(store: ProjectStore, id: string): Promise<Results> {
  const [evidence, playback, peaks] = await Promise.all([
    store.readResult(id, "evidence"),
    store.readResult(id, "playback"),
    store.readResult(id, "peaks"),
  ]);
  return { evidence, playback, peaks };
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
  /** Change a record in one step; changes to one project never overlap. Null when it is gone. */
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

  readEdits(id: string): Promise<ChartEdits>;
  /** Returns the new revision, or null when `edits` was based on an older one. */
  saveEdits(id: string, edits: ChartEdits): Promise<number | null>;

  readResult(id: string, name: ResultName): Promise<StoredFile | null>;
  readChunk(id: string, track: PlaybackManifest["tracks"][number], index: number): Promise<Buffer<ArrayBuffer> | null>;
  /** Where the worker reads and writes. */
  workPaths(record: ProjectRecord): { audio: string; out: string };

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
