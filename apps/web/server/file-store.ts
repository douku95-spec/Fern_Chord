import type { Stats } from "node:fs";
import { access, copyFile, mkdir, open, readdir, readFile, rename, stat, statfs, writeFile } from "node:fs/promises";
import type { Evidence } from "../../../contracts/evidence.ts";
import type { ChartEdits, Peaks, PlaybackManifest } from "../../../contracts/project.ts";
import { joinPath, linkOrCopy, Locks, removeTree, whenFree, writeAtomic } from "./files.ts";
import {
  emptyEdits,
  TRACKS,
  type Draft,
  type ProjectRecord,
  type ProjectStore,
  type ResultName,
  type StoredChunk,
  type StoredFile,
} from "./store.ts";
import { checkRecord, checkStoredEdits } from "./validate.ts";

/** Lower-case only, because Windows treats "Ab" and "ab" as one folder. */
const ID = /^(?:[0-9a-f]{20}|demo)$/;
export const isProjectId = (id: string) => ID.test(id);

/**
 * <data>/projects/<id>/project.json, edits.json, source.mp3 or source.wav, result/ (what people see)
 *                      work/ (written by the worker), result.new/ and result.old/ while a pass is published
 * <data>/incoming/<id>/   projects under construction
 */
export class FileStore implements ProjectStore {
  #dir: string;
  #log: (text: string) => void;
  #locks = new Locks();
  #reported = new Set<string>();

  constructor(dataDir: string, log: (text: string) => void) {
    this.#dir = dataDir;
    this.#log = log;
  }

  #folder(id: string): string {
    if (!isProjectId(id)) throw new Error("Not a project id");
    return joinPath(this.#dir, "projects", id);
  }

