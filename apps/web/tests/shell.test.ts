import assert from "node:assert/strict";
import { test } from "node:test";
import type { JobStage, JobState, ProjectMeta } from "../../../contracts/project.ts";
import { canAnalyseAgain, canSave, canStop } from "../components/shell/abilities.ts";
import { checkFile } from "../components/shell/file-check.ts";
import { audioText, dayText, endsSoon, lengthSpoken, lengthText, shorten } from "../components/shell/format.ts";
import { arrange } from "../components/shell/library-order.ts";
import { type Entry, find, jobsIn, score, termLines } from "../components/shell/palette-search.ts";
import { growth, isStopped, stageText } from "../components/shell/progress.ts";
import { milestones, SongList, songToFollow } from "../components/shell/song-list.ts";
import { symbolOf } from "../components/shell/symbol.ts";
import { GLOSSARY } from "../lib/glossary.ts";

const job = (stage: JobStage, fraction: number | null = null, sketchReady = false, fullReady = false): JobState => ({ stage, fraction, sketchReady, fullReady, error: null });
const song = (id: string, more: Partial<ProjectMeta> = {}): ProjectMeta => ({
  schemaVersion: 1, id, title: id, kind: "audio", createdAt: `2026-12-0${id.charCodeAt(0) - 96}T10:00:00Z`, updatedAt: "2026-12-10T10:00:00Z",
  durationSec: 60, saved: false, audioAvailable: true, audioUntil: null, job: job("done", 1, true, true), view: { detail: "simple", transpose: 0, capo: 0 }, ...more,
});
const ids = (list: SongList) => list.songs!.map((s) => s.id).join("");

test("news that came after a list was asked for wins over that list", () => {
  const list = new SongList();
  const [a, b, c] = [song("a"), song("b"), song("c")];
  list.takeList([b, a], 0);
  assert.equal(ids(list), "ba");

  // Asked for at 10; at 12 a song arrives, another is renamed and a third is deleted.
  list.learn(c, 12);
  list.learn({ ...a, title: "New name" }, 12);
  list.forget("b", 12);
  list.takeList([b, a], 10);
  assert.equal(ids(list), "ca");
  assert.equal(list.get("a")!.title, "New name");

  // The next list is newer than all of that.
  list.takeList([c, { ...a, title: "Newest" }], 20);
  assert.equal(list.get("a")!.title, "Newest");
  assert.equal(ids(list), "ca");
});

test("songs that did not change stay the same object", () => {
  const list = new SongList();
  list.takeList([song("b"), song("a")], 0);
  const before = list.get("a");
  list.takeList([song("b", { title: "x" }), song("a")], 1);
  assert.equal(list.get("a"), before);
});

test("follows the running song, or else the one that is next", () => {
  const waiting = { job: job("queued") };
  // Newest first, so the oldest waiting song is the last one.
  assert.equal(songToFollow([song("c", waiting), song("b", waiting), song("a")])!.id, "b");
  assert.equal(songToFollow([song("c", { job: job("stems", 0.2, true) }), song("b", waiting)])!.id, "c");
  assert.equal(songToFollow([song("a"), song("b", { job: job("failed") })]), null);
});

test("tells each milestone once, and nothing about songs that were finished before", () => {
  const at = (j: JobState) => [song("a", { job: j })];
  const kinds = (from: JobState, to: JobState) => milestones(at(from), at(to)).map((m) => m.kind);
  assert.deepEqual(kinds(job("sketch", 1), job("stems", 0, true)), ["sketch"]);
  assert.deepEqual(kinds(job("stems", 0, true), job("stems", 0.5, true)), []);
  assert.deepEqual(kinds(job("notes", 0, true), job("done", 1, true, true)), ["done"]);
  assert.deepEqual(kinds(job("sketch"), job("failed")), ["failed"]);
  assert.deepEqual(kinds(job("done", 1, true, true), job("done", 1, true, true)), []);
  assert.deepEqual(milestones([], at(job("done", 1, true, true))), []);

  const silent = [song("a", { audioAvailable: false, job: job("stems", 0.5, true, true) })];
  assert.deepEqual(milestones(silent, at(job("done", 1, true, true))).map((m) => m.kind), ["sound"]);
  assert.deepEqual(milestones(at(job("done", 1, true, true)), silent), []);
});

const STOPPED: JobState = { ...job("failed", null, true), error: { code: "stopped", what: "You stopped the analysis.", next: "Analyse the song again to get every instrument." } };

