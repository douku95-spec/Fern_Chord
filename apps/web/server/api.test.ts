import assert from "node:assert/strict";
import { mkdirSync, readdirSync, readFileSync, writeFileSync } from "node:fs";
import path from "node:path";
import { test } from "node:test";
import type { Evidence } from "../../../contracts/evidence.ts";
import type { ChartEdits, Peaks, PlaybackManifest } from "../../../contracts/project.ts";
import { emptyEdits } from "./store.ts";
import { add, call, errorOf, follow, get, list, mp3, send, setUp, sleep, until, untilStage, upload, wav, wavHeader } from "./testing/kit.ts";

test("a song goes from upload to a full chart, with live progress", async (t) => {
  const bench = await setUp(t);
  bench.behave({ stepMs: 30 });
  const project = await add(wav(), "Blue in Green (take 2).wav");
  assert.equal(project.title, "Blue in Green (take 2)");
  assert.deepEqual([project.job.stage, project.kind, project.saved, project.audioAvailable, project.durationSec], ["queued", "audio", false, true, 6]);
  assert.match(project.id, /^[0-9a-f]{20}$/);
  await errorOf(await call("GET", `/api/projects/${project.id}/evidence`), 404, "not-found");

  const response = await call("GET", `/api/projects/${project.id}/events`);
  assert.equal(response.headers.get("content-type"), "text/event-stream");
  assert.match(response.headers.get("cache-control")!, /no-transform/);
  const live = follow(response);
  await until("the sketch", () => live.states.some((s) => s.sketchReady));
  const sketch = (await (await call("GET", `/api/projects/${project.id}/evidence`)).json()) as Evidence;
  assert.equal(sketch.notes, null);
  assert.deepEqual(((await (await call("GET", `/api/projects/${project.id}/playback`)).json()) as PlaybackManifest).tracks, ["mix"]);

  await until("the end", () => live.states.at(-1)?.stage === "done");
  const order = live.states.map((s) => s.stage).filter((s, i, all) => s !== all[i - 1]);
  assert.deepEqual(order, ["queued", "decode", "sketch", "stems", "notes", "done"]);
  assert.deepEqual(live.states.at(-1), { stage: "done", fraction: 1, sketchReady: true, fullReady: true, error: null });
  await live.leave();

  const evidence = await call("GET", `/api/projects/${project.id}/evidence`);
  assert.ok(((await evidence.json()) as Evidence).notes);
  const again = await call("GET", `/api/projects/${project.id}/evidence`, { headers: { "if-none-match": evidence.headers.get("etag")! } });
  assert.equal(again.status, 304);
  const peaks = (await (await call("GET", `/api/projects/${project.id}/peaks`)).json()) as Peaks;
  assert.equal(Object.keys(peaks.tracks).length, 7);
  const chunk = await call("GET", `/api/projects/${project.id}/playback/bass/1`);
  assert.equal(await chunk.text(), "fLaC bass 1");
  assert.equal(chunk.headers.get("content-type"), "audio/flac");
  assert.deepEqual((await get(project.id)).job.stage, "done");
});

test("the browser keeps a chunk for good only while it belongs to the present results", async (t) => {
  const bench = await setUp(t);
  const { id } = await add(wav());
  await untilStage(id, "done");
  const version = async () => (await call("GET", `/api/projects/${id}/playback`)).headers.get("etag")!;
  const chunk = async (query: string, headers = {}) => {
    const response = await call("GET", `/api/projects/${id}/playback/bass/1${query}`, { headers });
    return { status: response.status, text: await response.text(), etag: response.headers.get("etag")!, forGood: /immutable/.test(response.headers.get("cache-control")!) };
  };
  const before = await version();
  const plain = await chunk("");
  assert.deepEqual([plain.status, plain.forGood, plain.text], [200, false, "fLaC bass 1"]);
  assert.equal((await chunk("", { "if-none-match": plain.etag })).status, 304);
  const kept = `?v=${encodeURIComponent(before)}`;
  assert.deepEqual(await chunk(kept), { ...plain, forGood: true });
  for (const wrong of ["?v=", "?v=1", "?w=1"]) assert.equal((await chunk(wrong)).forGood, false);

  bench.behave({ take: 2 });
  await call("POST", `/api/projects/${id}/analyse`);
  await untilStage(id, "done");
  const after = await version();
  assert.notEqual(after, before);
  const late = await chunk(kept, { "if-none-match": plain.etag });
  assert.deepEqual([late.status, late.forGood, late.text], [200, false, "fLaC bass 1 take 2"]);
  assert.equal((await chunk(`?v=${encodeURIComponent(after)}`)).forGood, true);
});

