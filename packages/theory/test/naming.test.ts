import { describe, expect, it } from "vitest";
import { evidenceFromNotes, nameChord, parseChord, QUALITIES, type NoteEvent } from "../src/index.ts";
import { random } from "./song.ts";

const PC: Record<string, number> = { C: 0, Db: 1, D: 2, Eb: 3, E: 4, F: 5, "F#": 6, G: 7, Ab: 8, A: 9, Bb: 10, B: 11 };
const pcs = (text: string) => text.split(" ").map((n) => PC[n]!);
const weigh = (notes: number[]): number[] => Array.from({ length: 12 }, (_, i) => (notes.includes(i) ? 1 : 0));
/** Names a set of notes over a bass; the bass counts as heard only if it is also in the notes. */
const symbols = (notes: string, bass: string | null, options = {}) =>
  nameChord({ weights: weigh(pcs(notes)), bass: bass === null ? null : PC[bass]! }, options).map((r) => r.symbol);

const held = (midi: number, velocity = 0.8, start = 0, end = 2): NoteEvent => ({ start, end, midi, velocity });
const best = (notes: NoteEvent[], bassNotes?: NoteEvent[]) => nameChord(evidenceFromNotes(notes, { bassNotes }))[0]!;

describe("exact notes", () => {
  it("names every chord type in every root", () => {
    for (const quality of QUALITIES) {
      for (let root = 0; root < 12; root++) {
        const notes = quality.intervals.map((i) => (root + i) % 12);
        const top = nameChord({ weights: weigh(notes), bass: root })[0]!;
        expect(top.chord, `${root} ${quality.id}`).toEqual({ root, quality: quality.id, bass: root });
      }
    }
  });
  it("names every chord type whose fifth may be left out", () => {
    for (const quality of QUALITIES.filter((q) => q.omit.includes(7))) {
      const notes = quality.intervals.filter((i) => i !== 7);
      const readings = nameChord({ weights: weigh(notes), bass: 0 });
      const wanted = readings.findIndex((r) => r.chord?.root === 0 && r.chord.quality === quality.id);
      // C6 without its fifth is exactly Am over C, so there the triad may come first.
      expect(wanted, quality.id).toBe(quality.id === "6" ? 1 : 0);
    }
  });
  it("lets the bass supply the root", () => {
    for (const quality of QUALITIES.filter((q) => q.tier === 2 || ["9", "maj9", "m9", "13", "7b9", "13b9"].includes(q.id))) {
      const upper = quality.intervals.filter((i) => i !== 0);
      const found = nameChord({ weights: weigh(upper), bass: 0 }, { limit: 3 });
      expect(found.some((r) => r.chord?.root === 0 && r.chord.quality === quality.id), quality.id).toBe(true);
    }
  });
  it("gives scores that fall in order and stay within 0 and 1", () => {
    const readings = nameChord({ weights: weigh([0, 4, 7, 9]), bass: 0 });
    for (let i = 1; i < readings.length; i++) expect(readings[i]!.score).toBeLessThanOrEqual(readings[i - 1]!.score);
    expect(readings.reduce((sum, r) => sum + r.score, 0)).toBeLessThanOrEqual(1);
  });
  it("says no chord for silence", () => {
    expect(nameChord({ weights: weigh([]) })).toEqual([{ chord: null, symbol: "N.C.", score: 1 }]);
  });
});

describe("one sound, two names", () => {
  it.each([
    ["C E G A", "C", ["C6", "Am7/C"]],
    ["C E G A", "A", ["Am7", "C6/A"]],
    ["D F Ab C", "D", ["Dm7b5", "Fm6/D"]],
    ["D F Ab C", "F", ["Fm6", "Dm7b5/F"]],
    ["E G B D", "C", ["Cmaj9", "Em7/C"]],
    ["D F A C", "G", ["G9sus4", "Dm7/G"]],
    ["F A C", "G", ["F/G", "G9sus4"]],
    ["C D G", "C", ["Csus2", "Gsus4/C"]],
    ["C Eb F# A", "C", ["Cdim7", "Adim7/C"]],
    ["D F# A", "C", ["D/C", "D7/C"]],
  ])("offers every reading of %s over %s", (notes, bass, expected) => {
    const found = symbols(notes, bass, { key: { tonic: 0, mode: "major" }, limit: 4 });
    for (const symbol of expected) expect(found).toContain(symbol);
  });
  it("puts the bass note first when it can be the root", () => {
    expect(symbols("C E G A", "C")[0]).toBe("C6");
    expect(symbols("C E G A", "A")[0]).toBe("Am7");
    expect(symbols("E G B D", "C")[0]).toBe("Cmaj9");
    expect(symbols("E G B D", "E")[0]).toBe("Em7");
  });
  it("tells D/C from D7/C by who plays the C", () => {
    expect(symbols("D F# A", "C")[0]).toBe("D/C");
    expect(symbols("D F# A C", "C")[0]).toBe("D7/C");
  });
  it("lets a chord model's label tip the balance but not overrule clear notes", () => {
    const hint = (text: string) => {
      const read = parseChord(text);
      return { hints: read.ok && read.chord ? [{ chord: read.chord, weight: 1 }] : [] };
    };
    const bare = symbols("C G", "C", hint("Cm"));
    expect(bare.slice(0, 2)).toEqual(["C5", "Cm"]);
    expect(symbols("C E G", "C", hint("Cm"))[0]).toBe("C");
    expect(symbols("C E G", "C", hint("F#m7"))[0]).toBe("C");
  });
});

