import { useEffect, useSyncExternalStore } from "react";
import type { ProjectMeta, UserError, ViewSettings } from "../../../../contracts/project.ts";
import { analyseAgain, ApiFailure, deleteProject, listProjects, patchProject, retryProject, stopAnalysis, watchJob } from "../../lib/api.ts";
import { isActive } from "./progress.ts";
import { milestones, SongList, songToFollow, type Milestone } from "./song-list.ts";

export interface Songs {
  /** Newest first. Null until the first answer. */
  songs: readonly ProjectMeta[] | null;
  /** Why the newest list could not be read. The songs known before stay. */
  failure: UserError | null;
}

const NOTHING: Songs = { songs: null, failure: null };
const list = new SongList();
let state = NOTHING;
const listeners = new Set<() => void>();
const milestoneListeners = new Set<(m: Milestone) => void>();
/** An analysis that is stopped ends as "done" with the old chart, which is no news. */
const stopping = new Set<string>();

const now = () => performance.now();

function publish(failure: UserError | null = state.failure) {
  const before = state.songs;
  const changed = !before || before.length !== list.songs?.length || before.some((s, i) => s !== list.songs![i]);
  if (!changed && failure === state.failure) return;
  state = { songs: list.songs, failure };
  listeners.forEach((l) => l());
  if (before && state.songs) for (const m of milestones(before, state.songs)) if (!stopping.has(m.song.id)) milestoneListeners.forEach((l) => l(m));
}

export function errorOf(cause: unknown): UserError {
  if (cause instanceof ApiFailure) return cause.error;
  console.error(cause);
  return { code: "worker", what: "Something went wrong on this page.", next: "Reload the page, then try again." };
}

// --- Keeping up with the server ----------------------------------------------

let asking: Promise<void> | null = null;
let askAgain = false;

/** Reads the list of songs. A call during a running request leads to one more after it. */
export function refreshSongs(): Promise<void> {
  if (asking) {
    askAgain = true;
    return asking;
  }
  asking = (async () => {
    do {
      askAgain = false;
      const askedAt = now();
      try {
        const songs = await listProjects();
        list.takeList(songs, askedAt);
        // After an outage the old stream may be dead for good.
        if (state.failure) unfollow();
        publish(null);
      } catch (cause) {
        publish(errorOf(cause));
      }
    } while (askAgain);
  })().finally(() => {
    asking = null;
    keepUp();
  });
  return asking;
}

/** The same, but a request that is under way is good enough. */
const freshen = () => asking ?? refreshSongs();

/** How many mounted screens show progress. */
let live = 0;
let following: { id: string; stop: () => void } | null = null;
let timer: ReturnType<typeof setTimeout> | undefined;
let hurryUntil = 0;

/**
 * Asks often for a while. A file that only the decoder can refuse is refused
 * soon after it arrived, even while another song is read, and the stream is
 * about that other song.
 */
export function hurry(): void {
  hurryUntil = now() + 10_000;
  keepUp();
}

function unfollow() {
  following?.stop();
  following = null;
}

/**
 * One event stream at most, for the song being read, and only while a screen
 * shows it: browsers allow about six connections to one server, over all tabs,
 * and the player needs them. The list is read again now and then for the rest.
 */
function keepUp() {
  const songs = state.songs ?? [];
  const visible = document.visibilityState === "visible";
  const wanted = live > 0 && visible && !state.failure ? songToFollow(songs) : null;
  if (following && following.id !== wanted?.id) unfollow();
  if (wanted && !following) {
    const { id } = wanted;
    const stop = watchJob(id, (job) => {
      const song = list.get(id);
      if (!song || following?.id !== id) return;
      list.learn({ ...song, job }, now());
      publish();
      // The next song starts now, and this one has its final length and date.
      if (!isActive(job)) void refreshSongs();
    });
    following = { id, stop };
  }
  clearTimeout(timer);
  if (listeners.size === 0) return;
  const hurried = now() < hurryUntil && songs.some((s) => s.job.stage === "queued");
  if (state.failure || songs.some((s) => isActive(s.job))) timer = setTimeout(refreshSongs, state.failure ? 3000 : hurried ? 400 : following ? 5000 : 2500);
  // The clean-up may come any moment now, and "Save" would keep nothing after it.
  else if (visible && songs.some((s) => s.audioUntil && Date.parse(s.audioUntil) < Date.now())) timer = setTimeout(refreshSongs, 2500);
}

