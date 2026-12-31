import assert from "node:assert/strict";
import { test } from "node:test";
import { chordTones, getQuality, isDiatonic, mod12, parseChord } from "@fern/theory";
import { type Example, GLOSSARY, type Note, type Step, type TermId } from "../lib/glossary.ts";

const all = Object.entries(GLOSSARY) as [TermId, (typeof GLOSSARY)[TermId]][];
const partOf = ({ steps, notes, seconds }: Example, step: Step): Note[] => {
  const end = steps[steps.indexOf(step) + 1]?.at ?? seconds;
  return notes.filter((n) => n.at >= step.at - 1e-9 && n.at < end - 1e-9);
};
const pitches = (notes: Note[]) => notes.filter((n) => n.voice === "tone").map((n) => n.midi!);
const classes = (midis: number[]) => [...new Set(midis.map(mod12))].sort((a, b) => a - b);
const step = (id: TermId, i: number) => pitches(partOf(GLOSSARY[id].example, GLOSSARY[id].example.steps[i]!));

/** Checks that these notes are this chord: nothing else sounds, only the fifth may be missing, and the bass is right. */
function isChord(symbol: string, midis: number[], where: string) {
  const read = parseChord(symbol);
  assert.ok(read.ok && read.chord, `${where}: ${symbol} is not a chord`);
  const { chord } = read;
  const tones = chordTones(chord);
  const heard = classes(midis);
  const allowed = new Set([...tones.map((t) => t.pc), chord.bass]);
  assert.deepEqual(heard.filter((pc) => !allowed.has(pc)), [], `${where}: ${symbol} has a wrong note`);
  const missing = tones.filter((t) => !heard.includes(t.pc) && t.degree !== "5").map((t) => t.degree);
  assert.deepEqual(missing, [], `${where}: ${symbol} lacks a note`);
  assert.equal(mod12(Math.min(...midis)), chord.bass, `${where}: ${symbol} has another bass`);
}

test("each term has one sentence and an example of about five seconds", () => {
  for (const [id, { says, example }] of all) {
    assert.match(says, /^[A-Z].*[.]$/, id);
    assert.ok(says.length <= 150, `${id} is ${says.length} characters long`);
    assert.doesNotMatch(says.slice(0, -1), /[.!?] [A-Z]/, `${id} has more than one sentence`);
    assert.ok(example.seconds >= 4 && example.seconds <= 6, `${id} lasts ${example.seconds} s`);
    for (const s of example.steps) assert.ok(partOf(example, s).length > 0, `${id}: "${s.label}" is silent`);
    for (const n of example.notes) {
      assert.ok(n.at >= 0 && n.at + n.seconds <= example.seconds + 0.01, `${id} has a note that is cut off`);
      if (n.voice === "tone") assert.ok(n.midi! >= 36 && n.midi! <= 84, `${id} has a note small speakers cannot play`);
    }
  }
});

test("each chord symbol sounds the chord it names", () => {
  let checked = 0;
  for (const [id, { example }] of all) {
    for (const s of example.steps) {
      if (!s.chord) continue;
      isChord(s.label, pitches(partOf(example, s)), id);
      checked += 1;
    }
  }
  assert.ok(checked > 30, `only ${checked} chords`);
});

test("the examples in words sound what they say", () => {
  assert.deepEqual(step("triad", 0), [60, 64, 67]);
  isChord("C", step("major", 0), "major");
  isChord("Cm", step("major", 1), "major");
  isChord("Cm", step("minor", 0), "minor");
  isChord("C", step("minor", 1), "minor");
  isChord("C", step("tonic", 2), "tonic");
  for (const [i, symbol] of ["C", "F", "G7", "C"].entries()) isChord(symbol, step("function", i), "function");
  isChord("Ab", step("outside-key", 2), "outside-key");
  isChord("C", step("bar", 0), "bar");
  isChord("F", step("bar", 1), "bar");
  isChord("F", step("subdominant", 1), "subdominant");
  isChord("G7", step("dominant", 1), "dominant");
  isChord("G", step("capo", 0), "capo");
  isChord("A", step("capo", 1), "capo");
  assert.deepEqual(step("capo", 1), step("capo", 0).map((m) => m + 2));
  assert.deepEqual(step("transpose", 1), step("transpose", 0).map((m) => m + 2));
  assert.deepEqual(classes(step("root", 1)), [9]);
  assert.deepEqual([classes(step("bass-note", 1)), classes(step("bass-note", 3))], [[0], [7]]);
  assert.deepEqual([step("semitone", 0), step("semitone", 1), step("semitone", 2)], [[60], [61], [62]]);
});

test("the points the ear should hear are there", () => {
  const inC = (midi: number) => getQuality("maj").intervals.includes(mod12(midi));
  assert.equal(inC(Math.max(...step("chord-tone", 0))), true);
  assert.equal(inC(Math.max(...step("chord-tone", 1))), false);

  // The same notes under two names.
  assert.deepEqual(step("alternate-reading", 1), step("alternate-reading", 3));

  // Only the bass moves.
  assert.deepEqual(classes(step("slash-chord", 0)), classes(step("slash-chord", 1)));

  const g = { tonic: 7, mode: "major" } as const;
  const scale = step("key", 0);
  assert.ok(scale.every((m) => isDiatonic(m, g)));
  assert.deepEqual([classes(scale).length, scale[0]! + 12], [7, scale.at(-1)]);

  assert.ok(step("scale", 0).every((m) => isDiatonic(m, g)));
  assert.deepEqual(step("scale", 1), step("scale", 0).toReversed());
  assert.ok(step("mode", 0).every((m) => isDiatonic(m, { tonic: 0, mode: "major" })));
  assert.deepEqual([step("mode", 1)[0], classes(step("mode", 1))], [60, [0, 2, 3, 5, 7, 8, 10]]);
  assert.deepEqual([0, 1, 2, 3].map((i) => mod12(Math.max(...step("degree", i)) - 60)), [0, 4, 7, 10]);
  assert.ok(step("outside-key", 2).some((m) => !isDiatonic(m, { tonic: 0, mode: "major" })));
  // The melody is the same with and without its chords.
  assert.ok(step("harmony", 0).every((m) => step("harmony", 1).includes(m)));

  assert.deepEqual(classes(step("power-chord", 0)), [4, 11]);
  assert.deepEqual(step("no-chord", 1), []);
});

test("beats come at the speed and in the groups that are named", () => {
  const taps = (id: TermId, i: number) => partOf(GLOSSARY[id].example, GLOSSARY[id].example.steps[i]!).filter((n) => n.voice !== "tone");
  const gap = (notes: Note[]) => notes[1]!.at - notes[0]!.at;
  assert.ok(Math.abs(60 / gap(taps("tempo", 0)) - 80) < 0.01);
  assert.ok(Math.abs(60 / gap(taps("tempo", 1)) - 160) < 0.01);
  const stress = (i: number) => taps("time-signature", i).map((n) => (n.voice === "accent" ? "X" : ".")).join("");
  assert.equal(stress(0), "X...X...");
  assert.equal(stress(1), "X..X..X..");
});