test("refused files get a clear message fast and leave nothing behind", async (t) => {
  const bench = await setUp(t);
  const cases: [Buffer, number, "unsupported" | "corrupt" | "too-long"][] = [
    [Buffer.alloc(0), 422, "corrupt"],
    [Buffer.from("not music at all"), 415, "unsupported"],
    [Buffer.from("fLaC...."), 415, "unsupported"],
    [Buffer.concat([wavHeader(9_000_000), Buffer.alloc(100_000)]), 422, "corrupt"],
    [wav(1201, 1, 1000), 422, "too-long"],
  ];
  for (const [body, status, code] of cases) {
    const start = performance.now();
    await errorOf(await upload(body, "song.mp3"), status, code);
    assert.ok(performance.now() - start < 2000);
  }
  assert.deepEqual(await list(), []);
  assert.deepEqual([bench.files("incoming"), bench.files("projects"), bench.history("start")], [[], [], []]);
});

test("the size limit holds with and without a stated length", async (t) => {
  const bench = await setUp(t);
  await errorOf(await upload(wav(), "a.wav", { "content-length": "350000001" }), 413, "too-large");
  const block = Buffer.alloc(1_000_000);
  let sent = 0;
  const endless = new ReadableStream<Uint8Array>({
    pull(controller) {
      controller.enqueue(sent++ === 0 ? wavHeader(0xffffff00) : block);
      if (sent > 400) controller.close();
    },
  });
  await errorOf(await upload(endless), 413, "too-large");
  assert.deepEqual(bench.files("incoming"), []);
  // The rest is read, so that a browser gets to see the answer.
  await until("the rest of the upload", () => sent > 400);
});

test("a broken upload leaves nothing behind", async (t) => {
  const bench = await setUp(t);
  let sent = 0;
  const broken = new ReadableStream<Uint8Array>({
    pull(controller) {
      if (sent++ < 5) controller.enqueue(sent === 1 ? wavHeader(5_000_000) : Buffer.alloc(100_000));
      else controller.error(new Error("the connection was lost"));
    },
  });
  t.mock.method(console, "error", () => {});
  assert.equal((await upload(broken)).status, 500);
  assert.deepEqual([bench.files("incoming"), await list()], [[], []]);
});

test("names of files and paths cannot reach outside the project", async (t) => {
  const bench = await setUp(t);
  const evil = await add(mp3(5), "..\\..\\C:\\Windows/../evil\u202e\u0000 name.mp3");
  assert.equal(evil.title, "evil name");
  assert.equal((await add(wav(5, 2), "")).title, "Untitled song");
  assert.equal(((await (await call("POST", "/api/projects", { body: wav(5, 3), headers: { "x-file-name": "%E0%A4%A" } })).json()) as { project: { title: string } }).project.title, "Untitled song");
  await untilStage(evil.id, "done");
  assert.deepEqual(readdirSync(path.join(bench.dataDir, "projects", evil.id)).toSorted(), ["project.json", "result", "source.mp3"]);

  writeFileSync(path.join(bench.dataDir, "project.json"), "{}");
  for (const id of ["..", ".", "%2e%2e%2f", "..%5c..", "con", "demo%2f..", evil.id.toUpperCase().replace(/\d/g, "A"), `${evil.id}.`, `${evil.id}%00`, "__proto__"]) {
    for (const rest of ["", "/evidence", "/edits", "/events"]) await errorOf(await call("GET", `/api/projects/${id}${rest}`), 404, "not-found");
    await errorOf(await call("DELETE", `/api/projects/${id}`), 404, "not-found");
    await errorOf(await send("PUT", `/api/projects/${id}/edits`, emptyEdits()), 404, "not-found");
  }
  for (const part of ["..%2f..%2fmix/0", "mix/..%2f0000", "mix/-1", "mix/2", "mix/1e0", "mix/0x1", "mix/%20", "strings/0", "constructor/0", "MIX/0"]) {
    await errorOf(await call("GET", `/api/projects/${evil.id}/playback/${part}`), 404, "not-found");
  }
  assert.equal((await call("GET", `/api/projects/${evil.id}/playback/mix/0001`)).status, 200);
});

