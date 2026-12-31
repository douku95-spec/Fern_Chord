import { describe, expect, it } from "vitest";
import {
  atDetail, chordTones, formatChord, formatChordParts, getQuality, parseChord, parseHarte, QUALITIES, spellRoot,
  toHarte, transpose, transposeKey, type Chord, type Key, type NotationStyle,
} from "../src/index.ts";

const C_MAJOR: Key = { tonic: 0, mode: "major" };

function chord(text: string): Chord {
  const result = parseChord(text);
  if (!result.ok) throw new Error(result.message);
  if (!result.chord) throw new Error(`${text} is no chord`);
  return result.chord;
}
const show = (text: string, options = {}) => formatChord(chord(text), options);

const STYLES: NotationStyle[] = (["maj7", "M7", "Δ7"] as const).flatMap((major7) =>
  (["m", "-"] as const).flatMap((minor) =>
    (["m7b5", "ø"] as const).flatMap((halfDiminished) =>
      (["ascii", "unicode"] as const).map((accidentals) => ({ major7, minor, halfDiminished, accidentals })),
    ),
  ),
);

describe("vocabulary", () => {
  it("has the 43 chord types of the catalog", () => {
    expect(QUALITIES).toHaveLength(43);
    expect(new Set(QUALITIES.map((q) => q.id)).size).toBe(43);
  });
  it("points every lower level at a real chord type", () => {
    for (const q of QUALITIES) {
      expect(getQuality(q.standard).tier).toBeLessThanOrEqual(2);
      expect(getQuality(q.simple).tier).toBe(1);
    }
  });
});

describe("round trips", () => {
  it("reads back every chord type in 12 roots, over 12 basses, in every notation style", () => {
    for (const { id } of QUALITIES) {
      for (let root = 0; root < 12; root++) {
        for (let bass = 0; bass < 12; bass++) {
          const original = { root, quality: id, bass };
          for (const style of bass === root ? STYLES : STYLES.slice(0, 2)) {
            const text = formatChord(original, style);
            expect(parseChord(text), text).toMatchObject({ ok: true, chord: original });
          }
        }
      }
    }
  });
  it("reads back every chord type spelled for all 24 keys", () => {
    for (const { id } of QUALITIES) {
      for (let root = 0; root < 12; root++) {
        for (const mode of ["major", "minor"] as const) {
          for (let tonic = 0; tonic < 12; tonic++) {
            const text = formatChord({ root, quality: id, bass: (root + 4) % 12 }, { key: { tonic, mode } });
            expect(parseChord(text), text).toMatchObject({ ok: true, chord: { root, quality: id } });
          }
        }
      }
    }
  });
  it("survives Harte labels, bass included", () => {
    for (const { id } of QUALITIES) {
      for (let root = 0; root < 12; root++) {
        for (let bass = 0; bass < 12; bass++) {
          const original = { root, quality: id, bass };
          expect(parseHarte(toHarte(original))).toEqual({ ok: true, chord: original, exact: true });
        }
      }
    }
  });
});

