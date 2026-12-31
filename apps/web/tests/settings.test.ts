import assert from "node:assert/strict";
import { test } from "node:test";
import { pitchName, TUNINGS, withInstrument } from "../components/shell/tunings.ts";
import { DEFAULTS, readSettings, type Settings } from "../lib/settings.ts";

test("keeps what is valid and falls back for the rest", () => {
  assert.deepEqual(readSettings(null), DEFAULTS);
  assert.deepEqual(readSettings("{broken"), DEFAULTS);
  assert.deepEqual(readSettings("null"), DEFAULTS);
  const read = readSettings(JSON.stringify({ detail: "deep", instrument: "tuba", tuning: [38, 45, 50, 55, 59, "x"], notation: { minor: "-", major7: 4 } }));
  assert.equal(read.detail, "deep");
  assert.equal(read.instrument, "guitar");
  assert.deepEqual(read.tuning, DEFAULTS.tuning);
  assert.deepEqual(read.notation, { ...DEFAULTS.notation, minor: "-" });
});

test("each instrument keeps its own tuning", () => {
  const dropD = [38, 45, 50, 55, 59, 64];
  let now: Settings = { ...DEFAULTS, tuning: dropD };
  const choose = (instrument: Settings["instrument"]) => (now = { ...now, ...withInstrument(now, instrument) });
  assert.deepEqual(choose("bass").tuning, [28, 33, 38, 43]);
  now = { ...now, tuning: [23, 28, 33, 38, 43] };
  choose("piano");
  assert.deepEqual(choose("guitar").tuning, dropD);
  assert.deepEqual(choose("bass").tuning, [23, 28, 33, 38, 43]);
  assert.deepEqual(readSettings(JSON.stringify(now)), now);
});

test("the tunings are what their names say", () => {
  const notes = (instrument: "guitar" | "bass", name: string) => TUNINGS[instrument].find((t) => t.name === name)!.strings.map(pitchName).join(" ");
  assert.equal(notes("guitar", "Standard"), "E2 A2 D3 G3 B3 E4");
  assert.equal(notes("guitar", "Half a step down"), "E♭2 A♭2 C♯3 F♯3 B♭3 E♭4");
  assert.equal(notes("guitar", "Drop C"), "C2 G2 C3 F3 A3 D4");
  assert.equal(notes("guitar", "DADGAD"), "D2 A2 D3 G3 A3 D4");
  assert.equal(notes("guitar", "Open D"), "D2 A2 D3 F♯3 A3 D4");
  assert.equal(notes("guitar", "Open G"), "D2 G2 D3 G3 B3 D4");
  assert.equal(notes("guitar", "FACGCE"), "F2 A2 C3 G3 C4 E4");
  assert.equal(notes("bass", "Five strings"), "B0 E1 A1 D2 G2");
  for (const list of Object.values(TUNINGS)) for (const { strings } of list) assert.deepEqual(readSettings(JSON.stringify({ tuning: strings })).tuning, strings);
});
