import { execFileSync } from "node:child_process";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";
import { DEFAULT_PARAMS, deriveChart, formatChord, keyName, transposeKey, type ChordEvent, type DerivedChart } from "../src/index.ts";
import { buildGrid } from "../src/grid.ts";
import { estimateKeys } from "../src/keys.ts";
import { parseChord } from "../src/parse.ts";
import { makeEvidence, random, type Song } from "./song.ts";

/** "symbol@beat" for each event, at the song's tempo. */
function outline(events: ChordEvent[], bpm = 120): string {
  return events.map((e) => `${e.reading.symbol}@${Math.round((e.start * bpm) / 60)}`).join(" ");
}
const combined = (song: Song, options = {}) => outline(deriveChart(makeEvidence(song), options).lanes.combined, song.bpm);

const II_V_I: Song = {
  parts: { piano: { chords: [["Dm7", 4], ["G7", 4], ["Cmaj7", 8], ["Dm7", 4], ["G7", 4], ["Cmaj7", 8]] } },
  bass: [[38, 4], [43, 4], [36, 8], [38, 4], [43, 4], [36, 8]],
};

describe("deriveChart from notes", () => {
  it("reads a ii-V-I", () => {
    const chart = deriveChart(makeEvidence(II_V_I));
    expect(outline(chart.lanes.combined)).toBe("Dm7@0 G7@4 Cmaj7@8 Dm7@16 G7@20 Cmaj7@24");
    expect(chart.keys).toHaveLength(1);
    expect(keyName(chart.keys[0]!)).toBe("C major");
    expect(chart.lanes.combined.every((e) => e.confidence === "solid")).toBe(true);
    expect(chart.lanes.combined[0]!.notesHeard).toEqual({ bass: [38], piano: [60, 62, 65, 69] });
  });

  it("hears Em7 on the guitar over C in the bass as Cmaj9", () => {
    const chart = deriveChart(makeEvidence({ parts: { guitar: { chords: [["Em7", 8]], from: 52 } }, bass: [[36, 8]] }));
    expect(outline(chart.lanes.guitar!)).toBe("Em7@0");
    expect(outline(chart.lanes.combined)).toBe("Cmaj9@0");
    expect(chart.lanes.combined[0]!.alternates.map((a) => a.symbol)).toContain("Em7/C");
    expect(chart.lanes.bass![0]).toMatchObject({ bassPc: 0, reading: { chord: null, symbol: "C" } });
    expect(chart.lanes.piano).toBeUndefined();
    expect(chart.lanes.other).toBeUndefined();
  });

  it("finds changes in the middle of the bar and holds long chords in one piece", () => {
    const song: Song = {
      parts: { guitar: { chords: [["Am7", 2], ["D7", 2], ["Gmaj7", 4], ["C6/9", 24]] } },
      bass: [[33, 2], [38, 2], [43, 4], [36, 24]],
    };
    expect(combined(song)).toBe("Am7@0 D7@2 Gmaj7@4 C6/9@8");
  });

  it("reads arpeggios in 7/8", () => {
    const song: Song = {
      bpm: 180,
      beatsPerBar: 7,
      parts: { guitar: { chords: [["Fmaj7", 7], ["G", 7], ["Am7", 7], ["Em7", 7], ["Fmaj7", 7], ["G", 7], ["Am7", 14]], style: "arpeggio" } },
      bass: [[41, 7], [43, 7], [45, 7], [40, 7], [41, 7], [43, 7], [45, 14]],
    };
    expect(combined(song)).toBe("Fmaj7@0 G@7 Am7@14 Em7@21 Fmaj7@28 G@35 Am7@42");
  });

  it("splits a 7/8 bar as 4 + 3", () => {
    const song: Song = {
      bpm: 200,
      beatsPerBar: 7,
      parts: { guitar: { chords: [["Em", 4], ["D", 3], ["Em", 4], ["D", 3], ["C", 7], ["Em", 7]] } },
      bass: [[40, 4], [38, 3], [40, 4], [38, 3], [36, 7], [40, 7]],
    };
    expect(combined(song)).toBe("Em@0 D@4 Em@7 D@11 C@14 Em@21");
  });

  it("follows a walking bass without inventing slash chords", () => {
    const song: Song = {
      parts: { piano: { chords: [["Fm7", 4], ["Bb7", 4], ["Ebmaj7", 8]] } },
      bass: [[41, 1], [43, 1], [44, 1], [45, 1], [46, 1], [44, 1], [41, 1], [40, 1], [39, 1], [43, 1], [46, 1], [48, 1], [39, 4]],
    };
    expect(combined(song)).toBe("Fm7@0 Bb7@4 Ebmaj7@8");
  });

  it("writes slash chords when the bass really moves", () => {
    const song: Song = {
      parts: { piano: { chords: [["C", 4], ["G", 4], ["Am", 4], ["F", 4], ["C", 4]] } },
      bass: [[36, 4], [35, 4], [33, 4], [33, 4], [31, 4]],
    };
    expect(combined(song)).toBe("C@0 G/B@4 Am@8 F/A@12 C/G@16");
  });

  it("spells for the key", () => {
    const song: Song = {
      parts: { piano: { chords: [["B", 4], ["E", 4], ["F#7", 4], ["B", 4], ["E", 4], ["F#7", 4], ["B", 8]] } },
      bass: [[35, 4], [40, 4], [42, 4], [35, 4], [40, 4], [42, 4], [35, 8]],
    };
    const chart = deriveChart(makeEvidence(song));
    expect(keyName(chart.keys[0]!)).toBe("B major");
    expect(outline(chart.lanes.combined)).toBe("B@0 E@4 F#7@8 B@12 E@16 F#7@20 B@24");
  });

  it("spells a tritone substitute with flats", () => {
    const song: Song = {
      parts: { piano: { chords: [["Dm7", 4], ["Db7", 4], ["Cmaj7", 8], ["Dm7", 4], ["Db7", 4], ["Cmaj7", 8]] } },
      bass: [[38, 4], [37, 4], [36, 8], [38, 4], [37, 4], [36, 8]],
    };
    expect(combined(song)).toBe("Dm7@0 Db7@4 Cmaj7@8 Dm7@16 Db7@20 Cmaj7@24");
  });

  it("finds a key change but not in a passing secondary dominant", () => {
    const loop = (chords: [string, number][]) => [...chords, ...chords];
    const chords: [string, number][] = [
      ...loop([["C", 4], ["A7", 4], ["Dm", 4], ["G7", 4]]), ["C", 4],
      ...loop([["Eb", 4], ["Cm", 4], ["Ab", 4], ["Bb7", 4]]), ["Eb", 4],
    ];
    const { keys } = deriveChart(makeEvidence({ parts: { piano: { chords } } }));
    expect(keys.map(keyName)).toEqual(["C major", "Eb major"]);
    expect(keys[1]!.start).toBeCloseTo(18, 1);
  });

  it("leaves vocals out unless asked", () => {
    const song: Song = {
      parts: { guitar: { chords: [["C", 8]] }, vocals: { chords: [["Em", 8]], velocity: 0.9, from: 64 } },
      bass: [[36, 8]],
    };
    const evidence = makeEvidence(song);
    const without = deriveChart(evidence);
    expect(outline(without.lanes.combined)).toBe("C@0");
    expect(without.lanes.vocals).toBeUndefined();
    expect(without.lanes.combined[0]!.notesHeard.vocals).toBeUndefined();
    const withVocals = deriveChart(evidence, { includeVocals: true });
    expect(outline(withVocals.lanes.combined)).toBe("Cmaj7@0");
    expect(outline(withVocals.lanes.vocals!)).toBe("Em@0");
  });

  it("follows a 7/8 riff whose beats were tracked at half speed", () => {
    const riff: [string, number][] = [["Em", 7], ["C", 7], ["G", 7], ["D", 7]];
    const evidence = makeEvidence({
      bpm: 280,
      beatsPerBar: 7,
      parts: { guitar: { chords: [...riff, ...riff] } },
      bass: [40, 36, 43, 38, 40, 36, 43, 38].map((midi) => [midi, 7]),
    });
    evidence.rhythm.beats = evidence.rhythm.beats.filter((_, i) => i % 2 === 0).map((b) => ({ time: b.time, beatInBar: 1 }));
    evidence.rhythm.beatsPerBar = 1;
    expect(outline(deriveChart(evidence).lanes.combined, 280)).toBe("Em@0 C@7 G@14 D@21 Em@28 C@35 G@42 D@49");
  });

  it("shows a lone note as that note, not as a chord or as silence", () => {
    const evidence = makeEvidence({ parts: { piano: { chords: [["C", 8]] } }, bass: [[36, 4], [0, 4]] });
    evidence.notes!.other = [{ start: 0, end: 2, midi: 70, velocity: 0.8 }];
    evidence.stems!.other = { present: true, relativeDb: -10, file: null };
    const { lanes } = deriveChart(evidence);
    for (const [lane, pc, symbol] of [["bass", 0, "C"], ["other", 10, "Bb"]] as const) {
      expect(lanes[lane]!.map((e) => [e.reading.chord, e.bassPc, e.reading.symbol])).toEqual([[null, pc, symbol], [null, null, "N.C."]]);
    }
  });

  it("keeps silence before the music out of the first chord", () => {
    const evidence = makeEvidence(II_V_I);
    const shift = <T extends { start: number; end: number }>(x: T): T => ({ ...x, start: x.start + 0.4, end: x.end + 0.4 });
    evidence.source.durationSec += 0.4;
    evidence.rhythm.beats = evidence.rhythm.beats.map((b) => ({ ...b, time: b.time + 0.4 }));
    evidence.notes!.bass = evidence.notes!.bass.map(shift);
    evidence.notes!.piano = evidence.notes!.piano.map(shift);
    const [first, second] = deriveChart(evidence).lanes.combined;
    expect(first).toMatchObject({ start: 0, reading: { chord: null, symbol: "N.C." }, bassPc: null });
    expect(second).toMatchObject({ reading: { symbol: "Dm7" } });
    expect(second!.start).toBeCloseTo(0.4, 5);
  });

  it("marks silence as no chord", () => {
    const song: Song = { parts: { piano: { chords: [["C", 4], ["N.C.", 8], ["F", 4]] } }, bass: [[36, 4], [0, 8], [41, 4]] };
    expect(combined(song)).toBe("C@0 N.C.@4 F@12");
  });

  it("returns events that cover the song without gaps, with valid alternates", () => {
    const chart = deriveChart(makeEvidence({ ...II_V_I, sketch: [["D:min7", 4], ["G:7", 4], ["C:maj7", 8]] }));
    for (const events of Object.values(chart.lanes)) {
      expect(events[0]!.start).toBe(0);
      expect(events.at(-1)!.end).toBe(16);
      events.forEach((e, i) => {
        if (i > 0) expect(e.start).toBe(events[i - 1]!.end);
        expect(e.alternates.length).toBeLessThanOrEqual(3);
        const main = JSON.stringify(e.reading.chord);
        for (const a of e.alternates) {
          expect(JSON.stringify(a.chord)).not.toBe(main);
          expect(a.score).toBeLessThanOrEqual(e.reading.score);
        }
      });
    }
  });

  it("does not change its input and gives the same chart twice", () => {
    const evidence = makeEvidence(II_V_I);
    const before = JSON.stringify(evidence);
    const first = JSON.stringify(deriveChart(evidence));
    expect(JSON.stringify(deriveChart(evidence))).toBe(first);
    expect(JSON.stringify(evidence)).toBe(before);
  });
});