test("title, saved and view can be changed, and bad values are refused", async (t) => {
  await setUp(t);
  const { id } = await add(wav());
  await untilStage(id, "done");
  const changed = await send("PATCH", `/api/projects/${id}`, { title: "  So \n What ", saved: true, view: { detail: "deep", transpose: -12, capo: 11 } });
  assert.equal(changed.status, 200);
  const { title, saved, view } = await get(id);
  assert.deepEqual({ title, saved, view }, { title: "So What", saved: true, view: { detail: "deep", transpose: -12, capo: 11 } });
  const bad = [{}, [], null, { id: "x" }, { title: " " }, { title: 4 }, { saved: "yes" }, { view: { transpose: 13 } }, { view: { capo: 1.5 } }, { view: { detail: "all" } }];
  for (const patch of bad) await errorOf(await send("PATCH", `/api/projects/${id}`, patch), 400, "bad-request");
  await errorOf(await call("PATCH", `/api/projects/${id}`, { body: "{not json" }), 400, "bad-request");
  await Promise.all(Array.from({ length: 40 }, (_, i) => send("PATCH", `/api/projects/${id}`, i % 2 ? { title: `Take ${i}` } : { view: { capo: i % 12 } })));
  const last = await get(id);
  assert.deepEqual([last.title, last.view.capo, last.saved], ["Take 39", 38 % 12, true]);
});

test("edits carry a revision and a stale save is refused", async (t) => {
  const bench = await setUp(t);
  const { id } = await add(wav());
  await untilStage(id, "done");
  const read = async () => (await (await call("GET", `/api/projects/${id}/edits`)).json()) as ChartEdits;
  assert.deepEqual(await read(), emptyEdits());

  const chord = { root: 2, quality: "m7", bass: 7 };
  const override = { id: "a", lane: "combined", start: 0, end: 2, chord, origin: "typed" } as const;
  const edits: ChartEdits = {
    ...emptyEdits(),
    includeVocals: true,
    overrides: [override, { ...override, id: "b", start: 2, end: 4, chord: null }, { ...override, id: "c", lane: "bass" }],
    meters: [{ start: 0, beatsPerBar: 7, beatUnit: 8 }],
    beats: [0, 0.5, 1],
    keys: [{ start: 0, end: 6, tonic: 6, mode: "major", spelling: "sharp" }],
    sections: [{ id: "s", start: 0, end: 6, label: "Verse" }],
    lanes: { piano: false, other: true },
  };
  assert.deepEqual(await (await send("PUT", `/api/projects/${id}/edits`, edits)).json(), { revision: 1 });
  await errorOf(await send("PUT", `/api/projects/${id}/edits`, edits), 409, "conflict");
  await bench.restart();
  assert.deepEqual(await read(), { ...edits, revision: 1 });

  const race = await Promise.all(Array.from({ length: 20 }, () => send("PUT", `/api/projects/${id}/edits`, { ...edits, revision: 1 })));
  assert.deepEqual(race.map((r) => r.status).toSorted(), [200, ...Array(19).fill(409)]);
  assert.equal((await read()).revision, 2);

  const bad: Partial<Record<keyof ChartEdits, unknown>>[] = [
    { schemaVersion: 2 },
    { revision: -1 },
    { includeVocals: null },
    { overrides: [override, { ...override, id: "b", start: 1.5, end: 3 }] },
    { overrides: [{ ...override, chord: { ...chord, quality: "nonsense" } }] },
    { overrides: [{ ...override, chord: { ...chord, root: 12 } }] },
    { overrides: [{ ...override, lane: "drums" }] },
    { overrides: [{ ...override, end: 0 }] },
    { meters: [{ start: 0, beatsPerBar: 0, beatUnit: 4 }] },
    { beats: [1, 1] },
    { keys: [{ start: 0, end: 1, tonic: 0, mode: "dorian" }] },
    { keys: [{ start: 0, end: 1, tonic: 6, mode: "major", spelling: "double" }] },
    { sections: "none" },
    { lanes: { drums: true } },
    { lanes: { bass: "yes" } },
    { lanes: null },
  ];
  for (const change of bad) await errorOf(await send("PUT", `/api/projects/${id}/edits`, { ...edits, revision: 2, ...change }), 400, "bad-request");
  await errorOf(await call("PUT", `/api/projects/${id}/edits`, { body: " ".repeat(5_000_001) }), 413, "too-large");
  assert.equal((await read()).revision, 2);
});

