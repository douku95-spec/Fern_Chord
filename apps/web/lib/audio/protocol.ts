import type { StemName } from "../../../../contracts/evidence.ts";
import type { LoopFrames, Segment } from "./time-map.ts";

export type TrackName = "mix" | StemName;

/** A track's place in this list is its number in worklet messages. */
export const TRACKS: readonly TrackName[] = ["mix", "vocals", "drums", "bass", "guitar", "piano", "other"];

export const SAMPLE_RATE = 44100;

/** Audio that must be there before sound starts at a new place, in frames, so it does not stop again at once. */
export const START_FRAMES = 12000;

export type ToWorklet =
  | { type: "song"; totalFrames: number; chunkFrames: number }
  /** `data` holds the left channel, then the right. */
  | { type: "chunk"; track: number; index: number; data: Int16Array }
  | { type: "drop"; track: number; index: number }
  /** One factor per track. Taken up once the tracks it needs are there. */
  | { type: "weights"; weights: number[] }
  /** The whole wish each time. A null jump means: carry on from where you are. */
  | { type: "transport"; seq: number; playing: boolean; rate: number; loop: LoopFrames | null; jump: number | null }
  | { type: "dispose" };

export type FromWorklet =
  | { type: "ready" }
  | { type: "failed"; message: string }
  /** `seq` is the newest transport message this follows. */
  | ({ type: "map"; seq: number; waiting: boolean; ended: boolean } & Segment)
  | { type: "tick" }
  /** Buffers come back so the page can use them again. */
  | { type: "dropped"; data: Int16Array }
  /** Every buffer is back. The context can be closed. */
  | { type: "disposed" };
