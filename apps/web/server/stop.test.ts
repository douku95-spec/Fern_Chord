import assert from "node:assert/strict";
import { existsSync, readFileSync } from "node:fs";
import path from "node:path";
import { test } from "node:test";
import { setImmediate as nextTurn } from "node:timers/promises";
import type { Evidence } from "../../../contracts/evidence.ts";
import type { ChartEdits, Peaks, PlaybackManifest, ProjectMeta } from "../../../contracts/project.ts";
import { emptyEdits } from "./store.ts";
import { add, call, errorOf, follow, get, send, setUp, sleep, until, untilStage, upload, wav } from "./testing/kit.ts";

const DAY = 24 * 60 * 60 * 1000;
const at = (id: string, rest: string) => `/api/projects/${id}/${rest}`;
const read = async <T>(id: string, part: string) => (await (await call("GET", at(id, part))).json()) as T;
const stop = (id: string) => call("DELETE", at(id, "analyse"));
const EDITS: ChartEdits = { ...emptyEdits(), includeVocals: true };

async function stopped(id: string): Promise<ProjectMeta> {
  const response = await stop(id);
  const body = (await response.json()) as { project: ProjectMeta };
  assert.equal(response.status, 200, JSON.stringify(body));
  return body.project;
}

/** Everything that can be read of a song has to come from one pass of one analysis. */
async function resultOf(id: string): Promise<{ take: number; full: boolean }> {
  const { source, notes } = await read<Evidence>(id, "evidence");
  const full = notes !== null;
  const count = full ? 7 : 1;
  assert.equal((await read<PlaybackManifest>(id, "playback")).tracks.length, count);
  assert.equal(Object.keys((await read<Peaks>(id, "peaks")).tracks).length, count);
  const take = source.tuningCents;
  const sound = await (await call("GET", at(id, `playback/${full ? "bass" : "mix"}/1`))).text();
  assert.equal(sound, `fLaC ${full ? "bass" : "mix"} 1${take ? ` take ${take}` : ""}`);
  return { take, full };
}

test("a new analysis can be stopped, and the song is as it was", async (t) => {
  const bench = await setUp(t);
  const { id } = await add(wav(), "Mine.wav");
  await untilStage(id, "done");
  await send("PUT", at(id, "edits"), EDITS);
  await errorOf(await stop(id), 409, "conflict");

  bench.behave({ stepMs: 60, take: 2 });
  await call("POST", at(id, "analyse"));
  const live = follow(await call("GET", at(id, "events")));
  await untilStage(id, "stems");
  const [project, again] = await Promise.all([stopped(id), stopped(id)]);
  assert.deepEqual(project.job, { stage: "done", fraction: 1, sketchReady: true, fullReady: true, error: null });
  assert.deepEqual([again.job.stage, project.title, project.audioAvailable], ["done", "Mine", true]);
  await until("the news of it", () => live.states.at(-1)?.stage === "done");
  await live.leave();
  assert.deepEqual(await resultOf(id), { take: 0, full: true });
  assert.deepEqual(await read(id, "edits"), { ...EDITS, revision: 1 });
  assert.deepEqual(bench.files(`projects/${id}`), ["edits.json", "project.json", "result", "source.wav"]);

  // One that waits for its turn never begins, and the song before it carries on.
  const other = await add(wav(6, 2));
  await call("POST", at(id, "analyse"));
  assert.equal((await stopped(id)).job.stage, "done");
  await untilStage(other.id, "done");
  assert.deepEqual(bench.history("job"), [id, id, other.id]);
  await call("POST", at(id, "analyse"));
  await untilStage(id, "done");
  assert.deepEqual(await resultOf(id), { take: 2, full: true });
});

