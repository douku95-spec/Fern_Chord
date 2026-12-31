import assert from "node:assert/strict";
import { mkdirSync, readFileSync, renameSync, writeFileSync } from "node:fs";
import path from "node:path";
import { test } from "node:test";
import type { Evidence } from "../../../contracts/evidence.ts";
import type { ChartEdits, ProjectMeta } from "../../../contracts/project.ts";
import { FileStore } from "./file-store.ts";
import { emptyEdits } from "./store.ts";
import { add, call, errorOf, get, list, send, setUp, until, untilStage, upload, wav, type Bench } from "./testing/kit.ts";
import { writePass } from "./testing/stand-in-worker.ts";

const DAY = 24 * 60 * 60 * 1000;

const at = (id: string, rest: string) => `/api/projects/${id}/${rest}`;
const evidence = async (id: string) => (await (await call("GET", at(id, "evidence"))).json()) as Evidence;
/** Which analysis the chart comes from, and whether it is a whole one. */
const chartOf = async (id: string) => {
  const { notes, source } = await evidence(id);
  return [source.tuningCents, notes !== null];
};
const soundOf = async (id: string) => (await call("GET", at(id, "playback/bass/1"))).text();
const isBusy = ({ job }: ProjectMeta) => job.stage !== "done" && job.stage !== "failed";

async function addAgain(body: Buffer, name = "Other name.wav"): Promise<ProjectMeta> {
  const response = await upload(body, name);
  const { project } = (await response.json()) as { project: ProjectMeta };
  assert.equal(response.status, 200);
  return project;
}

async function monthLater(bench: Bench): Promise<void> {
  bench.clock.now = new Date(bench.clock.now.getTime() + 31 * DAY);
  await bench.service.sweep();
}

test("a file that is added again brings the audio back to its song", async (t) => {
  const bench = await setUp(t);
  const { id } = await add(wav(), "Mine.wav");
  await untilStage(id, "done");
  const edits: ChartEdits = { ...emptyEdits(), includeVocals: true, lanes: { piano: true } };
  await send("PUT", at(id, "edits"), edits);
  await send("PATCH", `/api/projects/${id}`, { title: "My name for it", view: { capo: 3 } });
  await monthLater(bench);
  const before = await get(id);
  assert.deepEqual([before.audioAvailable, before.audioUntil], [false, null]);

  bench.behave({ stepMs: 40, take: 2 });
  const back = await addAgain(wav());
  assert.deepEqual([back.id, back.title, back.view, back.createdAt], [id, "My name for it", before.view, before.createdAt]);
  assert.ok(Math.abs(Date.parse(back.audioUntil!) - bench.clock.now.getTime() - 30 * DAY) < 60_000);
  // The old chart opens meanwhile, without sound.
  assert.deepEqual([isBusy(back), back.job.fullReady, back.audioAvailable], [true, true, false]);
  await untilStage(id, "stems");
  assert.deepEqual(await chartOf(id), [0, true]);
  assert.match((await errorOf(await call("GET", at(id, "playback")), 404, "not-found")).what, /cannot be played yet/);
  // Once more while it is being read, which changes nothing.
  assert.equal((await addAgain(wav())).id, id);

  assert.equal((await untilStage(id, "done")).audioAvailable, true);
  assert.deepEqual([await chartOf(id), await soundOf(id)], [[2, true], "fLaC bass 1 take 2"]);
  assert.deepEqual(await (await call("GET", at(id, "edits"))).json(), { ...edits, revision: 1 });
  assert.equal((await list()).length, 1);
  assert.deepEqual(bench.history("job"), [id, id]);
  assert.deepEqual([bench.files(`projects/${id}`), bench.files("incoming")], [["edits.json", "project.json", "result", "source.wav"], []]);
});

test("two copies of a file at the same moment go to one song", async (t) => {
  const bench = await setUp(t);
  const { id } = await add(wav());
  await untilStage(id, "done");
  await monthLater(bench);
  const both = await Promise.all([addAgain(wav()), addAgain(wav())]);
  assert.deepEqual(both.map((p) => p.id), [id, id]);
  await untilStage(id, "done");
  assert.deepEqual([(await list()).length, bench.history("job").length], [1, 2]);
});

