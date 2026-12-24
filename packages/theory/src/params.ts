/**
 * Every tunable number in the naming engine. Costs are in one shared unit
 * (natural-log odds): a cost of 1 makes a reading about 2.7 times less likely.
 *
 * Most values are musical judgement. These were nudged on the four synthetic
 * songs of the benchmark's dev split, and none has met a real recording yet:
 * missing.extension, presence.low, sketch.third and seventh, sharePower, the
 * spill pair, soloPresence, linePolyphony, bassOnFirstBeat, halfWeightDb,
 * segment.change, arpeggioBeats, and the confidence levels in lane.ts.
 */
export interface NamingParams {
  /** Cost of a chord tone that is not heard at all, by its role in the chord. */
  missing: {
    root: number;
    third: number;
    seventh: number;
    sixth: number;
    /** A plain fifth that the catalog lets a voicing leave out. */
    optionalFifth: number;
    fifth: number;
    alteredFifth: number;
    /** 9, 11, 13 and their alterations. */
    extension: number;
    /** An extension the catalog lets a voicing leave out, such as the 9 of a 13. */
    optionalExtension: number;
  };
  /** Cost of a clearly heard note the chord does not contain. */
  extra: number;
  /** Bass: how much the slash relation costs, and how much a doubtful bass note costs. */
  bass: {
    third: number;
    fifth: number;
    seventh: number;
    otherChordTone: number;
    foreign: number;
    /** Added when the foreign bass note also sounds higher up, which suggests it is a chord tone. */
    foreignDoubled: number;
    /** A seventh or extension heard only in the bass: D/C rather than D7/C. */
    colourOnlyInBass: number;
    /** Cost of choosing a bass note that holds none of the bass time. */
    share: number;
  };
  /** Prior cost of each chord type: how rarely it is played, so plain names win when evidence is thin. */
  quality: Record<string, number>;
  /** 7alt needs at least one altered ninth and one altered fifth or thirteenth. */
  altWithoutAlterations: number;
  key: { foreignRoot: number; foreignTone: number };
  sketch: { root: number; third: number; seventh: number; sameNotes: number };
  /** Relative loudness below `low` counts as absent and above `high` as fully present. */
  presence: { low: number; high: number };
  /** Turns cost differences into scores. Higher is more decisive. */
  sharpness: number;
}

export interface ListeningParams {
  /** Loudness is compressed so that a quiet instrument still counts. */
  velocityPower: number;
  /** How doubled notes add up within a beat: 1 is a plain sum, higher is closer to the loudest one. */
  doublingNorm: number;
  /** How a short note counts: below 1, a staccato chord weighs nearly as much as a held one. */
  sharePower: number;
  /** A note that only spills over a beat line for less than this share of the beat is mostly ignored. */
  spillShare: number;
  spillWeight: number;
  /** Overtone ghosts: semitones above a louder note, and the loudness ratio a ghost may reach. */
  overtones: { interval: number; ratio: number }[];
  /** What is left of a note judged to be a ghost. */
  ghostWeight: number;
  /** Extra weight for the bass note on the first beat of a chord. */
  bassOnFirstBeat: number;
  /** Trust in what one chordal instrument plays clearly, however quiet it is in the band. */
  soloPresence: number;
  /** Weight of a melody line next to a chordal instrument, and the voice counts that tell them apart. */
  leadLine: number;
  linePolyphony: number;
  chordalPolyphony: number;
  /** How much of the bass line counts towards the notes of the chord. */
  bassIntoChord: number;
  /** Certainty of the bass when it is only the lowest note of other instruments. */
  lowestNoteCertainty: number;
  /** Semitones over which "lowest note" fades when there is no bass stem. */
  lowestNoteFade: number;
  /** A stem this many dB below the mix counts for half. */
  halfWeightDb: number;
  /** Average loudness under which a span holds no chord. */
  silence: number;
}

