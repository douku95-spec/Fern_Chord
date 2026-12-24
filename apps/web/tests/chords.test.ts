import assert from "node:assert/strict";
import { test } from "node:test";
import catalog from "../../../contracts/chord-qualities.json" with { type: "json" };
import type { Chord, LaneName } from "../../../contracts/evidence.ts";
import { understory as song } from "../fixtures/understory.ts";
import { chordTones, harmonicFunction, noteText, viewChord } from "../lib/chords.ts";
import { clock, keyAt, positionAt } from "../lib/song.ts";

const C = { tonic: 0, mode: "major" } as const;
const chord = (root: number, quality: string, bass = root): Chord => ({ root, quality, bass });
const plain = (s: string) => s.replaceAll("♭", "b").replaceAll("♯", "#");

test("names a chord at each detail level without losing Deep", () => {
  const cmaj9 = chord(0, "maj9");
  assert.equal(viewChord(cmaj9, C, "simple").text, "C");
  assert.equal(viewChord(cmaj9, C, "standard").text, "Cmaj7");
  assert.equal(viewChord(cmaj9, C, "deep").text, "Cmaj9");
  assert.equal(viewChord(chord(0, "add9", 4), C, "simple").text, "C");
  assert.equal(viewChord(chord(0, "add9", 4), C, "standard").text, "C/E");
});

test("spells by key", () => {
  assert.equal(viewChord(chord(6, "7"), { tonic: 11, mode: "major" }).text, "F♯7");
  assert.equal(viewChord(chord(3, "7"), C).text, "E♭7");
  assert.equal(viewChord(chord(1, "dim7"), C).text, "C♯dim7");
  assert.deepEqual(chordTones(chord(9, "7b9"), C).map((t) => noteText(t.note)), ["A", "C♯", "E", "G", "B♭"]);
  assert.deepEqual(chordTones(chord(6, "dim7"), C).map((t) => noteText(t.note)), ["F♯", "A", "C", "E♭"]);
  assert.deepEqual(chordTones(chord(7, "7#9b13"), C).map((t) => t.degree), ["R", "3", "5", "♭7", "♯9", "♭13"]);
});

test("speaks chord names in words", () => {
  const say = (c: Chord) => viewChord(c, C).spoken;
  assert.equal(say(chord(2, "m9")), "D minor 9");
  assert.equal(say(chord(10, "13#11")), "B flat 13 sharp 11");
  assert.equal(say(chord(0, "add9", 4)), "C add 9 over E");
  assert.equal(say(chord(0, "maj")), "C major");
  assert.equal(say(chord(0, "mMaj7")), "C minor major 7");
  assert.equal(say(chord(11, "m7b5")), "B minor 7 flat 5");
  assert.equal(say(chord(4, "5")), "E power chord");
});

test("every quality in the contract has a name, spoken form and tones in all keys", () => {
  for (const q of catalog.qualities)
    for (let root = 0; root < 12; root++)
      for (const mode of ["major", "minor"] as const) {
        const view = viewChord(chord(root, q.id), { tonic: (root * 5) % 12, mode });
        assert.match(view.text, /^[A-G]/);
        assert.doesNotMatch(view.spoken, /undefined|[()#♭♯]/, `${q.id}: ${view.spoken}`);
        const tones = chordTones(chord(root, q.id), { tonic: 0, mode });
        assert.equal(tones.length, q.intervals.length);
        for (const t of tones) assert.ok(Math.abs(t.note.accidental) <= 2, `${q.id} on ${root}`);
      }
});

test("assigns harmonic function", () => {
  assert.equal(harmonicFunction(chord(0, "maj9"), C), "tonic");
  assert.equal(harmonicFunction(chord(2, "m9"), C), "subdominant");
  assert.equal(harmonicFunction(chord(7, "13b9"), C), "dominant");
  assert.equal(harmonicFunction(chord(9, "7b9"), C), "other");
});

test("fixture: names agree with the notes heard", () => {
  for (const [lane, events] of Object.entries(song.chart.lanes) as [LaneName, typeof song.chart.lanes.combined][]) {
    events.forEach((e, i) => {
      const where = `${lane} ${JSON.stringify(positionAt(e.start, song.rhythm.beats))} ${e.reading.symbol}`;
      if (i > 0) assert.ok(e.start >= events[i - 1]!.end - 0.001, where);
      assert.ok(e.alternates.length <= 3, where);
      const symbols = [e.reading, ...e.alternates].map((r) => r.symbol);
      assert.equal(new Set(symbols).size, symbols.length, where);
      const key = keyAt(e.start, song.chart.keys);
      const heard = new Set(Object.values(e.notesHeard).flat().map((m) => m % 12));
      const { chord: main } = e.reading;
      if (!main) return assert.ok(heard.size <= 1, where);
      const q = catalog.qualities.find((x) => x.id === main.quality)!;
      const rel = new Set([...heard].map((pc) => (pc - main.root + 12) % 12));
      for (const interval of rel) assert.ok(q.intervals.includes(interval), `${where}: extra ${interval}`);
      for (const interval of q.intervals) if (!q.omit.includes(interval)) assert.ok(rel.has(interval), `${where}: missing ${interval}`);
      for (const r of [e.reading, ...e.alternates]) assert.equal(plain(viewChord(r.chord!, key).text), r.symbol, where);
    });
  }
});

test("positions and clock", () => {
  const dm9 = song.chart.lanes.combined.find((e) => e.reading.symbol === "Dm9")!;
  assert.deepEqual(positionAt(dm9.start, song.rhythm.beats), { bar: 5, beat: 1 });
  assert.equal(clock(71.96), "1:11");
  assert.equal(clock(11.43, true), "0:11.4");
});
