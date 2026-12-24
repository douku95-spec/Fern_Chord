import { chordTones, parseChord, type Evidence, type NoteEvent, type PitchedStem, type StemName } from "../src/index.ts";

/** Small deterministic random source, so a failing test fails every time. */
export function random(seed: number): () => number {
  let state = seed;
  return () => {
    state = (state + 0x6d2b79f5) | 0;
    let t = Math.imul(state ^ (state >>> 15), 1 | state);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/** Close voicing of a chord symbol from C4 up, slash bass left out. */
export function voicing(symbol: string, from = 60): number[] {
  const read = parseChord(symbol);
  if (!read.ok || !read.chord) return [];
  return chordTones(read.chord).map((t) => from + ((t.pc - from) % 12 + 12) % 12).sort((a, b) => a - b);
}

export interface Part {
  /** Chord symbols with their length in beats. */
  chords: [symbol: string, beats: number][];
  /** "held" plays the whole chord; "arpeggio" one note per half beat. */
  style?: "held" | "arpeggio";
  velocity?: number;
  from?: number;
}

export interface Song {
  bpm?: number;
  beatsPerBar?: number;
  parts: Partial<Record<Exclude<PitchedStem, "bass">, Part>>;
  /** Bass notes as MIDI numbers with their length in beats; 0 is a rest. */
  bass?: [midi: number, beats: number][];
  sketch?: [label: string, beats: number][];
  notesReady?: boolean;
}

export function makeEvidence(song: Song): Evidence {
  const beat = 60 / (song.bpm ?? 120);
  const beatsPerBar = song.beatsPerBar ?? 4;
  const notes: Record<PitchedStem, NoteEvent[]> = { vocals: [], bass: [], guitar: [], piano: [], other: [] };
  let length = 0;
  for (const [stem, part] of Object.entries(song.parts) as [PitchedStem, Part][]) {
    let at = 0;
    for (const [symbol, beats] of part.chords) {
      const tones = voicing(symbol, part.from ?? 60);
      const velocity = part.velocity ?? 0.7;
      if (part.style === "arpeggio") {
        for (let i = 0; i < beats * 2 && tones.length; i++) {
          notes[stem].push({ start: (at + i / 2) * beat, end: (at + (i + 1) / 2) * beat, midi: tones[i % tones.length]!, velocity });
        }
      } else for (const midi of tones) notes[stem].push({ start: at * beat, end: (at + beats) * beat - 0.02, midi, velocity });
      at += beats;
    }
    length = Math.max(length, at);
  }
  let at = 0;
  for (const [midi, beats] of song.bass ?? []) {
    if (midi) notes.bass.push({ start: at * beat, end: (at + beats) * beat - 0.02, midi, velocity: 0.8 });
    at += beats;
  }
  length = Math.max(length, at);
  let when = 0;
  const segments = (song.sketch ?? []).map(([label, beats]) => {
    const start = when * beat;
    when += beats;
    return { start, end: when * beat, label, confidence: null };
  });
  length = Math.max(length, when);
  const stem = (name: StemName) => {
    const present = name !== "drums" && notes[name].length > 0;
    return { present, relativeDb: present ? -8 : -60, file: null };
  };
  const ready = song.notesReady ?? true;
  return {
    schemaVersion: 1,
    source: { fileName: "song.wav", sha256: "0", durationSec: length * beat, tuningCents: 0 },
    rhythm: {
      beats: Array.from({ length }, (_, i) => ({ time: i * beat, beatInBar: (i % beatsPerBar) + 1 })),
      tempoBpm: 60 / beat,
      beatsPerBar,
    },
    sketches: segments.length ? [{ model: "test", segments }] : [],
    stems: ready
      ? { vocals: stem("vocals"), drums: stem("drums"), bass: stem("bass"), guitar: stem("guitar"), piano: stem("piano"), other: stem("other") }
      : null,
    notes: ready ? notes : null,
    timings: [],
    warnings: [],
  };
}