test("a failed analysis leaves the old chart, and the audio goes again after 30 days", async (t) => {
  const bench = await setUp(t);
  const { id } = await add(wav());
  await untilStage(id, "done");
  await monthLater(bench);
  bench.behave({ mode: "crash-after-sketch", take: 2 });
  await addAgain(wav());
  const failed = await untilStage(id, "failed");
  assert.deepEqual([failed.job.fullReady, failed.audioAvailable, await chartOf(id)], [true, false, [0, true]]);
  await bench.restart();
  assert.equal((await get(id)).job.stage, "failed");

  bench.behave({ mode: "corrupt" });
  assert.equal((await call("POST", at(id, "retry"))).status, 202);
  assert.equal((await untilStage(id, "failed")).job.error?.code, "corrupt");
  assert.deepEqual([await chartOf(id), bench.files(`projects/${id}`)], [[0, true], ["project.json", "result", "source.wav"]]);

  await monthLater(bench);
  assert.deepEqual([(await get(id)).audioUntil, bench.files(`projects/${id}`)], [null, ["project.json", "result"]]);
  await errorOf(await call("POST", at(id, "retry")), 409, "conflict");
  bench.behave({ take: 3 });
  await addAgain(wav());
  assert.equal((await untilStage(id, "done")).audioAvailable, true);
  assert.deepEqual(await chartOf(id), [3, true]);
});

test("songs that never got a whole chart get their audio back too", async (t) => {
  const bench = await setUp(t);
  bench.behave({ mode: "crash" });
  const none = await add(wav(6, 1));
  await untilStage(none.id, "failed");
  bench.behave({ mode: "crash-after-sketch" });
  const sketch = await add(wav(6, 2));
  await untilStage(sketch.id, "failed");
  await monthLater(bench);

  bench.behave({ stepMs: 30, take: 2 });
  assert.equal((await addAgain(wav(6, 1))).id, none.id);
  const back = await addAgain(wav(6, 2));
  assert.deepEqual([back.id, back.job.sketchReady, back.job.fullReady, back.audioAvailable], [sketch.id, true, false, false]);
  assert.deepEqual(await chartOf(sketch.id), [0, false]);
  for (const { id } of [none, sketch]) {
    assert.equal((await untilStage(id, "done")).audioAvailable, true);
    assert.deepEqual(await chartOf(id), [2, true]);
  }
});

test("the audio goes to the song changed last, with the results of another that still has them", async (t) => {
  const bench = await setUp(t);
  const [first, second] = [await add(wav()), (await untilStage((await list())[0]!.id, "done")) && (await add(wav()))];
  await monthLater(bench);
  await send("PATCH", `/api/projects/${first.id}`, { title: "Changed last" });
  assert.equal((await addAgain(wav())).id, first.id);
  await untilStage(first.id, "done");
  assert.equal((await get(second.id)).audioAvailable, false);

  const jobs = bench.history("job").length;
  const shared = await addAgain(wav());
  assert.deepEqual([shared.id, shared.job.stage, shared.audioAvailable], [second.id, "done", true]);
  assert.deepEqual([await soundOf(second.id), bench.history("job").length], ["fLaC bass 1", jobs]);
  // Now that every song has its audio, the same file is a new song.
  assert.ok(![first.id, second.id].includes((await add(wav())).id));
});

test("a finished song can be analysed again and keeps its edits", async (t) => {
  const bench = await setUp(t);
  const { id } = await add(wav());
  await untilStage(id, "done");
  const twin = await add(wav());
  const edits: ChartEdits = { ...emptyEdits(), includeVocals: true };
  await send("PUT", at(id, "edits"), edits);
  await errorOf(await call("POST", at(id, "retry")), 409, "conflict");

  bench.behave({ stepMs: 40, take: 2 });
  const response = await call("POST", at(id, "analyse"));
  const { project } = (await response.json()) as { project: ProjectMeta };
  assert.deepEqual([response.status, project.job.stage, project.job.fullReady, project.audioAvailable], [202, "queued", true, true]);
  assert.match((await errorOf(await call("POST", at(id, "analyse")), 409, "conflict")).what, /already/);
  await untilStage(id, "notes");
  assert.deepEqual([await chartOf(id), await soundOf(id)], [[0, true], "fLaC bass 1"]);

  // Someone who listens while the new results take their place gets every part.
  let listening = true;
  const listener = (async () => {
    while (listening) assert.match(await soundOf(id), /^fLaC bass 1/);
  })();
  await untilStage(id, "done");
  listening = false;
  await listener;
  assert.deepEqual([await chartOf(id), await soundOf(id)], [[2, true], "fLaC bass 1 take 2"]);
  assert.deepEqual(await (await call("GET", at(id, "edits"))).json(), { ...edits, revision: 1 });
  assert.deepEqual(bench.files(`projects/${id}`), ["edits.json", "project.json", "result", "source.wav"]);
  assert.deepEqual([await chartOf(twin.id), await soundOf(twin.id)], [[0, true], "fLaC bass 1"]);
});