test("an analysis can end without the song from the first sketch on", () => {
  const can = (j: JobState, more: Partial<ProjectMeta> = {}) => [canStop, canAnalyseAgain, canSave].map((f) => f(song("a", { job: j, ...more })));
  assert.deepEqual(can(job("sketch", 0.5)), [false, false, true]);
  assert.deepEqual(can(job("stems", 0.5, true)), [true, false, true]);
  // Again, from the very start.
  assert.deepEqual(can(job("queued", null, true, true)), [true, false, true]);
  assert.deepEqual(can(job("done", 1, true, true)), [false, true, true]);
  assert.deepEqual(can(job("failed", null, true)), [false, true, true]);
  assert.deepEqual(can(job("failed")), [false, false, true]);
  assert.deepEqual(can(job("done", 1, true, true), { audioAvailable: false }), [false, false, false]);
  assert.deepEqual(can(job("done", 1, true, true), { kind: "demo" }), [false, false, false]);
});

test("a song that was stopped on purpose rests, and is no news", () => {
  assert.ok(isStopped(STOPPED) && !isStopped(job("failed", null, true)));
  assert.deepEqual(milestones([song("a", { job: job("stems", 0.5, true) })], [song("a", { job: STOPPED })]), []);
  assert.deepEqual([canAnalyseAgain(song("a", { job: STOPPED })), canStop(song("a", { job: STOPPED }))], [true, false]);
});

test("the frond only ever opens during an analysis", () => {
  const steps = [job("queued"), job("decode"), job("decode", 0.5), job("rhythm"), job("sketch", 0), job("sketch", 1), job("stems", 0, true), job("stems", 0.5, true), job("notes", 0.1, true), job("store", null, true), job("done", 1, true, true)];
  const open = steps.map(growth);
  assert.deepEqual(open, open.toSorted((a, b) => a - b));
  assert.deepEqual([open[0], open.at(-1)], [0, 1]);
  assert.deepEqual([job("decode"), job("rhythm"), job("sketch"), job("stems"), job("notes")].map(stageText), ["Decoding", "Finding the beat", "Sketching chords", "Separating stems", "Reading instruments"]);
});

test("writes lengths, days and the end of the audio", () => {
  assert.deepEqual([lengthText(59.6), lengthText(214), lengthText(1199.2), lengthText(null)], ["1:00", "3:34", "19:59", ""]);
  assert.deepEqual([lengthSpoken(61), lengthSpoken(120), lengthSpoken(5)], ["1 minute 1 second", "2 minutes", "5 seconds"]);

  const now = new Date(2026, 11, 25, 9);
  const day = (d: number, h = 12) => new Date(2026, 11, d, h).toISOString();
  assert.deepEqual([dayText(day(25, 1), now), dayText(day(24, 23), now), dayText(day(3), now), dayText(new Date(2025, 4, 3).toISOString(), now)], ["Today", "Yesterday", "3 Dec", "3 May 2025"]);

  const until = (iso: string | null) => audioText({ audioUntil: iso }, now);
  assert.equal(until(null), null);
  assert.equal(until(new Date(2027, 0, 24, 9).toISOString()), "Audio kept until 24 Jan 2027");
  assert.equal(until(day(30)), "Audio kept for 5 more days");
  assert.equal(until(day(26, 1)), "Audio kept until tomorrow");
  // The clean-up runs now and then, so a date can be over.
  assert.equal(until(day(24)), "Audio kept until today");
  assert.deepEqual([endsSoon({ audioUntil: day(30) }, now), endsSoon({ audioUntil: new Date(2027, 0, 2).toISOString() }, now), endsSoon({ audioUntil: null }, now)], [true, false, false]);
});

test("shortens a title without breaking a letter", () => {
  assert.equal(shorten("Moss and rain"), "Moss and rain");
  assert.equal(shorten("🌿".repeat(50)), `${"🌿".repeat(39)}…`);
  assert.equal(shorten("Night bus, a rather long name that goes on and on"), "Night bus, a rather long name that goes…");
});

