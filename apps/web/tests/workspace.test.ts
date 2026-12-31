import assert from "node:assert/strict";
import { test } from "node:test";
import { buildChart, DEFAULT_VIEW, emptyEdits } from "@fern/chart";
import { beatsText, ChartIndex, clock, lastAt, placeText } from "../lib/chart-index.ts";
import { safeFileName } from "../lib/download.ts";
import { fitName } from "../lib/fit.ts";
import { chordKinds, harmonicFunction } from "../lib/harmony.ts";
import { QUALITIES } from "@fern/theory";
import { chosen, covered, extend, firstChord, pick, pickBar } from "../lib/selection.ts";
import { bassOf } from "../lib/shown.ts";
import { zoomBy, zoomFor } from "../lib/zoom.ts";
import { evidenceOf } from "../scripts/song-kit.ts";

const song = (chords: string[], beatsPerChord: number, beats: number, bpm = 120) =>
  new ChartIndex(buildChart(evidenceOf({ id: "", title: "", bpm, chords, beatsPerChord, beats }), emptyEdits(), DEFAULT_VIEW));

test("lookups agree with a plain search, at and between every beat", () => {
  const index = song(["C:maj", "G:7", "A:min7"], 3, 31);
  const events = index.events("combined");
  assert.ok(events.length > 5);
  for (let time = 0; time < index.chart.durationSec; time += 0.125) {
    const near = time + 1e-3;
    assert.equal(index.event("combined", time), events.findLast((e) => e.start <= near) ?? events[0]);
    assert.equal(index.bar(time), index.chart.bars.findLast((b) => b.start <= near) ?? index.chart.bars[0]);
  }
  assert.deepEqual(index.position(2.6), { bar: 2, beat: 2 });
  assert.equal(index.event("piano", 1), null);
  assert.deepEqual(index.slice("piano", 0, 9), [0, 0]);
  assert.equal(lastAt([], 3), -1);
});

test("steps along the beats stop at both ends of the song", () => {
  const index = song(["C:maj"], 4, 8);
  assert.equal(index.beatFrom(1, 1), 1.5);
  assert.equal(index.beatFrom(1.2, -1), 0.5);
  assert.equal(index.beatFrom(0, -1), 0);
  assert.equal(index.beatFrom(3.5, 1), index.chart.durationSec);
  assert.equal(index.beatFrom(3.5, 9), index.chart.durationSec);
  assert.equal(index.beatFrom(index.chart.durationSec, -1), 3.5);
});

test("places and times in words", () => {
  assert.equal(placeText({ bar: 12, beat: 3 }), "Bar 12, beat 3");
  assert.equal(placeText(null), "Before the first beat");
  assert.equal(clock(187.44, true), "3:07.4");
  assert.equal(clock(59.9), "0:59");
  // 0.3 is a little less than three tenths in binary, and must not show as 0.2.
  assert.equal(clock(0.1 + 0.2, true), "0:00.3");
  assert.equal(clock(-1), "0:00");
  assert.equal(beatsText(1), "1 beat");
  assert.equal(beatsText(2.5), "2.5 beats");
});

test("a selection grows from where it began, and points at the same music after the chords change", () => {
  const index = song(["C:maj", "G:maj", "A:min", "F:maj"], 4, 32);
  const [a, b, c] = index.events("combined");
  assert.equal(chosen(index, firstChord(index)), a);
  const grown = extend(extend(pick(b!), c!, c!), a!, a!);
  assert.deepEqual(covered(index, grown), { start: a!.start, end: b!.end });
  const bars = pickBar(index.chart.bars[1]!, b!);
  assert.deepEqual(covered(index, bars), { start: 2, end: 4 });
  // The lane went away: the whole band takes its place.
  assert.equal(chosen(index, { ...pick(b!), lane: "piano" }), b);
  const busier = song(["C:maj", "D:min"], 2, 32);
  assert.ok(chosen(busier, pick(b!))!.start <= b!.start && chosen(busier, pick(b!))!.end > b!.start);
});

test("one-beat chords open wide enough to read, long songs not needlessly wide", () => {
  const busy = zoomFor(song(["C:maj", "G:7", "A:min7", "F:maj7"], 1, 64, 180));
  assert.ok(busy.first / 3 >= 45, `${busy.first / 3} px for a chord of one beat`);
  const calm = zoomFor(song(["C:maj", "G:maj"], 8, 64, 60));
  assert.ok(calm.first < 80);
  for (const zoom of [busy, calm]) {
    assert.ok(zoom.min <= zoom.first && zoom.first <= zoom.max);
    assert.equal(zoomBy(zoom.first, -99, zoom), zoom.min);
    assert.equal(zoomBy(zoom.first, 99, zoom), zoom.max);
  }
});