describe("the sketch", () => {
  it("is a nudge: a wrong label does not beat clear notes", () => {
    const song: Song = {
      parts: { piano: { chords: [["C", 4], ["Am", 4], ["F", 4], ["G", 4]] } },
      bass: [[36, 4], [33, 4], [41, 4], [43, 4]],
      sketch: [["C:maj", 4], ["A:min", 4], ["Bb:min7", 4], ["G:maj", 4]],
    };
    expect(combined(song)).toBe("C@0 Am@4 F@8 G@12");
    const third = deriveChart(makeEvidence(song)).lanes.combined[2]!;
    expect(third.confidence).not.toBe("solid");
  });
  it("fills in where no notes were heard, marked unsure", () => {
    const song: Song = {
      parts: { piano: { chords: [["C", 4], ["N.C.", 4]] } },
      bass: [[36, 4], [0, 4]],
      sketch: [["C:maj", 4], ["F:maj", 4]],
    };
    const events = deriveChart(makeEvidence(song)).lanes.combined;
    expect(outline(events)).toBe("C@0 F@4");
    expect(events[1]!.confidence).toBe("unsure");
    expect(combined(song, { source: "notes" })).toBe("C@0 N.C.@4");
  });
  it("makes a chart by itself while the notes are missing", () => {
    const song: Song = {
      parts: {},
      sketch: [["N", 2], ["C:maj7", 4], ["A:min7/b3", 4], ["D:min9", 4], ["G:7(b9)", 4], ["C:maj6", 4]],
      notesReady: false,
    };
    const evidence = makeEvidence(song);
    const chart = deriveChart(evidence);
    expect(outline(chart.lanes.combined)).toBe("N.C.@0 Cmaj7@2 Am7/C@6 Dm9@10 G7b9@14 C6@18");
    expect(Object.keys(chart.lanes)).toEqual(["combined"]);
    expect(chart.lanes.combined.at(-1)!.alternates.map((a) => a.symbol)).toContain("Am7/C");
    expect(() => deriveChart(evidence, { source: "notes" })).toThrow(/no notes yet/);
  });
  it("reads X as no information, not as no chord", () => {
    const parts: Song["parts"] = { piano: { chords: [["C", 4], ["F", 4]] } };
    const sketch: Song["sketch"] = [["X", 4], ["F:maj", 4]];
    const events = deriveChart(makeEvidence({ parts, bass: [[36, 4], [41, 4]], sketch })).lanes.combined;
    expect(outline(events)).toBe("C@0 F@4");
    expect(events[0]!.confidence).toBe("solid");
  });
  it("snaps sketch boundaries to the beat and lowers confidence when two models disagree", () => {
    const evidence = makeEvidence({ parts: {}, sketch: [["C:maj", 4], ["F:maj", 4]], notesReady: false });
    evidence.sketches[0]!.segments[0]!.end = 2.13;
    evidence.sketches[0]!.segments[1]!.start = 2.13;
    evidence.sketches.push({
      model: "second",
      segments: [{ start: 0, end: 2, label: "C:maj", confidence: 0.9 }, { start: 2, end: 4, label: "D:min7", confidence: 0.9 }],
    });
    const [first, second] = deriveChart(evidence).lanes.combined;
    expect(second!.start).toBe(2);
    expect(first!.confidence).toBe("solid");
    expect(second!.confidence).toBe("unsure");
    expect(second!.alternates[0]!.symbol).toBe("Dm7");
  });
});

