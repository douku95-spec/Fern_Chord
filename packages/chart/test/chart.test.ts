import { parseChord, QUALITIES } from "@fern/theory";
import { describe, expect, it } from "vitest";
import { makeEvidence } from "../../theory/test/song.ts";
import {
  barCells, buildChart, changeMeter, chooseAlternate, DEFAULT_VIEW, laneOf, merge, moveBoundary, positionAt, retype, revert,
  scaleTempo, setDownbeat, setKey, setVocals, showLane, split, tapTempo, toChordPro, toExplore, type Chart, type ChartEdits, type Evidence, type ViewSettings,
} from "../src/index.ts";
import { at, checkTiling, devEvidence, edits, must, outline, sketchOnly } from "./helpers.ts";

const view = (changes: Partial<ViewSettings> = {}): ViewSettings => ({ ...DEFAULT_VIEW, ...changes });

/** Four bars at 120 per minute, so a bar lasts two seconds. */
const LOOP = makeEvidence({
  parts: { piano: { chords: [["Dm9", 4], ["G13", 4], ["Cmaj9", 4], ["Am7", 4]] } },
  bass: [[38, 4], [43, 4], [36, 4], [45, 4]],
});

const SEVEN = (() => {
  const chords: [string, number][] = [["Em", 4], ["Em", 4], ["C", 7], ["D", 7], ["C", 7], ["D", 7], ["G", 4], ["G", 4]];
  const evidence = makeEvidence({ parts: { guitar: { chords } }, bass: [40, 40, 36, 38, 36, 38, 43, 43].map((midi, i) => [midi, chords[i]![1]]) });
  evidence.rhythm.beats = evidence.rhythm.beats.map((b, i) => ({ ...b, beatInBar: (i % 4) + 1 }));
  return evidence;
})();

const bars = (evidence: Evidence, e: ChartEdits) =>
  buildChart(evidence, e, DEFAULT_VIEW).bars.map((b) => `${b.beats.length}:${Math.round(b.start * 100) / 100}`).join(" ");

describe("what the screen gets", () => {
  it("shows lanes, bars, positions, confidence, alternates and notes", () => {
    const chart = buildChart(LOOP, edits(), DEFAULT_VIEW);
    expect(chart.lanes.map((l) => l.name)).toEqual(["combined", "piano", "bass"]);
    expect(outline(chart)).toBe("Dm9@0 G13@2 Cmaj9@4 Am7@6");
    expect(chart.bars.map((b) => [b.number, b.start, b.beatsPerBar, b.beatUnit])).toEqual([[1, 0, 4, 4], [2, 2, 4, 4], [3, 4, 4, 4], [4, 6, 4, 4]]);
    const g = at(chart, 2.5);
    expect(g).toMatchObject({
      id: "combined@2.000", position: { bar: 2, beat: 1 }, beats: 4, kind: "chord", edited: null, bass: "G",
      label: { text: "G13", root: "G", base: "", raised: "13", spoken: "G 13" },
    });
    expect(g.tones.map((t) => `${t.name} ${t.degree}`)).toContain("F ♭7");
    expect(g.notesHeard.bass).toEqual([{ midi: 43, name: "G2", inChord: true }]);
    expect(g.alternates.length).toBeGreaterThan(0);
    expect(positionAt(chart, 3.25)).toEqual({ bar: 2, beat: 3.5 });
    expect(at(chart, 0, "bass")).toMatchObject({ kind: "note", chord: null, note: 2, label: { text: "D" } });
  });

  it("keeps Deep whatever level is shown", () => {
    const names = (detail: ViewSettings["detail"]) => outline(buildChart(LOOP, edits(), view({ detail })));
    expect(names("simple")).toBe("Dm@0 G@2 C@4 Am@6");
    expect(names("standard")).toBe("Dm7@0 G7@2 Cmaj7@4 Am7@6");
    expect(names("deep")).toBe("Dm9@0 G13@2 Cmaj9@4 Am7@6");
    expect(at(buildChart(LOOP, edits(), view({ detail: "simple" })), 0).chord).toEqual({ root: 2, quality: "m9", bass: 2 });
  });

  it("hides the lane of an instrument that is not there", () => {
    for (const name of ["jazz", "math", "prog"] as const) {
      const evidence = devEvidence(name);
      const lanes = buildChart(evidence, edits(), DEFAULT_VIEW).lanes.map((l) => l.name);
      for (const stem of ["guitar", "piano", "bass", "other"] as const) expect(lanes.includes(stem)).toBe(evidence.stems![stem].present);
    }
  });

  it("shows and hides an instrument without touching the combined lane", () => {
    const evidence = devEvidence("jazz");
    const names = (chart: Chart) => chart.lanes.map((l) => l.name).join(" ");
    const before = buildChart(evidence, edits(), DEFAULT_VIEW);
    expect(names(before)).toBe("combined piano bass other");
    expect(before.instruments).toContainEqual({ name: "guitar", found: false, shown: false, heard: true });

    let e = must(retype(edits(), before, at(before, 10, "piano"), "Eb9"));
    e = must(showLane(e, before, "piano", false));
    const hidden = buildChart(evidence, e, DEFAULT_VIEW);
    expect(names(hidden)).toBe("combined bass other");
    expect(hidden.lanes[0]).toEqual(before.lanes[0]);

    e = must(showLane(e, hidden, "guitar", true));
    const more = buildChart(evidence, e, DEFAULT_VIEW);
    expect(names(more)).toBe("combined guitar bass other");
    expect(more.lanes[0]).toEqual(before.lanes[0]);
    checkTiling(more);

    e = must(showLane(must(showLane(e, more, "piano", null)), more, "guitar", null));
    expect(e).not.toHaveProperty("lanes");
    const back = buildChart(evidence, e, DEFAULT_VIEW);
    expect(names(back)).toBe("combined piano bass other");
    expect(at(back, 10, "piano")).toMatchObject({ edited: "typed", label: { plain: "Eb9" } });
  });

  it("does not show a lane in which nothing was heard", () => {
    const chart = buildChart(devEvidence("pop"), edits(), DEFAULT_VIEW);
    expect(showLane(edits(), chart, "other", true)).toEqual({ ok: false, message: "No notes were heard from the other instruments, so there is no lane to show." });
    expect(showLane(edits(), chart, "vocals", true).ok).toBe(false);
    expect(must(showLane(edits(), chart, "guitar", true))).toEqual(edits());
  });

  it("brings vocals in and out without losing edits", () => {
    const evidence = devEvidence("pop");
    let e = edits();
    let chart = buildChart(evidence, e, DEFAULT_VIEW);
    e = must(retype(e, chart, at(chart, 10), "F#m9/B"));
    e = must(setVocals(e, true));
    chart = buildChart(evidence, e, DEFAULT_VIEW);
    expect(laneOf(chart, "vocals")).not.toBeNull();
    expect(at(chart, 10)).toMatchObject({ edited: "typed", label: { plain: "F#m9/B" } });
    checkTiling(chart);
    chart = buildChart(evidence, must(setVocals(e, false)), DEFAULT_VIEW);
    expect(laneOf(chart, "vocals")).toBeNull();
    expect(at(chart, 10).label.plain).toBe("F#m9/B");
  });
});