describe("parseChord", () => {
  it.each([
    ["maj7", "Cmaj7 CM7 CΔ7 CΔ C△7 Cma7 CMaj7 CMAJ7 C(maj7) C7M Cj7"],
    ["maj", "C Cmaj CM Cmajor"],
    ["min", "Cm C- Cmin Cmi CMI Cminor"],
    ["m7", "Cm7 C-7 Cmin7 Cmi7 CMI7 C−7"],
    ["m7b5", "Cm7b5 Cø Cø7 CØ C-7b5 Cm7(b5) Cm7♭5 Cmin7b5 Chalfdim Cm7-5"],
    ["dim", "Cdim C° Co Cm(b5)"],
    ["dim7", "Cdim7 C°7 Co7 Cº7"],
    ["aug", "C+ Caug C(#5)"],
    ["7#5", "C+7 C7+ C7#5 C7♯5 Caug7 C7+5 C7(#5)"],
    ["maj7#5", "Cmaj7#5 C+maj7 CM7#5 CΔ7♯5 Cmaj7(#5) C+M7"],
    ["mMaj7", "Cm(maj7) CmM7 Cmmaj7 C-Δ7 Cm/maj7 CminMaj7 CmΔ C-(M7)"],
    ["sus4", "Csus4 Csus C4 Csus4"],
    ["7sus4", "C7sus4 C7sus C7(sus4)"],
    ["9sus4", "C9sus4 C9sus"],
    ["13sus4", "C13sus4 C13sus"],
    ["6/9", "C6/9 C69 C6(9) C6add9 C6,9"],
    ["m6/9", "Cm6/9 C-6/9 Cm69"],
    ["add9", "Cadd9 C(add9) Cadd2 C2"],
    ["mAdd9", "Cm(add9) Cmadd9 C-add9 Cminadd9"],
    ["9", "C9 C7(9) C7add9"],
    ["m9", "Cm9 C-9 Cmin9"],
    ["11", "C11 C7(9,11)"],
    ["m11", "Cm11 C-11 Cm7add11"],
    ["maj7#11", "Cmaj7#11 CΔ7#11 CM7(#11) Cmaj7+11 Cmaj7♯11"],
    ["maj13", "Cmaj13 CΔ13"],
    ["13", "C13 C7add13 C7(9,13)"],
    ["7b9", "C7b9 C7(b9) C7-9 C7♭9 C7/b9"],
    ["7#9", "C7#9 C7(#9) C7+9"],
    ["7b9b13", "C7b9b13 C7(b9,b13) C7(b9b13)"],
    ["7#9b13", "C7#9b13 C7(#9,b13)"],
    ["7alt", "C7alt Calt C7(alt)"],
    ["5", "C5 C(no3) Cno3"],
    ["7", "C7 Cdom7 C7(no5) Cdom"],
  ])("reads %s from %s", (quality, spellings) => {
    for (const text of spellings.split(" ")) {
      expect(parseChord(text), text).toMatchObject({ ok: true, chord: { root: 0, quality, bass: 0 } });
    }
  });

  it("allows spaces", () => {
    expect(chord(" C7 (#9, b13) / E ")).toEqual({ root: 0, quality: "7#9b13", bass: 4 });
  });
  it("tells the slash in 6/9 from a slash bass", () => {
    expect(chord("C6/9")).toEqual({ root: 0, quality: "6/9", bass: 0 });
    expect(chord("C6/9/E")).toEqual({ root: 0, quality: "6/9", bass: 4 });
    expect(chord("Am6/9/G")).toEqual({ root: 9, quality: "m6/9", bass: 7 });
    expect(chord("C6/E")).toEqual({ root: 0, quality: "6", bass: 4 });
  });
  it("reads slash basses and accidentals", () => {
    expect(chord("Bb/D")).toEqual({ root: 10, quality: "maj", bass: 2 });
    expect(chord("B♭/D")).toEqual({ root: 10, quality: "maj", bass: 2 });
    expect(chord("F♯m7♭5/E")).toEqual({ root: 6, quality: "m7b5", bass: 4 });
    expect(chord("C7/Bb")).toEqual({ root: 0, quality: "7", bass: 10 });
    expect(chord("Bb5")).toEqual({ root: 10, quality: "5", bass: 10 });
    expect(chord("Bb7b5")).toEqual({ root: 10, quality: "7b5", bass: 10 });
    expect(chord("bb7")).toEqual({ root: 10, quality: "7", bass: 10 });
    expect(chord("Cb")).toEqual({ root: 11, quality: "maj", bass: 11 });
  });
  it("remembers the spelling that was typed", () => {
    expect(parseChord("C#maj7/E#")).toMatchObject({ rootName: "C#", bassName: "E#" });
  });
  it("reads no chord", () => {
    for (const text of ["N.C.", "NC", "n.c.", "N"]) expect(parseChord(text)).toMatchObject({ ok: true, chord: null });
  });
  it.each([
    ["", "Type a chord"],
    ["H7", "does not start with a note name"],
    ["Cfoo", '"foo"'],
    ["C/9", '"9" is not a bass note'],
    ["D/F#m", '"F#m" is not a bass note'],
    ["C7m", '"m"'],
    ["C9#11", "closest chord is C7#11"],
    ["Db7sus2", "closest chord is Db"],
    ["C7b5b9#", '"#"'],
  ])("explains why %j fails", (text, part) => {
    const result = parseChord(text);
    expect(result.ok).toBe(false);
    if (!result.ok) expect(result.message).toContain(part);
  });
  it.each([["C^7", "maj7"], ["C^", "maj7"], ["C-^7", "mMaj7"], ["C^9", "maj9"], ["C^7#11", "maj7#11"]])("reads the triangle typed as ^ in %s", (text, quality) => {
    expect(parseChord(text)).toEqual({ ok: true, chord: { root: 0, quality, bass: 0 }, rootName: "C", bassName: null });
  });
  it.each([
    ["C7add13", "Written as C13, which also has a D."],
    ["Bb7b9no5", "Written as B♭7♭9, which also has an F."],
    ["C5add9", "Written as Csus2, the same notes."],
    ["Cmin7", undefined],
    ["C6add9", undefined],
  ])("says when %s is written another way", (text, note) => {
    const read = parseChord(text);
    expect(read.ok && read.note).toBe(note);
  });
  it.each([
    ["C7b9#5", "C7b9b13", "with a G as well"],
    ["C7b5b9", "C7alt", "with a D# and an Ab as well"],
    ["Cmaj7b5/E", "Cmaj7#11/E", "with a G as well"],
    ["C9#11", "C7#11", "without the D"],
    ["C7b9#9", "C7b9", "without the D#"],
    ["Cmaj9#11", "Cmaj7#11", "without the D"],
    ["C7sus4b9", "C7sus4", "without the Db"],
    ["Cm11b5", "Cm7b5", "without the D and F"],
    ["Cm7#5", "Cm7", "with a G instead of the G#"],
  ])("changes no note of %s, but offers %s", (text, suggestion, difference) => {
    expect(parseChord(text)).toEqual({ ok: false, message: `"${text}" is not in the chord list. The closest chord is ${suggestion}, ${difference}.`, suggestion });
    expect(parseChord(suggestion).ok).toBe(true);
  });
  it("never gives a typed chord a note it clashes with", () => {
    for (const fifth of ["", "b5", "#5"]) for (const seventh of ["", "7", "maj7", "m7"]) for (const ninth of ["", "b9", "#9"]) for (const more of ["", "#11", "b13", "no5"]) {
      const read = parseChord(`C${seventh}(${fifth}${ninth}${more})`);
      if (!read.ok || !read.chord || (fifth && more === "no5")) continue;
      const tones = chordTones(read.chord).map((tone) => tone.interval);
      if (fifth) expect(tones).not.toContain(7);
      if (!read.note && more !== "no5") for (const [name, interval] of [["b9", 1], ["#11", 6], ["b13", 8]] as const) {
        if (tones.includes(interval)) expect([ninth, more, fifth === "b5" ? "#11" : "", fifth === "#5" ? "b13" : ""]).toContain(name);
      }
    }
  });
  it("never throws on noise", () => {
    const pieces = ["C", "b", "#", "7", "/", "maj", "(", ")", "sus", "9", "-", "+", " ", "Δ", "alt", "add", "é", "G"];
    let seed = 7;
    for (let n = 0; n < 5000; n++) {
      let text = "";
      for (let i = 0; i < 6; i++) text += pieces[(seed = (seed * 48271) % 2147483647) % pieces.length];
      expect(typeof parseChord(text).ok).toBe("boolean");
    }
  });
});