  async open(): Promise<void> {
    await removeTree(joinPath(this.#dir, "incoming"));
    await mkdir(joinPath(this.#dir, "projects"), { recursive: true });
    for (const id of await this.#ids()) {
      // One project that cannot be tidied is no reason to keep the others closed.
      await this.#tidy(id).catch((error: Error) => this.#log(`Could not tidy project ${id}: ${error.message}`));
    }
  }

  async #tidy(id: string): Promise<void> {
    const folder = this.#folder(id);
    const record = await this.#read(id);
    if (record?.deleted) return this.remove(id);
    const names = await readdir(folder);
    if (names.includes("result.old") && !names.includes("result")) {
      await whenFree(() => rename(joinPath(folder, "result.old"), joinPath(folder, "result")));
    }
    const isLeftOver = (name: string) =>
      name.endsWith(".part") || ["work", "result.new", "result.old"].includes(name) || (record?.source === null && name.startsWith("source."));
    for (const name of names.filter(isLeftOver)) await removeTree(joinPath(folder, name));
  }

  async #ids(): Promise<string[]> {
    const entries = await readdir(joinPath(this.#dir, "projects"), { withFileTypes: true });
    return entries.filter((e) => e.isDirectory() && isProjectId(e.name)).map((e) => e.name);
  }

  async list(): Promise<ProjectRecord[]> {
    const all = await Promise.all((await this.#ids()).map((id) => this.get(id)));
    return all
      .filter((r) => r !== null)
      .sort((a, b) => b.meta.createdAt.localeCompare(a.meta.createdAt) || a.meta.id.localeCompare(b.meta.id));
  }

  async get(id: string): Promise<ProjectRecord | null> {
    if (!isProjectId(id)) return null;
    const record = await this.#locks.run(id, () => this.#read(id));
    return record?.deleted ? null : record;
  }

  async #read(id: string): Promise<ProjectRecord | null> {
    try {
      const text = await whenFree(() => readFile(joinPath(this.#folder(id), "project.json"), "utf8"));
      const record = checkRecord(JSON.parse(text), id);
      this.#reported.delete(id);
      return record;
    } catch (error) {
      const gone = (error as NodeJS.ErrnoException).code === "ENOENT" && !(await exists(this.#folder(id)));
      if (!gone && !this.#reported.has(id)) {
        this.#reported.add(id);
        this.#log(`Skipped the damaged project ${id}: ${(error as Error).message}`);
      }
      return null;
    }
  }

  #write(record: ProjectRecord): Promise<void> {
    return writeAtomic(joinPath(this.#folder(record.meta.id), "project.json"), JSON.stringify(record, null, 1));
  }

  async update(id: string, change: (record: ProjectRecord) => ProjectRecord): Promise<ProjectRecord | null> {
    if (!isProjectId(id)) return null;
    return this.#locks.run(id, async () => {
      const record = await this.#read(id);
      if (!record || record.deleted) return null;
      const next = change(record);
      await this.#write(next);
      if (record.source && !next.source) {
        await removeTree(joinPath(this.#folder(id), record.source.file)).catch((error: Error) =>
          this.#log(`The audio of project ${id} goes at the next start: ${error.message}`),
        );
      }
      return next;
    });
  }

  async draft(id: string): Promise<Draft> {
    if (!isProjectId(id)) throw new Error("Not a project id");
    const folder = joinPath(this.#dir, "incoming", id);
    const resultFolder = joinPath(folder, "result");
    await removeTree(folder);
    await mkdir(resultFolder, { recursive: true });
    return { id, folder, resultFolder };
  }

  async commit(draft: Draft, record: ProjectRecord): Promise<void> {
    await writeAtomic(joinPath(draft.folder, "project.json"), JSON.stringify(record, null, 1));
    await whenFree(() => rename(draft.folder, this.#folder(draft.id)));
  }

  discard(draft: Draft): Promise<void> {
    return removeTree(draft.folder);
  }

  async copyResults(from: { id: string } | { folder: string }, draft: Draft): Promise<void> {
    if ("folder" in from) await copyPass(from.folder, draft.resultFolder);
    // Under the lock, because new results may be on their way.
    else await this.#locks.run(from.id, () => copyPass(joinPath(this.#folder(from.id), "result"), draft.resultFolder));
  }

  async remove(id: string): Promise<void> {
    if (!isProjectId(id)) return;
    await this.#locks.run(id, async () => {
      const folder = this.#folder(id);
      const names = await readdir(folder).catch(() => []);
      // The record goes last: until then the project is known to be deleted, and the next start finishes the job.
      for (const name of names) if (name !== "project.json") await removeTree(joinPath(folder, name));
      await removeTree(folder);
    });
  }

  async removeAudio(id: string, when: (record: ProjectRecord) => boolean): Promise<boolean> {
    if (!isProjectId(id)) return false;
    return this.#locks.run(id, async () => {
      const record = await this.#read(id);
      if (!record || !when(record)) return false;
      const folder = this.#folder(id);
      const isChart = (name: string) => name === "evidence.json" || name === "peaks.json";
      const results = (await readdir(joinPath(folder, "result")).catch(() => [])).filter((name) => !isChart(name));
      for (const name of ["source.mp3", "source.wav", ...results.map((name) => joinPath("result", name))]) {
        await removeTree(joinPath(folder, name));
      }
      await this.#write({ ...record, source: null, meta: { ...record.meta, audioAvailable: false } });
      return true;
    });
  }

  giveAudio(id: string, draft: Draft, withResults: boolean, change: (record: ProjectRecord) => ProjectRecord | null): Promise<ProjectRecord | null> {
    return this.#locks.run(id, async () => {
      const record = await this.#read(id);
      const next = record && !record.deleted ? change(record) : null;
      if (!next?.source) return null;
      const { file } = next.source;
      if (withResults) await this.#replaceResults(id, draft.resultFolder);
      await whenFree(() => rename(joinPath(draft.folder, file), joinPath(this.#folder(id), file)));
      await this.#write(next);
      return next;
    });
  }

  async publish(id: string, pass: "sketch" | "full"): Promise<{ durationSec: number } | null> {
    const next = joinPath(this.#folder(id), "result.new");
    await removeTree(next);
    await mkdir(next);
    const { evidence, playback, peaks } = await copyPass(joinPath(this.#folder(id), "work"), next);
    const isPastSketch = evidence.notes !== null || playback.tracks.length > 1 || Object.keys(peaks.tracks).length > 1;
    if (pass === "sketch" && isPastSketch) return null;
    await this.#locks.run(id, () => this.#replaceResults(id, next));
    return { durationSec: evidence.source.durationSec };
  }

  async clearWork(id: string): Promise<void> {
    for (const name of ["work", "result.new"]) await removeTree(joinPath(this.#folder(id), name));
  }

  /** Two renames, so a crash in between leaves the old results under another name; the next start puts them back. */
  async #replaceResults(id: string, from: string): Promise<void> {
    const current = joinPath(this.#folder(id), "result");
    const old = joinPath(this.#folder(id), "result.old");
    await removeTree(old);
    await whenFree(() => rename(current, old));
    try {
      await whenFree(() => rename(from, current));
    } catch (error) {
      await whenFree(() => rename(old, current));
      throw error;
    }
    await removeTree(old).catch((error: Error) => this.#log(`The old results of project ${id} go at the next start: ${error.message}`));
  }

  readEdits(id: string): Promise<ChartEdits> {
    return this.#locks.run(id, () => this.#edits(id));
  }

  async #edits(id: string): Promise<ChartEdits> {
    const file = joinPath(this.#folder(id), "edits.json");
    try {
      return checkStoredEdits(JSON.parse(await whenFree(() => readFile(file, "utf8"))));
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code !== "ENOENT") {
        const aside = `edits.damaged-${Date.now()}.json`;
        this.#log(`The edits of project ${id} are damaged and were set aside as ${aside}: ${(error as Error).message}`);
        await rename(file, joinPath(this.#folder(id), aside)).catch(() => {});
      }
      return emptyEdits();
    }
  }

  saveEdits(id: string, edits: ChartEdits): Promise<number | null> {
    return this.#locks.run(id, async () => {
      const current = await this.#edits(id);
      if (edits.revision !== current.revision) return null;
      const revision = current.revision + 1;
      await writeAtomic(joinPath(this.#folder(id), "edits.json"), JSON.stringify({ ...edits, revision }));
      return revision;
    });
  }

  /** Results are read under the lock: Windows cannot rename a folder while a file in it is open. */
  readResult(id: string, name: ResultName): Promise<StoredFile | null> {
    return this.#locks.run(id, () => readStored(joinPath(this.#folder(id), "result", `${name}.json`)));
  }

  readChunk(id: string, track: PlaybackManifest["tracks"][number], index: number): Promise<StoredChunk | null> {
    const result = joinPath(this.#folder(id), "result");
    return this.#locks.run(id, async () => {
      const chunk = await readStored(joinPath(result, "playback", track, chunkName(index)));
      return chunk && { ...chunk, playback: await stat(joinPath(result, "playback.json")).then(etagOf, nullWhenMissing) };
    });
  }

  async workPaths(record: ProjectRecord): Promise<{ audio: string; out: string }> {
    const { id } = record.meta;
    const out = joinPath(this.#folder(id), "work");
    await this.clearWork(id);
    await mkdir(out);
    return { audio: joinPath(this.#folder(id), record.source?.file ?? "source.mp3"), out };
  }

  async freeBytes(): Promise<number> {
    const disk = await statfs(this.#dir);
    return disk.bavail * disk.bsize;
  }

  hasFlag(name: string): Promise<boolean> {
    return exists(joinPath(this.#dir, name));
  }

  async setFlag(name: string): Promise<void> {
    await writeFile(joinPath(this.#dir, name), "");
  }
}

async function copyPass(from: string, to: string): Promise<{ evidence: Evidence; playback: PlaybackManifest; peaks: Peaks }> {
  const copy = async (name: string) => {
    await whenFree(() => copyFile(joinPath(from, name), joinPath(to, name)));
    return JSON.parse(await readFile(joinPath(to, name), "utf8"));
  };
  const [evidence, playback, peaks] = [await copy("evidence.json"), await copy("playback.json"), await copy("peaks.json")];
  // Only what the manifest names, because the worker may be writing more. It never changes a file, so a second name is enough.
  for (const track of TRACKS.filter((t) => playback.tracks.includes(t))) {
    const folder = joinPath("playback", track);
    await mkdir(joinPath(to, folder), { recursive: true });
    for (let i = 0; i < playback.chunkCount; i++) await linkOrCopy(joinPath(from, folder, chunkName(i)), joinPath(to, folder, chunkName(i)));
  }
  return { evidence, playback, peaks };
}

const chunkName = (index: number) => `${String(index).padStart(4, "0")}.flac`;

const etagOf = ({ mtimeMs, size }: Stats) => `"${mtimeMs.toString(36)}-${size.toString(36)}"`;

async function readStored(file: string): Promise<StoredFile | null> {
  try {
    const handle = await whenFree(() => open(file, "r"));
    try {
      return { etag: etagOf(await handle.stat()), body: await handle.readFile() };
    } finally {
      await handle.close();
    }
  } catch (error) {
    return nullWhenMissing(error as NodeJS.ErrnoException);
  }
}

function nullWhenMissing(error: NodeJS.ErrnoException): null {
  if (error.code === "ENOENT") return null;
  throw error;
}

const exists = (target: string) =>
  access(target).then(
    () => true,
    () => false,
  );
