import { wrap, type LoopFrames } from "./time-map.ts";

export interface WantedChunk {
  index: number;
  /** Frames of song until it is needed. */
  distance: number;
}

/** Read before the place itself: a stretch block, or the overlap where a loop closes. */
const LEAD_IN = 6400;

/** The chunks to have in memory around a place in the song, following the loop. Everything else can go. */
export function wantedChunks(at: number, ahead: number, behind: number, loop: LoopFrames | null, totalFrames: number, chunkFrames: number): WantedChunk[] {
  const wanted = new Map<number, number>();
  const last = Math.ceil(totalFrames / chunkFrames) - 1;
  const add = (s: number, distance: number) => {
    const index = Math.min(last, Math.max(0, Math.floor(s / chunkFrames)));
    wanted.set(index, Math.min(distance, wanted.get(index) ?? Infinity));
  };
  const active = loop && at < loop.end ? loop : null;
  // Once round the loop is enough: after that the chunks repeat.
  const end = active ? Math.min(at + ahead, active.end + (active.end - active.start)) : at + ahead;
  for (let u = at; u < end; ) {
    const s = wrap(u, active);
    if (s >= totalFrames) break;
    add(s, u - at);
    u += Math.min((Math.floor(s / chunkFrames) + 1) * chunkFrames, active?.end ?? Infinity) - s;
  }
  add(at - LEAD_IN, chunkFrames);
  if (active) {
    add(active.start - LEAD_IN, active.end - at);
    add(active.start, active.end - at);
  }
  for (let s = at - LEAD_IN; s > at - behind; s -= chunkFrames) add(Math.max(at - behind, s - chunkFrames), ahead + at - s);
  return [...wanted].map(([index, distance]) => ({ index, distance })).sort((a, b) => a.distance - b.distance);
}