test("an analysis that fails, is stopped or leaves files out does not touch the chart", async (t) => {
  const bench = await setUp(t);
  const { id } = await add(wav());
  await untilStage(id, "done");
  for (const mode of ["crash", "crash-after-sketch", "empty-handed", "internal"] as const) {
    bench.behave({ mode, take: 2 });
    assert.equal((await call("POST", at(id, "analyse"))).status, 202);
    const { job, audioAvailable } = await untilStage(id, "failed");
    assert.deepEqual([job.fullReady, audioAvailable], [true, true]);
    assert.deepEqual([await chartOf(id), await soundOf(id)], [[0, true], "fLaC bass 1"], mode);
    assert.ok(!bench.files(`projects/${id}`).includes("work"));
  }
  // Closed during the work: it goes on after the first time, and waits for the person after the second.
  bench.behave({ stepMs: 60, take: 3 });
  await call("POST", at(id, "analyse"));
  for (const stage of ["queued", "failed"]) {
    await untilStage(id, "stems");
    await bench.restart();
    assert.deepEqual([(await get(id)).job.stage, await chartOf(id), await soundOf(id)], [stage, [0, true], "fLaC bass 1"]);
  }
  bench.behave({ mode: "crash-after-full", take: 4 });
  await call("POST", at(id, "retry"));
  await untilStage(id, "done");
  assert.deepEqual([await chartOf(id), await soundOf(id)], [[4, true], "fLaC bass 1 take 4"]);
  bench.behave({ stepMs: 60 });
  await call("POST", at(id, "analyse"));
  await untilStage(id, "stems");
  assert.equal((await call("DELETE", `/api/projects/${id}`)).status, 204);
  await until("the files to go", () => bench.files("projects").length === 0);
});

test("closed after the last pass but before the end, a song is done all the same", async (t) => {
  const bench = await setUp(t);
  bench.behave({ stepMs: 120, take: 1 });
  const { id } = await add(wav());
  for (const take of [1, 2]) {
    await until("the last pass", async () => (await get(id)).job.fullReady && (await evidence(id)).source.tuningCents === take);
    assert.equal((await get(id)).job.stage, "notes");
    await bench.restart();
    assert.deepEqual([(await get(id)).job.stage, await chartOf(id), bench.history("job").length], ["done", [take, true], take]);
    if (take === 2) break;
    bench.behave({ stepMs: 120, take: 2 });
    await call("POST", at(id, "analyse"));
  }
});

test("an analysis that cannot even begin fails, and the song can be tried again", async (t) => {
  let free = async () => 1e12;
  const bench = await setUp(t, { freeBytes: () => free() });
  const { id } = await add(wav());
  await untilStage(id, "done");
  free = async () => 1e9;
  await call("POST", at(id, "analyse"));
  assert.equal((await untilStage(id, "failed")).job.error?.code, "disk");
  free = async () => Promise.reject(new Error("The disk does not answer"));
  await call("POST", at(id, "analyse"));
  assert.equal((await untilStage(id, "failed")).job.error?.code, "worker");
  assert.deepEqual([await chartOf(id), await soundOf(id)], [[0, true], "fLaC bass 1"]);
  free = async () => 1e12;
  bench.behave({ take: 2 });
  await call("POST", at(id, "retry"));
  await untilStage(id, "done");
  assert.deepEqual(await chartOf(id), [2, true]);
});

