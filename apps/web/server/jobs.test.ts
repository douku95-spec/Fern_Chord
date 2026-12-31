import assert from "node:assert/strict";
import { mkdirSync, readFileSync, statSync } from "node:fs";
import path from "node:path";
import { test } from "node:test";
import type { ChartEdits } from "../../../contracts/project.ts";
import { emptyEdits } from "./store.ts";
import { add, call, errorOf, follow, get, list, send, setUp, sleep, until, untilStage, upload, wav } from "./testing/kit.ts";
import { writePass } from "./testing/stand-in-worker.ts";

const DAY = 24 * 60 * 60 * 1000;
const isAlive = (pid: number) => {
  try {
    return process.kill(pid, 0);
  } catch {
    return false;
  }
};

test("songs run one at a time, in order, in one process", async (t) => {
  const bench = await setUp(t);
  assert.equal(bench.service.workerPid(), null);
  const ids: string[] = [];
  for (const seed of [1, 2, 3]) ids.push((await add(wav(6, seed))).id);
  await Promise.all(ids.map((id) => untilStage(id, "done")));
  assert.deepEqual(bench.history("job"), ids);
  assert.equal(bench.history("start").length, 1);
  assert.deepEqual((await list()).map((p) => p.id), ids.toReversed());
});

test("a crash fails its own song, and the ones behind it carry on in a new process", async (t) => {
  const bench = await setUp(t);
  bench.behave({ mode: "crash", stepMs: 60 });
  const bad = await add(wav(6, 1));
  await untilStage(bad.id, "decode");
  const good = await add(wav(6, 2));
  bench.behave({ mode: "good" });
  const failed = await untilStage(bad.id, "failed");
  assert.equal(failed.job.error?.code, "worker");
  assert.match(failed.job.error.what, /stopped before it was finished/);
  assert.ok(bench.logs.some((l) => l.includes("Something terrible")));
  await untilStage(good.id, "done");
  assert.equal(bench.history("start").length, 2);

  const live = follow(await call("GET", `/api/projects/${bad.id}/events`));
  const retried = await call("POST", `/api/projects/${bad.id}/retry`);
  assert.equal(retried.status, 202);
  await untilStage(bad.id, "done");
  assert.deepEqual([live.states[0]!.stage, live.states[1]!.stage, live.states.at(-1)!.stage], ["failed", "queued", "done"]);
  await live.leave();
  await errorOf(await call("POST", `/api/projects/${bad.id}/retry`), 409, "conflict");
});

test("what was finished before a crash is kept", async (t) => {
  const bench = await setUp(t);
  bench.behave({ mode: "crash-after-sketch" });
  const half = await add(wav(6, 1));
  const failed = await untilStage(half.id, "failed");
  assert.deepEqual([failed.job.sketchReady, failed.job.fullReady], [true, false]);
  assert.equal((await call("GET", `/api/projects/${half.id}/evidence`)).status, 200);
  bench.behave({ mode: "crash-after-full" });
  const whole = await add(wav(6, 2));
  assert.equal((await untilStage(whole.id, "done", "failed")).job.stage, "done");
});

test("garbage from the worker is ignored, and an empty result is a failure", async (t) => {
  const bench = await setUp(t);
  bench.behave({ mode: "garbage" });
  const { id } = await add(wav());
  const live = follow(await call("GET", `/api/projects/${id}/events`));
  await untilStage(id, "done");
  assert.ok(live.states.every((s) => s.fraction === null || (s.fraction >= 0 && s.fraction <= 1)));
  await live.leave();
  assert.ok(bench.logs.length >= 5);
  for (const mode of ["empty-handed", "internal"] as const) {
    bench.behave({ mode });
    const { job } = await untilStage((await add(wav(6, mode.length))).id, "failed", "done");
    assert.deepEqual([job.stage, job.error?.code], ["failed", "worker"]);
    assert.doesNotMatch(job.error!.what, /Traceback/);
  }
  assert.equal(bench.history("start").length, 1);
});

test("a bad file is refused while another song is running", async (t) => {
  const bench = await setUp(t);
  bench.behave({ stepMs: 100 });
  const long = await add(wav(6, 1));
  await untilStage(long.id, "decode");
  bench.behave({ mode: "corrupt" });
  const { job } = await untilStage((await add(wav(6, 2))).id, "failed");
  assert.deepEqual(job.error, { code: "corrupt", what: "The file is damaged.", next: "Export it again or try another copy." });
  assert.notEqual((await get(long.id)).job.stage, "done");
  await untilStage(long.id, "done");
});