describe("formatChord", () => {
  it("follows the notation style", () => {
    expect(show("Cmaj7", { major7: "M7" })).toBe("CM7");
    expect(show("Cmaj9", { major7: "Δ7" })).toBe("CΔ9");
    expect(show("Cm7", { minor: "-" })).toBe("C-7");
    expect(show("Cm(maj7)", { minor: "-", major7: "Δ7" })).toBe("C-(Δ7)");
    expect(show("Cmaj7", { minor: "-" })).toBe("Cmaj7");
    expect(show("Bm7b5", { halfDiminished: "ø" })).toBe("Bø");
    expect(show("Bb7b9/D", { accidentals: "unicode" })).toBe("B♭7♭9/D");
    expect(formatChord(null)).toBe("N.C.");
  });
  it("splits a symbol for raised extensions", () => {
    expect(formatChordParts(chord("C6/9/E"))).toEqual({ root: "C", quality: "6/9", bass: "E" });
  });

  const inKey = (text: string, tonic: number, mode: "major" | "minor", nextRoot?: number) =>
    show(text, { key: { tonic, mode }, nextRoot });
  it("spells for the key", () => {
    expect(inKey("Gb7", 11, "major")).toBe("F#7");
    expect(inKey("C#7", 0, "major")).toBe("Db7");
    expect(inKey("D#7", 0, "major", 2)).toBe("Eb7");
    expect(inKey("A#", 0, "major")).toBe("Bb");
    expect(inKey("F#7", 0, "major", 5)).toBe("Gb7");
    expect(inKey("Gb7", 0, "major", 11)).toBe("F#7");
    expect(inKey("Dbdim7", 0, "major")).toBe("C#dim7");
    expect(inKey("Gbm7b5", 0, "major")).toBe("F#m7b5");
    expect(inKey("Abdim7", 9, "minor")).toBe("G#dim7");
    expect(inKey("G#maj7", 9, "minor")).toBe("Abmaj7");
    expect(inKey("E/Ab", 9, "minor")).toBe("E/G#");
    expect(inKey("G#m", 3, "major")).toBe("Abm");
    expect(inKey("C#m", 8, "major")).toBe("Dbm");
    expect(inKey("B", 6, "major")).toBe("Cb");
  });
  it("avoids names nobody writes", () => {
    expect(inKey("E7", 3, "major")).toBe("E7");
    expect(inKey("D", 6, "major")).toBe("D");
  });
  it.each([
    [6, "major", "Gb Bm/D Bbm Ebm", "Gb Bm/D Bbm Ebm"],
    [6, "major", "Gb Bmaj7 B/Eb Db", "Gb Cbmaj7 Cb/Eb Db"],
    [3, "major", "Eb Gb B Db", "Eb Gb Cb Db"],
    [3, "major", "Bb7 B7 Bb7 Eb", "Bb7 B7 Bb7 Eb"],
    [8, "major", "Ab B Db E", "Ab Cb Db E"],
    [8, "major", "Dbm7 F#7 Bmaj7", "Dbm7 Gb7 Cbmaj7"],
    [0, "major", "G#m7 Db7 C", "Abm7 Db7 C"],
    [0, "major", "C#m7 F#7 B", "C#m7 F#7 B"],
    [9, "minor", "Bbm7 D#7 Abmaj7", "Bbm7 Eb7 Abmaj7"],
    [10, "major", "Bb Bdim7 Cm7", "Bb Bdim7 Cm7"],
    [0, "minor", "Cm B Bb G/B", "Cm B Bb G/B"],
  ] as const)("keeps to one kind of sign in key %i %s: %s", (tonic, mode, typed, written) => {
    const chords = typed.split(" ").map(chord);
    const names = chords.map((c, i) => formatChord(c, { key: { tonic, mode }, nextRoot: chords[i + 1]?.root, nextQuality: chords[i + 1]?.quality }));
    expect(names.join(" ")).toBe(written);
  });
  it("spells the bass by letter from the root", () => {
    expect(show("D/Gb", { key: C_MAJOR })).toBe("D/F#");
    expect(show("Ab/B#")).toBe("Ab/C");
    expect(show("Cm/D#")).toBe("Cm/Eb");
    expect(show("A7/Db")).toBe("A7/C#");
    expect(show("Dm7/G", { key: C_MAJOR })).toBe("Dm7/G");
    expect(show("D/C")).toBe("D/C");
  });
  it("never leaves a sharp key with a flat dominant", () => {
    for (const tonic of [7, 2, 9, 4, 11]) {
      const root = (tonic + 7) % 12;
      expect(spellRoot(root, "7", { key: { tonic, mode: "major" } })).not.toContain("b");
    }
  });
});