function onReturn() {
  if (document.visibilityState === "visible") void refreshSongs();
  else keepUp();
}

function subscribe(listener: () => void): () => void {
  if (listeners.size === 0) {
    document.addEventListener("visibilitychange", onReturn);
    queueMicrotask(freshen);
  }
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
    if (listeners.size > 0) return;
    document.removeEventListener("visibilitychange", onReturn);
    clearTimeout(timer);
    unfollow();
  };
}

/** True for a song that has nothing ahead of it, though the worker has not begun yet. */
export const useIsNext = (song: ProjectMeta): boolean => {
  const next = songToFollow(useSongs().songs ?? []);
  return song.job.stage === "queued" && next?.id === song.id;
};

export const useSongs = (): Songs => useSyncExternalStore(subscribe, () => state, () => NOTHING);

/** For screens that show how an analysis is going. */
export function useLiveSongs(): Songs {
  useEffect(() => {
    live += 1;
    void freshen();
    return () => {
      live -= 1;
      keepUp();
    };
  }, []);
  return useSongs();
}

export function onMilestone(listener: (m: Milestone) => void): () => void {
  milestoneListeners.add(listener);
  return () => milestoneListeners.delete(listener);
}

// --- Changes. Each rejects with an ApiFailure --------------------------------

export function learnSong(song: ProjectMeta): void {
  list.learn(song, now());
  publish();
  keepUp();
}

export async function changeSong(id: string, change: { title?: string; saved?: boolean; view?: ViewSettings }): Promise<void> {
  try {
    learnSong(await patchProject(id, change));
  } catch (cause) {
    forgetIfGone(id, cause);
    throw cause;
  }
}

/** Also stops an analysis. */
export async function removeSong(id: string): Promise<void> {
  try {
    await deleteProject(id);
  } catch (cause) {
    // Someone else deleted it, which is what was asked for.
    if (!forgetIfGone(id, cause)) throw cause;
  }
  list.forget(id, now());
  publish();
  keepUp();
}

async function begin(id: string, ask: (id: string) => Promise<ProjectMeta>): Promise<void> {
  try {
    learnSong(await ask(id));
    hurry();
  } catch (cause) {
    forgetIfGone(id, cause);
    throw cause;
  }
}
export const retrySong = (id: string): Promise<void> => begin(id, retryProject);
export const analyseSong = (id: string): Promise<void> => begin(id, analyseAgain);

/** Ends an analysis and keeps the song. False when it was finished before it could be stopped. Can take ten seconds. */
export async function stopSong(id: string): Promise<boolean> {
  const hadChart = list.get(id)?.job.fullReady ?? false;
  stopping.add(id);
  try {
    const song = await stopAnalysis(id);
    // The last pass can land at that very moment.
    const isFinished = song.job.stage === "done" && !hadChart;
    if (isFinished) stopping.delete(id);
    learnSong(song);
    return !isFinished;
  } catch (cause) {
    forgetIfGone(id, cause);
    stopping.delete(id);
    if (!(cause instanceof ApiFailure) || cause.status !== 409) throw cause;
    await refreshSongs();
    const song = list.get(id);
    if (!song || isActive(song.job)) throw cause;
    return false;
  } finally {
    stopping.delete(id);
  }
}

function forgetIfGone(id: string, cause: unknown): boolean {
  if (!(cause instanceof ApiFailure) || cause.status !== 404) return false;
  list.forget(id, now());
  publish();
  return true;
}
