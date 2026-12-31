import assert from "node:assert/strict";
import { existsSync, readFileSync } from "node:fs";
import path from "node:path";
import { test } from "node:test";
import { buildChart, DEFAULT_VIEW, emptyEdits } from "@fern/chart";
import type { Evidence, NoteEvent, PitchedStem } from "../../../contracts/evidence.ts";
import type { ViewSettings } from "../../../contracts/project.ts";
import { ChartIndex } from "../lib/chart-index.ts";
import { explain, phraseText } from "../lib/explain.ts";
import { bassOf } from "../lib/shown.ts";
import { evidenceOf } from "../scripts/song-kit.ts";

/** A chord of four beats with these notes, [first beat, beats, ...midi], and then the same a fourth higher. */
function song(parts: Partial<Record<PitchedStem, number[][]>>, sketch: [string, string], view: Partial<ViewSettings> = {}): ChartIndex {
  const evidence = evidenceOf({ id: "", title: "", bpm: 120, chords: sketch, beatsPerChord: 4, beats: 8, stems: Object.keys(parts) as PitchedStem[] });
  for (const [stem, rows] of Object.entries(parts) as [PitchedStem, number[][]][]) {
    evidence.notes![stem] = [0, 1].flatMap((half) =>
      rows.flatMap(([beat, beats, ...midi]): NoteEvent[] => midi.map((m) => ({ start: half * 2 + beat! / 2 + 0.005, end: half * 2 + (beat! + beats!) / 2 - 0.01, midi: m + half * 5, velocity: 0.8 }))),
    );
  }
  return new ChartIndex(buildChart(evidence, emptyEdits(), { ...DEFAULT_VIEW, ...view }));
}
const said = (index: ChartIndex) => {
  const event = index.events("combined")[0]!;
  const phrase = explain(event, index);
  return `${event.label.text}: ${phrase && phraseText(phrase)}`;
};

test("two held parts are told in one sentence, with what they add up to", () => {
  const parts = { bass: [[0, 4, 36]], guitar: [[0, 4, 52, 55, 59, 62]] };
  assert.equal(said(song(parts, ["C:maj7", "F:maj7"])), "Cmaj9: The bass holds C and the guitar plays Em7. Together that is Cmaj9.");
  assert.equal(said(song(parts, ["C:maj7", "F:maj7"], { capo: 3 })), "Cmaj9: The bass holds C and the guitar plays Em7. Together that is Cmaj9, as it sounds.");
});

test("a bass that moves is said to move, from the note that the chord is named from", () => {
  const index = song({ bass: [[0, 2, 34], [2, 2, 32]], piano: [[0, 4, 56, 61, 65]] }, ["Bb:min7", "Eb:min7"]);
  assert.equal(said(index), "B♭m7: The bass moves from B♭ to A♭. The piano plays D♭/A♭. Together that is B♭m7.");
  assert.equal(bassOf(index.events("combined")[0]!)!.note.name, "B♭1");
});

test("instruments that play the same share a sentence, and one that changes is said to change", () => {
  const same = song({ bass: [[0, 4, 36]], guitar: [[0, 4, 48, 52, 55]], piano: [[0, 4, 60, 64, 67]] }, ["C:maj", "F:maj"]);
  assert.equal(said(same), "C: The bass holds C. The guitar and the piano both play C. Together that is C.");
  const moves = song({ bass: [[0, 4, 36]], guitar: [[0, 4, 48, 52, 55, 59]], piano: [[0, 2, 60, 64, 67], [2, 2, 64, 67, 71, 72]] }, ["C:maj7", "F:maj7"]);
  assert.equal(said(moves), "Cmaj7: The bass holds C. The guitar plays Cmaj7 and the piano moves from C to Cmaj7/E. Together that is Cmaj7.");
});

/** Reads the finished sentences and checks them against the lanes, the way a careful reader would. */
function faults(index: ChartIndex): string[] {
  const { transpose } = index.chart.view;
  return index.events("combined").flatMap((event) => {
    const phrase = event.kind === "chord" ? explain(event, index) : null;
    if (!phrase) return [];
    const text = phraseText(phrase);
    const where = `${event.position?.bar}.${event.position?.beat} ${event.label.text}: ${text}`;
    const wrong: string[] = [];
    const bass = bassOf(event)!;
    for (const pattern of [/ith (\S+) in the bass/, /The bass (?:holds|stays longest on) ([A-G][♭♯]*)/]) {
      const named = text.match(pattern)?.[1];
      if (named && named !== bass.note.name.replace(/\d+$/, "")) wrong.push(`names ${named}, but the bass note shown is ${bass.note.name}`);
    }
    const tones = new Set(event.tones.map((t) => t.pc));
    const sounding = index.chart.lanes.slice(1).flatMap(({ events }) =>
      events.filter((e) => e.kind !== "none" && Math.min(e.end, event.end) - Math.max(e.start, event.start) > 0.2 * (event.end - event.start)));
    // Every instrument that plays for a good part of the chord has to be in the text, with its changes.
    for (const e of sounding) {
      const name = e.kind === "chord" ? e.label.text : null;
      if (name && !text.includes(name)) wrong.push(`does not say that the ${e.lane} plays ${name}`);
    }
    if (text.includes("Together that is")) {
      const pcs = new Set(sounding.flatMap((e) => (e.kind === "note" ? [(e.note! + transpose + 12) % 12] : e.tones.map((t) => t.pc))));
      if ([...pcs].some((pc) => !tones.has(pc))) wrong.push("a part has a note that is not in the sum");
      if (event.tones.some((t) => t.degree !== "5" && !pcs.has(t.pc))) wrong.push("the sum has a note that no part has");
    }
    if (!text.includes(event.label.text) && !/That is/.test(text)) wrong.push("does not name the chord");
    return wrong.map((w) => `${where} -> ${w}`);
  });
}

test("no sentence about the demo song contradicts its lanes, in any key", () => {
  const evidence = JSON.parse(readFileSync(path.join(import.meta.dirname, "../../../worker/demo/evidence.json"), "utf8")) as Evidence;
  for (const transpose of [0, -5, 6]) {
    const index = new ChartIndex(buildChart(evidence, emptyEdits(), { ...DEFAULT_VIEW, transpose }));
    assert.deepEqual(faults(index), []);
  }
});

// The benchmark songs are made on this computer and are not part of the app, so their check only runs where they are.
const songs = process.env.FERN_SONGS ? path.join(process.env.FERN_SONGS, "projects") : "";
test("nor about the songs in FERN_SONGS", { skip: !existsSync(songs) }, () => {
  for (const id of ["98fd657b7f0a952bea37", "bd9934dca88d731708fe", "303f1441e4a431366874"]) {
    const evidence = JSON.parse(readFileSync(path.join(songs, id, "result/evidence.json"), "utf8")) as Evidence;
    for (const transpose of [0, 3]) assert.deepEqual(faults(new ChartIndex(buildChart(evidence, emptyEdits(), { ...DEFAULT_VIEW, transpose }))), []);
  }
});
