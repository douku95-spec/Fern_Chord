/**
 * A playhead without sound. Phase 1 replaces the clock with the audio engine
 * and keeps this interface.
 */
export interface Transport {
  readonly duration: number;
  time: () => number;
  playing: () => boolean;
  toggle: () => void;
  seek: (time: number) => void;
  subscribe: (listener: () => void) => () => void;
}

export function createTransport(duration: number): Transport {
  let time = 0;
  let playing = false;
  let last = 0;
  let handle = 0;
  const listeners = new Set<() => void>();
  const notify = () => listeners.forEach((l) => l());

  const frame = (now: number) => {
    if (!playing) return;
    time = Math.min(duration, time + Math.max(0, now - last) / 1000);
    last = now;
    if (time >= duration) playing = false;
    notify();
    handle = requestAnimationFrame(frame);
  };

  return {
    duration,
    time: () => time,
    playing: () => playing,
    toggle() {
      playing = !playing;
      cancelAnimationFrame(handle);
      if (playing) {
        if (time >= duration) time = 0;
        last = performance.now();
        handle = requestAnimationFrame(frame);
      }
      notify();
    },
    seek(next) {
      time = Math.min(duration, Math.max(0, next));
      notify();
    },
    subscribe(listener) {
      listeners.add(listener);
      return () => listeners.delete(listener);
    },
  };
}
