import { access, copyFile, mkdir, open, readdir, readFile, rename, rm, statfs, writeFile } from "node:fs/promises";
import type { ChartEdits, PlaybackManifest } from "../../../contracts/project.ts";
import { joinPath, linkTree, Locks, removeTree, whenFree, writeAtomic } from "./files.ts";
import { emptyEdits, type Draft, type ProjectRecord, type ProjectStore, type ResultName, type StoredFile } from "./store.ts";
import { checkRecord, checkStoredEdits } from "./validate.ts";

/** Lower-case only, because Windows treats "Ab" and "ab" as one folder. */
const ID = /^(?:[0-9a-f]{20}|demo)$/;
export const isProjectId = (id: string) => ID.test(id);

/**
 * <data>/projects/<id>/project.json, edits.json, source.mp3 or source.wav, result/ (written by the worker)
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
      const folder = this.#folder(id);
      for (const name of await readdir(folder)) {
        if (name.endsWith(".part")) await rm(joinPath(folder, name), { force: true });
      }
      if ((await this.#read(id))?.deleted) await this.remove(id);
    }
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
    const folder = "id" in from ? joinPath(this.#folder(from.id), "result") : from.folder;
    // JSON is copied, because a worker replaces it. Sound is never changed, so a second name for it is enough.
    for (const name of ["evidence.json", "playback.json", "peaks.json"]) {
      await copyFile(joinPath(folder, name), joinPath(draft.resultFolder, name));
    }
    await linkTree(joinPath(folder, "playback"), joinPath(draft.resultFolder, "playback"));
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

  async readResult(id: string, name: ResultName): Promise<StoredFile | null> {
    try {
      const handle = await whenFree(() => open(joinPath(this.#folder(id), "result", `${name}.json`), "r"));
      try {
        const { mtimeMs, size } = await handle.stat();
        return { body: await handle.readFile(), etag: `"${mtimeMs.toString(36)}-${size.toString(36)}"` };
      } finally {
        await handle.close();
      }
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code === "ENOENT") return null;
      throw error;
    }
  }

  async readChunk(id: string, track: PlaybackManifest["tracks"][number], index: number): Promise<Buffer<ArrayBuffer> | null> {
    const file = joinPath(this.#folder(id), "result", "playback", track, `${String(index).padStart(4, "0")}.flac`);
    try {
      return await readFile(file);
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code === "ENOENT") return null;
      throw error;
    }
  }

  workPaths(record: ProjectRecord): { audio: string; out: string } {
    const folder = this.#folder(record.meta.id);
    return { audio: joinPath(folder, record.source?.file ?? "source.mp3"), out: joinPath(folder, "result") };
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

const exists = (target: string) =>
  access(target).then(
    () => true,
    () => false,
  );