test("names shrink, then stack, then are cut visibly", () => {
  const label = { text: "F♯m7♭5", plain: "F#m7b5", root: "F♯", base: "m", raised: "7♭5", bass: null, spoken: "" };
  assert.deepEqual(fitName(label, 400, 24), { size: 24, stacked: false, label });
  const tight = fitName(label, 34, 24, { least: 15, tall: true });
  assert.ok(tight.stacked && tight.label === label && tight.size >= 11);
  const least = fitName(label, 14, 24, { least: 15, tall: true });
  assert.equal(least.label.raised + least.label.base, "");
  // A lane of an instrument has no room for two lines.
  assert.deepEqual([fitName(label, 34, 16).label.base, fitName(label, 34, 16).label.raised], ["m", "…"]);
});

test("the function of a chord in its key", () => {
  const chord = (root: number, quality: string) => ({ root, quality, bass: root });
  const C = { tonic: 0, mode: "major" } as const;
  assert.equal(harmonicFunction(chord(0, "maj7"), C), "tonic");
  assert.equal(harmonicFunction(chord(5, "maj"), C), "subdominant");
  assert.equal(harmonicFunction(chord(7, "7"), C), "dominant");
  // C7 in C pulls away to F, so it is not at rest.
  assert.equal(harmonicFunction(chord(0, "7"), C), "other");
  assert.equal(harmonicFunction(chord(3, "maj"), C), "other");
  assert.equal(harmonicFunction(chord(4, "7"), { tonic: 9, mode: "minor" }), "dominant");
  // A key that was moved below C by transposing.
  assert.equal(harmonicFunction(chord(11, "maj"), { tonic: -1, mode: "major" }), "tonic");
});

test("a chord without a third is judged by the notes it has", () => {
  const at = (root: number, quality: string, tonic: number, mode: "major" | "minor") => harmonicFunction({ root, quality, bass: root }, { tonic, mode });
  assert.equal(at(4, "5", 4, "minor"), "tonic");
  assert.equal(at(4, "5", 7, "major"), "tonic");
  assert.equal(at(11, "5", 7, "major"), "tonic");
  assert.equal(at(9, "5", 7, "major"), "subdominant");
  // F♯5 has a C♯, which G major does not have.
  assert.equal(at(6, "5", 7, "major"), "other");
  assert.equal(at(2, "7sus4", 0, "major"), "subdominant");
  assert.equal(at(0, "7sus4", 0, "major"), "other");
  assert.equal(at(2, "dim7", 9, "minor"), "dominant");
});

test("no chord type is outside a key that has all its notes, and none on a foreign root is inside it", () => {
  const scales = { major: [0, 2, 4, 5, 7, 9, 11], minor: [0, 2, 3, 5, 7, 8, 10] };
  for (const mode of ["major", "minor"] as const) {
    for (const { id, intervals } of QUALITIES) {
      for (let root = 0; root < 12; root++) {
        const found = harmonicFunction({ root, quality: id, bass: root }, { tonic: 0, mode });
        const notes = intervals.map((i) => (root + i) % 12);
        const name = `${id} on ${root} in ${mode}`;
        if (notes.every((n) => scales[mode].includes(n))) assert.notEqual(found, "other", name);
        // The leading note of a minor key, and the diminished chords that stand for its dominant, are the only guests.
        if (!scales[mode].includes(root) && root !== 11 && !id.startsWith("dim")) assert.equal(found, "other", name);
      }
    }
  }
});

test("the bass note is the one in the chord's name, not a lower one that came early", () => {
  const note = (midi: number, name: string) => ({ midi, name, degree: null });
  const event = (bass: string | null, heard: ReturnType<typeof note>[]) => ({ bass, notesHeard: { guitar: [note(50, "D3")], bass: heard } }) as unknown as Parameters<typeof bassOf>[0];
  assert.deepEqual(bassOf(event("F♯", [note(28, "E1"), note(30, "F♯1"), note(42, "F♯2")])), { stem: "bass", note: note(30, "F♯1") });
  assert.equal(bassOf(event("G", [note(28, "E1")]))!.note.name, "E1");
  assert.equal(bassOf({ bass: null, notesHeard: {} } as unknown as Parameters<typeof bassOf>[0]), null);
});

test("kinds of chord in glossary words", () => {
  const kinds = (quality: string, bass = 0) => chordKinds({ root: 0, quality, bass }).map((k) => k.id);
  assert.deepEqual(kinds("maj"), ["triad"]);
  assert.deepEqual(kinds("dim7"), ["seventh"]);
  assert.deepEqual(kinds("m9"), ["extension"]);
  assert.deepEqual(kinds("5"), ["power-chord"]);
  assert.deepEqual(kinds("maj7", 4), ["seventh", "slash-chord"]);
});

test("a title never becomes a path, an extension or a device", () => {
  assert.equal(safeFileName("In B", "pdf"), "In B.pdf");
  assert.equal(safeFileName("../../etc/passwd", "txt"), "etc passwd.txt");
  assert.equal(safeFileName("a\\b:c*?<>|\u0000\u202Efdp", "pdf"), "a b c fdp.pdf");
  assert.equal(safeFileName("CON", "pdf"), "Chart CON.pdf");
  assert.equal(safeFileName(" ... ", "cho"), "Chart.cho");
  assert.equal(safeFileName("雨 🎸", "pdf"), "雨 🎸.pdf");
  assert.ok([...safeFileName("🎸".repeat(300), "pdf")].length <= 84);
});
