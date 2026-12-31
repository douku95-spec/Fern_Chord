import assert from "node:assert/strict";
import { test, type TestContext } from "node:test";
import { setTimeout as sleep } from "node:timers/promises";
import { emptyEdits } from "@fern/chart";
import type { Evidence } from "../../../contracts/evidence.ts";
import type { ChartEdits, JobState, ProjectMeta, ViewSettings } from "../../../contracts/project.ts";
import { ApiFailure } from "../lib/api.ts";
import { type Api, SongSession } from "../lib/session.ts";

const DONE: JobState = { stage: "done", fraction: 1, sketchReady: true, fullReady: true, error: null };
const SKETCHED: JobState = { stage: "stems", fraction: 0.2, sketchReady: true, fullReady: false, error: null };
const named = (label: string, edits: ChartEdits = emptyEdits()): ChartEdits => ({ ...edits, sections: [{ id: "s1", start: 0, end: 4, label }] });

/** A server in memory, with the one rule that matters: a save names the revision it replaces. */
function server(job: JobState) {
  const state = {
    job, edits: emptyEdits(), view: { detail: "simple", transpose: 0, capo: 0 } as ViewSettings,
    puts: [] as ChartEdits[], calls: [] as string[], down: false, slow: 0, version: "one", tell: (_: JobState) => {},
  };
  const api: Api = {
    async getProject(id) {
      state.calls.push("project");
      if (state.down) throw new ApiFailure(0, { code: "worker", what: "No answer.", next: "Try again." });
      return { id, title: "Song", audioAvailable: true, job: state.job, view: state.view } as ProjectMeta;
    },
    getEvidence: async () => (state.calls.push(`evidence ${state.job.fullReady ? "full" : "sketch"}`), { of: state.job.stage } as unknown as Evidence),
    getEdits: async () => {
      state.calls.push("edits");
      if (state.down) throw new ApiFailure(0, { code: "worker", what: "No answer.", next: "Try again." });
      return state.edits;
    },
    getPeaks: async () => ({ schemaVersion: 1, perSecond: 1, tracks: {} }),
    getPlayback: async () => ({ schemaVersion: 1, sampleRate: 44100, totalFrames: 1, chunkFrames: 1, chunkCount: 1, tracks: ["mix"], version: state.version }),
    async putEdits(_, edits) {
      if (state.slow) await sleep(state.slow);
      if (state.down) throw new ApiFailure(0, { code: "worker", what: "No answer.", next: "Try again." });
      if (edits.revision !== state.edits.revision) throw new ApiFailure(409, { code: "conflict", what: "Changed elsewhere.", next: "Load it." });
      state.puts.push(edits);
      state.edits = { ...edits, revision: edits.revision + 1 };
      return state.edits.revision;
    },
    patchProject: async (id, change) => (state.calls.push(`view ${change.view!.transpose}`), (state.view = change.view!), { id } as ProjectMeta),
    retryProject: async (id) => ({ id, title: "Song", audioAvailable: true, job: (state.job = SKETCHED), view: state.view }) as ProjectMeta,
    watchJob: (_, listener) => {
      state.tell = (next) => listener((state.job = next));
      listener(state.job);
      return () => (state.tell = () => {});
    },
  };
  return { state, api };
}

const timing = { saveAfter: 10, viewAfter: 10, retryAfter: [20] };
async function open(t: TestContext, job = DONE) {
  const { state, api } = server(job);
  const session = new SongSession("a", api, timing);
  t.after(session.start());
  await sleep(5);
  return { state, api, session };
}
const label = (session: SongSession) => session.state().history.present.sections[0]?.label;

test("the second pass takes the place of the first, and unsaved edits stay", async (t) => {
  const { state, session } = await open(t, SKETCHED);
  const first = session.state().evidence;
  assert.ok(first);
  session.edit(named("Verse"));
  state.tell(DONE);
  await sleep(5);
  assert.notEqual(session.state().evidence, first);
  assert.equal(label(session), "Verse");
  assert.deepEqual(state.calls.filter((c) => c !== "project"), ["evidence sketch", "edits", "evidence full"]);
  // More news about the same pass loads nothing again.
  state.tell(DONE);
  await sleep(5);
  assert.equal(state.calls.length, 4);
});

test("starting, stopping and starting again, as React does, leaves one open song", async (t) => {
  const { state, api } = server(DONE);
  const session = new SongSession("a", api, timing);
  session.start()();
  t.after(session.start());
  await sleep(5);
  assert.ok(session.state().evidence);
  assert.equal(state.calls.filter((c) => c.startsWith("evidence")).length, 1);
});

test("a burst of edits is one save, and an edit during a save is sent after it", async (t) => {
  const { state, session } = await open(t);
  session.edit(named("A"));
  session.edit(named("B"));
  await sleep(25);
  assert.deepEqual(state.puts.map((p) => p.sections[0]!.label), ["B"]);
  assert.equal(session.state().saving, "saved");

  state.slow = 15;
  session.edit(named("C", session.state().history.present));
  await sleep(15);
  session.edit(named("D", session.state().history.present));
  await sleep(60);
  assert.deepEqual(state.puts.map((p) => p.sections[0]!.label), ["B", "C", "D"]);
  assert.equal(state.edits.revision, 3);
});