test("a stop while the audio is coming back leaves the song without audio", async (t) => {
  const bench = await setUp(t);
  const { id } = await add(wav());
  await untilStage(id, "done");
  await send("PUT", at(id, "edits"), EDITS);
  bench.clock.now = new Date(bench.clock.now.getTime() + 31 * DAY);
  await bench.service.sweep();
  bench.behave({ stepMs: 60, take: 2 });
  for (const stage of ["queued", "stems"] as const) {
    assert.equal((await upload(wav())).status, 200);
    if (stage !== "queued") await untilStage(id, stage);
    const project = await stopped(id);
    assert.deepEqual([project.job.stage, project.job.fullReady, project.audioAvailable, project.audioUntil], ["done", true, false, null]);
    assert.deepEqual(bench.files(`projects/${id}`), ["edits.json", "project.json", "result"]);
    assert.deepEqual(bench.files(`projects/${id}/result`), ["evidence.json", "peaks.json"]);
    assert.equal((await read<Evidence>(id, "evidence")).source.tuningCents, 0);
  }
  // Added again while the worker is still letting go, the file counts.
  bench.behave({ stepMs: 200, take: 2 });
  await upload(wav());
  await untilStage(id, "stems");
  const stopping = stop(id);
  const record = path.join(bench.dataDir, "projects", id, "project.json");
  await until("the stop on record", () => readFileSync(record, "utf8").includes('"stage": "done"'));
  assert.equal((await upload(wav())).status, 200);
  await stopping;
  assert.equal((await untilStage(id, "done")).audioAvailable, true);
  await until("the new results", async () => (await get(id)).audioAvailable);
  assert.deepEqual([await resultOf(id), await read(id, "edits")], [{ take: 2, full: true }, { ...EDITS, revision: 1 }]);
});

test("a first analysis can be stopped from the sketch on, and the sketch and its edits stay", async (t) => {
  const bench = await setUp(t);
  bench.behave({ stepMs: 200 });
  const songs = [await add(wav(6, 1)), await add(wav(6, 2))];
  const early = await errorOf(await stop(songs[0]!.id), 409, "conflict");
  assert.match(early.what, /nothing to keep/);
  for (const { id } of songs) {
    await until("the sketch", async () => (await get(id)).job.sketchReady);
    await send("PUT", at(id, "edits"), EDITS);
    const project = await stopped(id);
    assert.deepEqual([project.job.stage, project.job.sketchReady, project.job.fullReady, project.audioAvailable], ["failed", true, false, true]);
    assert.deepEqual(project.job.error, { code: "stopped", what: "You stopped the analysis.", next: "Analyse the song again to get every instrument." });
    assert.ok(project.audioUntil);
    assert.deepEqual(await resultOf(id), { take: 0, full: false });
    await errorOf(await stop(id), 409, "conflict");
    assert.equal(bench.files(`projects/${id}`).includes("work"), false);
  }
  await bench.restart();
  await sleep(200);
  for (const { id } of songs) assert.deepEqual([(await get(id)).job.error?.code, await resultOf(id)], ["stopped", { take: 0, full: false }]);
  assert.equal(bench.history("job").length, 2);

  bench.behave({ take: 2 });
  for (const [i, way] of ["analyse", "retry"].entries()) {
    const { id } = songs[i]!;
    assert.equal((await call("POST", at(id, way))).status, 202);
    await untilStage(id, "done");
    assert.deepEqual([await resultOf(id), await read(id, "edits")], [{ take: 2, full: true }, { ...EDITS, revision: 1 }]);
  }
});

