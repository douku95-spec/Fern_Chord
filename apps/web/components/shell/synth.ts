import { takeAudioFocus } from "../../lib/audio-focus.ts";
import type { Note } from "../../lib/glossary.ts";

/** Strength of each partial: enough upper ones for the ear to find low notes on a laptop speaker. */
const PARTIALS = [0, 1, 0.55, 0.34, 0.2, 0.12, 0.07, 0.04, 0.02];
const LEAD_IN = 0.06;
const RELEASE = 0.12;

/** A short tone that falls from one pitch to another: wood blocks and a bass drum. */
const TAPS = {
  click: { from: 1050, to: 1000, fade: 0.018 },
  accent: { from: 1700, to: 1600, fade: 0.024 },
  drum: { from: 150, to: 55, fade: 0.07 },
};

/** Examples that sound right now. */
let holders = 0;
let shared: { context: AudioContext; wave: PeriodicWave; noise: AudioBuffer } | null = null;

function open() {
  if (shared) return shared;
  const context = new AudioContext();
  const wave = context.createPeriodicWave(new Float32Array(PARTIALS.length), new Float32Array(PARTIALS));
  const noise = context.createBuffer(1, context.sampleRate / 4, context.sampleRate);
  const samples = noise.getChannelData(0);
  for (let i = 0; i < samples.length; i++) samples[i] = Math.random() * 2 - 1;
  return (shared = { context, wave, noise });
}

function fading(context: AudioContext, out: AudioNode, at: number, loud: number, fade: number): GainNode {
  const gain = context.createGain();
  gain.gain.setValueAtTime(0, at);
  gain.gain.linearRampToValueAtTime(loud, at + 0.004);
  gain.gain.setTargetAtTime(0, at + 0.004, fade);
  gain.connect(out);
  return gain;
}

function sound({ context, wave, noise }: ReturnType<typeof open>, note: Note, start: number, out: AudioNode): void {
  const at = start + note.at;
  if (note.voice === "tone") {
    const frequency = 440 * 2 ** ((note.midi! - 69 + (note.cents ?? 0) / 100) / 12);
    // Low strings ring longer than high ones.
    const gain = fading(context, out, at, note.loud * 0.24, Math.min(1.6, 180 / frequency + 0.45));
    const end = at + note.seconds;
    gain.gain.setTargetAtTime(0, Math.max(at + 0.01, end - RELEASE), RELEASE / 4);
    const filter = context.createBiquadFilter();
    filter.type = "lowpass";
    filter.Q.value = 0.4;
    filter.frequency.setValueAtTime(Math.min(9000, frequency * 9 + 900), at);
    filter.frequency.setTargetAtTime(Math.min(5000, frequency * 2.5 + 300), at, 0.25);
    filter.connect(gain);
    const string = context.createOscillator();
    string.setPeriodicWave(wave);
    string.frequency.value = frequency;
    string.connect(filter);
    string.start(at);
    string.stop(end + RELEASE);
    return;
  }
  if (note.voice === "brush") {
    const source = context.createBufferSource();
    source.buffer = noise;
    const high = context.createBiquadFilter();
    high.type = "highpass";
    high.frequency.value = 5000;
    source.connect(high).connect(fading(context, out, at, note.loud * 0.3, 0.03));
    source.start(at);
    source.stop(at + 0.2);
    return;
  }
  const { from, to, fade } = TAPS[note.voice];
  const body = context.createOscillator();
  body.frequency.setValueAtTime(from, at);
  body.frequency.exponentialRampToValueAtTime(to, at + 0.05);
  body.connect(fading(context, out, at, note.loud * (note.voice === "drum" ? 0.8 : 0.4), fade));
  body.start(at);
  body.stop(at + 0.5);
}

/**
 * Plays notes made on the spot. It has to follow a click or a key press. Returns
 * a stop function; `onTime` gets the seconds since the start, and null at the end.
 */
export function playNotes(notes: readonly Note[], seconds: number, onTime: (seconds: number | null) => void): () => void {
  const kit = open();
  const { context } = kit;
  let frame = 0;
  let over = false;

  const master = context.createGain();
  const limiter = context.createDynamicsCompressor();
  limiter.threshold.value = -8;
  limiter.ratio.value = 12;
  master.connect(limiter).connect(context.destination);

  const stop = () => {
    if (over) return;
    over = true;
    cancelAnimationFrame(frame);
    clearTimeout(timer);
    release();
    master.gain.setTargetAtTime(0, context.currentTime, 0.015);
    setTimeout(() => {
      master.disconnect();
      limiter.disconnect();
      // A context that runs keeps the sound card awake.
      if (holders === 0) void context.suspend();
    }, 120);
    holders -= 1;
    onTime(null);
  };
  const release = takeAudioFocus(stop);
  holders += 1;
  void context.resume();

  const start = context.currentTime + LEAD_IN;
  for (const note of notes) sound(kit, note, start, master);
  const follow = () => {
    onTime(Math.max(0, context.currentTime - start));
    frame = requestAnimationFrame(follow);
  };
  frame = requestAnimationFrame(follow);
  // Animation frames stop in a hidden tab, and a sound card can be missing, so the end does not depend on either.
  const timer = setTimeout(stop, (LEAD_IN + seconds + RELEASE) * 1000);
  return stop;
}
