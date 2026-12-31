/** One thing sounds at a time: a glossary example pauses the song, and the song stops an example. */
let holder: { stop: () => void } | null = null;

/** Call right before making sound. Returns a function to call when the sound has ended. */
export function takeAudioFocus(stop: () => void): () => void {
  const mine = { stop };
  const before = holder;
  holder = mine;
  before?.stop();
  return () => {
    if (holder === mine) holder = null;
  };
}
