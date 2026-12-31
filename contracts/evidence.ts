/**
 * Fern Chord shared contract, version 1.
 *
 * The worker writes Evidence. The theory engine reads Evidence and writes a
 * DerivedChart. The benchmark reads both, plus its own Truth files.
 * All times are seconds from the start of the decoded audio. Pitch classes are
 * 0-11 with C = 0. MIDI note 60 is middle C (C4).
 */

export type StemName = "vocals" | "drums" | "bass" | "guitar" | "piano" | "other";
export type PitchedStem = Exclude<StemName, "drums">;
/** "combined" is the whole band; the rest are one lane per harmonic instrument. */
export type LaneName = "combined" | "guitar" | "piano" | "bass" | "other" | "vocals";

export interface NoteEvent {
  start: number;
  end: number;
  midi: number;
  /** Loudness or model amplitude, 0 to 1. */
  velocity: number;
}

export interface Beat {
  time: number;
  /** 1-based position in the bar; 1 is the downbeat. */
  beatInBar: number;
}

export interface SketchSegment {
  start: number;
  end: number;
  /** Harte label from the chord model, for example "D:min7/b3" or "N". */
  label: string;
  /** 0 to 1, or null when the model gives none. */
  confidence: number | null;
}

export interface StemInfo {
  /** False when the stem is effectively silent or only bleed. Hides its lane. */
  present: boolean;
  /** RMS level relative to the full mix, in dB. */
  relativeDb: number;
  /** Path relative to the evidence file, or null when not kept. */
  file: string | null;
}

export interface StageTiming {
  stage: "decode" | "rhythm" | "sketch" | "stems" | "notes" | "store";
  seconds: number;
  /** Peak GPU memory in MB, or null when the stage ran on the CPU. */
  peakVramMb: number | null;
  model: string | null;
}

export interface Evidence {
  schemaVersion: 1;
  source: {
    fileName: string;
    sha256: string;
    durationSec: number;
    /** Offset of the recording from A440, in cents. */
    tuningCents: number;
  };
  rhythm: {
    beats: Beat[];
    tempoBpm: number;
    /** Most common beats per bar. */
    beatsPerBar: number;
  };
  /** One entry per chord model run on the full mix. The first is the quick sketch. */
  sketches: { model: string; segments: SketchSegment[] }[];
  /** Null until the second (per-instrument) pass is done. */
  stems: Record<StemName, StemInfo> | null;
  /** Null until the second pass is done. */
  notes: Record<PitchedStem, NoteEvent[]> | null;
  timings: StageTiming[];
  warnings: string[];
}

export type DetailLevel = "simple" | "standard" | "deep";
export type Confidence = "solid" | "likely" | "unsure";

/** quality is an id from chord-qualities.json. "N.C." is represented by a null Chord. */
export interface Chord {
  root: number;
  quality: string;
  /** Pitch class of the bass; equal to root when there is no slash. */
  bass: number;
}

export interface ChordReading {
  chord: Chord | null;
  /** Rendered in the default notation, spelled for the local key. */
  symbol: string;
  /** 0 to 1, comparable within one event. */
  score: number;
}

export interface ChordEvent {
  start: number;
  end: number;
  /** Best reading at Deep detail. Lower levels are derived from it, never stored. */
  reading: ChordReading;
  /** Up to three, best first, never repeating the main reading. */
  alternates: ChordReading[];
  confidence: Confidence;
  bassPc: number | null;
  /** MIDI notes heard during the event, per stem. */
  notesHeard: Partial<Record<PitchedStem, number[]>>;
}

export interface KeyRegion {
  start: number;
  end: number;
  tonic: number;
  mode: "major" | "minor";
  /** Which name to use where a key has two: F sharp or G flat major, D sharp or E flat minor. Absent means the usual one. */
  spelling?: "sharp" | "flat";
}

export interface DerivedChart {
  schemaVersion: 1;
  keys: KeyRegion[];
  /** Absent lanes are left out. "combined" is always there. */
  lanes: Partial<Record<LaneName, ChordEvent[]>> & { combined: ChordEvent[] };
}

export interface DeriveOptions {
  /** L6: vocals are left out of the harmony unless this is true. */
  includeVocals?: boolean;
  /** Which evidence to use. "auto" uses notes when present, else the sketch. */
  source?: "auto" | "notes" | "sketch";
}

/** Benchmark ground truth for one song. */
export interface Truth {
  schemaVersion: 1;
  id: string;
  title: string;
  lens: "jazz" | "prog" | "math" | "pop";
  origin: "synthetic" | "owner";
  /** Path relative to the truth file. */
  audio: string;
  keys: KeyRegion[];
  beats: Beat[];
  chords: TruthChord[];
  /** Synthetic songs only: exact notes, and the chord each instrument plays alone. */
  notes?: Partial<Record<PitchedStem, NoteEvent[]>>;
  laneChords?: Partial<Record<LaneName, TruthChord[]>>;
}

export interface TruthChord {
  start: number;
  end: number;
  chord: Chord | null;
  /** Human-readable, for example "Cmaj9/E". */
  symbol: string;
  /** Other readings that count as correct. */
  alternates: (Chord | null)[];
}
