/** Every theory word the screens use. `Term` shows the definition and plays the example. */
export type TermId =
  | "triad" | "seventh" | "diminished" | "half-diminished" | "augmented" | "extension" | "suspended" | "added-note" | "power-chord" | "slash-chord" | "alternate-reading" | "no-chord"
  | "root" | "bass-note" | "chord-tone" | "degree" | "harmony"
  | "key" | "mode" | "scale" | "major" | "minor" | "function" | "tonic" | "subdominant" | "dominant" | "outside-key"
  | "beat" | "bar" | "section" | "downbeat" | "time-signature" | "tempo" | "pickup"
  | "transpose" | "capo" | "tuning-offset" | "semitone" | "stem";

export interface Note {
  /** Seconds from the start of the example. */
  at: number;
  seconds: number;
  /** "tone" is plucked strings or a soft piano; the others have no pitch of their own. */
  voice: "tone" | "click" | "accent" | "drum" | "brush";
  /** MIDI number; only tones have one. */
  midi?: number;
  /** Hundredths of a semitone on top of it. */
  cents?: number;
  /** 0 to 1. */
  loud: number;
}

/** A part of an example. Its label lights up while it sounds. */
export interface Step {
  label: string;
  /** The label is a chord symbol, in plain signs, and is drawn in the notation from Settings. */
  chord?: true;
  at: number;
}

export interface Example {
  steps: readonly Step[];
  notes: readonly Note[];
  seconds: number;
}

export interface Entry {
  name: string;
  /** Other words that people look for it with. */
  also: string;
  /** One sentence that a beginner understands and a musician agrees with. */
  says: string;
  example: Example;
}

// --- Writing examples --------------------------------------------------------

interface Part {
  label: string;
  chord?: true;
  seconds: number;
  notes: Note[];
}

const tone = (midi: number, at: number, seconds: number, loud = 0.7, cents = 0): Note => ({ at, seconds, voice: "tone", midi, loud, cents });
const tap = (voice: "click" | "accent" | "drum" | "brush", at: number, loud = 0.7): Note => ({ at, seconds: 0.1, voice, loud });

/** Notes that start together, low to high, with the slight spread of a hand on strings. */
const strum = (midis: readonly number[], at: number, seconds: number, loud = 0.7): Note[] => midis.map((m, i) => tone(m, at + i * 0.012, seconds - i * 0.012, loud));

/** One chord symbol and the notes that sound for it. */
const chord = (label: string, midis: readonly number[], seconds = 1.6): Part => ({ label, chord: true, seconds, notes: strum(midis, 0, seconds) });
const words = (label: string, seconds: number, notes: Note[]): Part => ({ label, seconds, notes });

/** `count` beats of `length` seconds, the first of each bar stressed when bars are given. */
const count = (label: string, beats: number, length: number, perBar = 0): Part =>
  words(label, beats * length, Array.from({ length: beats }, (_, i) => tap(perBar && i % perBar === 0 ? "accent" : "click", i * length)));

function play(...parts: Part[]): Example {
  let at = 0;
  const steps: Step[] = [];
  const notes: Note[] = [];
  for (const part of parts) {
    steps.push({ label: part.label, at, ...(part.chord && { chord: true as const }) });
    for (const note of part.notes) notes.push({ ...note, at: at + note.at });
    at += part.seconds;
  }
  return { steps, notes, seconds: at };
}

/** Numbered beats, one step each, so that the count can be followed by eye. */
const numbered = (bars: number, perBar: number, length: number): Part[] =>
  Array.from({ length: bars * perBar }, (_, i) => {
    const first = i % perBar === 0;
    return words(String((i % perBar) + 1), length, first ? [tap("accent", 0, 0.9), ...strum([48, 64, 67, 72], 0, length * perBar, 0.4)] : [tap("click", 0, 0.5)]);
  });

function groove(beat: number): Note[] {
  return [0, 1, 2, 3].flatMap((i) => [tap(i % 2 ? "brush" : "drum", i * beat, 0.7), tap("brush", (i + 0.5) * beat, 0.3)]);
}

/** C and F with their fifths, one note to a beat. */
function bassLine(beat: number): Note[] {
  return [36, 43, 41, 48].map((midi, i) => tone(midi, i * beat, beat * 0.95, 0.9));
}