describe("chordTones", () => {
  const names = (text: string) => chordTones(chord(text)).map((t) => t.name).join(" ");
  it("spells by letter from the root", () => {
    expect(names("D7")).toBe("D F# A C");
    expect(names("C7b9")).toBe("C Db E G Bb");
    expect(names("C7#9")).toBe("C D# E G Bb");
    expect(names("Cdim7")).toBe("C Eb Gb Bbb");
    expect(names("C7#5")).toBe("C E G# Bb");
    expect(names("C7b13")).toBe("C E G Ab Bb");
    expect(names("Cmaj7#11")).toBe("C E F# G B");
    expect(names("C7alt")).toBe("C Db D# E Gb Ab Bb");
    expect(names("Fm6")).toBe("F Ab C D");
    expect(names("C13")).toBe("C D E G A Bb");
  });
  it("keeps the given root spelling", () => {
    const tones = chordTones({ root: 6, quality: "maj", bass: 6 }, { rootName: "F#" });
    expect(tones.map((t) => t.name)).toEqual(["F#", "A#", "C#"]);
  });
  it("agrees with the pitch classes in every root", () => {
    for (const { id, intervals } of QUALITIES) {
      for (let root = 0; root < 12; root++) {
        const tones = chordTones({ root, quality: id, bass: root });
        expect(tones.map((t) => t.pc)).toEqual(intervals.map((i) => (root + i) % 12));
        expect(tones.every((t) => t.name.length <= 3), `${root} ${id}`).toBe(true);
      }
    }
  });
});