describe("transposing and the capo", () => {
  const inKey = (tonic: number, mode: "major" | "minor", chords: string[], v: Partial<ViewSettings>) => {
    const song = makeEvidence({ parts: { piano: { chords: chords.map((c) => [c, 4]) } } });
    const e = edits({ keys: [{ start: 0, end: 100, tonic, mode }] });
    const chart = buildChart(song, e, view(v));
    let typed = e;
    chords.forEach((c, i) => {
      const plain = buildChart(song, typed, DEFAULT_VIEW);
      typed = must(retype(typed, plain, at(plain, i * 2 + 0.5), c));
    });
    const shown = buildChart(song, typed, view(v));
    return { key: chart.keys[0]!.plain, shapes: chart.keys[0]!.shapes, chords: laneOf(shown, "combined")!.events.map((x) => x.label.plain), capo: laneOf(shown, "combined")!.events.map((x) => x.shape?.plain) };
  };

  it("spells F#7 in B major", () => {
    expect(inKey(11, "major", ["B", "F#7", "G#m7", "E/B"], {}).chords).toEqual(["B", "F#7", "G#m7", "E/B"]);
    expect(inKey(9, "major", ["A", "E7", "F#m7"], { transpose: 2 })).toMatchObject({ key: "B major", chords: ["B", "F#7", "G#m7"] });
  });

  it("chooses the usual key names, and F# or Gb by where it came from", () => {
    expect(inKey(0, "major", ["C", "Fm6", "G7/B"], { transpose: 1 })).toMatchObject({ key: "Db major", chords: ["Db", "Gbm6", "Ab7/C"] });
    expect(inKey(4, "major", ["E", "B7", "A/C#"], { transpose: 2 })).toMatchObject({ key: "F# major", chords: ["F#", "C#7", "B/D#"] });
    expect(inKey(3, "major", ["Eb", "Bb7", "Ab/C"], { transpose: 3 })).toMatchObject({ key: "Gb major", chords: ["Gb", "Db7", "Cb/Eb"] });
    expect(inKey(0, "major", ["C", "F"], { transpose: 6 }).key).toBe("F# major");
    expect(inKey(0, "major", ["C", "F"], { transpose: -6 }).key).toBe("Gb major");
    expect(inKey(2, "minor", ["Dm", "A7"], { transpose: 6 })).toMatchObject({ key: "G# minor", chords: ["G#m", "D#7"] });
  });

  it("writes a key with two names the way a person chose", () => {
    const song = makeEvidence({ parts: { piano: { chords: [["F#", 4], ["B", 4], ["C#7", 4], ["F#", 4]] } }, bass: [[42, 4], [47, 4], [37, 4], [42, 4]] });
    const show = (e: ChartEdits, v: Partial<ViewSettings> = {}) => {
      const chart = buildChart(song, e, view(v));
      return `${chart.keys[0]!.plain} ${chart.keys[0]!.spelling ?? "-"}: ${chart.lanes[0]!.events.map((x) => x.label.plain).join(" ")}`;
    };
    const set = (tonic: number, mode: "major" | "minor", spelling: "sharp" | "flat" | undefined, v: Partial<ViewSettings> = {}) =>
      must(setKey(edits(), buildChart(song, edits(), view(v)), { start: 0, end: 60 }, { tonic, mode, ...(spelling && { spelling }) }));
    const sharp = set(6, "major", "sharp");
    expect(show(sharp)).toBe("F# major sharp: F# B C#7 F#");
    expect(show(set(6, "major", "flat"))).toBe("Gb major flat: Gb Cb Db7 Gb");
    expect(show(set(6, "major", undefined))).toBe(show(set(6, "major", "flat")));
    expect(show(sharp, { transpose: 1 })).toBe("G major -: G C D7 G");
    expect(show(sharp, { transpose: 12 })).toBe("F# major sharp: F# B C#7 F#");
    expect(show(set(3, "minor", "sharp"))).toMatch(/^D# minor sharp: F# /);
    expect(show(set(3, "minor", "flat"))).toMatch(/^Eb minor flat: Gb /);
    expect(set(7, "major", "sharp").keys![0]).not.toHaveProperty("spelling");
    // Chosen as shown: a step up, G flat is what sounds as F.
    const up = set(6, "major", "sharp", { transpose: 1 });
    expect(up.keys![0]).toMatchObject({ tonic: 5, spelling: "sharp" });
    expect(show(up, { transpose: 1 })).toMatch(/^F# major sharp/);
    const chart = buildChart(song, sharp, DEFAULT_VIEW);
    expect(toChordPro(chart, { title: "S" })).toContain("{key: F#}");
    expect(toExplore(chart, { title: "S" }).keys[0]).toMatchObject({ tonic: 6, spelling: "sharp" });
  });

  it("gives guitar shapes for a capo on top of a transposition", () => {
    const capo = inKey(8, "major", ["Ab", "Db/F", "Eb7"], { capo: 1 });
    expect(capo).toMatchObject({ key: "Ab major", shapes: "G major", chords: ["Ab", "Db/F", "Eb7"], capo: ["G", "C/E", "D7"] });
    expect(inKey(8, "major", ["Ab", "Db/F"], { capo: 3, transpose: 2 })).toMatchObject({ key: "Bb major", shapes: "G major", capo: ["G", "C/E"] });
  });

  it("comes back to the same names after 12 semitones, and stays in range", () => {
    const evidence = devEvidence("jazz");
    const plain = outline(buildChart(evidence, edits(), DEFAULT_VIEW));
    for (const transpose of [12, -12]) expect(outline(buildChart(evidence, edits(), view({ transpose })))).toBe(plain);
    expect(buildChart(evidence, edits(), view({ transpose: 40, capo: 30 })).view).toMatchObject({ transpose: 12, capo: 11 });
  });

  it("costs almost nothing once a song has been read", () => {
    const evidence = devEvidence("jazz");
    const first = buildChart(evidence, edits(), DEFAULT_VIEW);
    const times = Array.from({ length: 25 }, (_, i) => {
      const start = performance.now();
      expect(buildChart(evidence, edits(), view({ transpose: i - 12, capo: 2 })).song).toBe(first.song);
      return performance.now() - start;
    });
    expect(Math.min(...times)).toBeLessThan(20);
  });
});

describe("typing chords", () => {
  it("takes every chord type over every bass, in any transposition, and shows it back", () => {
    const plain = buildChart(LOOP, edits(), DEFAULT_VIEW);
    const event = at(plain, 0);
    for (const { id } of QUALITIES) {
      for (let bass = 0; bass < 12; bass++) {
        const chord = { root: (bass * 5) % 12, quality: id, bass };
        const e = edits({ overrides: [{ id: "c1", lane: "combined", start: 0, end: 2, chord, origin: "typed" }] });
        const shown = at(buildChart(LOOP, e, view({ transpose: bass - 6 })), 0).label.plain;
        const typed = must(retype(edits(), buildChart(LOOP, edits(), view({ transpose: bass - 6 })), event, shown));
        expect(typed.overrides[0]?.chord ?? event.chord, shown).toEqual(chord);
      }
    }
  });

  it("explains what is wrong with a chord it cannot read", () => {
    const chart = buildChart(LOOP, edits(), DEFAULT_VIEW);
    for (const text of ["H7", "Cwow", "  "]) {
      const result = retype(edits(), chart, at(chart, 0), text);
      expect(result.ok).toBe(false);
      if (!result.ok) {
        expect(result.message.length).toBeGreaterThan(10);
        const read = parseChord(text);
        if (text.trim() && !read.ok) expect(result.message).toBe(read.message);
      }
    }
  });

  it("reads what is typed as the chart shows it", () => {
    const up = buildChart(LOOP, edits(), view({ transpose: 2, capo: 2 }));
    expect(must(retype(edits(), up, at(up, 0), "Em7")).overrides[0]!.chord).toEqual({ root: 2, quality: "m7", bass: 2 });
    expect(must(retype(edits(), up, at(up, 0), "Em7", { as: "shape" })).overrides[0]!.chord).toEqual({ root: 4, quality: "m7", bass: 4 });
  });

  it("leaves the chart alone when the shown name is typed again", () => {
    const e = edits();
    const simple = buildChart(LOOP, e, view({ detail: "simple" }));
    expect(must(retype(e, simple, at(simple, 0), "Dm"))).toBe(e);
  });

  it("passes on how a chord was written, and what to type instead", () => {
    const chart = buildChart(LOOP, edits(), DEFAULT_VIEW);
    expect(retype(edits(), chart, at(chart, 0), "F7add13")).toMatchObject({ ok: true, note: "Written as F13, which also has a G." });
    expect(retype(edits(), chart, at(chart, 0), "F^7")).not.toHaveProperty("note");
    expect(retype(edits(), chart, at(chart, 0), "F7b9#5")).toEqual({
      ok: false, suggestion: "F7b9b13", message: '"F7b9#5" is not in the chord list. The closest chord is F7b9b13, with a C as well.',
    });
  });

  it("takes N.C. and single bass notes", () => {
    let e = edits();
    let chart = buildChart(LOOP, e, DEFAULT_VIEW);
    e = must(retype(e, chart, at(chart, 0), "N.C."));
    e = must(retype(e, chart, at(chart, 2, "bass"), "Eb"));
    chart = buildChart(LOOP, e, DEFAULT_VIEW);
    expect(at(chart, 0)).toMatchObject({ kind: "none", chord: null, label: { text: "N.C." } });
    expect(at(chart, 2, "bass")).toMatchObject({ kind: "note", note: 3, chord: null, edited: "typed" });
    expect(retype(e, chart, at(chart, 2, "bass"), "Am7").ok).toBe(false);
  });

  it("remembers a chosen alternate and offers the first reading back", () => {
    let e = edits();
    let chart = buildChart(LOOP, e, DEFAULT_VIEW);
    const pick = at(chart, 6).alternates[0]!;
    e = must(chooseAlternate(e, chart, at(chart, 6), pick));
    chart = buildChart(LOOP, JSON.parse(JSON.stringify(e)) as ChartEdits, DEFAULT_VIEW);
    expect(at(chart, 6)).toMatchObject({ chord: pick.chord, edited: "alternate", label: pick.label });
    expect(at(chart, 6).alternates.map((a) => a.label.plain)).toContain("Am7");
    chart = buildChart(LOOP, must(revert(e, at(chart, 6))), DEFAULT_VIEW);
    expect(at(chart, 6)).toMatchObject({ edited: null, label: { plain: "Am7" } });
  });
});

describe("cutting and joining", () => {
  it("splits at the nearest beat and types over one half", () => {
    let e = edits();
    let chart = buildChart(LOOP, e, DEFAULT_VIEW);
    e = must(split(e, chart, at(chart, 2), 2.9));
    chart = buildChart(LOOP, e, DEFAULT_VIEW);
    expect(outline(chart)).toBe("Dm9@0 G13@2 G13@3 Cmaj9@4 Am7@6");
    e = must(retype(e, chart, at(chart, 3), "Db7"));
    expect(outline(buildChart(LOOP, e, DEFAULT_VIEW))).toBe("Dm9@0 G13@2 Db7@3 Cmaj9@4 Am7@6");
    expect(e.overrides.map((o) => o.origin)).toEqual(["split", "typed"]);
  });

  it("merges two chords and what lies between them", () => {
    const chart = buildChart(LOOP, edits(), DEFAULT_VIEW);
    const e = must(merge(edits(), chart, at(chart, 4), at(chart, 0)));
    expect(outline(buildChart(LOOP, e, DEFAULT_VIEW))).toBe("Cmaj9@0 Am7@6");
  });

  it("drags a boundary to a beat and never past a neighbour", () => {
    const chart = buildChart(LOOP, edits(), DEFAULT_VIEW);
    const drag = (time: number) => outline(buildChart(LOOP, must(moveBoundary(edits(), chart, at(chart, 2), "start", time)), DEFAULT_VIEW));
    expect(drag(1.1)).toBe("Dm9@0 G13@1 Cmaj9@4 Am7@6");
    expect(drag(-5)).toBe("Dm9@0 G13@0.5 Cmaj9@4 Am7@6");
    expect(drag(9)).toBe("Dm9@0 G13@3.5 Cmaj9@4 Am7@6");
    expect(moveBoundary(edits(), chart, at(chart, 0), "start", 1)).toMatchObject({ ok: false });
    expect(must(moveBoundary(edits(), chart, at(chart, 2), "start", 2.1)).overrides).toEqual([]);
  });

  it("never moves a boundary against the drag", () => {
    const evidence = devEvidence("jazz");
    const plain = buildChart(evidence, edits(), DEFAULT_VIEW);
    const beat = plain.bars[3]!.beats;
    // A chord that starts between two beats, right after a short one.
    const [a, half, b] = [beat[0]!, (beat[0]! + beat[1]!) / 2, beat[3]!];
    const chord = { root: 0, quality: "7", bass: 0 };
    const e = edits({ overrides: [
      { id: "c1", lane: "combined", start: a, end: half, chord, origin: "typed" },
      { id: "c2", lane: "combined", start: half, end: b, chord: { ...chord, root: 5, bass: 5 }, origin: "typed" },
    ] });
    const chart = buildChart(evidence, e, DEFAULT_VIEW);
    const event = at(chart, half + 0.05);
    expect(event.start).toBeCloseTo(half, 3);
    for (const by of [-2, -0.3, -0.16, -0.05, 0.05, 0.16, 0.3, 2]) {
      const moved = buildChart(evidence, must(moveBoundary(e, chart, event, "start", half + by)), DEFAULT_VIEW);
      const now = moved.lanes[0]!.events.find((x) => x.chord?.root === 5 && x.edited && x.end > half)!.start;
      expect((now - half) * by, `dragged by ${by}`).toBeGreaterThanOrEqual(-1e-6);
    }
  });

  it("moves the edge of a bass note and of a lone note without losing the note", () => {
    const song = makeEvidence({ parts: { piano: { chords: [["C", 8]] } }, bass: [[36, 4], [43, 4]] });
    song.notes!.other = [{ start: 0, end: 2, midi: 70, velocity: 0.8 }, { start: 2, end: 4, midi: 69, velocity: 0.8 }];
    song.stems!.other = { present: true, relativeDb: -10, file: null };
    let e = edits();
    let chart = buildChart(song, e, DEFAULT_VIEW);
    for (const lane of ["bass", "other"] as const) e = must(moveBoundary(e, chart, at(chart, 0, lane), "end", 1.5));
    chart = buildChart(song, e, DEFAULT_VIEW);
    expect(outline(chart, "bass")).toBe("C@0 G@1.5");
    expect(outline(chart, "other")).toBe("Bb@0 A@1.5");
  });

  it("keeps the overrides of a lane apart whatever is done", () => {
    const evidence = devEvidence("jazz");
    let e = edits();
    let seed = 7;
    const random = () => (seed = (seed * 16807) % 2147483647) / 2147483647;
    for (let i = 0; i < 120; i++) {
      const v = view({ transpose: Math.floor(random() * 25) - 12 });
      const chart = buildChart(evidence, e, v);
      const lane = (["combined", "piano", "bass"] as const)[Math.floor(random() * 3)]!;
      const event = at(chart, random() * chart.durationSec, lane);
      const next = at(chart, event.end + 0.01, lane);
      const time = random() * chart.durationSec;
      const result = [
        () => retype(e, chart, event, "Eb"),
        () => split(e, chart, event, time),
        () => merge(e, chart, event, next),
        () => moveBoundary(e, chart, event, random() < 0.5 ? "start" : "end", time),
      ][Math.floor(random() * 4)]!();
      if (!result.ok) continue;
      e = result.edits;
      checkTiling(buildChart(evidence, e, v));
      const lanes = new Map<string, number>();
      for (const o of e.overrides) {
        expect(o.start).toBeGreaterThanOrEqual((lanes.get(o.lane) ?? 0) - 1e-6);
        expect(o.end).toBeGreaterThan(o.start);
        lanes.set(o.lane, o.end);
      }
      expect(new Set(e.overrides.map((o) => o.id)).size).toBe(e.overrides.length);
    }
    expect(e.overrides.length).toBeGreaterThan(20);
  });
});

describe("rhythm", () => {
  it("marks a 7/8 section and the bar lines follow, chords too", () => {
    const e = must(changeMeter(edits(), buildChart(SEVEN, edits(), DEFAULT_VIEW), 4.1, { beatsPerBar: 7, beatUnit: 4 }, { until: 18 }));
    expect(bars(SEVEN, e)).toBe("4:0 4:2 7:4 7:7.5 7:11 7:14.5 4:18 4:20");
    const chart = buildChart(SEVEN, e, DEFAULT_VIEW);
    expect(chart.meters.map((m) => `${m.beatsPerBar}/${m.beatUnit}`)).toEqual(["4/4", "7/4", "4/4"]);
    expect(outline(chart)).toBe("Em@0 C@4 D@7.5 C@11 D@14.5 G@18");
  });

  it("finds the true bar lines of a real recording once 7/8 is marked", () => {
    // The tracker followed every second eighth here and saw 4/4 all through.
    const evidence = devEvidence("math");
    const chart = buildChart(evidence, edits(), DEFAULT_VIEW);
    const e = must(changeMeter(edits(), chart, 0.5, { beatsPerBar: 7, beatUnit: 8 }, { until: 23 }));
    const marked = buildChart(evidence, e, DEFAULT_VIEW).bars.filter((b) => b.beatUnit === 8);
    expect(marked).toHaveLength(16);
    // The song was written with bars of 1.4 seconds from 0.4 on.
    marked.forEach((bar, i) => expect(Math.abs(bar.start - (0.4 + i * 1.4))).toBeLessThan(0.06));
  });

  /** Names by time, so that two charts can be compared whatever their beats are. */
  const namesBySecond = (evidence: Evidence, e: ChartEdits) => {
    const chart = buildChart(evidence, e, DEFAULT_VIEW);
    return Array.from({ length: Math.floor(chart.durationSec * 10) }, (_, i) => at(chart, i / 10).label.plain);
  };

  it.each(["jazz", "pop"] as const)("names the chords of %s the same however its bars are counted", (name) => {
    const evidence = devEvidence(name);
    const chart = buildChart(evidence, edits(), DEFAULT_VIEW);
    const names = namesBySecond(evidence, edits());
    const count = (beatsPerBar: number, beatUnit: 2 | 4 | 8) => changeMeter(edits(), chart, chart.bars[1]!.start, { beatsPerBar, beatUnit });
    for (const result of [count(4, 4), count(8, 8), count(12, 8), count(2, 2), scaleTempo(edits(), chart, 2), scaleTempo(edits(), chart, 0.5)]) {
      expect(namesBySecond(evidence, must(result))).toEqual(names);
    }
  });

  describe("a meter for a number of bars", () => {
    const evidence = devEvidence("pop");
    const before = buildChart(evidence, edits(), DEFAULT_VIEW);
    const change = (chart: Chart, e: ChartEdits, bar: number, [beatsPerBar, beatUnit]: [number, 2 | 4 | 8], options: Parameters<typeof changeMeter>[4]) => {
      const result = changeMeter(e, chart, chart.bars[bar - 1]!.start, { beatsPerBar, beatUnit }, options);
      if (!result.ok) throw new Error(result.message);
      return { ...result, chart: buildChart(evidence, result.edits, DEFAULT_VIEW) };
    };
    const meters = (chart: Chart, from: number, to: number) => chart.bars.slice(from - 1, to).map((b) => `${b.beats.length}/${b.beatUnit}`).join(" ");

    it("makes exactly that many, and the old meter goes on after them", () => {
      const seven = change(before, edits(), 5, [7, 8], { bars: 4 });
      expect(meters(seven.chart, 4, 10)).toBe("4/4 7/8 7/8 7/8 7/8 4/4 4/4");
      expect(seven.change).toMatchObject({ bars: 4, later: "moved", shortBar: null, note: "Bars 5 to 8 are now 7/8. The bar lines after that moved along." });
      const two = change(before, edits(), 6, [2, 4], { bars: 1 });
      expect(meters(two.chart, 5, 8)).toBe("4/4 2/4 4/4 4/4");
      expect(two.change.note).toBe("Bar 6 is now 2/4. The bar lines after that moved along.");
    });

    it("can leave the later bar lines where they are, with a short bar in the gap", () => {
      const { chart, change: done } = change(before, edits(), 5, [7, 8], { bars: 4, later: "keep" });
      expect(meters(chart, 4, 11)).toBe("4/4 7/8 7/8 7/8 7/8 2/4 4/4 4/4");
      expect(chart.bars.slice(9).map((b) => b.start)).toEqual(before.bars.slice(8).map((b) => b.start));
      expect(done).toMatchObject({ bars: 4, later: "same", shortBar: { beats: 2 } });
      expect(done.note).toBe("Bars 5 to 8 are now 7/8. A short bar of 2 beats follows, so the bar lines after it stay where they were.");
    });

    it("leaves a meter marked further on in place and says what that costs", () => {
      const waltz = change(before, edits(), 12, [3, 4], {});
      const { chart, change: done } = change(waltz.chart, waltz.edits, 5, [7, 8], { bars: 4 });
      expect(chart.meters.at(-1)).toMatchObject({ start: waltz.chart.bars[11]!.start, beatsPerBar: 3 });
      expect(done.shortBar).not.toBeNull();
      expect(done.note).toMatch(/^Bars 5 to 8 are now 7\/8\. The bar lines after that moved along, up to the time signature at bar \d+\. That one stays, so the bar before it has only /);
    });

    it("never makes part of a bar when it is given a time", () => {
      const until = before.bars[8]!.start;
      expect(change(before, edits(), 5, [7, 8], { until }).change).toMatchObject({ bars: 5, shortBar: null });
      const kept = change(before, edits(), 5, [7, 8], { until, later: "keep" });
      expect(kept.change).toMatchObject({ bars: 4, later: "same" });
      expect(changeMeter(edits(), before, before.bars[4]!.start, { beatsPerBar: 12, beatUnit: 4 }, { until, later: "keep" }).ok).toBe(true);
      expect(changeMeter(edits(), before, before.bars[4]!.start, { beatsPerBar: 32, beatUnit: 4 }, { until, later: "keep" })).toMatchObject({ ok: false });
      expect(changeMeter(edits(), before, 10.2, { beatsPerBar: 7, beatUnit: 8 }, { bars: 1.5 })).toEqual({ ok: false, message: "Use a whole number of bars, 1 or more." });
    });

    it("holds its count and its promise through many changes", () => {
      let seed = 11;
      const pick = <T,>(list: readonly T[]): T => list[(seed = (seed * 16807) % 2147483647) % list.length]!;
      for (const name of ["jazz", "math", "pop"] as const) {
        const song = devEvidence(name);
        let e = edits();
        for (let step = 0; step < 8; step++) {
          const chart = buildChart(song, e, DEFAULT_VIEW);
          const start = pick(chart.bars.slice(0, -12)).start;
          const [beatsPerBar, beatUnit] = pick([[2, 4], [3, 4], [5, 4], [6, 8], [7, 8], [4, 4]] as const);
          const count = pick([1, 2, 3, 4]);
          const result = changeMeter(e, chart, start, { beatsPerBar, beatUnit }, { bars: count, later: pick(["keep", "recount"]) });
          if (!result.ok) throw new Error(result.message);
          e = result.edits;
          const inside = buildChart(song, e, DEFAULT_VIEW).bars.filter((b) => b.start > start - 0.05 && b.start < result.change.end - 0.05);
          expect(inside.map((b) => b.beats.length), `${name} ${step}`).toEqual(new Array(count).fill(beatsPerBar));
          expect(result.change.bars).toBe(count);
        }
      }
    }, 60_000);
  });

  it("finds every bar line of a song in four meters by counting bars", () => {
    const evidence = devEvidence("math");
    let e = edits();
    let start = 0.5;
    const ends: number[] = [];
    for (const [count, beatsPerBar, beatUnit] of [[16, 7, 8], [8, 5, 4], [8, 4, 4], [8, 7, 8]] as const) {
      const result = changeMeter(e, buildChart(evidence, e, DEFAULT_VIEW), start, { beatsPerBar, beatUnit }, { bars: count });
      if (!result.ok) throw new Error(result.message);
      e = result.edits;
      start = result.change.end + 0.05;
      ends.push(result.change.end);
    }
    // The song starts at 0.42 s and has 56, 40, 32 and 28 quarter notes in the four parts.
    const quarter = 60 / buildChart(evidence, e, DEFAULT_VIEW).tempoBpm;
    [56, 96, 128, 156].forEach((quarters, i) => expect(Math.abs(ends[i]! - 0.42 - quarters * quarter)).toBeLessThan(quarter / 2));
  });

  it("keeps the ninths of a 7/8 riff once its meter is marked", () => {
    const evidence = devEvidence("math");
    const chart = buildChart(evidence, edits(), DEFAULT_VIEW);
    const e = must(changeMeter(edits(), chart, 0.5, { beatsPerBar: 7, beatUnit: 8 }, { until: 23 }));
    const marked = buildChart(evidence, e, DEFAULT_VIEW);
    // As written. Counted in eighths, the engine once cut these into Dsus2, D/A and Bsus4.
    expect([4.5, 7, 13.5].map((time) => at(marked, time).label.plain)).toEqual(["Bm11", "Gmaj7#11", "Dmaj9"]);
    expect(laneOf(marked, "combined")!.events.length).toBeLessThanOrEqual(laneOf(chart, "combined")!.events.length);
  });

  it("keeps lanes, edits and keys joined up when the counted beats are not the tracked ones", () => {
    for (const name of ["jazz", "prog", "math", "pop"] as const) {
      const evidence = devEvidence(name);
      const plain = buildChart(evidence, edits(), DEFAULT_VIEW);
      const half = must(scaleTempo(edits(), plain, 0.5));
      for (const start of [half, must(changeMeter(half, buildChart(evidence, half, DEFAULT_VIEW), 0, { beatsPerBar: 3, beatUnit: 4 }))]) {
        let e = start;
        for (let i = 1; i < 12; i++) {
          const chart = buildChart(evidence, e, DEFAULT_VIEW);
          checkTiling(chart);
          for (const k of chart.keys) if (k.start) expect(laneOf(chart, "combined")!.events.map((x) => x.start)).toContain(k.start);
          e = must(retype(e, chart, at(chart, (i / 12) * chart.durationSec), "Ebmaj7#11"));
        }
        checkTiling(buildChart(evidence, e, DEFAULT_VIEW));
      }
    }
  });

  it("follows a marked meter through a change of tempo and past a skipped beat", () => {
    const evidence = structuredClone(LOOP);
    evidence.source.durationSec = 40;
    let time = 0;
    const steps = [...Array(15).fill(0.46), 0.92, ...Array(12).fill(0.46), ...Array(28).fill(0.7)] as number[];
    evidence.rhythm.beats = [0, ...steps.map((step) => (time += step))].map((t, i) => ({ time: t, beatInBar: (i % 4) + 1 }));
    const chart = buildChart(evidence, must(changeMeter(edits(), buildChart(evidence, edits(), DEFAULT_VIEW), 0, { beatsPerBar: 4, beatUnit: 4 })), DEFAULT_VIEW);
    // 29 beats at 0.46, one of them never tracked, then 0.7: the bar that holds the change starts on beat 28.
    const beat = (n: number) => (n <= 29 ? n * 0.46 : 29 * 0.46 + (n - 29) * 0.7);
    chart.bars.slice(0, 13).forEach((bar, i) => expect(bar.start).toBeCloseTo(beat(i * 4), 1));
  });

  it("counts a waltz, a compound meter and cut time from the same pulse", () => {
    const count = (beatsPerBar: number, beatUnit: 2 | 4 | 8 | 16) => {
      const chart = buildChart(LOOP, edits(), DEFAULT_VIEW);
      return bars(LOOP, must(changeMeter(edits(), chart, 0, { beatsPerBar, beatUnit }))).split(" ").slice(0, 3).join(" ");
    };
    expect(count(3, 4)).toBe("3:0 3:1.5 3:3");
    expect(count(6, 8)).toBe("6:0 6:1 6:2");
    expect(count(2, 2)).toBe("2:0 2:2 2:4");
    expect(count(5, 8)).toBe("5:0 5:1.25 5:2.5");
    expect(changeMeter(edits(), buildChart(LOOP, edits(), DEFAULT_VIEW), 0, { beatsPerBar: 0, beatUnit: 4 }).ok).toBe(false);
  });

  it("sets the downbeat from here on, or for the bars before as well", () => {
    const chart = buildChart(LOOP, edits(), DEFAULT_VIEW);
    expect(bars(LOOP, must(setDownbeat(edits(), chart, 2.52)))).toBe("4:0 1:2 4:2.5 4:4.5 3:6.5");
    expect(bars(LOOP, must(setDownbeat(edits(), chart, 2.52, { earlier: "recount" })))).toBe("1:0 4:0.5 4:2.5 4:4.5 3:6.5");
    const same = edits();
    expect(must(setDownbeat(same, chart, 2.02))).toBe(same);
  });

  const beatsNear = (evidence: Evidence, e: ChartEdits, truth: (i: number) => number, count: number) => {
    const beats = buildChart(evidence, e, DEFAULT_VIEW).bars.flatMap((b) => b.beats);
    return Array.from({ length: count }, (_, i) => Math.min(...beats.map((b) => Math.abs(b - truth(i))))).filter((d) => d < 0.05).length / count;
  };
  /** Taps by hand: up to 30 ms off, a little early on the whole. */
  const taps = (from: number, step: number, count: number) => Array.from({ length: count }, (_, i) => from + i * step + [0.01, -0.03, 0.02, -0.02, -0.01, 0.03, -0.03, 0][i % 8]! - 0.01);

  it("follows the tracked pulse through the song when the taps are twice or half as fast", () => {
    const chart = buildChart(LOOP, edits(), DEFAULT_VIEW);
    const double = must(tapTempo(edits(), chart, taps(1, 0.25, 8)));
    expect(double.beats).toHaveLength(31);
    expect(beatsNear(LOOP, double, (i) => i * 0.25, 31)).toBe(1);
    const half = must(tapTempo(edits(), chart, taps(1, 1, 5)));
    expect(half.beats).toEqual([0, 1, 2, 3, 4, 5, 6, 7]);
    expect(buildChart(LOOP, half, DEFAULT_VIEW).tempoBpm).toBeCloseTo(60, 0);
    expect(must(scaleTempo(edits(), chart, 0.5)).beats).toEqual(half.beats);
  });

  it("holds a tapped tempo to the notes when the tracked pulse is of no use", () => {
    const chords: [string, number][] = [["Dm7", 8], ["G7", 8], ["C", 16], ["F", 8], ["C", 8]];
    const evidence = makeEvidence({ parts: { guitar: { chords, style: "arpeggio" } } });
    const wrong = 0.37;
    evidence.rhythm.beats = Array.from({ length: 64 }, (_, i) => ({ time: 0.1 + i * wrong, beatInBar: (i % 4) + 1 }));
    const chart = buildChart(evidence, edits(), DEFAULT_VIEW);
    const e = must(tapTempo(edits(), chart, taps(2, 0.505, 8)));
    expect(beatsNear(evidence, e, (i) => i * 0.5, 48)).toBe(1);
  });

  it("takes every rhythm edit on a scrap of sound with one beat or none", () => {
    for (const beats of [[], [{ time: 0.1, beatInBar: 1 }]]) for (const durationSec of [0.3, 2]) {
      const song = devEvidence("pop");
      const scrap: Evidence = { ...song, source: { ...song.source, durationSec }, rhythm: { beats, tempoBpm: 100, beatsPerBar: 4 }, notes: { vocals: [], bass: [], guitar: [], piano: [], other: [] }, sketches: [] };
      let e = edits();
      for (const options of [{}, { bars: 1 }, { bars: 3, later: "keep" }, { until: 0.2 }] as const) {
        const result = changeMeter(e, buildChart(scrap, e, DEFAULT_VIEW), 0.1, { beatsPerBar: 7, beatUnit: 8 }, options);
        if (result.ok) e = result.edits;
        checkTiling(buildChart(scrap, e, DEFAULT_VIEW));
      }
    }
  });

  it("turns down taps it cannot use", () => {
    const chart = buildChart(LOOP, edits(), DEFAULT_VIEW);
    for (const bad of [[1, 1.5, 2], [1, 1.2, 2.9, 3.0, 4.4, 5.9, 6.1]]) expect(tapTempo(edits(), chart, bad)).toMatchObject({ ok: false });
  });

  it("feeds a set key into names and spelling, and keeps the estimate elsewhere", () => {
    const chart = buildChart(devEvidence("pop"), edits(), view({ transpose: 1 }));
    const e = must(setKey(edits(), chart, { start: chart.bars[4]!.start, end: chart.bars[8]!.start }, { tonic: 6, mode: "major" }));
    expect(e.keys).toEqual([{ start: chart.bars[4]!.start, end: chart.bars[8]!.start, tonic: 5, mode: "major" }]);
    const after = buildChart(devEvidence("pop"), e, view({ transpose: 1 }));
    expect(after.keys.map((k) => `${k.plain}${k.edited ? "*" : ""}`)).toEqual(["Ab major", "Gb major*", "Ab major", "Bb major"]);
    expect(after.bars[4]!.keyChange?.text).toBe("G♭ major");
  });

  it("lets a key from bar 1 hold for the pickup, and one from bar 2 not", () => {
    const math = devEvidence("math");
    const chart = buildChart(math, edits(), DEFAULT_VIEW);
    expect(chart.bars.slice(0, 3).map((bar) => bar.number)).toEqual([0, 1, 2]);
    const from = (bar: number) => {
      const e = must(setKey(edits(), chart, { start: chart.bars[bar]!.start, end: chart.durationSec }, { tonic: 6, mode: "major", spelling: "sharp" }));
      return buildChart(math, e, DEFAULT_VIEW).keys.map((k) => k.plain);
    };
    expect(from(1)).toEqual(["F# major"]);
    expect(from(2)).toEqual(["D major", "F# major"]);
  });
});

describe("edits outlive the engine's second thoughts", () => {
  const types = ["Ebmaj7#11", "Bb13", "F#m7b5/E", "N.C.", "Ab7alt"];

  it.each(["jazz", "prog", "math", "pop"] as const)("sketch edits on %s are there after the full pass and the vocals switch", (name) => {
    const full = devEvidence(name);
    const quick = sketchOnly(full);
    let e = edits();
    const typed: { time: number; text: string }[] = [];
    types.forEach((text, i) => {
      const chart = buildChart(quick, e, DEFAULT_VIEW);
      const event = at(chart, ((i + 1) / 7) * chart.durationSec);
      e = must(retype(e, chart, event, text));
      typed.push({ time: (event.start + event.end) / 2, text });
    });
    let chart = buildChart(quick, e, DEFAULT_VIEW);
    expect(chart.provisional).toBe(true);
    const long = at(chart, 0.92 * chart.durationSec);
    e = must(split(e, chart, long, (long.start + long.end) / 2));
    const before = laneOf(buildChart(quick, e, DEFAULT_VIEW), "combined")!.events.filter((x) => x.edited);
    expect(before).toHaveLength(7);

    for (const includeVocals of [false, true]) {
      chart = buildChart(full, { ...e, includeVocals }, DEFAULT_VIEW);
      expect(chart.provisional).toBe(false);
      checkTiling(chart);
      const after = laneOf(chart, "combined")!.events.filter((x) => x.edited);
      expect(after.map((x) => [x.overrideId, x.label.plain])).toEqual(before.map((x) => [x.overrideId, x.label.plain]));
      for (const { time, text } of typed) expect(at(chart, time).label.plain).toBe(text);
      after.forEach((x, i) => expect(Math.abs(x.start - before[i]!.start)).toBeLessThan(0.5));
    }
  });

  it("neither loses nor shreds an override whose beats have moved", () => {
    const evidence = devEvidence("jazz");
    let e = edits();
    for (let i = 0; i < 12; i++) {
      const chart = buildChart(evidence, e, DEFAULT_VIEW);
      e = must(retype(e, chart, at(chart, 3 + i * 5), types[i % 3]!));
    }
    const chart = buildChart(evidence, e, DEFAULT_VIEW);
    const count = e.overrides.length;
    const slower = must(tapTempo(e, chart, Array.from({ length: 8 }, (_, i) => 10 + i * 0.61)));
    const double = must(scaleTempo(e, chart, 2));
    const half = must(scaleTempo(e, chart, 0.5));
    const seven = must(changeMeter(e, chart, 0, { beatsPerBar: 7, beatUnit: 8 }));
    for (const changed of [slower, double, half, seven]) {
      const moved = buildChart(evidence, changed, DEFAULT_VIEW);
      checkTiling(moved);
      const shown = laneOf(moved, "combined")!.events;
      expect(shown.filter((x) => x.edited)).toHaveLength(count);
      expect(changed.overrides).toBe(e.overrides);
      for (const o of e.overrides) {
        const event = shown.find((x) => x.overrideId === o.id)!;
        expect(event.chord).toEqual(o.chord);
        expect(Math.min(event.end, o.end) - Math.max(event.start, o.start)).toBeGreaterThan(0.5 * (o.end - o.start));
      }
      // Editing on the new beats leaves nothing thin behind.
      const again = must(retype(changed, moved, shown.find((x) => x.overrideId === e.overrides[2]!.id)!, "C6/9"));
      checkTiling(buildChart(evidence, again, DEFAULT_VIEW));
      expect(again.overrides).toHaveLength(count);
    }
    // Back on the old beats, everything is where it was.
    expect(outline(buildChart(evidence, { ...slower, beats: null }, DEFAULT_VIEW))).toBe(outline(chart));
  });

  it("draws a bar from its cells, held chords included", () => {
    const e = must(merge(edits(), buildChart(LOOP, edits(), DEFAULT_VIEW), at(buildChart(LOOP, edits(), DEFAULT_VIEW), 0), at(buildChart(LOOP, edits(), DEFAULT_VIEW), 2)));
    const chart = buildChart(LOOP, must(split(e, buildChart(LOOP, e, DEFAULT_VIEW), at(buildChart(LOOP, e, DEFAULT_VIEW), 0), 3)), DEFAULT_VIEW);
    expect(barCells(chart, chart.bars[1]!).map((c) => [c.event.label.plain, c.offset, c.beats, c.held])).toEqual([["Dm9", 0, 2, true], ["Dm9", 2, 2, false]]);
  });
});