test("the palette finds words in any order and puts the best line first", () => {
  const entry = (label: string, group = "Go to", more: Partial<Entry> = {}): Entry => ({ id: label, label, group, run: () => {}, ...more });
  const entries = [entry("Loop the selected bars", "Play", { keys: "L" }), entry("Go to the library", "Go to", { search: "songs all" }), entry("Unloved", "Songs"), entry("Λουλούδι", "Songs"), entry("Lo-fi café", "Songs"), entry("Undo", "Edit", { disabled: true })];
  const labels = (query: string) => find(entries, query).flatMap((g) => g.entries.map((e) => e.label));
  assert.deepEqual(labels("bars loop"), ["Loop the selected bars"]);
  assert.deepEqual(labels("lo"), ["Loop the selected bars", "Lo-fi café", "Unloved"]);
  assert.deepEqual(labels("cafe"), ["Lo-fi café"]);
  assert.deepEqual(labels("λουλουδι"), ["Λουλούδι"]);
  assert.deepEqual(labels("songs"), ["Go to the library", "Unloved", "Λουλούδι", "Lo-fi café"]);
  assert.deepEqual(labels("qqq"), []);
  assert.ok(!labels("").includes("Undo") && labels("undo").includes("Undo"));
  assert.equal(score(entries[0]!, "loop xyz"), 0);

  const capo = [entry("Capo: what it means", "Learn"), entry("Set a capo", "Song"), entry("Escapology", "Songs")];
  assert.deepEqual(find(capo, "capo").map((g) => g.name), ["Song", "Learn", "Songs"]);
  assert.deepEqual(find(capo, "cap").map((g) => g.name), ["Song", "Learn", "Songs"]);
});

test("the library searches by words and sorts titles the way people do", () => {
  const songs = [song("a", { title: "Track 10" }), song("b", { title: "track 9" }), song("c", { title: "Élan" }), song("d", { title: "Beta", updatedAt: "2026-12-24T10:00:00Z" })];
  const titles = (query: string, order: "newest" | "changed" | "title") => arrange(songs, query, order).map((s) => s.title);
  assert.deepEqual(titles("", "title"), ["Beta", "Élan", "track 9", "Track 10"]);
  assert.deepEqual(titles("", "newest"), ["Beta", "Élan", "track 9", "Track 10"]);
  assert.equal(titles("", "changed")[0], "Beta");
  assert.deepEqual(titles("elan", "newest"), ["Élan"]);
  assert.deepEqual(titles("10 tr", "newest"), ["Track 10"]);
});

test("refuses only what is plainly wrong, and leaves the rest to the server", () => {
  const code = (name: string, size = 1000, type = "") => checkFile({ name, size, type })?.code ?? null;
  assert.equal(code("Song.MP3"), null);
  assert.equal(code("song.wav"), null);
  assert.equal(code("no ending"), null);
  assert.equal(code("odd.name", 1000, "audio/mpeg"), null);
  assert.equal(code("Mr. Blue"), null);
  assert.equal(code("Demo v1.2"), null);
  assert.equal(code("song.flac", 1000, "audio/flac"), "unsupported");
  assert.equal(code("cover.jpg"), "unsupported");
  assert.equal(code("song.wav", 350_000_000), null);
  assert.equal(code("song.wav", 350_000_001), "too-large");
  assert.equal(code("song.mp3", 0), "corrupt");
});

test("writes chord symbols in the chosen notation", () => {
  const style = { major7: "Δ7", minor: "-", halfDiminished: "ø" } as const;
  const pieces = (plain: string, s = {}) => {
    const { root, base, raised, bass } = symbolOf(plain, s);
    return [root, base, raised, bass];
  };
  assert.deepEqual(pieces("Cmaj7"), ["C", "maj", "7", null]);
  assert.deepEqual(pieces("Bbm7b5"), ["B♭", "m", "7♭5", null]);
  assert.deepEqual(pieces("Cmaj7", style), ["C", "Δ", "7", null]);
  assert.deepEqual(pieces("F#m9/E", style), ["F♯", "-", "9", "E"]);
  assert.deepEqual(pieces("Cm7b5", style), ["C", "ø", "", null]);
});

test("the palette finds every word of the glossary by its name and by other words", () => {
  const lines = termLines(GLOSSARY, () => {});
  const labels = (query: string) => find(lines, query).flatMap((g) => g.entries.map((e) => e.id));
  for (const [id, { name, also }] of Object.entries(GLOSSARY)) {
    for (const words of [name, name.toUpperCase(), ...also.split(" ")]) assert.ok(labels(words).includes(`term-${id}`), `${words} does not find ${id}`);
  }
  assert.deepEqual(labels("diminished").slice(0, 2), ["term-diminished", "term-half-diminished"]);
  assert.equal(labels("borrowed")[0], "term-outside-key");
  assert.equal(labels("measure")[0], "term-bar");
  assert.equal(labels("half step")[0], "term-semitone");
});

test("lines for a job with a song come only when the job is named", () => {
  assert.deepEqual([jobsIn("delete"), jobsIn("del moss"), jobsIn("Remove"), jobsIn("rename x"), jobsIn("keep"), jobsIn("analyze"), jobsIn("cancel")], [["delete"], ["delete"], ["delete"], ["rename"], ["save"], ["analyse"], ["stop"]]);
  assert.deepEqual([jobsIn(""), jobsIn("de"), jobsIn("moss and rain"), jobsIn("deleted scenes")], [[], [], [], []]);
});