describe("awkward evidence", () => {
  const empty = () => makeEvidence({ parts: {}, sketch: [["N", 8]], notesReady: false });
  it("copes with no beats, no sketch and no notes", () => {
    const evidence = empty();
    evidence.rhythm.beats = [];
    evidence.sketches = [];
    const chart = deriveChart(evidence);
    expect(chart.lanes.combined).toHaveLength(1);
    expect(chart.lanes.combined[0]!.reading.symbol).toBe("N.C.");
    expect(chart.keys).toHaveLength(1);
  });
  it("still names chords when the beat tracker failed", () => {
    const evidence = makeEvidence(II_V_I);
    evidence.rhythm.beats = [];
    expect(outline(deriveChart(evidence).lanes.combined)).toBe("Dm7@0 G7@4 Cmaj7@8 Dm7@16 G7@20 Cmaj7@24");
  });
  it("hides lanes of stems marked absent", () => {
    const evidence = makeEvidence({ parts: { guitar: { chords: [["C", 8]] }, piano: { chords: [["F#", 8]] } }, bass: [[36, 8]] });
    evidence.stems!.piano = { present: false, relativeDb: -50, file: null };
    const chart = deriveChart(evidence);
    expect(Object.keys(chart.lanes).sort()).toEqual(["bass", "combined", "guitar"]);
    expect(outline(chart.lanes.combined)).toBe("C@0");
  });
});

