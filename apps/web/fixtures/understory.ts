/**
 * "Understory": an invented 16-bar song in C major with four bars in A flat.
 * Bar 1 is the PRD's example: the guitar plays Em7, the bass holds C, the band
 * sounds Cmaj9. The voicings are written out so notes and names agree; the test
 * in tests/ checks that they do.
 */
import type { Chord, ChordEvent, ChordReading, Confidence, DerivedChart, KeyRegion, PitchedStem } from "../../../contracts/evidence.ts";
import type { Song } from "../lib/song.ts";

const PITCH: Record<string, number> = { C: 0, "C#": 1, Db: 1, D: 2, Eb: 3, E: 4, F: 5, "F#": 6, G: 7, Ab: 8, A: 9, Bb: 10, B: 11 };
/** Symbols whose text differs from the quality id in the contract. */
const QUALITY: Record<string, string> = { "": "maj", m: "min", "m(maj7)": "mMaj7", "m(add9)": "mAdd9" };

function parse(symbol: string): Chord {
  const [, root, rest, bass] = /^([A-G][b#]?)(.*?)(?:\/([A-G][b#]?))?$/.exec(symbol)!;
  return { root: PITCH[root!]!, quality: QUALITY[rest!] ?? rest!, bass: PITCH[bass ?? root!]! };
}

const read = (symbol: string, score: number): ChordReading => ({ chord: parse(symbol), symbol, score });

/** A single held note is not a chord: the reading is empty and bassPc names the note. */
const NO_CHORD: ChordReading = { chord: null, symbol: "N.C.", score: 1 };

const BPM = 84;
const BEATS_PER_BAR = 4;
const BARS = 16;
const beatSec = 60 / BPM;
const at = (bar: number, beat: number) => +(((bar - 1) * BEATS_PER_BAR + (beat - 1)) * beatSec).toFixed(3);

type Part = [symbol: string, midi: number[]];
interface Row {
  at: [bar: number, beat: number, beats: number];
  sounds: string;
  score: number;
  sure: Confidence;
  alternates: [symbol: string, score: number][];
  bass: number;
  guitar: Part;
  piano: Part;
  /** One note, or a chord. Left out when the lane rests. */
  other?: number | Part;
  shaky?: PitchedStem[];
}

const rows: Row[] = [
  { at: [1, 1, 4], sounds: "Cmaj9", score: 0.91, sure: "solid", alternates: [["Em7/C", 0.74], ["G6/C", 0.52], ["Cmaj7", 0.47]], bass: 36, guitar: ["Em7", [52, 55, 59, 62]], piano: ["G", [55, 59, 62]], other: ["E5", [64, 71]] },
  { at: [2, 1, 4], sounds: "Am9", score: 0.88, sure: "solid", alternates: [["Cmaj7/A", 0.71], ["Am7", 0.55]], bass: 33, guitar: ["Am7", [45, 52, 55, 60]], piano: ["C/E", [64, 67, 72]], other: ["E5", [64, 71]] },
  { at: [3, 1, 2], sounds: "Fmaj9", score: 0.86, sure: "solid", alternates: [["Am7/F", 0.7], ["Fmaj7", 0.58]], bass: 41, guitar: ["Am7", [57, 60, 64, 67]], piano: ["Am/C", [60, 64, 69]], other: ["C5", [72, 79]] },
  { at: [3, 3, 2], sounds: "Fm6", score: 0.72, sure: "likely", alternates: [["Dm7b5/F", 0.66], ["Fm", 0.49]], bass: 41, guitar: ["Fm", [53, 56, 60, 65]], piano: ["Ddim", [62, 65, 68]], other: 72 },
  { at: [4, 1, 2], sounds: "Em7", score: 0.84, sure: "solid", alternates: [["G6/E", 0.69], ["Em", 0.4]], bass: 40, guitar: ["G", [55, 59, 62, 67]], piano: ["Em7", [52, 55, 59, 62]], other: ["E5", [64, 71]] },
  { at: [4, 3, 2], sounds: "A7b9", score: 0.7, sure: "likely", alternates: [["C#dim7/A", 0.63], ["A7", 0.57]], bass: 33, guitar: ["A7", [45, 52, 55, 61]], piano: ["C#dim7", [61, 64, 67, 70]], other: 70, shaky: ["piano"] },
  { at: [5, 1, 4], sounds: "Dm9", score: 0.9, sure: "solid", alternates: [["Fmaj7/D", 0.73], ["Dm7", 0.56]], bass: 38, guitar: ["Dm7", [50, 57, 60, 65]], piano: ["Fmaj7", [53, 57, 60, 64]], other: ["A5", [69, 76]] },
  { at: [6, 1, 2], sounds: "G13sus4", score: 0.68, sure: "likely", alternates: [["Dm9/G", 0.65], ["Fmaj7/G", 0.6], ["G9sus4", 0.51]], bass: 31, guitar: ["F", [53, 57, 60]], piano: ["Dm7", [62, 65, 69, 72]], other: 76 },
  { at: [6, 3, 2], sounds: "G13b9", score: 0.71, sure: "likely", alternates: [["G7b9", 0.64], ["Bdim7/G", 0.55], ["G7", 0.42]], bass: 31, guitar: ["G7", [55, 59, 62, 65]], piano: ["Bdim7", [59, 62, 65, 68]], other: 76 },
  { at: [7, 1, 4], sounds: "Cadd9/E", score: 0.83, sure: "solid", alternates: [["C/E", 0.61]], bass: 40, guitar: ["Cadd9", [48, 52, 55, 62]], piano: ["C", [60, 64, 67]], other: ["G5", [67, 74]] },
  { at: [8, 1, 2], sounds: "Bb13#11", score: 0.48, sure: "unsure", alternates: [["C7/Bb", 0.46], ["Bb7#11", 0.41], ["Bb9", 0.33]], bass: 34, guitar: ["Bb7", [46, 53, 56, 62]], piano: ["C", [60, 64, 67]], other: 68, shaky: ["guitar"] },
  { at: [8, 3, 2], sounds: "Eb9sus4", score: 0.74, sure: "likely", alternates: [["Bbm7/Eb", 0.7], ["Db/Eb", 0.58]], bass: 39, guitar: ["Db", [49, 53, 56]], piano: ["Bbm7", [58, 61, 65, 68]] },
  { at: [9, 1, 4], sounds: "Abmaj9", score: 0.89, sure: "solid", alternates: [["Cm7/Ab", 0.73], ["Abmaj7", 0.57]], bass: 32, guitar: ["Cm7", [48, 55, 58, 63]], piano: ["Ab", [56, 60, 63]], other: ["Eb5", [63, 70]] },
  { at: [10, 1, 4], sounds: "Dbmaj7#11", score: 0.73, sure: "likely", alternates: [["Fm(add9)/Db", 0.62], ["Dbmaj7", 0.59]], bass: 37, guitar: ["Dbmaj7", [49, 56, 60, 65]], piano: ["Fm", [53, 56, 60]], other: 67 },
  { at: [11, 1, 2], sounds: "Bbm11", score: 0.82, sure: "solid", alternates: [["Dbmaj9/Bb", 0.68], ["Bbm9", 0.6]], bass: 34, guitar: ["Bbm7", [46, 53, 56, 61]], piano: ["Dbmaj7", [61, 65, 68, 72]], other: 75 },
  { at: [11, 3, 2], sounds: "Eb13", score: 0.75, sure: "likely", alternates: [["Eb9", 0.66], ["Gm7b5/Eb", 0.54]], bass: 39, guitar: ["Eb7", [51, 55, 58, 61]], piano: ["Gm7b5", [55, 58, 61, 65]], other: 72 },
  { at: [12, 1, 2], sounds: "Dm7b5", score: 0.81, sure: "solid", alternates: [["Fm6/D", 0.7]], bass: 38, guitar: ["Dm7b5", [50, 56, 60, 65]], piano: ["Fm", [65, 68, 72]] },
  { at: [12, 3, 2], sounds: "G7#9b13", score: 0.44, sure: "unsure", alternates: [["G7#9", 0.43], ["Eb/G", 0.38], ["G7alt", 0.36]], bass: 31, guitar: ["G7#9", [55, 59, 65, 70]], piano: ["Eb", [63, 67, 70]], shaky: ["guitar", "piano"] },
  { at: [13, 1, 4], sounds: "C6/9", score: 0.85, sure: "solid", alternates: [["Am11/C", 0.69], ["C6", 0.55]], bass: 36, guitar: ["C6/9", [48, 52, 57, 62]], piano: ["Am7", [57, 60, 64, 67]], other: ["G5", [67, 74]] },
  { at: [14, 1, 2], sounds: "Fmaj7", score: 0.9, sure: "solid", alternates: [["Am/F", 0.71], ["F", 0.45]], bass: 41, guitar: ["F", [53, 57, 60, 65]], piano: ["Am", [57, 60, 64]], other: 76 },
  { at: [14, 3, 2], sounds: "F#dim7", score: 0.76, sure: "likely", alternates: [["D7b9/F#", 0.62], ["D7/F#", 0.51]], bass: 42, guitar: ["F#dim7", [54, 57, 60, 63]], piano: ["Adim7", [57, 60, 63, 66]], other: 75 },
  { at: [15, 1, 2], sounds: "C/G", score: 0.87, sure: "solid", alternates: [], bass: 31, guitar: ["C", [48, 52, 55, 60]], piano: ["C/E", [64, 67, 72]], other: 67 },
  { at: [15, 3, 1], sounds: "G7sus4", score: 0.79, sure: "solid", alternates: [["Csus4/G", 0.52]], bass: 31, guitar: ["G7sus4", [55, 60, 62, 65]], piano: ["Csus2", [60, 62, 67]], other: 67 },
  { at: [15, 4, 1], sounds: "G7", score: 0.88, sure: "solid", alternates: [["Bdim/G", 0.61], ["G", 0.5]], bass: 31, guitar: ["G7", [55, 59, 62, 65]], piano: ["Bdim", [59, 62, 65]], other: 67 },
  { at: [16, 1, 2], sounds: "Cmaj7", score: 0.92, sure: "solid", alternates: [["Em/C", 0.66], ["C", 0.5]], bass: 36, guitar: ["Em", [52, 55, 59]], piano: ["C", [60, 64, 67]], other: ["E5", [64, 71]] },
];

const span = ([bar, beat, beats]: Row["at"]) => ({ start: at(bar, beat), end: at(bar, beat + beats) });

function combined(row: Row): ChordEvent {
  const reading = read(row.sounds, row.score);
  const other = typeof row.other === "number" ? [row.other] : row.other?.[1];
  return {
    ...span(row.at),
    reading,
    alternates: row.alternates.map(([symbol, score]) => read(symbol, score)),
    confidence: row.sure,
    bassPc: row.bass % 12,
    notesHeard: { guitar: row.guitar[1], piano: row.piano[1], bass: [row.bass], ...(other ? { other } : {}) },
  };
}

/** The naming rules keep Em7 and G6, or Dm7b5 and Fm6, as readings of the same notes. */
function sameNotes({ chord }: ChordReading): ChordReading[] {
  if (!chord || chord.bass !== chord.root) return [];
  const names = ["C", "Db", "D", "Eb", "E", "F", "F#", "G", "Ab", "A", "Bb", "B"];
  const twin = chord.quality === "m7" ? "6" : chord.quality === "m7b5" ? "m6" : null;
  return twin ? [read(`${names[(chord.root + 3) % 12]}${twin}/${names[chord.root]}`, 0.58)] : [];
}

function lane(stem: PitchedStem, part: (row: Row) => number | Part | undefined): ChordEvent[] {
  const events: ChordEvent[] = [];
  for (const row of rows) {
    const heard = part(row);
    if (heard === undefined) continue;
    const midi = typeof heard === "number" ? [heard] : heard[1];
    const { start, end } = span(row.at);
    const previous = events.at(-1);
    if (previous?.end === start && previous.notesHeard[stem]?.join() === midi.join()) {
      previous.end = end;
      continue;
    }
    const reading = typeof heard === "number" ? NO_CHORD : read(heard[0], 0.85);
    events.push({
      start,
      end,
      reading,
      alternates: sameNotes(reading),
      confidence: row.shaky?.includes(stem) ? "unsure" : "solid",
      bassPc: midi[0]! % 12,
      notesHeard: { [stem]: midi },
    });
  }
  return events;
}

const closing: ChordEvent = { start: at(16, 3), end: at(17, 1), reading: NO_CHORD, alternates: [], confidence: "solid", bassPc: null, notesHeard: {} };

const keys: KeyRegion[] = [
  { start: at(1, 1), end: at(9, 1), tonic: 0, mode: "major" },
  { start: at(9, 1), end: at(13, 1), tonic: 8, mode: "major" },
  { start: at(13, 1), end: at(17, 1), tonic: 0, mode: "major" },
];

const chart: DerivedChart = {
  schemaVersion: 1,
  keys,
  lanes: {
    combined: [...rows.map(combined), closing],
    guitar: lane("guitar", (r) => r.guitar),
    piano: lane("piano", (r) => r.piano),
    bass: lane("bass", (r) => r.bass),
    other: lane("other", (r) => r.other),
  },
};

const PEAKS_PER_SECOND = 24;

/** A made-up level curve: drum hits on the beat, a swell per bar, a fade at the end. */
function drawPeaks(duration: number): number[] {
  let seed = 7;
  const noise = () => (seed = (seed * 16807) % 2147483647) / 2147483647;
  return Array.from({ length: Math.floor(duration * PEAKS_PER_SECOND) }, (_, i) => {
    const beat = i / PEAKS_PER_SECOND / beatSec;
    const bar = beat / BEATS_PER_BAR;
    const inBeat = beat % 1;
    const accent = Math.floor(beat) % 2 === 0 ? 0.42 : 0.55;
    const hit = accent * Math.exp(-inBeat * 5) + 0.2 * Math.exp(-((inBeat + 0.5) % 1) * 7);
    const body = 0.2 + 0.1 * Math.sin((bar % 1) * Math.PI) + (bar >= 8 && bar < 12 ? 0.12 : 0) + Math.min(0.08, bar * 0.02);
    const fade = bar > 15.5 ? Math.max(0.04, 1 - (bar - 15.5) * 2) : 1;
    return +Math.min(1, (hit + body) * (0.78 + noise() * 0.4) * fade).toFixed(2);
  });
}

const durationSec = at(17, 1);

export const understory: Song = {
  title: "Understory",
  source: { fileName: "understory.wav", sha256: "", durationSec, tuningCents: 4 },
  rhythm: {
    tempoBpm: BPM,
    beatsPerBar: BEATS_PER_BAR,
    beats: Array.from({ length: BARS * BEATS_PER_BAR }, (_, i) => ({ time: at(1, i + 1), beatInBar: (i % BEATS_PER_BAR) + 1 })),
  },
  chart,
  peaks: drawPeaks(durationSec),
  peaksPerSecond: PEAKS_PER_SECOND,
};
