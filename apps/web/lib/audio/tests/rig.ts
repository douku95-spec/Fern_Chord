import { loadStretchCore } from "../build-worklet.ts";
import { TimeMap, type LoopFrames } from "../time-map.ts";
import { TRACKS, type FromWorklet, type TrackName } from "../protocol.ts";
import { QUANTUM, Renderer } from "../renderer.ts";
import { chunkSamples, type Signal } from "../check/signals.ts";

export type MapMessage = Extract<FromWorklet, { type: "map" }>;

/** Runs the renderer without a browser, as fast as it goes. */
export async function rig(song: Signal, seconds: number, { loaded = true } = {}) {
  const map = new TimeMap();
  const maps: MapMessage[] = [];
  const renderer = new Renderer([await loadStretchCore(), await loadStretchCore()], (m) => {
    if (m.type !== "map") return;
    maps.push(m);
    map.push(m);
  });
  const totalFrames = Math.round(song.seconds * 44100);
  renderer.handle({ type: "song", totalFrames, chunkFrames: song.chunkFrames });
  const left = new Float32Array(Math.round((seconds * 44100) / QUANTUM) * QUANTUM);
  const right = new Float32Array(left.length);
  let frame = 0;
  let seq = 0;
  let wish = { playing: false, rate: 1, loop: null as LoopFrames | null };

  const chunk = (track: number, index: number) => {
    const mono = chunkSamples(song, track, index);
    const data = new Int16Array(mono.length * 2);
    data.set(mono);
    data.set(mono, mono.length);
    renderer.handle({ type: "chunk", track, index, data });
  };
  const weights = (on: Partial<Record<TrackName, number>>) => renderer.handle({ type: "weights", weights: TRACKS.map((t) => on[t] ?? 0) });
  if (loaded) for (const name of song.tracks) for (let i = 0; i * song.chunkFrames < totalFrames; i++) chunk(TRACKS.indexOf(name), i);
  weights({ mix: 1 });

  return {
    left,
    map,
    maps,
    chunk,
    weights,
    frame: () => frame,
    clear: () => renderer.clear(),
    set(change: Partial<typeof wish> & { jump?: number }) {
      wish = { playing: change.playing ?? wish.playing, rate: change.rate ?? wish.rate, loop: change.loop !== undefined ? change.loop : wish.loop };
      renderer.handle({ type: "transport", seq: ++seq, ...wish, jump: change.jump ?? null });
    },
    run(forSeconds: number) {
      const end = Math.min(left.length, frame + Math.round((forSeconds * 44100) / QUANTUM) * QUANTUM);
      for (; frame < end; frame += QUANTUM) renderer.process(left.subarray(frame, frame + QUANTUM), right.subarray(frame, frame + QUANTUM), frame);
    },
  };
}
