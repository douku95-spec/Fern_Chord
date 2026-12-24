/** The audio worklet around the renderer. `build-worklet.ts` puts it in one file with everything it needs. */
import { SAMPLE_RATE, type FromWorklet, type ToWorklet } from "./protocol.ts";
import { QUANTUM, Renderer, type StretchCore } from "./renderer.ts";
import { Resampler } from "./resampler.ts";

declare const currentFrame: number;
declare const sampleRate: number;
declare class AudioWorkletProcessor {
  readonly port: MessagePort;
}
declare function registerProcessor(name: string, processor: new () => AudioWorkletProcessor): void;
/** Signalsmith Stretch, placed in front of this file by the build. */
declare const createStretchCore: () => Promise<StretchCore>;

class FernPlayer extends AudioWorkletProcessor {
  #renderer: Renderer | null = null;
  #resampler: Resampler | null = null;
  #early: ToWorklet[] = [];
  /** Quanta left to run once the page is done with this player, so the sound does not end in a click. */
  #left = Infinity;
  /** The frame the next call should have, and how many the clock has jumped over so far. */
  #next = -1;
  #skipped = 0;

  constructor() {
    super();
    const post = (message: FromWorklet, transfer: ArrayBufferLike[] = []) => {
      if (message.type === "map") message.frame += (this.#skipped * SAMPLE_RATE) / sampleRate;
      this.port.postMessage(message, transfer as Transferable[]);
    };
    this.port.onmessage = ({ data }: MessageEvent<ToWorklet>) => {
      if (data.type === "dispose") {
        this.#left = 8;
        this.#renderer?.clear();
        post({ type: "disposed" });
      } else if (this.#renderer) this.#renderer.handle(data);
      else this.#early.push(data);
    };
    Promise.all([createStretchCore(), createStretchCore()]).then(
      (cores) => {
        if (this.#left < Infinity) return;
        for (const core of cores) core._main();
        const renderer = new Renderer(cores, post);
        this.#renderer = renderer;
        if (sampleRate !== SAMPLE_RATE) this.#resampler = new Resampler(sampleRate, (left, right, frame) => renderer.process(left, right, frame));
        for (const message of this.#early.splice(0)) this.#renderer.handle(message);
        post({ type: "ready" });
      },
      (error) => post({ type: "failed", message: String(error) }),
    );
  }

  process(_inputs: Float32Array[][], [output]: Float32Array[][]): boolean {
    const [left, right] = output!;
    // After a hiccup, under heavy load, the clock jumps ahead but the sound goes on where it was.
    if (this.#next >= 0 && currentFrame !== this.#next) {
      const frame = this.#next - this.#skipped;
      this.#skipped += currentFrame - this.#next;
      this.#renderer?.restate(Math.round((frame * SAMPLE_RATE) / sampleRate));
    }
    this.#next = currentFrame + left!.length;
    const frame = currentFrame - this.#skipped;
    if (this.#resampler) this.#resampler.process(left!, right!, frame);
    else if (this.#renderer) {
      for (let i = 0; i < left!.length; i += QUANTUM) this.#renderer.process(left!.subarray(i, i + QUANTUM), right!.subarray(i, i + QUANTUM), frame + i);
    }
    return this.#left-- > 0;
  }
}

registerProcessor("fern-player", FernPlayer);