describe("speed and the command line", () => {
  it("derives a dense 4-minute song in well under a second", () => {
    const rand = random(3);
    const symbols = ["Dm9", "G13", "Cmaj9", "A7b9", "Fmaj7#11", "Bm7b5", "E7#9", "Am11"];
    const chords = Array.from({ length: 160 }, () => [symbols[Math.floor(rand() * symbols.length)]!, 4] as [string, number]);
    const evidence = makeEvidence({
      bpm: 160,
      parts: { piano: { chords }, guitar: { chords, style: "arpeggio" }, other: { chords, from: 72, velocity: 0.4 } },
      bass: Array.from({ length: 640 }, () => [33 + Math.floor(rand() * 12), 1] as [number, number]),
      sketch: [["C:maj", 640]],
    });
    expect(evidence.source.durationSec).toBe(240);
    deriveChart(makeEvidence(II_V_I));
    // Processor time and the best of three, because the machine may be busy with something else.
    const times = [1, 2, 3].map(() => {
      const started = process.cpuUsage();
      deriveChart(evidence);
      return process.cpuUsage(started).user / 1000;
    });
    expect(Math.min(...times)).toBeLessThan(1000);
  });

  it("prints a chart as JSON", () => {
    const folder = mkdtempSync(join(tmpdir(), "fern-theory-"));
    try {
      const file = join(folder, "evidence.json");
      writeFileSync(file, JSON.stringify(makeEvidence(II_V_I)));
      const cli = fileURLToPath(new URL("../src/cli.ts", import.meta.url));
      const run = (...args: string[]) => execFileSync(process.execPath, [cli, ...args], { encoding: "utf8", stdio: "pipe" });
      const chart = JSON.parse(run("derive", file, "--source", "notes")) as DerivedChart;
      expect(chart.schemaVersion).toBe(1);
      expect(formatChord(chart.lanes.combined[0]!.reading.chord)).toBe("Dm7");
      expect(() => run("derive", join(folder, "missing.json"))).toThrow(/Cannot read/);
      expect(() => run("derive", file, "--source", "guess")).toThrow(/must be auto, notes or sketch/);
    } finally {
      rmSync(folder, { recursive: true });
    }
  });
});

