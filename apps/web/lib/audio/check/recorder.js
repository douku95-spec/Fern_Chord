// Loaded before the player, so the check can make the audio thread pass it over.
let passOverUntil = 0;
const register = registerProcessor;
globalThis.registerProcessor = (name, Type) =>
  register(
    name,
    name !== "fern-player"
      ? Type
      : class extends Type {
          process(inputs, outputs) {
            return currentFrame < passOverUntil || super.process(inputs, outputs);
          }
        },
  );

/** Copies what passes through to the page, with the output frame of each piece. */
registerProcessor(
  "recorder",
  class extends AudioWorkletProcessor {
    constructor() {
      super();
      this.data = new Float32Array(4096);
      this.at = 0;
      this.next = 0;
    }
    flush() {
      if (this.at) this.port.postMessage({ frame: this.next - this.at, data: this.data.slice(0, this.at) });
      this.at = 0;
    }
    process([input], [output]) {
      const x = input[0];
      if (currentFrame !== this.next) this.flush();
      if (x) {
        output.forEach((channel, c) => channel.set(input[c] ?? x));
        this.data.set(x, this.at);
      } else this.data.fill(0, this.at, this.at + 128);
      this.at += 128;
      this.next = currentFrame + 128;
      if (this.at === this.data.length) this.flush();
      return true;
    }
  },
);

/** Holds up the whole audio thread once, as a busy computer does. */
registerProcessor(
  "hog",
  class extends AudioWorkletProcessor {
    process() {
      const end = Date.now() + 500;
      while (Date.now() < end);
      return false;
    }
  },
);

/** For half a second the clock runs on and the player is not called, as seen in Edge under heavy load. */
registerProcessor(
  "skip",
  class extends AudioWorkletProcessor {
    process() {
      passOverUntil = currentFrame + sampleRate / 2;
      return false;
    }
  },
);