test("damaged projects are skipped, logged and left alone", async (t) => {
  const bench = await setUp(t);
  const { id } = await add(wav());
  await untilStage(id, "done");
  const folder = (n: number) => path.join(bench.dataDir, "projects", String(n).padStart(20, "0"));
  const whole = readFileSync(path.join(bench.dataDir, "projects", id, "project.json"), "utf8");
  const damaged = [whole.slice(0, 200), "", "null", "{}", whole /* the id of another project */, "\0".repeat(500), whole.replace('"deep"', "4").replace('"simple"', "4")];
  damaged.forEach((text, n) => {
    mkdirSync(folder(n));
    writeFileSync(path.join(folder(n), "project.json"), text);
  });
  mkdirSync(folder(98));
  mkdirSync(path.join(bench.dataDir, "projects", "notes of my own"));
  assert.deepEqual((await list()).map((p) => p.id), [id]);
  await list();
  assert.equal(bench.logs.filter((l) => l.startsWith("Skipped the damaged project")).length, damaged.length + 1);
  await bench.restart();
  assert.deepEqual((await list()).map((p) => p.id), [id]);
  assert.equal(bench.files("projects").length, damaged.length + 3);

  writeFileSync(path.join(bench.dataDir, "projects", id, "edits.json"), '{"schemaVersion":1,"rev');
  assert.equal(((await (await call("GET", `/api/projects/${id}/edits`)).json()) as ChartEdits).revision, 0);
  assert.ok(bench.files(`projects/${id}`).some((name) => name.startsWith("edits.damaged-")));
});

test("only this computer and only our own pages get an answer", async (t) => {
  await setUp(t);
  const { id } = await add(wav());
  await untilStage(id, "done");
  const refused: Record<string, string>[] = [
    { host: "evil.example" },
    { host: "evil.example:3000" },
    { host: "127.0.0.1.evil.example:3000" },
    { host: "192.168.1.7:3000" },
    { host: "" },
    { origin: "https://evil.example" },
    { origin: "null" },
    { origin: "http://localhost:3000" },
    { origin: "http://127.0.0.1:4000" },
    { "sec-fetch-site": "cross-site" },
    { "sec-fetch-site": "same-site" },
  ];
  for (const headers of refused) {
    for (const [method, url] of [["GET", "/api/projects"], ["GET", `/api/projects/${id}/playback/mix/0`], ["DELETE", `/api/projects/${id}`]] as const) {
      await errorOf(await call(method, url, { headers }), 403, "bad-request");
    }
    await errorOf(await upload(wav(), "x.wav", headers), 403, "bad-request");
  }
  assert.equal((await list()).length, 1);
  const good: Record<string, string>[] = [
    { host: "localhost:3000", origin: "http://localhost:3000", "sec-fetch-site": "same-origin" },
    { host: "[::1]:3000", origin: "http://[::1]:3000" },
    { host: "127.0.0.1", "sec-fetch-site": "none" },
  ];
  for (const headers of good) assert.equal((await call("GET", "/api/projects", { headers })).status, 200);
});

test("several listeners get the progress, a heartbeat, and a clean end", async (t) => {
  const bench = await setUp(t, { heartbeatMs: 20 });
  bench.behave({ stepMs: 60 });
  const { id } = await add(wav());
  await errorOf(await call("GET", "/api/projects/0123456789abcdef0123/events"), 404, "not-found");
  const tab = new AbortController();
  const first = follow(await call("GET", `/api/projects/${id}/events`, { signal: tab.signal }));
  const second = follow(await call("GET", `/api/projects/${id}/events`));
  // Nobody reads this one; it must not pile up or hold back the others.
  const asleep = await call("GET", `/api/projects/${id}/events`);
  assert.equal(bench.service.listenerCount(id), 3);
  await until("a heartbeat", () => first.comments.length > 0 && second.comments.length > 0);
  tab.abort();
  await first.ended;
  assert.equal(bench.service.listenerCount(id), 2);
  await until("the end", () => second.states.at(-1)?.stage === "done");
  assert.ok(!first.states.some((s) => s.stage === "done"));

  const late = follow(await call("GET", `/api/projects/${id}/events`));
  await until("the first state", () => late.states.length === 1);
  assert.equal(late.states[0]!.stage, "done");
  assert.equal((await call("DELETE", `/api/projects/${id}`)).status, 204);
  await Promise.all([second.ended, late.ended]);
  await asleep.body!.cancel();
  await sleep(50);
  assert.equal(bench.service.listenerCount(id), 0);
});