describe("known keys and changing meters", () => {
  const LOOP: Song = { parts: { piano: { chords: [["C", 4], ["F", 4], ["C", 4], ["Bb", 4]] } }, bass: [[36, 4], [41, 4], [36, 4], [34, 4]] };

  it("keeps a given key where it is given and estimates the rest", () => {
    const evidence = makeEvidence({ ...LOOP, sketch: [["C:maj", 4], ["F:maj", 4], ["C:maj", 4], ["Bb:maj", 4]] });
    const fixed = { start: 2, end: 4, tonic: 11, mode: "major" as const };
    for (const source of ["notes", "auto", "sketch"] as const) {
      const { keys, lanes } = deriveChart(evidence, { source, keys: [fixed] });
      expect(keys).toEqual([{ start: 0, end: 2, tonic: 0, mode: "major" }, fixed, { start: 4, end: 8, tonic: 0, mode: "major" }]);
      expect(outline(lanes.combined)).toBe("C@0 F@4 C@8 Bb@12");
    }
  });

  it("spells for the name a key was given", () => {
    const key = { tonic: 6, mode: "major" as const };
    const chord = { root: 6, quality: "maj", bass: 10 };
    expect(formatChord(chord, { key })).toBe("Gb/Bb");
    expect(formatChord(chord, { key: { ...key, tonicName: "F#" } })).toBe("F#/A#");
    expect(transposeKey({ ...key, tonicName: "F#" }, 1)).toEqual({ tonic: 7, mode: "major" });
  });

  it("trusts the bar lines of a song that changes meter", () => {
    const evidence = makeEvidence(LOOP);
    const grid = (lengths: number[]) => {
      evidence.rhythm.beats = lengths.flatMap((n) => Array.from({ length: n }, (_, i) => i + 1)).map((beatInBar, i) => ({ time: i / 2, beatInBar }));
      return buildGrid(evidence, DEFAULT_PARAMS.segment).downbeat.filter(Boolean).length;
    };
    expect(grid([4, 4, 3, 3, 2])).toBe(5);
    expect(grid([4, 1, 3, 2, 5, 1])).toBe(0);
  });
});

