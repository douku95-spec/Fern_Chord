/** All positions here are whole or fractional frames of the song, at 44.1 kHz. */

export interface LoopFrames {
  start: number;
  /** First frame after the loop. */
  end: number;
}

/**
 * From output frame `frame` on, the song runs from `u` at `rate`. `u` is
 * unrolled: with a loop it keeps growing past the loop end instead of jumping
 * back, and `wrap` turns it into a place in the song.
 */
export interface Segment {
  frame: number;
  u: number;
  rate: number;
  loop: LoopFrames | null;
}

export function wrap(u: number, loop: LoopFrames | null): number {
  if (!loop || u < loop.end) return u;
  return loop.start + ((u - loop.end) % (loop.end - loop.start));
}

/** Which place in the song belongs to which output frame. Shared by the worklet and the page. */
export class TimeMap {
  #segments: Segment[] = [];

  /** Replaces whatever was planned from `segment.frame` on. */
  push(segment: Segment) {
    while (this.#segments.length && this.#segments.at(-1)!.frame >= segment.frame) this.#segments.pop();
    this.#segments.push(segment);
    if (this.#segments.length > 64) this.#segments.shift();
  }

  clear() {
    this.#segments.length = 0;
  }

  at(frame: number): number | null {
    const s = this.#segments[this.#indexAt(frame)];
    return s ? wrap(s.u + Math.max(0, frame - s.frame) * s.rate, s.loop) : null;
  }

  /** The same plan, starting at `frame`. */
  from(frame: number): Segment[] {
    const [now, ...later] = this.#segments.slice(Math.max(0, this.#indexAt(frame)));
    if (!now) return [];
    return [{ ...now, frame: Math.max(frame, now.frame), u: this.at(frame)! }, ...later];
  }

  #indexAt(frame: number): number {
    let i = this.#segments.length - 1;
    while (i > 0 && this.#segments[i]!.frame > frame) i--;
    return i;
  }
}