test("a stop at the moment a pass lands leaves the old chart or the new one, whole", async (t) => {
  const bench = await setUp(t);
  const outcomes = new Set<string>();
  let seed = 10;
  const moments = ["the worker writes it", "the server puts it in place", "it has landed"] as const;
  const cases = [
    { pass: "sketch", isFirst: true, mode: "good" },
    { pass: "sketch", isFirst: true, mode: "crash-after-sketch" },
    { pass: "full", isFirst: true, mode: "good" },
    { pass: "full", isFirst: false, mode: "good" },
    { pass: "full", isFirst: false, mode: "crash-after-full" },
  ] as const;
  for (const { pass, isFirst, mode } of [...cases, ...cases]) {
    for (const moment of moments) {
      bench.behave(isFirst ? { stepMs: 10, mode, take: 2 } : { stepMs: 1, take: 1 });
      const { id } = await add(wav(6, seed++));
      if (!isFirst) {
        await untilStage(id, "done");
        bench.behave({ stepMs: 10, mode, take: 2 });
        await call("POST", at(id, "analyse"));
      }
      await send("PUT", at(id, "edits"), EDITS);
      const has = (...parts: string[]) => existsSync(path.join(bench.dataDir, "projects", id, ...parts));
      const writes = () => has("work", "playback", pass === "sketch" ? "mix" : "other");
      const isNow = {
        "the worker writes it": writes,
        "the server puts it in place": () => writes() && has("result.new"),
        "it has landed": async () => {
          const response = await call("GET", at(id, "evidence"));
          const { source, notes } = (await response.json()) as Evidence;
          return response.status === 200 && source.tuningCents === 2 && (pass === "sketch" || notes !== null);
        },
      }[moment];
      while (!(await isNow())) await nextTurn();

      const response = await stop(id);
      const { job } = response.status === 200 ? ((await response.json()) as { project: ProjectMeta }).project : await untilStage(id, "done", "failed");
      const { take, full } = await resultOf(id);
      const label = `${pass}, ${isFirst ? "first" : "again"}, ${mode}, ${moment}: ${response.status} ${job.stage} ${full ? "full" : "sketch"} ${take}`;
      outcomes.add(label);
      assert.deepEqual([job.sketchReady, job.fullReady], [true, full], label);
      if (response.status === 200) assert.deepEqual([job.stage, job.error?.code], full ? ["done", undefined] : ["failed", "stopped"], label);
      else assert.equal(response.status, 409);
      assert.ok(isFirst ? take === 2 : full, label);
      assert.deepEqual([(await get(id)).job, await read(id, "edits")], [job, { ...EDITS, revision: 1 }]);
      assert.deepEqual(bench.files(`projects/${id}`), ["edits.json", "project.json", "result", "source.wav"]);
    }
  }
  for (const outcome of [...outcomes].toSorted()) t.diagnostic(outcome);
  for (const kept of [/again.* full 1$/, /again.* full 2$/, /200 failed sketch/, /200 done full/]) assert.ok([...outcomes].some((o) => kept.test(o)), String(kept));
});

test("a stop counts also when the analysis fails while it is asked for", async (t) => {
  let onLog = (_: string) => {};
  const bench = await setUp(t, { log: (text) => onLog(text) });
  const { id } = await add(wav());
  await untilStage(id, "done");
  bench.behave({ mode: "crash-after-sketch", take: 2 });
  // The log speaks up just before the failure is stored, so the stop comes while that goes on.
  const answer = new Promise<ProjectMeta>((resolve) => {
    onLog = (text) => {
      if (text.includes("was not analysed")) resolve(bench.service.stopAnalysis(id));
    };
  });
  await call("POST", at(id, "analyse"));
  assert.deepEqual([(await answer).job.stage, (await get(id)).job.stage], ["done", "done"]);
  assert.deepEqual(await resultOf(id), { take: 0, full: true });
});

test("closing the app during a stop does not bring the analysis back", async (t) => {
  const bench = await setUp(t);
  bench.behave({ mode: "deaf", stepMs: 150 });
  const { id } = await add(wav());
  await until("the sketch", async () => (await get(id)).job.sketchReady);
  const stopping = stop(id);
  // Long enough for the worker to report another stage.
  await sleep(350);
  await bench.restart();
  await stopping;
  await sleep(200);
  assert.deepEqual([(await get(id)).job.stage, (await get(id)).job.error?.code, bench.history("job").length], ["failed", "stopped", 1]);
  assert.deepEqual(await resultOf(id), { take: 0, full: false });
  await errorOf(await stop("0".repeat(20)), 404, "not-found");
});