describe("finding the key", () => {
  /** Chords of four beats, or "C:8" for another length. One second per beat. */
  const keysOf = (song: string) => {
    let start = 0;
    const events = song.split(" ").map((word) => {
      const [name, length] = word.split(":");
      const beats = Number(length ?? 4);
      const read = parseChord(name!);
      if (!read.ok) throw new Error(read.message);
      start += beats;
      return { start: start - beats, end: start, beats, chord: read.chord };
    });
    return estimateKeys(events, start).map((k) => (k.start ? `${keyName(k)}@${k.start}` : keyName(k))).join(", ");
  };
  const times = (n: number, chords: string) => Array(n).fill(chords).join(" ");

  it.each([
    ["the demo song", "Cmaj9:8 Em7:8 Cmaj9 Em7 Am7 D9sus4 Gmaj7 B7 Cmaj9 D Bm Em7 Am7 D9sus4 Cmaj9:8", "G major"],
    ["a flat key", "Eb:8 Gm Eb F Bbmaj7 D7 Eb F Dm Gm Cm7 F7sus4 Eb:8", "Bb major"],
    ["no tonic at either end", `${times(4, "C G D Em")} C`, "G major"],
    ["iv in minor", "Dm9:8 Am7 Em7 Dm9:8 Bm7b5 Em7 Am7 Dm9:8", "A minor"],
    ["iv in minor with its V7", "Dm7:8 Am Dm7:8 E7 Am F Dm7:8", "A minor"],
  ])("is not fooled by a song that starts, ends and rests on IV: %s", (_, song, key) => expect(keysOf(song)).toBe(key));

  it.each([
    ["a passing D7", "C D7 F G C Am F G C", "C major"],
    ["D7 and never an F", "C:8 Am D7 G C:8 Em D7 G C:8", "C major"],
    ["one D and never an F", "C:8 D:2 C:8 G C:8", "C major"],
    ["secondary dominants", "C E7 Am F C D7 G7 C", "C major"],
    ["a turnaround", `${times(2, "C A7 D7 G7")} C`, "C major"],
    ["II next to IV", times(3, "C D F C"), "C major"],
    ["an opening on IV", times(3, "F G C Am"), "C major"],
    ["an opening on vi", `${times(3, "Am F C G")} C`, "C major"],
    ["minor with its V7", "Am Dm E7 Am", "A minor"],
    ["minor with a major IV", `${times(3, "Am C D F")} Am`, "A minor"],
    ["the Dorian mode", times(3, "Dm F G Dm"), "D minor"],
  ])("stays home with %s", (_, song, key) => expect(keysOf(song)).toBe(key));

  it.each([
    ["twelve bars in C", "C7:16 F7:8 C7:8 G7 F7 C7:8", "C major"],
    ["twelve bars in F", "F7:16 Bb7:8 F7:8 C7 Bb7 F7:8", "F major"],
    ["twelve bars in E", "E7:16 A7:8 E7:8 B7 A7 E7:8", "E major"],
    ["a quick change", "Bb7 Eb7 Bb7:8 Eb7:8 Bb7:8 F7 Eb7 Bb7 F7", "Bb major"],
    ["ninths", "G9 C9 G9:8 C9:8 G9:8 D13 C9 G9 D7", "G major"],
    ["a jazz blues", "F7 Bb7 F7:8 Bb7 Bdim7 F7 D7 Gm7 C7 F7:2 D7:2 Gm7:2 C7:2", "F major"],
    ["a minor blues", "Am7:16 Dm7:8 Am7:8 F7 E7 Am7 E7", "A minor"],
  ])("finds the home of a blues: %s", (_, song, key) => expect(keysOf(song)).toBe(key));

  it.each([
    ["F7 on the way to Bb", "F C C7 F Bb F C7 F F7 Bb Bbmaj7 Gm7 C7 F F7 C7", "F major"],
    ["F7 and Bb7 in passing", "F:8 F7 Bb7 F:8 C7:8 F F7 Bb7 Bbm F C7 F:8", "F major"],
    ["Bb7 as a colour", "Fmaj7 Bb7 Fmaj7 Bb7 Fmaj7 Dm7 Gm7 C7 Fmaj7:8", "F major"],
    ["C7 falling through Bb7", "F:16 Bb7:8 F:8 C7 Bb7 F:8", "F major"],
    ["a bridge of dominants", `${times(2, "C Am Dm7 G7")} E7:8 A7:8 D7:8 G7:8 ${times(2, "C Am Dm7 G7")} C`, "C major"],
  ])("does not take sevenths in passing for a blues: %s", (_, song, key) => expect(keysOf(song)).toBe(key));

  it("tells a Dorian vamp from a ii-V", () => {
    expect(keysOf(times(4, "Dm G Dm C"))).toBe("D minor");
    expect(keysOf(`${times(4, "Am:8 D:8")} Am:8`)).toBe("A minor");
    expect(keysOf("Dm G Dm G Dm G Dm G C:8")).toBe("C major");
    expect(keysOf(times(3, "Dm7 G7 Dm7 G7 Cmaj7:8"))).toBe("C major");
  });

  it("names the key of a blues from its notes", () => {
    const bars: [string, number][] = [["C7", 16], ["F7", 8], ["C7", 8], ["G7", 4], ["F7", 4], ["C7", 8]];
    const evidence = makeEvidence({ parts: { piano: { chords: bars } }, bass: bars.map(([name, beats]) => [{ C: 36, F: 41, G: 43 }[name[0]!]!, beats]) });
    expect(deriveChart(evidence).keys.map(keyName)).toEqual(["C major"]);
  });

  it("still hears a song move", () => {
    expect(keysOf(`${times(3, "C Am F G")} ${times(3, "D Bm G A")}`)).toBe("C major, D major@48");
    expect(keysOf(`${times(3, "C Am F G")} ${times(3, "Eb Cm Ab Bb")}`)).toBe("C major, Eb major@48");
  });
});
