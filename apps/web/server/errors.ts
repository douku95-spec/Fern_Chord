import type { UserError } from "../../../contracts/project.ts";

const STATUS: Record<UserError["code"], number> = {
  unsupported: 415,
  corrupt: 422,
  "too-long": 422,
  "too-large": 413,
  worker: 500,
  disk: 507,
  "not-found": 404,
  conflict: 409,
  "bad-request": 400,
  stopped: 409,
};

/**
 * Next bundles each route on its own, so this class can exist more than once in
 * one process. Recognise it with `userErrorOf`, never with `instanceof`.
 */
export class ApiError extends Error {
  status: number;
  userError: UserError;

  constructor(code: UserError["code"], what: string, next: string, status = STATUS[code]) {
    super(`${what} ${next}`);
    this.status = status;
    this.userError = { code, what, next };
  }
}

export function userErrorOf(error: unknown): { status: number; userError: UserError } | null {
  if (typeof error !== "object" || error === null) return null;
  const e = error as Partial<ApiError> & NodeJS.ErrnoException;
  if (e.userError && typeof e.status === "number") return { status: e.status, userError: e.userError };
  if (e.code === "ENOSPC") {
    return {
      status: 507,
      userError: { code: "disk", what: "This computer has run out of free space.", next: "Free some space, then try again." },
    };
  }
  return null;
}

export const NEXT_STEP: Record<"unsupported" | "corrupt" | "too-long" | "too-large" | "worker", string> = {
  unsupported: "Add an MP3 or WAV file.",
  corrupt: "Play the file in a music player to check it, then add a good copy.",
  "too-long": "Cut the song to 20 minutes or less, then add it again.",
  "too-large": "Add a file of 350 MB or less. An MP3 is much smaller than a WAV.",
  worker: "Analyse the song again. If it stops again, close other programs first to free memory.",
};

export const diskFull = (missingBytes: number, then: string) =>
  new ApiError(
    "disk",
    "There is not enough free space on this computer to analyse this song.",
    `Free about ${Math.max(0.1, Math.ceil(missingBytes / 1e8) / 10)} GB, then ${then}.`,
  );

export const noSuchProject = () =>
  new ApiError("not-found", "This song is not here any more.", "Go back to Home and choose another song.");

export const badRequest = (what: string, next = "Reload the page, then try again.") => new ApiError("bad-request", what, next);