// MIDI numbers: C3 = 48, middle C = 60. Basses lie between 36 and 48, the hand above between 60 and 76.
export const GLOSSARY: Record<TermId, Entry> = {
  triad: {
    name: "Triad",
    also: "three notes simple plain",
    says: "A chord of three different notes, most often a root with the third and the fifth above it.",
    example: play(words("C, E, G", 2.1, [tone(60, 0, 2), tone(64, 0.7, 1.4), tone(67, 1.4, 0.7)]), chord("C", [60, 64, 67], 2)),
  },
  seventh: {
    name: "Seventh chord",
    also: "7th sevenths maj7 m7 dominant seventh major seventh",
    says: "A triad with a fourth note on top, a seventh above the root, which makes the chord richer or more restless.",
    example: play(chord("C", [48, 60, 64, 67]), chord("Cmaj7", [48, 60, 64, 67, 71]), chord("C7", [48, 60, 64, 67, 70], 1.8)),
  },
  diminished: {
    name: "Diminished chord",
    also: "dim dim7 dim. flat fifth",
    says: "A chord whose notes lie three semitones apart, so it sounds tense and wants to move on.",
    example: play(chord("Bdim", [47, 62, 65, 71], 1.6), chord("Bdim7", [47, 62, 65, 68], 1.7), chord("C", [48, 60, 64, 67], 1.8)),
  },
  "half-diminished": {
    name: "Half-diminished chord",
    also: "m7b5 m7♭5 ø minor seven flat five",
    says: "A diminished triad with a minor seventh on top, written m7♭5 or ø, which often leads to the dominant of a minor key.",
    example: play(chord("Bm7b5", [47, 62, 65, 69], 1.8), chord("E7", [40, 56, 62, 71], 1.5), chord("Am", [45, 60, 64, 69], 1.9)),
  },
  augmented: {
    name: "Augmented chord",
    also: "aug + sharp fifth raised",
    says: "A major chord with its fifth raised by a semitone, so it sounds as if it floats.",
    example: play(chord("C", [48, 60, 64, 67], 1.5), chord("Caug", [48, 60, 64, 68], 1.8), chord("F", [41, 60, 65, 69], 1.8)),
  },
  extension: {
    name: "Extension",
    also: "extensions extended 9th 11th 13th ninth eleventh thirteenth tension jazz",
    says: "A 9th, 11th or 13th on top of a seventh chord, which adds colour without changing the chord's job.",
    example: play(chord("C7", [36, 52, 58, 64]), chord("C9", [36, 52, 58, 62, 67]), chord("C13", [36, 52, 58, 62, 69], 2)),
  },
  suspended: {
    name: "Suspended chord",
    also: "sus sus2 sus4 suspension",
    says: "A chord in which the fourth or the second takes the place of the third, so it sounds open and often moves on to the plain chord.",
    example: play(chord("Dsus4", [50, 57, 62, 67], 2.2), chord("D", [50, 57, 62, 66], 2.4)),
  },
  "added-note": {
    name: "Added-note chord",
    also: "add add9 6th sixth added",
    says: "A triad with one extra note for colour, such as the 9th or the 6th, and no seventh.",
    example: play(chord("C", [48, 60, 64, 67], 2), chord("Cadd9", [48, 62, 64, 67], 2.4)),
  },
  "power-chord": {
    name: "Power chord",
    also: "5 5th fifth rock",
    says: "A root and its fifth without a third, so the chord is neither major nor minor.",
    example: play(chord("E5", [40, 47, 52], 1.7), chord("E", [40, 47, 52, 56], 1.5), chord("Em", [40, 47, 52, 55], 1.7)),
  },
  "slash-chord": {
    name: "Slash chord",
    also: "inversion inverted over bass c/e",
    says: "A chord with another note than its root in the bass: C/E is a C chord over the note E.",
    example: play(chord("C", [36, 48, 60, 64, 67], 2.3), chord("C/E", [40, 52, 60, 64, 67], 2.5)),
  },
  "alternate-reading": {
    name: "Alternate reading",
    also: "other name another enharmonic ambiguous readings",
    says: "Another name that fits the same notes: C, E, G and A can be read as C6 or as Am7 with C in the bass.",
    example: play(chord("C", [48, 60, 64, 67], 1), chord("C6", [48, 60, 64, 67, 69], 1.5), chord("Am7", [45, 60, 64, 67, 69], 1), chord("Am7/C", [48, 60, 64, 67, 69], 1.7)),
  },
  "no-chord": {
    name: "No chord",
    also: "n.c. nc silence none",
    says: "A place where no chord can be heard, such as a drum break or silence, written N.C.",
    example: play(
      chord("C", [48, 60, 64, 67], 1.6),
      words("N.C.", 1.6, [tap("drum", 0), tap("brush", 0.4), tap("drum", 0.6), tap("drum", 0.8), tap("brush", 1.2)]),
      chord("C", [48, 60, 64, 67], 1.6),
    ),
  },
  root: {
    name: "Root",
    also: "fundamental ground prime",
    says: "The note that a chord is named after and built on: the root of Am7 is A.",
    example: play(chord("Am7", [45, 60, 64, 67], 1.7), words("A, its root", 1.3, [tone(45, 0, 1.2, 0.9)]), chord("Am7", [45, 60, 64, 67], 1.8)),
  },
  "bass-note": {
    name: "Bass note",
    also: "lowest inversion",
    says: "The lowest note that sounds, which is often the root of the chord but does not have to be.",
    example: play(
      chord("C", [36, 60, 64, 67], 1.4),
      words("Bass C", 0.9, [tone(36, 0, 0.8, 0.95), tone(48, 0, 0.8, 0.35)]),
      chord("C/G", [43, 60, 64, 67], 1.4),
      words("Bass G", 1.2, [tone(43, 0, 1.1, 0.95), tone(55, 0, 1.1, 0.35)]),
    ),
  },
  "chord-tone": {
    name: "Chord tone",
    also: "chord notes arpeggio target",
    says: "A note that belongs to the chord of the moment: over a C chord these are C, E and G.",
    example: play(
      words("E over C: a chord tone", 2.2, [...strum([48, 55, 60], 0, 2.1, 0.45), tone(76, 0.4, 1.7, 0.85)]),
      words("F over C: not one", 2.6, [...strum([48, 55, 60], 0, 2.5, 0.45), tone(77, 0.4, 2.1, 0.85)]),
    ),
  },
  degree: {
    name: "Degree",
    also: "degrees interval number third fifth flat 3 flat 7",
    says: "The place of a note counted up from the root: over C, the note E is the 3 and B flat is the ♭7.",
    example: play(
      words("Root, C", 1.1, [tone(48, 0, 1, 0.8), tone(60, 0, 1, 0.6)]),
      words("3, E", 1.1, [tone(48, 0, 1, 0.4), tone(64, 0, 1, 0.85)]),
      words("5, G", 1.1, [tone(48, 0, 1, 0.4), tone(67, 0, 1, 0.85)]),
      words("♭7, B flat", 1.7, [tone(48, 0, 1.6, 0.4), tone(70, 0, 1.6, 0.85)]),
    ),
  },
  harmony: {
    name: "Harmony",
    also: "chords accompaniment melody backing",
    says: "Notes that sound together, and the way one chord follows another; a melody is one note after the other.",
    example: play(
      words("A melody", 2.4, [64, 65, 67, 64].map((m, i) => tone(m, i * 0.6, 0.55, 0.85))),
      words("With harmony", 2.6, [...[64, 65, 67, 64].map((m, i) => tone(m, i * 0.6, 0.55, 0.85)), ...strum([48, 55, 60], 0, 0.6, 0.45), ...strum([41, 57, 60], 0.6, 0.6, 0.45), ...strum([43, 55, 59], 1.2, 0.6, 0.45), ...strum([48, 55, 60], 1.8, 0.8, 0.45)]),
    ),
  },
  key: {
    name: "Key",
    also: "tonality key signature home",
    says: "The home note and the scale that a piece is built from, such as G major.",
    example: play(
      words("The notes of G major", 2.4, [67, 69, 71, 72, 74, 76, 78, 79].map((m, i) => tone(m, i * 0.28, 0.4, 0.65))),
      chord("D7", [50, 60, 66, 69], 1.1),
      chord("G", [43, 59, 67, 74], 1.8),
    ),
  },
  mode: {
    name: "Mode",
    also: "modes major or minor dorian mixolydian",
    says: "The kind of scale that a key uses, which here means major or minor.",
    example: play(
      words("C major", 2.4, [60, 62, 64, 65, 67, 69, 71, 72].map((m, i) => tone(m, i * 0.28, 0.4, 0.65))),
      words("C minor", 2.5, [60, 62, 63, 65, 67, 68, 70, 72].map((m, i) => tone(m, i * 0.28, 0.4, 0.65))),
    ),
  },
  scale: {
    name: "Scale",
    also: "scales notes of a key ladder pentatonic",
    says: "The notes of a key in order, from one home note up to the next.",
    example: play(
      words("G major, going up", 2.5, [67, 69, 71, 72, 74, 76, 78, 79].map((m, i) => tone(m, i * 0.3, 0.38, 0.65))),
      words("And down again", 2.7, [79, 78, 76, 74, 72, 71, 69, 67].map((m, i) => tone(m, i * 0.3, i === 7 ? 0.6 : 0.38, 0.65))),
    ),
  },
  major: {
    name: "Major",
    also: "maj happy bright",
    says: "The brighter of the two common kinds of chord and key, with a third four semitones above its home note.",
    example: play(words("C major", 2.4, strum([48, 60, 64, 67], 0, 2.3)), words("C minor, to compare", 2.4, strum([48, 60, 63, 67], 0, 2.3))),
  },
  minor: {
    name: "Minor",
    also: "min sad dark",
    says: "The darker of the two common kinds of chord and key, with a third three semitones above its home note.",
    example: play(words("C minor", 2.4, strum([48, 60, 63, 67], 0, 2.3)), words("C major, to compare", 2.4, strum([48, 60, 64, 67], 0, 2.3))),
  },
  function: {
    name: "Function",
    also: "role job chord function functional harmony",
    says: "The job of a chord in its key: to be home (tonic), to move away from it (subdominant) or to pull back (dominant).",
    example: play(
      words("C, home", 1.3, strum([48, 60, 64, 67], 0, 1.25)),
      words("F, moving away", 1.3, strum([41, 60, 65, 69], 0, 1.25)),
      words("G7, pulling back", 1.4, strum([43, 59, 65, 67], 0, 1.35)),
      words("C, home again", 1.8, strum([48, 60, 64, 67], 0, 1.7)),
    ),
  },
  tonic: {
    name: "Tonic",
    also: "home rest i first",
    says: "The home of a key: the chord on its first note, where the music comes to rest.",
    example: play(chord("F", [41, 60, 65, 69], 1.2), chord("G7", [43, 59, 65, 67], 1.3), words("C, the tonic", 2.3, strum([36, 60, 64, 67], 0, 2.2))),
  },
  subdominant: {
    name: "Subdominant",
    also: "moving away iv fourth predominant",
    says: "The chord on the fourth note of the key, or one that acts like it, which leads away from home.",
    example: play(chord("C", [48, 60, 64, 67], 1.3), words("F, the subdominant", 1.9, strum([41, 60, 65, 69], 0, 1.8)), chord("C", [48, 60, 64, 67], 1.7)),
  },
  dominant: {
    name: "Dominant",
    also: "tension v fifth pull",
    says: "The chord on the fifth note of the key, or one that acts like it, with the strongest pull back home.",
    example: play(chord("C", [48, 60, 64, 67], 1.2), words("G7, the dominant", 1.9, strum([43, 59, 65, 67], 0, 1.8)), chord("C", [48, 60, 64, 67], 1.8)),
  },
  "outside-key": {
    name: "Outside the key",
    also: "borrowed chromatic non-diatonic nondiatonic foreign other",
    says: "A chord with notes that the key does not have, which comes as a surprise or hints at another key.",
    example: play(chord("C", [48, 60, 64, 67], 1.2), chord("F", [41, 60, 65, 69], 1.2), words("A flat, outside C major", 1.6, strum([44, 60, 63, 68], 0, 1.55)), chord("C", [48, 60, 64, 67], 1.6)),
  },
  beat: {
    name: "Beat",
    also: "pulse beats",
    says: "The steady pulse of the music, which you tap your foot to.",
    example: play(count("Eight beats", 8, 0.58)),
  },
  bar: {
    name: "Bar",
    also: "bars measure measures",
    says: "A small group of beats, often three or four, in which music is counted and written.",
    example: play(
      words("Bar 1", 2.4, [tap("accent", 0, 0.9), tap("click", 0.6), tap("click", 1.2), tap("click", 1.8), ...strum([48, 60, 64, 67], 0, 2.3, 0.45)]),
      words("Bar 2", 2.4, [tap("accent", 0, 0.9), tap("click", 0.6), tap("click", 1.2), tap("click", 1.8), ...strum([41, 60, 65, 69], 0, 2.3, 0.45)]),
    ),
  },
  section: {
    name: "Section",
    also: "sections verse chorus bridge intro outro form part structure",
    says: "A part of a song with a place of its own in it, such as a verse, a chorus or a bridge.",
    example: play(
      words("A quiet verse", 2.4, [...strum([45, 60, 64, 69], 0, 1.2, 0.35), ...strum([41, 60, 65, 69], 1.2, 1.2, 0.35)]),
      words("A full chorus", 2.6, [...groove(0.6), ...strum([36, 60, 64, 67, 72], 0, 1.2, 0.8), ...strum([43, 59, 62, 67, 74], 1.2, 1.4, 0.8)]),
    ),
  },
  downbeat: {
    name: "Downbeat",
    also: "first beat one",
    says: "The first beat of a bar, where the count starts again and chords often change.",
    example: play(...numbered(2, 4, 0.58)),
  },
  "time-signature": {
    name: "Time signature",
    also: "meter metre 3/4 4/4 6/8 7/8 odd",
    says: "Two numbers that say how many beats are in a bar and which note counts as one beat: 3/4 means three quarter notes.",
    example: play(count("4/4", 8, 0.3, 4), count("3/4", 9, 0.3, 3)),
  },
  tempo: {
    name: "Tempo",
    also: "bpm speed beats per minute",
    says: "The speed of the beat, counted in beats per minute (BPM).",
    example: play(count("80 BPM", 4, 60 / 80), count("160 BPM", 6, 60 / 160)),
  },
  pickup: {
    name: "Pickup",
    also: "upbeat anacrusis",
    says: "Notes before the first full bar that lead into it.",
    example: play(
      words("The pickup", 1.2, [tone(67, 0, 0.4), tone(69, 0.4, 0.4), tone(71, 0.8, 0.4)]),
      words("Bar 1", 2.8, [tap("accent", 0, 0.8), tone(72, 0, 2.4, 0.8), ...strum([48, 55, 64], 0, 2.4, 0.6), tap("click", 0.6), tap("click", 1.2), tap("click", 1.8)]),
    ),
  },
  transpose: {
    name: "Transpose",
    also: "transposing transposition change key shift",
    says: "To move all notes up or down by the same distance, so that the same music sounds in another key.",
    example: play(
      words("In C major", 2.4, [...strum([48, 60, 64, 67], 0, 0.6), ...strum([41, 60, 65, 69], 0.6, 0.6), ...strum([43, 59, 62, 67], 1.2, 0.6), ...strum([48, 60, 64, 67], 1.8, 0.6)]),
      words("In D major", 3, [...strum([50, 62, 66, 69], 0, 0.6), ...strum([43, 62, 67, 71], 0.6, 0.6), ...strum([45, 61, 64, 69], 1.2, 0.6), ...strum([50, 62, 66, 69], 1.8, 1.2)]),
    ),
  },
  capo: {
    name: "Capo",
    also: "clamp fret",
    says: "A clamp across the neck of a guitar that raises all strings, so the same finger shapes sound higher.",
    example: play(words("G shape, no capo", 2.3, strum([43, 47, 50, 55, 59, 67], 0, 2.2)), words("Same shape, capo on fret 2", 2.5, strum([45, 49, 52, 57, 61, 69], 0, 2.4))),
  },
  "tuning-offset": {
    name: "Tuning offset",
    also: "cents pitch a440 440 hz out of tune detuned",
    says: "How far a recording lies above or below standard pitch (A = 440 Hz), in cents, which are hundredths of a semitone.",
    example: play(
      words("Standard pitch", 1.5, [tone(69, 0, 1.4)]),
      words("40 cents higher", 1.5, [tone(69, 0, 1.4, 0.7, 40)]),
      words("Both at once", 2, [tone(69, 0, 1.9, 0.6), tone(69, 0, 1.9, 0.6, 40)]),
    ),
  },
  semitone: {
    name: "Semitone",
    also: "half step halfstep sharp flat fret chromatic interval",
    says: "The smallest step between two notes in most Western music: one fret on a guitar, or the next key on a piano.",
    example: play(words("C", 1.1, [tone(60, 0, 1)]), words("C sharp, one semitone up", 1.4, [tone(61, 0, 1.3)]), words("D, one more", 1.8, [tone(62, 0, 1.7)])),
  },
  stem: {
    name: "Stem",
    also: "stems track separation instrument part",
    says: "The part of one instrument, or one group of instruments, separated from the rest of a recording.",
    example: play(
      words("All together", 2.4, [...groove(0.6), ...bassLine(0.6), ...strum([60, 64, 67], 0, 1.1, 0.5), ...strum([60, 65, 69], 1.2, 1.1, 0.5)]),
      words("The bass stem", 2.4, bassLine(0.6)),
    ),
  },
};
