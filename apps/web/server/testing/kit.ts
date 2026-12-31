import assert from "node:assert/strict";
import { existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import type { TestContext } from "node:test";
import { setTimeout as sleep } from "node:timers/promises";
import type { JobState, ProjectMeta, UserError } from "../../../../contracts/project.ts";
import * as analyse from "../../app/api/projects/[id]/analyse/route.ts";
import * as edits from "../../app/api/projects/[id]/edits/route.ts";
import * as events from "../../app/api/projects/[id]/events/route.ts";
import * as evidence from "../../app/api/projects/[id]/evidence/route.ts";
import * as peaks from "../../app/api/projects/[id]/peaks/route.ts";
import * as chunk from "../../app/api/projects/[id]/playback/[track]/[index]/route.ts";
import * as playback from "../../app/api/projects/[id]/playback/route.ts";
import * as retry from "../../app/api/projects/[id]/retry/route.ts";
import * as project from "../../app/api/projects/[id]/route.ts";
import * as projects from "../../app/api/projects/route.ts";
import { removeTree } from "../files.ts";
import { Service, useService, type ServiceOptions } from "../service.ts";
import type { Behaviour } from "./stand-in-worker.ts";

export { sleep };

type Handler = (request: Request, context: { params: Promise<never> }) => Promise<Response>;
const ROUTES: [RegExp, Partial<Record<string, unknown>>][] = [
  [/^\/api\/projects$/, projects],
  [/^\/api\/projects\/(?<id>[^/]+)$/, project],
  [/^\/api\/projects\/(?<id>[^/]+)\/retry$/, retry],
  [/^\/api\/projects\/(?<id>[^/]+)\/analyse$/, analyse],
  [/^\/api\/projects\/(?<id>[^/]+)\/events$/, events],
  [/^\/api\/projects\/(?<id>[^/]+)\/evidence$/, evidence],
  [/^\/api\/projects\/(?<id>[^/]+)\/edits$/, edits],
  [/^\/api\/projects\/(?<id>[^/]+)\/peaks$/, peaks],
  [/^\/api\/projects\/(?<id>[^/]+)\/playback$/, playback],
  [/^\/api\/projects\/(?<id>[^/]+)\/playback\/(?<track>[^/]+)\/(?<index>[^/]+)$/, chunk],
];

type Init = Omit<RequestInit, "headers"> & { headers?: Record<string, string> };

/** Calls the real route handler the way Next does, with decoded parameters. */
export async function call(method: string, address: string, init: Init = {}): Promise<Response> {
  const [url = "", query = ""] = address.split("?");
  for (const [pattern, module] of ROUTES) {
    const match = pattern.exec(url);
    if (!match) continue;
    const params = Object.fromEntries(Object.entries(match.groups ?? {}).map(([k, v]) => [k, decodeURIComponent(v)]));
    const headers = { host: "127.0.0.1:3000", ...init.headers };
    const request = new Request(`http://127.0.0.1:3000/?${query}`, { ...init, method, headers, ...(init.body ? { duplex: "half" } : {}) } as RequestInit);
    return (module[method] as Handler)(request, { params: Promise.resolve(params as never) });
  }
  throw new Error(`No route for ${url}`);
}

export const send = (method: string, url: string, body: unknown) => call(method, url, { body: JSON.stringify(body) });

export async function errorOf(response: Response, status: number, code: UserError["code"]): Promise<UserError> {
  const { error } = (await response.json()) as { error: UserError };
  assert.deepEqual([response.status, error.code], [status, code], JSON.stringify(error));
  assert.ok(error.what.length > 5 && error.next.length > 5);
  return error;
}

export interface Bench {
  service: Service;
  dataDir: string;
  logs: string[];
  behave(behaviour: Partial<Behaviour>): void;
  /** What the stand-in wrote about itself: its starts and its jobs. */
  history(kind: "start" | "job"): string[];
  /** Stop the server and start a new one on the same files. */
  restart(): Promise<void>;
  clock: { now: Date };
  files(folder: string): string[];
}

export async function setUp(t: TestContext, options: Partial<ServiceOptions> = {}, prepare?: (dataDir: string) => Promise<void>): Promise<Bench> {
  const dir = mkdtempSync(path.join(tmpdir(), "fern-server-"));
  const settings = path.join(dir, "behaviour.json");
  const dataDir = path.join(dir, "data");
  const logs: string[] = [];
  const clock = { now: new Date("2026-01-01T12:00:00Z") };
  writeFileSync(settings, "{}");
  mkdirSync(dataDir);
  await prepare?.(dataDir);
  const start = () =>
    Service.start({
      dataDir,
      demoDir: path.join(dir, "no-demo"),
      worker: { file: process.execPath, args: [path.join(import.meta.dirname, "stand-in-worker.ts"), settings], cwd: dir },
      now: () => new Date(clock.now.getTime() + performance.now()),
      log: (text) => logs.push(text),
      ...options,
    });
  const bench: Bench = {
    service: await start(),
    dataDir,
    logs,
    clock,
    behave: (behaviour) => writeFileSync(settings, JSON.stringify(behaviour)),
    history: (kind) =>
      existsSync(`${settings}.log`)
        ? readFileSync(`${settings}.log`, "utf8")
            .split("\n")
            .filter((l) => l.startsWith(kind))
            .map((l) => l.slice(kind.length + 1))
        : [],
    restart: async () => {
      await bench.service.stop();
      bench.service = await start();
      useService(bench.service);
    },
    files: (folder) => {
      const at = path.join(dataDir, folder);
      return existsSync(at) ? readdirSync(at).toSorted() : [];
    },
  };
  useService(bench.service);
  t.after(async () => {
    await bench.service.stop();
    await removeTree(dir);
  });
  return bench;
}

/** A PCM WAV. A different seed makes a different file. */
export function wav(seconds = 6, seed = 1, rate = 8000): Buffer<ArrayBuffer> {
  const data = Buffer.alloc(Math.round(seconds * rate) * 2);
  for (let i = 0; i < data.length / 2; i++) data.writeInt16LE(Math.round(8000 * Math.sin((i * (200 + seed)) / rate)), i * 2);
  return Buffer.concat([wavHeader(data.length, rate), data]);
}

export function wavHeader(dataLength: number, rate = 8000): Buffer {
  const h = Buffer.alloc(44);
  h.write("RIFF", 0, "latin1");
  h.writeUInt32LE(36 + dataLength, 4);
  h.write("WAVEfmt ", 8, "latin1");
  h.writeUInt32LE(16, 16);
  h.writeUInt16LE(1, 20);
  h.writeUInt16LE(1, 22);
  h.writeUInt32LE(rate, 24);
  h.writeUInt32LE(rate * 2, 28);
  h.writeUInt16LE(2, 32);
  h.writeUInt16LE(16, 34);
  h.write("data", 36, "latin1");
  h.writeUInt32LE(dataLength, 40);
  return h;
}

/** Silent MP3 frames: 128 kbit/s, 44.1 kHz, stereo. */
export function mp3(seconds: number): Buffer {
  const frame = Buffer.alloc(417);
  frame.set([0xff, 0xfb, 0x90, 0x00]);
  return Buffer.concat(Array(Math.ceil((seconds * 44100) / 1152)).fill(frame));
}

export const upload = (body: Buffer | ReadableStream<Uint8Array>, name = "My song.wav", headers: Record<string, string> = {}) =>
  call("POST", "/api/projects", { body: body as BodyInit, headers: { "x-file-name": encodeURIComponent(name), ...headers } });

export async function add(body: Buffer, name?: string): Promise<ProjectMeta> {
  const response = await upload(body, name);
  const json = (await response.json()) as { project: ProjectMeta };
  assert.equal(response.status, 201, JSON.stringify(json));
  return json.project;
}

export async function get(id: string): Promise<ProjectMeta> {
  const response = await call("GET", `/api/projects/${id}`);
  assert.equal(response.status, 200);
  return ((await response.json()) as { project: ProjectMeta }).project;
}

export async function list(): Promise<ProjectMeta[]> {
  return ((await (await call("GET", "/api/projects")).json()) as { projects: ProjectMeta[] }).projects;
}

export async function until<T>(what: string, check: () => T | Promise<T>, ms = 8000): Promise<NonNullable<T>> {
  const end = Date.now() + ms;
  for (;;) {
    const value = await check();
    if (value) return value;
    if (Date.now() > end) throw new Error(`Waited too long for: ${what}`);
    await sleep(10);
  }
}

export const untilStage = (id: string, ...stages: JobState["stage"][]) =>
  until(`${stages.join(" or ")} on ${id}`, async () => {
    const meta = await get(id);
    if (stages.includes(meta.job.stage)) return meta;
    assert.ok(!["failed", "done"].includes(meta.job.stage), `It is ${meta.job.stage} already. ${JSON.stringify(meta.job.error)}`);
    return null;
  });

/** Reads a server-sent event stream until it is told to stop. */
export function follow(response: Response) {
  const states: JobState[] = [];
  const comments: string[] = [];
  const reader = response.body!.getReader();
  const text = new TextDecoder();
  const ended = (async () => {
    let rest = "";
    for (;;) {
      const { done, value } = await reader.read();
      if (done) return;
      const parts = (rest + text.decode(value, { stream: true })).split("\n\n");
      rest = parts.pop()!;
      for (const part of parts) {
        if (part.startsWith("data: ")) states.push(JSON.parse(part.slice(6)) as JobState);
        else comments.push(part);
      }
    }
  })();
  return { states, comments, ended, leave: () => reader.cancel() };
}
