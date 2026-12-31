import { parseChord } from "@fern/theory";
import { PDFDocument } from "pdf-lib";
import { inflateSync } from "node:zlib";
import { describe, expect, it } from "vitest";
import {
  addSection, buildChart, changeMeter, chooseAlternate, createHistory, DEFAULT_VIEW, laneOf, moveSection, record, redo, removeSection, renameSection,
  retype, saved, setKey, split, toChordPro, toExplore, toPdf, toPlainText, undo, type Chart, type ChartEdits, type ExploreHandoff, type PictureRequest, type ViewSettings,
} from "../src/index.ts";
import { layPages } from "../src/pdf.ts";
import { at, devEvidence, edits, must } from "./helpers.ts";

/** The dev pop song with sections, a typed chord, a chosen alternate and a key. */
function edited(view: Partial<ViewSettings> = {}): { chart: Chart; e: ChartEdits } {
  const evidence = devEvidence("pop");
  let e = edits();
  const chart = () => buildChart(evidence, e, DEFAULT_VIEW);
  const bar = (n: number) => chart().bars[n - 1]!;
  e = must(addSection(e, chart(), { start: bar(1).start, end: bar(9).start }, "Verse"));
  e = must(addSection(e, chart(), { start: bar(9).start, end: bar(17).start }, "Chorus {big}"));
  e = must(retype(e, chart(), at(chart(), bar(2).start), "D13#11/F#"));
  e = must(split(e, chart(), at(chart(), bar(3).start), bar(3).beats[2]!));
  e = must(chooseAlternate(e, chart(), at(chart(), bar(5).start), at(chart(), bar(5).start).alternates[0]!));
  e = must(setKey(e, chart(), { start: bar(9).start, end: bar(17).start }, { tonic: 4, mode: "minor" }));
  return { chart: buildChart(evidence, e, { ...DEFAULT_VIEW, ...view }), e };
}

/** Names of the combined lane in order, silence at the ends left out. */
const names = (chart: Chart) =>
  laneOf(chart, "combined")!.events.filter((x) => x.kind !== "none").map((x) => (chart.view.capo ? x.shape! : x.label));

/** Chord names in a grid. A name repeated at a bar line is a held chord. */
function gridNames(text: string): string[] {
  const found: string[] = [];
  for (const line of text.split("\n").filter((l) => l.startsWith("|"))) {
    for (const box of line.split("|").slice(1, -1)) {
      box.trim().split(/\s+/).forEach((slot, i) => {
        if (slot !== "." && slot !== "N.C." && !(i === 0 && found.at(-1) === slot)) found.push(slot);
      });
    }
  }
  return found;
}

const withoutRepeats = (list: string[]) => list.filter((n, i) => n !== list[i - 1]);