export interface SegmentParams {
  /** Cost of a chord change on the downbeat, the middle of the bar, any other beat, between beats, and on any beat when the bars are unclear. */
  change: { downbeat: number; middle: number; other: number; offBeat: number; unknown: number };
  /** Longest window judged in one piece, in beats. A longer chord must fit window after window. */
  maxBeats: number;
  /** Small cost of holding a chord from one window to the next. */
  hold: number;
  /** Moving only the bass under a held chord costs this share of a full change. */
  bassMove: number;
  /** Share of the bass time a note needs before it can start a new slash chord. Walking lines stay below it. */
  firmBass: number;
  /** How much the notes must change in the middle of a beat, 0 to 1, before a chord may change there. */
  offBeatNovelty: number;
  /** An unfolding arpeggio is joined into one chord within a bar, or over this many beats when the bars are unclear. */
  arpeggioBeats: number;
  /** Cost per beat of calling a sounding passage "no chord", and of naming a silent one. */
  noChord: number;
  chordInSilence: number;
}

export interface TheoryParams {
  naming: NamingParams;
  listening: ListeningParams;
  segment: SegmentParams;
}

export const DEFAULT_PARAMS: TheoryParams = {
  naming: {
    missing: {
      root: 3,
      third: 2.6,
      seventh: 2.6,
      sixth: 2.6,
      optionalFifth: 0.5,
      fifth: 1.8,
      alteredFifth: 2.6,
      extension: 1.7,
      optionalExtension: 0.7,
    },
    extra: 3.4,
    bass: {
      third: 0.6,
      fifth: 0.8,
      seventh: 1.1,
      otherChordTone: 1.8,
      foreign: 1.6,
      foreignDoubled: 0.8,
      colourOnlyInBass: 1,
      share: 2,
    },
    quality: {
      maj: 0, min: 0, dim: 1, aug: 1.4, sus2: 1, sus4: 0.9, "5": 0.6,
      "6": 0.9, m6: 1.1, maj7: 0.4, "7": 0.4, m7: 0.4, mMaj7: 1.6, m7b5: 0.8, dim7: 0.9, "7sus4": 0.9,
      "maj7#5": 1.9, "7#5": 1.5,
      add9: 0.8, mAdd9: 1, "6/9": 1.2, "m6/9": 1.6, maj9: 0.8, "9": 0.8, m9: 0.8, "9sus4": 1.2, "11": 2,
      m11: 1.2, "maj7#11": 1.4, maj13: 1.6, "13": 1.3, m13: 2, "13sus4": 1.7,
      "7b9": 1.2, "7#9": 1.3, "7#11": 1.5, "7b13": 1.6, "7b5": 1.8, "13b9": 1.9, "13#11": 2,
      "7b9b13": 1.9, "7#9b13": 1.9, "7alt": 2,
    },
    altWithoutAlterations: 3,
    key: { foreignRoot: 0.25, foreignTone: 0.15 },
    sketch: { root: 0.8, third: 0.5, seventh: 0.5, sameNotes: 0.8 },
    presence: { low: 0.09, high: 0.7 },
    sharpness: 1.3,
  },
  listening: {
    velocityPower: 0.6,
    doublingNorm: 2.5,
    sharePower: 0.6,
    spillShare: 0.28,
    spillWeight: 0.4,
    overtones: [
      { interval: 12, ratio: 0.5 },
      { interval: 19, ratio: 0.5 },
      { interval: 24, ratio: 0.4 },
      { interval: 28, ratio: 0.35 },
      { interval: 31, ratio: 0.3 },
      { interval: 34, ratio: 0.3 },
    ],
    ghostWeight: 0.15,
    bassOnFirstBeat: 2,
    soloPresence: 0.9,
    leadLine: 0.4,
    linePolyphony: 1.8,
    chordalPolyphony: 2,
    bassIntoChord: 0.2,
    lowestNoteCertainty: 0.7,
    lowestNoteFade: 3,
    halfWeightDb: -20,
    silence: 0.04,
  },
  segment: {
    change: { downbeat: 1.2, middle: 2.2, other: 3.6, offBeat: 3.6, unknown: 2.8 },
    maxBeats: 4,
    hold: 0.1,
    bassMove: 0.7,
    firmBass: 0.6,
    offBeatNovelty: 0.3,
    arpeggioBeats: 6,
    noChord: 9,
    chordInSilence: 0.5,
  },
};