describe("damaged notes", () => {
  it("keeps the plain name when an extension is only faintly heard", () => {
    const weights = weigh([0, 4, 7]);
    weights[11] = 0.3;
    weights[2] = 0.25;
    expect(nameChord({ weights, bass: 0 })[0]!.symbol).toBe("C");
  });
  it("ignores a short passing note", () => {
    const triad = [60, 64, 67].map((m) => held(m));
    expect(best([...triad, held(65, 0.8, 0.5, 0.75)]).symbol).toBe("C");
    expect(best([...triad, held(62, 0.8, 1, 1.25), held(65, 0.8, 1.25, 1.5)]).symbol).toBe("C");
  });
  it("ignores weak overtone ghosts of a triad", () => {
    // The twelfth above E is B and the one above G is D: together they would make Cmaj9.
    const triad = [48, 52, 55].map((m) => held(m));
    const ghosts = [48, 52, 55].flatMap((m) => [held(m + 12, 0.35), held(m + 19, 0.35)]);
    expect(best([...triad, ...ghosts]).symbol).toBe("C");
  });
  it("keeps a real note that sits a twelfth above another", () => {
    const notes = [48, 52, 55, 71].map((m) => held(m));
    expect(best(notes).symbol).toBe("Cmaj7");
  });
  it("names an arpeggio like the held chord", () => {
    const notes = [57, 60, 64, 67].map((m, i) => held(m, 0.7, i * 0.5, (i + 1) * 0.5));
    expect(best(notes).symbol).toBe("Am7");
  });

  /** Each trial drops the fifth sometimes, varies loudness, adds ghosts and one passing note. */
  function damaged(quality: (typeof QUALITIES)[number], root: number, rand: () => number): NoteEvent[] {
    const base = 48 + root;
    const notes: NoteEvent[] = [];
    quality.intervals.forEach((interval) => {
      if (interval === 7 && quality.omit.includes(7) && rand() < 0.4) return;
      const midi = base + interval + (interval > 0 && rand() < 0.5 ? 12 : 0);
      const velocity = 0.55 + 0.4 * rand();
      const start = 0.05 * rand();
      const end = 1.6 + 0.4 * rand();
      notes.push({ midi, velocity, start, end });
      if (rand() < 0.5) notes.push({ midi: midi + 12, velocity: velocity * 0.4, start: start + 0.01, end });
      if (rand() < 0.5) notes.push({ midi: midi + 19, velocity: velocity * 0.35, start: start + 0.01, end });
    });
    const at = 0.4 + rand();
    notes.push({ midi: 60 + Math.floor(rand() * 12), velocity: 0.7, start: at, end: at + 0.2 });
    return notes;
  }
  const TRIALS = 60;
  function trial(quality: (typeof QUALITIES)[number]) {
    const rand = random(quality.id.length * 101 + quality.intervals.reduce((a, b) => a * 13 + b, 0));
    let first = 0;
    let topFour = 0;
    for (let n = 0; n < TRIALS; n++) {
      const root = n % 12;
      const notes = damaged(quality, root, rand);
      const readings = nameChord(evidenceFromNotes(notes, { bassNotes: [held(36 + root)] }), { limit: 4 });
      const at = readings.findIndex((r) => r.chord?.root === root && r.chord.quality === quality.id && r.chord.bass === root);
      if (at === 0) first++;
      if (at >= 0) topFour++;
    }
    return { first: first / TRIALS, topFour: topFour / TRIALS };
  }
  it("finds every chord type among the first four readings nearly always", () => {
    const results = QUALITIES.map((q) => ({ id: q.id, ...trial(q) }));
    for (const r of results) expect(r.topFour, r.id).toBeGreaterThanOrEqual(0.9);
    const mean = results.reduce((sum, r) => sum + r.first, 0) / results.length;
    expect(mean).toBeGreaterThanOrEqual(0.9);
  });
});