describe("atDetail", () => {
  it("hides extensions without losing them", () => {
    const deep = Object.freeze(chord("Cmaj9/E"));
    expect(formatChord(atDetail(deep, "standard"))).toBe("Cmaj7/E");
    expect(formatChord(atDetail(deep, "simple"))).toBe("C");
    expect(atDetail(deep, "deep")).toEqual(deep);
    expect(formatChord(deep)).toBe("Cmaj9/E");
    expect(atDetail(null, "simple")).toBeNull();
  });
  it.each([["G13b9", "G7", "G"], ["Bm7b5", "Bm7b5", "Bdim"], ["Am11", "Am7", "Am"], ["D9sus4", "D7sus4", "Dsus4"]])(
    "%s shows as %s, then %s",
    (deep, standard, simple) => {
      expect(formatChord(atDetail(chord(deep), "standard"))).toBe(standard);
      expect(formatChord(atDetail(chord(deep), "simple"))).toBe(simple);
    },
  );
});

describe("transpose", () => {
  it("moves root and bass and respells for the new key", () => {
    const moved = transpose(chord("G7/B"), 4);
    expect(moved).toEqual({ root: 11, quality: "7", bass: 3 });
    expect(formatChord(moved, { key: transposeKey(C_MAJOR, 4) })).toBe("B7/D#");
    expect(transpose(moved, -4)).toEqual(chord("G7/B"));
    expect(transpose(chord("C"), -12)).toEqual(chord("C"));
    expect(transpose(null, 3)).toBeNull();
  });
});

describe("parseHarte", () => {
  it.each([
    ["D:min7/b3", { root: 2, quality: "m7", bass: 5 }],
    ["C", { root: 0, quality: "maj", bass: 0 }],
    ["Bb:maj/3", { root: 10, quality: "maj", bass: 2 }],
    ["F#:hdim7", { root: 6, quality: "m7b5", bass: 6 }],
    ["G:13", { root: 7, quality: "13", bass: 7 }],
    ["A:min13", { root: 9, quality: "m13", bass: 9 }],
    ["G:sus4(b7,9)", { root: 7, quality: "9sus4", bass: 7 }],
    ["G:9(*3,11)", { root: 7, quality: "9sus4", bass: 7 }],
  ])("reads %s", (label, expected) => {
    expect(parseHarte(label)).toEqual({ ok: true, chord: expected, exact: true });
  });
  it("falls back to the nearest chord and says so", () => {
    expect(parseHarte("C:min7(b13)")).toMatchObject({ ok: true, exact: false, chord: { root: 0, quality: "m7" } });
  });
  it("handles N, X and nonsense", () => {
    expect(parseHarte("N")).toEqual({ ok: true, chord: null, exact: true });
    for (const label of ["X", "", "H:maj", "C:wat", "C:maj/x", "C:maj(99)"]) expect(parseHarte(label).ok, label).toBe(false);
  });
});
