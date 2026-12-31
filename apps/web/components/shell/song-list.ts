import type { ProjectMeta } from "../../../../contracts/project.ts";
import { isActive, isStopped } from "./progress.ts";

/**
 * What this window knows about the songs. It learns from two sides: lists of all
 * songs, and single answers that arrive in between (an upload, a rename, an
 * event of the running analysis). A list takes a moment to arrive, so anything
 * learned after it was asked for is newer than the list and wins.
 */
export class SongList {
  songs: readonly ProjectMeta[] | null = null;
  #since = new Map<string, { song: ProjectMeta | null; at: number }>();

  /** `askedAt` is when the request went out, on the same clock as `learn`. */
  takeList(list: readonly ProjectMeta[], askedAt: number): void {
    for (const [id, news] of this.#since) if (news.at <= askedAt) this.#since.delete(id);
    const merged = list.map((song) => (this.#since.has(song.id) ? this.#since.get(song.id)!.song : song));
    for (const [id, { song }] of this.#since) if (!list.some((s) => s.id === id)) merged.push(song);
    this.#set(merged.filter((s) => s !== null));
  }

  learn(song: ProjectMeta, at: number): void {
    this.#since.set(song.id, { song, at });
    this.#set([...(this.songs ?? []).filter((s) => s.id !== song.id), song]);
  }

  forget(id: string, at: number): void {
    this.#since.set(id, { song: null, at });
    this.#set((this.songs ?? []).filter((s) => s.id !== id));
  }

  get(id: string): ProjectMeta | null {
    return this.songs?.find((s) => s.id === id) ?? null;
  }

  /** Songs that did not change stay the same object, so their rows need not be drawn again. */
  #set(next: ProjectMeta[]): void {
    const before = new Map((this.songs ?? []).map((s) => [s.id, s]));
    this.songs = next
      .map((song) => {
        const old = before.get(song.id);
        return old && JSON.stringify(old) === JSON.stringify(song) ? old : song;
      })
      .sort((a, b) => b.createdAt.localeCompare(a.createdAt) || a.id.localeCompare(b.id));
  }
}

/** The song the worker is reading, or else the one it takes next. */
export function songToFollow(songs: readonly ProjectMeta[]): ProjectMeta | null {
  const active = songs.filter((s) => isActive(s.job));
  return active.find((s) => s.job.stage !== "queued") ?? active.at(-1) ?? null;
}

export interface Milestone {
  /** "sound": a song that had lost its audio has it again. */
  kind: "sketch" | "done" | "failed" | "sound";
  song: ProjectMeta;
}

/** What is worth telling a person who was looking elsewhere. */
export function milestones(before: readonly ProjectMeta[], after: readonly ProjectMeta[]): Milestone[] {
  return after.flatMap((song): Milestone[] => {
    const old = before.find((s) => s.id === song.id);
    if (old && !old.audioAvailable && song.audioAvailable) return [{ kind: "sound", song }];
    if (!old || !isActive(old.job) || isStopped(song.job)) return [];
    if (song.job.stage === "failed") return [{ kind: "failed", song }];
    if (song.job.stage === "done") return [{ kind: "done", song }];
    return song.job.sketchReady && !old.job.sketchReady ? [{ kind: "sketch", song }] : [];
  });
}