test("two callers that save at once send once", async (t) => {
  const { state, session } = await open(t);
  state.slow = 5;
  session.edit(named("A"));
  await Promise.all([session.save(), session.save(), session.settle()]);
  assert.equal(state.puts.length, 1);
  assert.equal(session.state().saving, "saved");
});

/** Two edits here while another window saved first. */
async function conflict(t: TestContext) {
  const { state, session } = await open(t);
  state.edits = { ...named("Theirs"), revision: 1 };
  session.edit(named("Mine"));
  await sleep(25);
  assert.equal(session.state().saving, "conflict");
  assert.equal(session.atRisk(), true);
  assert.equal(await session.settle(), false);
  session.edit(named("Mine too", session.state().history.present));
  await sleep(25);
  assert.equal(state.edits.sections[0]!.label, "Theirs");
  return { state, session };
}

test("after a conflict, Undo cannot reach back before the other window's version", async (t) => {
  const { state, session } = await conflict(t);
  assert.equal(await session.useTheirs(), true);
  assert.equal(label(session), "Theirs");
  assert.equal(session.state().saving, "saved");
  assert.equal(session.atRisk(), false);
  session.undo();
  assert.equal(label(session), "Theirs");
  session.edit(named("Next", session.state().history.present));
  session.undo();
  session.undo();
  assert.equal(label(session), "Theirs");
  await sleep(25);
  assert.equal(state.edits.sections[0]!.label, "Theirs");
});

test("after a conflict, this window's version can be kept, with its undo steps", async (t) => {
  const { state, session } = await conflict(t);
  state.down = true;
  // Without an answer nothing is decided, and the reason is there to show.
  assert.equal(await session.keepMine(), false);
  assert.equal(state.edits.sections[0]!.label, "Theirs");
  state.down = false;
  assert.equal(await session.keepMine(), true);
  assert.equal(state.edits.sections[0]!.label, "Mine too");
  assert.equal(state.edits.revision, 2);
  session.undo();
  await sleep(25);
  assert.equal(state.edits.sections[0]!.label, "Mine");
  assert.equal(state.edits.revision, 3);
});

test("a third window that saves while a person decides is not overwritten either", async (t) => {
  const { state, api, session } = await open(t);
  state.edits = { ...named("Theirs"), revision: 1 };
  session.edit(named("Mine"));
  await sleep(25);
  const read = api.getEdits;
  Object.assign(api, {
    async getEdits() {
      const found = await read("a");
      state.edits = { ...named("Third"), revision: 2 };
      return found;
    },
  });
  assert.equal(await session.keepMine(), false);
  assert.equal(session.state().saving, "conflict");
  assert.equal(state.edits.sections[0]!.label, "Third");
});

test("the sound of a song comes back while it is open, and the chart stays", async (t) => {
  const { state, api } = server(DONE);
  let gone = true;
  const read = api.getProject;
  Object.assign(api, { getProject: async (id: string) => ({ ...(await read(id)), audioAvailable: !gone }) });
  const session = new SongSession("a", api, timing);
  t.after(session.start());
  await sleep(5);
  assert.equal(session.state().playback, null);
  session.edit(named("Verse"));
  state.job = { ...DONE, stage: "decode", fraction: 0.1 };
  await session.follow();
  assert.equal(session.state().playback, null);
  gone = false;
  state.tell(DONE);
  await sleep(5);
  assert.ok(session.state().playback && session.state().peaks);
  assert.equal(label(session), "Verse");
});

test("a first analysis that was stopped can be started again from elsewhere", async (t) => {
  const { state, session } = await open(t, SKETCHED);
  session.edit(named("Verse"));
  state.tell({ ...SKETCHED, stage: "failed", error: { code: "stopped", what: "You stopped the analysis.", next: "Analyse the song again." } });
  await sleep(5);
  assert.ok(session.state().evidence);
  state.job = SKETCHED;
  await session.follow();
  assert.equal(session.state().job!.stage, "stems");
  state.tell(DONE);
  await sleep(5);
  assert.equal(state.calls.at(-1), "evidence full");
  assert.equal(label(session), "Verse");
});

test("a song that is analysed again takes the new results and keeps its edits, and a stop changes nothing", async (t) => {
  const { state, session } = await open(t);
  const first = session.state();
  session.edit(named("Verse"));
  const again = async (version: string) => {
    state.job = { ...DONE, stage: "stems", fraction: 0.4 };
    await session.follow();
    assert.equal(session.state().job!.stage, "stems");
    state.version = version;
    state.tell(DONE);
    await sleep(5);
  };
  await again("one");
  assert.equal(session.state().evidence, first.evidence);
  assert.equal(session.state().analysis, 0);
  await again("two");
  assert.notEqual(session.state().evidence, first.evidence);
  assert.equal(session.state().playback!.version, "two");
  assert.equal(session.state().analysis, 1);
  assert.equal(label(session), "Verse");
});

