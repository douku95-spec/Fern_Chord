import { badRequest, ApiError, userErrorOf } from "./errors.ts";
import { getService, type Service } from "./service.ts";
import type { StoredFile } from "./store.ts";

const PRIVATE = {
  "X-Content-Type-Options": "nosniff",
  "Cross-Origin-Resource-Policy": "same-origin",
};

const LOCAL_HOST = /^(?:localhost|127\.0\.0\.1|\[::1\])(?::\d{1,5})?$/i;

/**
 * This server has no sign-in, so it answers only this computer and only its own
 * pages. The Host check stops a web page whose own name was pointed at 127.0.0.1;
 * the other two stop a page on another site from sending requests here.
 */
function onlyLocal(request: Request): void {
  const { headers } = request;
  const host = headers.get("host") ?? "";
  const origin = headers.get("origin");
  const site = headers.get("sec-fetch-site");
  const allowed =
    LOCAL_HOST.test(host) &&
    (origin === null || origin.toLowerCase() === `http://${host.toLowerCase()}`) &&
    (site === null || site === "same-origin" || site === "none");
  if (!allowed) {
    throw new ApiError("bad-request", "Fern Chord only answers its own pages on this computer.", "Open http://localhost and the port of the app.", 403);
  }
}

type Context<P> = { params: Promise<P> };

/** Wraps a route: the local check, the running service, and errors a person can read. */
export function route<P = object>(run: (service: Service, request: Request, params: P) => Promise<Response>) {
  return async (request: Request, context: Context<P>): Promise<Response> => {
    try {
      onlyLocal(request);
      return await run(await getService(), request, await context.params);
    } catch (error) {
      const known = userErrorOf(error);
      if (known) return json({ error: known.userError }, known.status);
      // Someone who left in the middle of an upload is no fault.
      if (!request.signal.aborted) console.error("[fern]", error);
      const body = { code: "worker", what: "Something went wrong in Fern Chord.", next: "Try again. If it keeps happening, restart the app." };
      return json({ error: body }, 500);
    }
  };
}

export function json(body: unknown, status = 200): Response {
  return Response.json(body, { status, headers: { ...PRIVATE, "Cache-Control": "no-store" } });
}

/** With this, the browser asks each time and gets the file again only when it changed. */
const CHECK = "private, no-cache";

/** A file as the worker wrote it. */
function storedFile(request: Request, file: StoredFile, type: string, cache: string): Response {
  const headers = { ...PRIVATE, "Cache-Control": cache, ETag: file.etag };
  const known = (request.headers.get("if-none-match") ?? "").split(",").map((tag) => tag.trim().replace(/^W\//, ""));
  if (known.includes(file.etag)) return new Response(null, { status: 304, headers });
  return new Response(file.body, { headers: { ...headers, "Content-Type": type } });
}

export const jsonFile = (request: Request, file: StoredFile) => storedFile(request, file, "application/json", CHECK);

/** The browser may keep a chunk for good only under an address that a new analysis gives up. */
export const flac = (request: Request, chunk: StoredFile, forGood: boolean) =>
  storedFile(request, chunk, "audio/flac", forGood ? "private, max-age=31536000, immutable" : CHECK);

export function eventStream(body: ReadableStream<Uint8Array>): Response {
  // "no-transform" keeps Next from compressing the stream, which would hold events back.
  return new Response(body, { headers: { ...PRIVATE, "Content-Type": "text/event-stream", "Cache-Control": "no-cache, no-transform", "X-Accel-Buffering": "no" } });
}

export async function readJson(request: Request, limit = 5_000_000): Promise<unknown> {
  const parts: Uint8Array[] = [];
  let size = 0;
  for await (const part of request.body ?? []) {
    size += part.length;
    if (size > limit) throw new ApiError("too-large", "This is too much to save at once.", "Undo some changes, then try again.");
    parts.push(part);
  }
  try {
    return JSON.parse(Buffer.concat(parts).toString("utf8"));
  } catch {
    throw badRequest("This request could not be read.");
  }
}