test("a worker that cannot start or falls silent does not block anyone for long", async (t) => {
  const bench = await setUp(t, { workerLimits: { silenceMs: 700 } });
  bench.behave({ mode: "no-start" });
  const first = await untilStage((await add(wav(6, 1))).id, "failed");
  assert.match(first.job.error!.what, /could not start/);
  bench.behave({ mode: "silent" });
  const stuck = await add(wav(6, 2));
  await until("the stuck job", () => bench.history("job").includes(stuck.id));
  bench.behave({ mode: "good" });
  const next = await add(wav(6, 3));
  await untilStage(stuck.id, "failed");
  await untilStage(next.id, "done");
});

test("a song that would fill the disk is refused, before or after its upload", async (t) => {
  let free = 1_990_000_000;
  const bench = await setUp(t, { freeBytes: async () => free });
  const refused = await errorOf(await upload(wav(6, 1)), 507, "disk");
  assert.match(refused.next, /Free about 0\.1 GB, then add the file again/);
  assert.deepEqual(bench.files("incoming"), []);

  bench.behave({ stepMs: 60 });
  free = 2_010_000_000;
  // Each needs 6 MB: there is room for one, and not for the one behind it.
  const [first, second] = [await add(wav(6, 1)), await add(wav(6, 2))];
  const failed = await untilStage(second.id, "failed");
  assert.equal(failed.job.error?.code, "disk");
  assert.match(failed.job.error.next, /analyse the song again/);
  await untilStage(first.id, "done");
  assert.equal((await call("POST", `/api/projects/${second.id}/retry`)).status, 202);
  await untilStage(second.id, "done");
});

test("deleting a song cancels its job and removes its files", async (t) => {
  const bench = await setUp(t, { workerLimits: { cancelMs: 1500 } });
  bench.behave({ stepMs: 80 });
  const [running, waiting, last] = [await add(wav(6, 1)), await add(wav(6, 2)), await add(wav(6, 3))];
  await untilStage(running.id, "sketch");
  for (const { id } of [waiting, running]) {
    assert.equal((await call("DELETE", `/api/projects/${id}`)).status, 204);
    await errorOf(await call("GET", `/api/projects/${id}`), 404, "not-found");
    await until("the files to go", () => !bench.files("projects").includes(id));
  }
  await untilStage(last.id, "done");
  assert.deepEqual(bench.history("job"), [running.id, last.id]);
  assert.equal(bench.history("start").length, 1);

  // One that does not listen is ended, and the song behind it is not to blame.
  bench.behave({ mode: "deaf", stepMs: 700 });
  const deaf = await add(wav(6, 4));
  await untilStage(deaf.id, "sketch");
  bench.behave({ mode: "good" });
  const after = await add(wav(6, 5));
  assert.equal((await call("DELETE", `/api/projects/${deaf.id}`)).status, 204);
  await until("the files to go", () => !bench.files("projects").includes(deaf.id));
  await untilStage(after.id, "done");
  assert.equal(bench.history("start").length, 2);
});

test("an idle worker ends, and the next song starts one again", async (t) => {
  const bench = await setUp(t, { workerLimits: { idleMs: 500 } });
  await untilStage((await add(wav(6, 1))).id, "done");
  const pid = bench.service.workerPid()!;
  assert.ok(isAlive(pid));
  await until("the worker to end", () => !isAlive(pid));
  await untilStage((await add(wav(6, 2))).id, "done");
  assert.equal(bench.history("start").length, 2);
});

test("a restart queues an interrupted song again, but only once", async (t) => {
  const bench = await setUp(t);
  bench.behave({ stepMs: 250 });
  const { id } = await add(wav(6, 1));
  const waiting = await add(wav(6, 2));
  await untilStage(id, "stems");
  await bench.restart();
  const again = await get(id);
  assert.deepEqual([again.job.stage, again.job.sketchReady], ["queued", true]);
  assert.equal((await call("GET", `/api/projects/${id}/evidence`)).status, 200);
  await untilStage(id, "decode");
  bench.behave({});
  await bench.restart();
  const failed = await get(id);
  assert.deepEqual([failed.job.stage, failed.job.sketchReady], ["failed", true]);
  assert.match(failed.job.error!.what, /closed twice/);
  await untilStage(waiting.id, "done");
  await call("POST", `/api/projects/${id}/retry`);
  await untilStage(id, "done");
});

test("the same file is analysed once, and either song can go without harming the other", async (t) => {
  const bench = await setUp(t);
  const first = await add(wav(), "One.wav");
  await untilStage(first.id, "done");
  const second = await add(wav(), "Two.wav");
  assert.deepEqual([second.job.stage, second.title, bench.history("job").length], ["done", "Two", 1]);
  const chunkOf = (id: string) => path.join(bench.dataDir, "projects", id, "result", "playback", "mix", "0000.flac");
  assert.equal(statSync(chunkOf(first.id)).ino, statSync(chunkOf(second.id)).ino);

  assert.equal((await call("DELETE", `/api/projects/${first.id}`)).status, 204);
  assert.equal(readFileSync(chunkOf(second.id), "utf8"), "fLaC mix 0");
  const third = await add(wav(), "Three.wav");
  assert.equal(third.job.stage, "done");

  await send("PATCH", `/api/projects/${second.id}`, { saved: true });
  bench.clock.now = new Date(bench.clock.now.getTime() + 31 * DAY);
  await bench.service.sweep();
  assert.deepEqual([(await get(second.id)).audioAvailable, (await get(third.id)).audioAvailable], [true, false]);
  assert.equal((await call("GET", `/api/projects/${second.id}/playback/other/1`)).status, 200);
  assert.deepEqual(bench.files(`projects/${second.id}`), ["project.json", "result", "source.wav"]);
});

