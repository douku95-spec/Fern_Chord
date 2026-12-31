import { useSyncExternalStore } from "react";
import type { ProjectMeta, UserError } from "../../../../contracts/project.ts";
import { uploadSong } from "../../lib/api.ts";
import { getSettings } from "../../lib/settings.ts";
import { checkFile, isFolder, unreadable } from "./file-check.ts";
import { lookInside } from "./file-look.ts";
import { changeSong, errorOf, hurry, learnSong, refreshSongs } from "./songs.ts";

export interface Upload {
  key: number;
  file: File;
  /** "checking" is the moment between the last byte and the answer. */
  state: "waiting" | "sending" | "checking" | "refused";
  fraction: number;
  error: UserError | null;
}

/** "back": the file gave its sound back to a song that had lost it. */
export type UploadEvent = { kind: "added" | "back"; song: ProjectMeta } | { kind: "refused"; name: string; error: UserError };

let uploads: readonly Upload[] = [];
let count = 0;
let running: { key: number; cancel: () => void } | null = null;
const NONE: readonly Upload[] = [];
/** What the first look at each waiting file will say. */
const looks = new Map<number, Promise<UserError | null>>();
const listeners = new Set<() => void>();
const eventListeners = new Set<(e: UploadEvent) => void>();

function set(next: readonly Upload[]) {
  uploads = next;
  listeners.forEach((l) => l());
}
const change = (key: number, by: Partial<Upload>) => set(uploads.map((u) => (u.key === key ? { ...u, ...by } : u)));
const tell = (e: UploadEvent) => eventListeners.forEach((l) => l(e));

export const isMoving = (u: Upload) => u.state !== "refused";

/** Takes chosen or dropped files. What is plainly wrong is refused at once; the rest go one after the other. */
export function addFiles(files: Iterable<File>, folders?: ReadonlySet<File>): void {
  const added = [...files].map((file): Upload => {
    const error = folders?.has(file) ? isFolder() : checkFile(file);
    return { key: ++count, file, state: error ? "refused" : "waiting", fraction: 0, error };
  });
  if (added.length === 0) return;
  set([...uploads, ...added]);
  for (const u of added) {
    if (u.error) tell({ kind: "refused", name: u.file.name, error: u.error });
    else look(u.key, u.file);
  }
  void sendNext();
}

/** A folder, or a file that was moved since it was chosen, cannot be read; sending it would look like a server that does not answer. */
function look(key: number, file: File) {
  const found = lookInside(file).catch(unreadable);
  looks.set(key, found);
  void found.then((error) => error && uploads.some((u) => u.key === key) && refuse(key, file, error));
}

async function sendNext(): Promise<void> {
  const next = uploads.find((u) => u.state === "waiting");
  if (running || !next) return;
  const { key, file } = next;
  running = { key, cancel: () => {} };
  addEventListener("beforeunload", askBeforeLeaving);
  try {
    if ((await looks.get(key)) || !uploads.some((u) => u.key === key)) return;
    change(key, { state: "sending" });
    const { uploaded, cancel } = uploadSong(file, (fraction) => change(key, { fraction, state: fraction < 1 ? "sending" : "checking" }));
    running.cancel = cancel;
    const { song, isBack } = await uploaded;
    learnSong(song);
    set(uploads.filter((u) => u.key !== key));
    tell({ kind: isBack ? "back" : "added", song });
    if (isBack) return;
    hurry();
    const { detail } = getSettings();
    // The song is there either way; with this it opens at the detail level the person prefers.
    if (detail !== song.view.detail) await changeSong(song.id, { view: { ...song.view, detail } }).catch(() => {});
  } catch (cause) {
    // Stopped at the very end, the song may have been added after all, and then it should show.
    if (cause instanceof DOMException && cause.name === "AbortError") void refreshSongs();
    else refuse(key, file, errorOf(cause));
  } finally {
    running = null;
    looks.delete(key);
    if (!uploads.some(isMoving)) removeEventListener("beforeunload", askBeforeLeaving);
    void sendNext();
  }
}

function refuse(key: number, file: File, error: UserError) {
  change(key, { state: "refused", error });
  tell({ kind: "refused", name: file.name, error });
}

const askBeforeLeaving = (e: BeforeUnloadEvent) => e.preventDefault();

/** Stops an upload, or clears away one that was refused. */
export function dropUpload(key: number): void {
  set(uploads.filter((u) => u.key !== key));
  if (running?.key === key) running.cancel();
}

export function sendAgain(key: number): void {
  const again = uploads.find((u) => u.key === key);
  if (!again) return;
  change(key, { state: "waiting", fraction: 0, error: null });
  look(key, again.file);
  void sendNext();
}

export function onUpload(listener: (e: UploadEvent) => void): () => void {
  eventListeners.add(listener);
  return () => eventListeners.delete(listener);
}

export const useUploads = (): readonly Upload[] =>
  useSyncExternalStore(
    (listener) => {
      listeners.add(listener);
      return () => listeners.delete(listener);
    },
    () => uploads,
    () => NONE,
  );