/** The old, whole chart is opened while another analysis is running. */
const AGAIN: JobState = { ...DONE, stage: "stems", fraction: 0.4 };

test("a chart that is opened during another analysis takes the new results when they land", async (t) => {
  const { state, session } = await open(t, AGAIN);
  const old = session.state();
  assert.ok(old.evidence);
  session.edit(named("Verse"));
  state.tell({ ...AGAIN, stage: "notes" });
  await sleep(5);
  assert.equal(session.state().evidence, old.evidence);
  state.version = "two";
  state.tell(DONE);
  await sleep(5);
  assert.notEqual(session.state().evidence, old.evidence);
  assert.equal(session.state().playback!.version, "two");
  assert.equal(session.state().analysis, 1);
  assert.equal(label(session), "Verse");
});

test("a silent song that is opened while its sound comes back can be played when that is done", async (t) => {
  const { state, api } = server(AGAIN);
  let gone = true;
  const read = api.getProject;
  Object.assign(api, { getProject: async (id: string) => ({ ...(await read(id)), audioAvailable: !gone }) });
  const session = new SongSession("a", api, timing);
  t.after(session.start());
  await sleep(5);
  assert.ok(session.state().evidence);
  assert.equal(session.state().playback, null);
  gone = false;
  state.tell(DONE);
  await sleep(5);
  assert.ok(session.state().playback && session.state().peaks);
  assert.equal(session.state().project!.audioAvailable, true);
});

for (const slow of ["getEvidence", "getPlayback", "getPeaks", "getEdits"] as const) {
  test(`results that land while the old chart is being read are not mixed with it (${slow} is slow)`, async (t) => {
    const { state, api } = server(AGAIN);
    Object.assign(api, { getEvidence: async () => ({ of: state.version }) });
    const read = api[slow] as (id: string) => Promise<unknown>;
    // The answer is made before the wait, as when the server had read the file already.
    Object.assign(api, { [slow]: async (id: string) => { const answer = await read(id); await sleep(15); return answer; } });
    const session = new SongSession("a", api, timing);
    t.after(session.start());
    await sleep(8);
    state.version = "two";
    state.tell(DONE);
    await sleep(80);
    assert.deepEqual(session.state().evidence, { of: "two" });
    assert.equal(session.state().playback!.version, "two");
  });
}

test("new results that could not be read are read when asked again", async (t) => {
  const { state, session } = await open(t);
  state.job = AGAIN;
  await session.follow();
  state.version = "two";
  state.down = true;
  state.tell(DONE);
  await sleep(5);
  assert.equal(session.state().trouble?.what, "No answer.");
  state.down = false;
  await session.retry();
  await sleep(5);
  assert.equal(session.state().trouble, null);
  assert.equal(session.state().playback!.version, "two");
});

test("a save that fails is tried again by itself", async (t) => {
  const { state, session } = await open(t);
  state.down = true;
  session.edit(named("A"));
  await sleep(15);
  assert.equal(session.state().saving, "failing");
  assert.equal(session.state().trouble?.what, "No answer.");
  state.down = false;
  await sleep(40);
  assert.equal(session.state().saving, "saved");
  assert.equal(session.state().trouble, null);
  assert.equal(state.edits.sections[0]!.label, "A");
});

test("leaving sends what is not saved, and nothing when nothing changed", async () => {
  const { state, api } = server(DONE);
  const session = new SongSession("a", api, { ...timing, saveAfter: 10_000, viewAfter: 10_000 });
  const leave = session.start();
  await sleep(5);
  session.leave();
  await sleep(5);
  assert.equal(state.puts.length, 0);
  session.edit(named("A"));
  session.setView({ transpose: 2 });
  leave();
  await sleep(5);
  assert.equal(state.edits.sections[0]!.label, "A");
  assert.equal(state.view.transpose, 2);
});

test("a song that cannot be opened says why, and opens when asked again", async (t) => {
  const { state, api } = server(DONE);
  state.down = true;
  const session = new SongSession("a", api, timing);
  t.after(session.start());
  await sleep(5);
  assert.equal(session.state().problem?.what, "No answer.");
  state.down = false;
  await session.retry();
  await sleep(5);
  assert.equal(session.state().problem, null);
  assert.ok(session.state().evidence);
});

test("a failed second pass leaves the chart open and can be run again", async (t) => {
  const failed: JobState = { ...SKETCHED, stage: "failed", error: { code: "worker", what: "Stopped.", next: "Try again." } };
  const { state, session } = await open(t, failed);
  assert.ok(session.state().evidence);
  await session.retry();
  assert.equal(session.state().job?.stage, "stems");
  state.tell(DONE);
  await sleep(5);
  assert.deepEqual(session.state().evidence, { of: "done" });
});