test("the demo appears on the first start only, and stays deleted", async (t) => {
  const bench = await setUp(t);
  assert.deepEqual(await list(), []);
  const demoDir = path.join(bench.dataDir, "..", "no-demo");
  mkdirSync(demoDir);
  await writePass(demoDir, "0".repeat(64), true);
  await bench.restart();
  const [demo] = await list();
  assert.deepEqual([demo?.id, demo?.kind, demo?.job.stage, demo?.durationSec], ["demo", "demo", "done", 6]);
  assert.equal((await call("GET", "/api/projects/demo/playback/piano/0")).status, 200);
  await bench.restart();
  assert.equal((await list()).length, 1);
  assert.equal((await call("DELETE", "/api/projects/demo")).status, 204);
  await bench.restart();
  assert.deepEqual(await list(), []);
  assert.equal(readFileSync(path.join(demoDir, "playback", "mix", "0000.flac"), "utf8"), "fLaC mix 0");
});

test("audio goes after 30 days unless the song is saved; the chart stays", async (t) => {
  const bench = await setUp(t, {}, async (dataDir) => {
    const demoDir = path.join(dataDir, "..", "no-demo");
    mkdirSync(demoDir);
    await writePass(demoDir, "0".repeat(64), true);
  });
  const [plain, saved, unsavedLate] = [await add(wav(6, 1)), await add(wav(6, 2)), await add(wav(6, 3))];
  for (const { id } of [plain, saved, unsavedLate]) await untilStage(id, "done");
  bench.behave({ mode: "corrupt" });
  const failed = await add(wav(6, 4));
  await untilStage(failed.id, "failed");
  await send("PATCH", `/api/projects/${saved.id}`, { saved: true });
  await send("PATCH", `/api/projects/${unsavedLate.id}`, { saved: true });
  const edits: ChartEdits = { ...emptyEdits(), includeVocals: true };
  await send("PUT", `/api/projects/${plain.id}/edits`, edits);
  const available = async () => Object.fromEntries((await list()).map((p) => [p.id, p.audioAvailable]));

  const start = bench.clock.now.getTime();
  bench.clock.now = new Date(start + 29 * DAY);
  await bench.service.sweep();
  assert.ok(Object.values(await available()).every(Boolean));
  await send("PATCH", `/api/projects/${unsavedLate.id}`, { saved: false });
  // A song that is no longer saved gets 30 new days, and the screen can say until when.
  const until = async (id: string) => (await get(id)).audioUntil;
  // The clock of the test bench runs on, so the dates are right to the minute.
  const isAbout = (date: string | null, day: number) => assert.ok(Math.abs(Date.parse(date!) - (start + day * DAY)) < 60_000, `${date}`);
  isAbout(await until(plain.id), 30);
  isAbout(await until(unsavedLate.id), 59);
  assert.deepEqual([await until(saved.id), await until("demo")], [null, null]);

  bench.clock.now = new Date(start + 30 * DAY + 60_000);
  await bench.service.sweep();
  assert.equal(await until(plain.id), null);
  assert.deepEqual(await available(), { [plain.id]: false, [saved.id]: true, [unsavedLate.id]: true, [failed.id]: false, demo: true });
  assert.deepEqual(bench.files(`projects/${plain.id}`), ["edits.json", "project.json", "result"]);
  assert.deepEqual(bench.files(`projects/${plain.id}/result`), ["evidence.json", "peaks.json"]);
  for (const part of ["evidence", "peaks", "edits"]) assert.equal((await call("GET", `/api/projects/${plain.id}/${part}`)).status, 200);
  for (const part of ["playback", "playback/mix/0"]) {
    assert.match((await errorOf(await call("GET", `/api/projects/${plain.id}/${part}`), 404, "not-found")).what, /30 days/);
  }
  await errorOf(await call("POST", `/api/projects/${failed.id}/retry`), 409, "conflict");

  bench.clock.now = new Date(start + 60 * DAY);
  await bench.service.sweep();
  assert.deepEqual([(await get(unsavedLate.id)).audioAvailable, (await get(saved.id)).audioAvailable], [false, true]);
  await sleep(0);
});
