import { randomBytes } from "node:crypto";
import { copyFile, link, mkdir, open, readdir, rename, rm } from "node:fs/promises";
import path from "node:path";
import { setTimeout as sleep } from "node:timers/promises";

/** path.join, but the build does not try to guess which files it leads to. */
export const joinPath = (...parts: string[]) => path.join(/* turbopackIgnore: true */ ...parts);

const BUSY = new Set(["EPERM", "EBUSY", "EACCES"]);

/** Windows refuses to replace or delete a file that another program, such as a virus scanner, has open. */
export async function whenFree<T>(action: () => Promise<T>, patienceMs = 2000): Promise<T> {
  const end = Date.now() + patienceMs;
  for (let wait = 5; ; wait = Math.min(wait * 2, 200)) {
    try {
      return await action();
    } catch (error) {
      if (!BUSY.has((error as NodeJS.ErrnoException).code ?? "") || Date.now() + wait > end) throw error;
      await sleep(wait);
    }
  }
}

/** Replace a file in one step. A reader, or a power cut, finds the old file or the new one, never a half. */
export async function writeAtomic(file: string, text: string): Promise<void> {
  const part = `${file}.${randomBytes(4).toString("hex")}.part`;
  try {
    const handle = await open(part, "wx");
    try {
      await handle.writeFile(text, "utf8");
      await handle.sync();
    } finally {
      await handle.close();
    }
    await whenFree(() => rename(part, file));
  } catch (error) {
    await rm(part, { force: true }).catch(() => {});
    throw error;
  }
}

/** Gives every file a second name (a hard link), which costs no space and outlives the first. Copies where that is not possible. */
export async function linkTree(from: string, to: string): Promise<void> {
  await mkdir(to, { recursive: true });
  for (const entry of await readdir(from, { withFileTypes: true })) {
    const source = joinPath(from, entry.name);
    const target = joinPath(to, entry.name);
    if (entry.isDirectory()) await linkTree(source, target);
    else if (entry.isFile()) await link(source, target).catch(() => copyFile(source, target));
  }
}

export const removeTree = (target: string) => rm(target, { recursive: true, force: true, maxRetries: 8, retryDelay: 100 });

/** Runs the actions that share a key one after another. */
export class Locks {
  #tails = new Map<string, Promise<unknown>>();

  run<T>(key: string, action: () => Promise<T>): Promise<T> {
    const result = (this.#tails.get(key) ?? Promise.resolve()).then(action, action);
    const tail = result.catch(() => {});
    this.#tails.set(key, tail);
    void tail.then(() => {
      if (this.#tails.get(key) === tail) this.#tails.delete(key);
    });
    return result;
  }
}