test("a power cut while new results take their place costs nothing", async (t) => {
  const bench = await setUp(t);
  const { id } = await add(wav());
  await untilStage(id, "done");
  const folder = path.join(bench.dataDir, "projects", id);
  await bench.service.stop();
  renameSync(path.join(folder, "result"), path.join(folder, "result.old"));
  mkdirSync(path.join(folder, "work"));
  mkdirSync(path.join(folder, "result.new"));
  await bench.restart();
  assert.deepEqual([await chartOf(id), await soundOf(id)], [[0, true], "fLaC bass 1"]);
  assert.deepEqual(bench.files(`projects/${id}`), ["project.json", "result", "source.wav"]);

  // The same while a file was being given back: the song does not know about it yet.
  await monthLater(bench);
  writeFileSync(path.join(folder, "source.wav"), wav());
  await bench.restart();
  assert.deepEqual(bench.files(`projects/${id}`), ["project.json", "result"]);
});

test("a part of the sound that is asked for while results change places is found", async (t) => {
  const bench = await setUp(t);
  const { id } = await add(wav());
  await untilStage(id, "done");
  const store = new FileStore(bench.dataDir, () => {});
  const folder = path.join(bench.dataDir, "projects", id);
  for (let round = 1; round <= 20; round++) {
    await writePass(path.join(folder, "work"), "0".repeat(64), true, round);
    let busy = true;
    const change = store.publish(id, "full").finally(() => (busy = false));
    const listen = async () => {
      while (busy) assert.ok((await store.readChunk(id, "bass", 1)) && (await store.readResult(id, "evidence")));
    };
    await Promise.all([change, listen(), listen(), listen()]);
    assert.deepEqual([await chartOf(id), await soundOf(id)], [[round, true], `fLaC bass 1 take ${round}`]);
  }

  // The worker is already writing the full pass when the server gets to the sketch.
  await writePass(path.join(folder, "work"), "0".repeat(64), true, 99);
  assert.equal(await store.publish(id, "sketch"), null);
  await writePass(path.join(folder, "work"), "0".repeat(64), false, 50);
  writeFileSync(path.join(folder, "work", "playback", "mix", "0000.part"), "half");
  assert.deepEqual([await chartOf(id), await soundOf(id)], [[20, true], "fLaC bass 1 take 20"]);
  assert.deepEqual(await store.publish(id, "sketch"), { durationSec: 6 });
  assert.deepEqual(bench.files(`projects/${id}/result/playback/mix`), ["0000.flac", "0001.flac"]);
  assert.deepEqual(bench.files(`projects/${id}/result/playback`), ["mix"]);
});

test("without audio there is nothing to analyse again, and it says so", async (t) => {
  const bench = await setUp(t, {}, async (dataDir) => {
    const demoDir = path.join(dataDir, "..", "no-demo");
    mkdirSync(demoDir);
    await writePass(demoDir, "0".repeat(64), true);
  });
  const { id } = await add(wav());
  await untilStage(id, "done");
  await monthLater(bench);
  const gone = await errorOf(await call("POST", at(id, "analyse")), 409, "conflict");
  assert.deepEqual([gone.what, gone.next], ["The audio of this song was removed after 30 days.", "Add the file again to analyse it."]);
  assert.match((await errorOf(await call("POST", at("demo", "analyse")), 409, "conflict")).what, /demo/);
  await errorOf(await call("POST", at("0".repeat(20), "analyse")), 404, "not-found");
});

test("a recording that is cut short is analysed, with a warning", async (t) => {
  const bench = await setUp(t);
  const whole = wav(88, 1, 1000);
  const { id, warning } = await add(whole.subarray(0, 44 + 62 * 2000));
  assert.deepEqual(warning, {
    what: "This recording seems to be cut short: 1:02 of 1:28 is there.",
    next: "If that is not right, copy the file again and add it once more.",
  });
  await untilStage(id, "done");
  assert.deepEqual((await get(id)).warning, warning);
  assert.equal((await add(whole)).warning, null);

  // Songs from before this was looked at have no such field.
  const file = path.join(bench.dataDir, "projects", id, "project.json");
  const record = JSON.parse(readFileSync(file, "utf8"));
  delete record.meta.warning;
  writeFileSync(file, JSON.stringify(record));
  await bench.restart();
  assert.equal((await get(id)).warning, undefined);
});
