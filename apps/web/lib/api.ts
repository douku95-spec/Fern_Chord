/** The one way screens talk to the server. Every failure is an ApiFailure whose text can be shown as it is. */
import type { Evidence } from "../../../contracts/evidence.ts";
import type { ChartEdits, JobState, Peaks, PlaybackManifest, ProjectMeta, UserError, ViewSettings } from "../../../contracts/project.ts";
import type { TrackName } from "./audio/song-player.ts";

export class ApiFailure extends Error {
  readonly status: number;
  readonly error: UserError;
  constructor(status: number, error: UserError) {
    super(`${error.what} ${error.next}`);
    this.status = status;
    this.error = error;
  }
}

const UNREACHABLE: UserError = { code: "worker", what: "Fern Chord is not answering.", next: "Check that it is still running, then try again." };

const url = (id: string, rest = "") => `/api/projects/${encodeURIComponent(id)}${rest}`;

function failure(status: number, body: string): ApiFailure {
  try {
    const { error } = JSON.parse(body) as { error?: UserError };
    if (error) return new ApiFailure(status, error);
  } catch {
    // Not one of the server's own answers.
  }
  return new ApiFailure(status, UNREACHABLE);
}

async function ask(path: string, init: RequestInit = {}): Promise<Response> {
  let response: Response;
  try {
    response = await fetch(path, init);
  } catch (cause) {
    if (init.signal?.aborted) throw cause;
    throw new ApiFailure(0, UNREACHABLE);
  }
  if (!response.ok) throw failure(response.status, await response.text());
  return response;
}

async function call<T>(path: string, init?: RequestInit): Promise<T> {
  const response = await ask(path, init);
  return (response.status === 204 ? undefined : await response.json()) as T;
}

const send = (method: string, body: unknown): RequestInit => ({ method, headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) });

export const listProjects = async () => (await call<{ projects: ProjectMeta[] }>("/api/projects")).projects;
export const getProject = async (id: string) => (await call<{ project: ProjectMeta }>(url(id))).project;
export const patchProject = async (id: string, change: { title?: string; saved?: boolean; view?: ViewSettings }) =>
  (await call<{ project: ProjectMeta }>(url(id), send("PATCH", change))).project;
export const deleteProject = (id: string) => call<void>(url(id), { method: "DELETE" });
export const retryProject = async (id: string) => (await call<{ project: ProjectMeta }>(url(id, "/retry"), { method: "POST" })).project;
/** The chart stays until the new one is whole, and the edits stay for good. */
export const analyseAgain = async (id: string) => (await call<{ project: ProjectMeta }>(url(id, "/analyse"), { method: "POST" })).project;
/** For a song that has a chart. It keeps the chart, the edits and the audio it had. */
export const stopAnalysis = async (id: string) => (await call<{ project: ProjectMeta }>(url(id, "/analyse"), { method: "DELETE" })).project;

export const getEvidence = (id: string) => call<Evidence>(url(id, "/evidence"));
export const getEdits = (id: string) => call<ChartEdits>(url(id, "/edits"));
/** Rejects with status 409 when another window saved first. With `keepalive` the save outlives a tab that is closing (browsers allow 64 KB then). */
export const putEdits = async (id: string, edits: ChartEdits, options: { keepalive?: boolean } = {}) =>
  (await call<{ revision: number }>(url(id, "/edits"), { ...send("PUT", edits), ...options })).revision;
export const getPeaks = (id: string) => call<Peaks>(url(id, "/peaks"));

export interface Playback extends PlaybackManifest {
  /** Another one after a second analysis, when the same addresses hold other sound. */
  version: string | null;
}
export async function getPlayback(id: string): Promise<Playback> {
  const response = await ask(url(id, "/playback"));
  return { ...((await response.json()) as PlaybackManifest), version: response.headers.get("ETag") };
}
/** With a version, the browser may keep the sound for good. */
export const chunkUrl = (id: string, version: string | null = null) => (track: TrackName, index: number) =>
  url(id, `/playback/${track}/${index}${version ? `?v=${encodeURIComponent(version)}` : ""}`);

export interface Uploaded {
  song: ProjectMeta;
  /** The file brought the sound back to a song that had lost it, so there is no new song. */
  isBack: boolean;
}

/** XMLHttpRequest, because fetch cannot report how much of an upload has gone out. */
export function uploadSong(file: File, onSent: (fraction: number) => void = () => {}): { uploaded: Promise<Uploaded>; cancel: () => void } {
  const request = new XMLHttpRequest();
  const uploaded = new Promise<Uploaded>((resolve, reject) => {
    request.open("POST", "/api/projects");
    request.setRequestHeader("X-File-Name", encodeURIComponent(file.name));
    request.upload.onprogress = (e) => e.lengthComputable && onSent(e.loaded / e.total);
    request.onload = () => {
      if (request.status !== 200 && request.status !== 201) return reject(failure(request.status, request.responseText));
      const { project } = JSON.parse(request.responseText) as { project: ProjectMeta };
      resolve({ song: project, isBack: request.status === 200 });
    };
    request.onerror = () => reject(new ApiFailure(0, UNREACHABLE));
    request.onabort = () => reject(new DOMException("The upload was cancelled.", "AbortError"));
    request.send(file);
  });
  return { uploaded, cancel: () => request.abort() };
}

/**
 * Follows an analysis until it is done or has failed, then closes: browsers allow
 * about six connections to one server and the player needs them. Returns a stop function.
 */
export function watchJob(id: string, onState: (state: JobState) => void): () => void {
  const events = new EventSource(url(id, "/events"));
  events.onmessage = (e: MessageEvent<string>) => {
    const state = JSON.parse(e.data) as JobState;
    if (state.stage === "done" || state.stage === "failed") events.close();
    onState(state);
  };
  return () => events.close();
}
