import { existsSync } from "node:fs";
import path from "node:path";
import { joinPath } from "./files.ts";

export interface WorkerCommandLine {
  file: string;
  args: string[];
  cwd: string;
}

export interface Config {
  dataDir: string;
  /** A finished analysis, copied in as the demo song. */
  demoDir: string;
  worker: WorkerCommandLine;
}

export const MAX_UPLOAD_BYTES = 350_000_000;
export const MAX_SECONDS = 20 * 60;
export const RETENTION_DAYS = 30;
/** Windows and other programs need room too, so no upload or analysis may leave less than this. */
export const KEEP_FREE_BYTES = 2_000_000_000;
/** Playback files take 0.43 MB for each second of a song, and the worker's temporary files about as much. */
export const BYTES_PER_SECOND = 1_000_000;

function repositoryRoot(): string {
  let dir = process.cwd();
  while (!existsSync(joinPath(dir, "contracts", "project.ts"))) {
    const up = path.dirname(dir);
    if (up === dir) throw new Error("Start the app from inside the Fern Chord folder.");
    dir = up;
  }
  return dir;
}

export function readConfig(env: NodeJS.ProcessEnv = process.env): Config {
  const root = repositoryRoot();
  const workerDir = joinPath(root, "worker");
  const python = process.platform === "win32" ? [".venv", "Scripts", "python.exe"] : [".venv", "bin", "python"];
  // FERN_WORKER replaces the program with a stand-in: a JSON list such as ["node", "C:/stand-in.ts"].
  const [file, ...args] = env.FERN_WORKER
    ? (JSON.parse(env.FERN_WORKER) as string[])
    : [joinPath(workerDir, ...python), "-m", "fern_worker", "serve"];
  return {
    dataDir: path.resolve(root, env.FERN_DATA_DIR || "data"),
    demoDir: path.resolve(root, env.FERN_DEMO_DIR || joinPath("worker", "demo")),
    worker: { file: file!, args, cwd: workerDir },
  };
}