describe("text and ChordPro", () => {
  it.each([{}, { detail: "simple" }, { detail: "standard", transpose: 3 }, { transpose: -4 }, { capo: 3 }] as Partial<ViewSettings>[])(
    "match the chart at %o",
    (view) => {
      const { chart } = edited(view);
      const expected = withoutRepeats(names(chart).map((l) => l.plain));
      for (const text of [toPlainText(chart, { title: "Song" }), toChordPro(chart, { title: "Song" })]) {
        expect(withoutRepeats(gridNames(text))).toEqual(expected);
        for (const name of gridNames(text)) expect(parseChord(name).ok, name).toBe(true);
      }
    },
  );

  it("write headings, sections, keys and time signatures", () => {
    let { chart, e } = edited({ transpose: 1, capo: 1 });
    e = must(changeMeter(e, chart, chart.bars[16]!.start, { beatsPerBar: 7, beatUnit: 8 }));
    chart = buildChart(devEvidence("pop"), e, chart.view);
    const text = toPlainText(chart, { title: "  Wide\nopen " });
    expect(text).toMatch(/^Wide open\nKey: Ab major   Tempo: 98   Time: 4\/4   Capo: 1, shapes in G major   Transposed: 1 semitone up\n\n\[Verse\]\n\| Gadd9 /);
    expect(text).toContain("[Chorus {big}]\nKey: F minor, shapes in E minor\n");
    expect(text).toContain("Time: 7/8\n");
    const pro = toChordPro(chart, { title: "Wide} open" });
    expect(pro).toMatch(/^\{title: Wide open\}\n\{key: G\}\n\{tempo: 98\}\n\{time: 4\/4\}\n\{capo: 1\}\n\n\{comment: Verse\}\n\{start_of_grid: 4x4\}\n/);
    expect(pro).toContain("{comment: Chorus big}\n{key: Em}\n");
    expect(pro).toContain("{time: 7/8}\n{start_of_grid: 4x7}\n");
    expect(pro.match(/\{start_of_grid/g)).toHaveLength(pro.match(/\{end_of_grid\}/g)!.length);
  });

  it("take the time signature from the first full bar", () => {
    const evidence = devEvidence("pop");
    // A tracked bar line two beats in makes a short bar with music in it at the start.
    evidence.rhythm.beats = evidence.rhythm.beats.map((b, i) => ({ ...b, beatInBar: ((i + 2) % 4) + 1 }));
    let chart = buildChart(evidence, edits(), DEFAULT_VIEW);
    expect(chart.bars.map((b) => b.number).slice(0, 3)).toEqual([0, 1, 2]);
    chart = buildChart(evidence, must(changeMeter(edits(), chart, chart.bars[1]!.start, { beatsPerBar: 7, beatUnit: 8 })), DEFAULT_VIEW);
    expect(chart.bars[0]).toMatchObject({ number: 0, beatsPerBar: 4 });
    const text = toPlainText(chart, { title: "Song" });
    expect(text).toContain("Time: 7/8");
    expect(text).not.toContain("4/4");
    expect(text.match(/Time:/g)).toHaveLength(1);
    expect(toChordPro(chart, { title: "Song" }).match(/\{time: .*\}/g)).toEqual(["{time: 7/8}"]);
  });

  it("write half beats where a chord moves between beats", () => {
    const { chart, e } = edited();
    const bar = chart.bars[20]!;
    const half = (bar.beats[1]! + bar.beats[2]!) / 2;
    const chord = { root: 1, quality: "7", bass: 1 };
    const moved = buildChart(devEvidence("pop"), { ...e, overrides: [...e.overrides, { id: "c9", lane: "combined", start: half, end: bar.end, chord, origin: "drag" }] }, DEFAULT_VIEW);
    expect(toPlainText(moved, { title: "Song" })).toMatch(/\| \S+ \. \. Db7 \. \. \. \. \|/);
  });

  it("can print one instrument, or the sounding names under a capo", () => {
    const { chart } = edited({ capo: 2 });
    expect(toPlainText(chart, { title: "S", lane: "bass" })).toContain("Part: Bass");
    const sounding = toChordPro(chart, { title: "S", names: "sounding" });
    expect(sounding).not.toContain("{capo");
    expect(sounding).toContain("{key: G}");
  });
});

describe("PDF", () => {
  /** Text of the signs font, which is the only one with single-byte codes. */
  const signsIn = (bytes: Uint8Array) => {
    const raw = Buffer.from(bytes);
    let count = 0;
    for (let i = raw.indexOf("stream\n"); i >= 0; i = raw.indexOf("stream\n", i + 7)) {
      try {
        const content = inflateSync(raw.subarray(i + 7)).toString("latin1");
        for (const [, hex] of content.matchAll(/<((?:6[123])+)> Tj/g)) count += hex!.length / 2;
      } catch {
        // Not a compressed stream.
      }
    }
    return count;
  };

  it("prints every flat and sharp of the chart, on as many pages as it takes", async () => {
    const { chart } = edited({ transpose: 1 });
    const { bytes, missingLetters } = await toPdf(chart, { title: "Étude für Đorđe, Ольга" });
    expect(missingLetters).toEqual([]);
    const signs = names(chart).reduce((n, l) => n + (l.text.match(/[♭♯]/g)?.length ?? 0), 0);
    expect(signs).toBeGreaterThan(20);
    expect(signsIn(bytes)).toBeGreaterThanOrEqual(signs);
    const long = buildChart(devEvidence("jazz"), must(changeMeter(edits(), buildChart(devEvidence("jazz"), edits(), DEFAULT_VIEW), 0, { beatsPerBar: 2, beatUnit: 8 })), DEFAULT_VIEW);
    const pdf = await PDFDocument.load((await toPdf(long, { title: "Long", paper: "letter" })).bytes);
    expect(pdf.getPageCount()).toBeGreaterThan(1);
    expect(pdf.getPage(0).getSize()).toEqual({ width: 612, height: 792 });
    expect(pdf.getTitle()).toBe("Long");
  });

  it("asks for a picture only of what its fonts do not have", async () => {
    const { chart, e } = edited();
    const named = buildChart(devEvidence("pop"), must(renameSection(e, "s1", "Intro 夜 の 歌")), DEFAULT_VIEW);
    const png = Uint8Array.from(Buffer.from("iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNkYPhfDwAChwGA60e6kgAAAABJRU5ErkJggg==", "base64"));
    const asked: PictureRequest[] = [];
    const drawText = (request: PictureRequest) => {
      asked.push(request);
      return request.text === "👩‍🎤" ? null : { png, width: 30, below: 3 };
    };
    expect((await toPdf(chart, { title: "Étude ♭9", drawText })).missingLetters).toEqual([]);
    expect(asked).toEqual([]);
    const { bytes, missingLetters } = await toPdf(named, { title: "Blue 👩‍🎤", drawText });
    expect(asked).toEqual([
      { text: "👩‍🎤", size: 22, weight: "bold", color: "rgb(23, 38, 31)" },
      { text: "夜 の 歌", size: 12, weight: "bold", color: "rgb(46, 111, 74)" },
    ]);
    expect(missingLetters).toEqual(["👩‍🎤"]);
    expect(Buffer.from(bytes).toString("latin1").match(/\/Subtype \/Image/g)?.length).toBeGreaterThan(0);
    const broken = await toPdf(chart, { title: "夜", drawText: () => Promise.reject(new Error("no canvas")) });
    expect(broken.missingLetters).toEqual(["夜"]);
  });

  it("does not leave one line of bars alone on the last page", () => {
    for (let count = 1; count < 60; count++) {
      for (const section of [100, 2, 4, 7]) {
        const rows = Array.from({ length: count }, (_, i) => ({ label: section < 100 && i % section === 0 ? "A" : null, endsGroup: (i + 1) % section === 0 || i === count - 1 }));
        const { gap, starts } = layPages(rows, 650, 736);
        starts.forEach((start, page) => {
          const onPage = rows.slice(start, starts[page + 1] ?? count);
          expect(page === 0 || onPage.length > 1, `${count} rows in sections of ${section}`).toBe(true);
          const height = onPage.reduce((sum, row, i) => sum + (row.label ? 22 : 0) + gap + 34 + (row.endsGroup && i < onPage.length - 1 ? 6 : 0), 0);
          expect(height).toBeLessThanOrEqual(page === 0 ? 650 : 736);
        });
      }
    }
  });

  it("names the letters it cannot print", async () => {
    expect((await toPdf(edited().chart, { title: "夜 blue 夜" })).missingLetters).toEqual(["夜"]);
  });
});

describe("sections", () => {
  it("snap to bars, make room for each other, and can be renamed, moved and removed", () => {
    const { chart, e } = edited();
    const line = (n: number) => chart.bars[n - 1]!.start;
    let next = must(addSection(e, chart, { start: line(4) + 0.3, end: line(6) - 0.2 }, " Break "));
    expect(next.sections.map((s) => [s.id, s.label, s.start, s.end])).toEqual([
      ["s1", "Verse", line(1), line(4)], ["s3", "Break", line(4), line(6)], ["s4", "Verse", line(6), line(9)], ["s2", "Chorus {big}", line(9), line(17)],
    ]);
    next = must(renameSection(next, "s3", "Bridge"));
    next = must(moveSection(next, chart, "s3", { end: line(8) }));
    next = must(removeSection(next, "s4"));
    expect(next.sections.map((s) => [s.label, s.start, s.end])).toEqual([["Verse", line(1), line(4)], ["Bridge", line(4), line(8)], ["Chorus {big}", line(9), line(17)]]);
    expect(addSection(next, chart, { start: 1, end: 9 }, "  ")).toMatchObject({ ok: false });
    expect(moveSection(next, chart, "s3", { end: line(4) })).toMatchObject({ ok: false });
  });
});

describe("undo and redo", () => {
  it("step through edits, forget the redone ones after a new edit, and keep the saved revision", () => {
    const { chart, e } = edited();
    const second = must(retype(e, chart, at(chart, 20), "Ebm"));
    let history = record(record(createHistory(edits()), e), second);
    expect(record(history, second)).toBe(history);
    history = saved(history, 7);
    history = undo(history);
    expect(history.present).toEqual({ ...e, revision: 7 });
    expect(redo(history).present).toEqual({ ...second, revision: 7 });
    history = undo(undo(history));
    expect(history.present).toEqual({ ...edits(), revision: 7 });
    expect(undo(history)).toBe(history);
    expect(redo(record(history, second)).future).toEqual([]);
  });
});

describe("the hand-off to Explore", () => {
  it("carries the key, sections and edits through JSON untouched, at any detail level", () => {
    const { chart, e } = edited({ detail: "simple", transpose: 2 });
    const sent = JSON.parse(JSON.stringify(toExplore(chart, { title: "Song", projectId: "p1" }))) as ExploreHandoff;
    expect(sent).toMatchObject({ title: "Song", projectId: "p1", transpose: 2 });
    expect(sent.keys).toEqual(chart.song.keys);
    expect(sent.keys).toContainEqual(e.keys![0]);
    expect(sent.sections.map(({ id, label, start, end }) => ({ id, label, start, end }))).toEqual(e.sections);
    expect(sent.sections.map((s) => [s.firstBar, s.barCount])).toEqual([[0, 8], [8, 8]]);
    expect(sent.bars).toHaveLength(chart.bars.length);
    for (const o of e.overrides) {
      expect(sent.chords.filter((c) => c.edited)).toContainEqual(expect.objectContaining({ chord: o.chord, start: o.start, end: o.end }));
    }
    const events = laneOf(chart, "combined")!.events;
    expect(sent.chords.map((c) => [c.chord, c.start, c.end])).toEqual(events.map((x) => [x.chord, x.start, x.end]));
    const silenced = buildChart(devEvidence("pop"), must(retype(edits(), chart, at(chart, 10), "N.C.")), DEFAULT_VIEW);
    expect(toExplore(silenced, { title: "S" }).chords.find((c) => c.start <= 10 && c.end > 10)).toMatchObject({ chord: null, edited: true });
    const third = sent.chords.find((c) => c.edited && c.offset === 2)!;
    expect(sent.bars[third.bar]!.beats[2]).toBeCloseTo(third.start, 6);
  });
});
