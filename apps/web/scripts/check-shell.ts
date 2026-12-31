/**
 * Uses Home, the library, Settings, the palette, the glossary and the hints like
 * a person does, in Edge, with a stand-in for the analysis program. It starts
 * and stops its own server on its own data, first empty, then with old songs.
 *
 *   node scripts/check-shell.ts            with "next dev"
 *   node scripts/check-shell.ts --built    with the build in FERN_DIST_DIR (default .next-shell)
 */
import { type ChildProcess, spawn } from "node:child_process";
import { mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { setTimeout as wait } from "node:timers/promises";
import { chromium, type Page } from "playwright-core";
import type { ChartEdits, ProjectMeta } from "../../../contracts/project.ts";

const web = path.join(import.meta.dirname, "..");
const PORT = Number(process.env.PORT ?? 3923);
const BASE = `http://127.0.0.1:${PORT}`;
const temp = mkdtempSync(path.join(tmpdir(), "fern-shell-"));
const data = path.join(temp, "data");
const workerFile = path.join(temp, "worker.json");

// --- The server ---------------------------------------------------------------

let server: ChildProcess | null = null;
/** `take` tells one analysis of a song from another. */
const behave = (mode: string, stepMs: number, take = 0) => writeFileSync(workerFile, JSON.stringify({ mode, stepMs, take }));

async function startServer(): Promise<void> {
  const mode = process.argv.includes("--built") ? "start" : "dev";
  server = spawn(process.execPath, [path.join(web, "../../node_modules/next/dist/bin/next"), mode, "-H", "127.0.0.1", "-p", String(PORT)], {
    cwd: web,
    stdio: "ignore",
    env: {
      ...process.env,
      FERN_DIST_DIR: process.env.FERN_DIST_DIR ?? ".next-shell",
      FERN_DATA_DIR: data,
      FERN_WORKER: JSON.stringify(["node", path.join(web, "server/testing/stand-in-worker.ts"), workerFile]),
      NEXT_TELEMETRY_DISABLED: "1",
    },
  });
  for (let i = 0; i < 120; i++) {
    if (await fetch(`${BASE}/api/projects`).then((r) => r.ok, () => false)) return;
    await wait(250);
  }
  throw new Error("The server did not start.");
}

async function stopServer(): Promise<void> {
  if (!server?.pid) return;
  const gone = new Promise((resolve) => server!.once("exit", resolve));
  // "next dev" runs the pages in a child process, which has to go as well.
  if (process.platform === "win32") spawn("taskkill", ["/pid", String(server.pid), "/t", "/f"], { stdio: "ignore" });
  else server.kill();
  await gone;
  server = null;
  await wait(300);
}

const projects = async (): Promise<ProjectMeta[]> => ((await (await fetch(`${BASE}/api/projects`)).json()) as { projects: ProjectMeta[] }).projects;
const project = async (title: string) => (await projects()).find((p) => p.title === title);

// --- Small tools --------------------------------------------------------------

let failed = 0;
function check(name: string, ok: unknown, detail: unknown = ""): void {
  if (!ok) failed += 1;
  console.log(`${ok ? "ok  " : "FAIL"} ${name}${ok || detail === "" ? "" : `  -> ${JSON.stringify(detail)}`}`);
}
const section = (name: string) => console.log(`\n${name}`);

/** A tone as a WAV file. `there` is the part of it that is left of what the header promises. */
function wav(seconds: number, pitch: number, there = 1): Buffer {
  const rate = 8000;
  const n = Math.floor(seconds * rate);
  const b = Buffer.alloc(44 + n * 2);
  b.write("RIFF", 0);
  b.writeUInt32LE(36 + n * 2, 4);
  b.write("WAVEfmt ", 8);
  for (const [value, at, size] of [[16, 16, 4], [1, 20, 2], [1, 22, 2], [rate, 24, 4], [rate * 2, 28, 4], [2, 32, 2], [16, 34, 2], [n * 2, 40, 4]] as const) b.writeUIntLE(value, at, size);
  b.write("data", 36);
  for (let i = 0; i < n; i++) b.writeInt16LE(Math.round(8000 * Math.sin((2 * Math.PI * pitch * i) / rate)), 44 + i * 2);
  return b.subarray(0, 44 + Math.floor(n * there) * 2);
}
let pitch = 200;
const file = (name: string, buffer = wav(4, (pitch += 7))) => ({ name, mimeType: "", buffer });

const browser = await chromium.launch({ channel: "msedge" });
const context = await browser.newContext({ viewport: { width: 1440, height: 900 } });
const problems: string[] = [];
const page = await context.newPage();
page.on("pageerror", (e) => problems.push(String(e)));
page.on("console", (m) => m.type() === "error" && !/Failed to load resource|ERR_CONNECTION/.test(m.text()) && problems.push(m.text().slice(0, 300)));

const row = (title: string) => page.locator("li", { has: page.locator("h2, h3", { hasText: title }) });
async function choose(...files: ReturnType<typeof file>[]): Promise<void> {
  const [chooser] = await Promise.all([page.waitForEvent("filechooser"), page.getByRole("button", { name: /^(Choose files|Add a song)$/ }).click()]);
  await chooser.setFiles(files);
}
/** Real files and folders from the disk, which a script in the page cannot make. */
async function drop(...paths: string[]): Promise<void> {
  const input = await context.newCDPSession(page);
  const data = { items: [], files: paths, dragOperationsMask: 1 };
  for (const type of ["dragEnter", "dragOver", "drop"] as const) await input.send("Input.dispatchDragEvent", { type, x: 500, y: 300, data });
  await input.detach();
}
const news = page.getByRole("region", { name: "News about your songs" });
const found = page.getByRole("dialog").getByRole("option");
/** Opens the palette, types, and gives the lines that are found. */
async function look(query: string): Promise<string[]> {
  if (!(await page.getByRole("combobox", { name: "Command or song" }).count())) await page.keyboard.press("Control+k");
  await page.getByRole("combobox", { name: "Command or song" }).fill(query);
  await page.waitForTimeout(80);
  return found.allInnerTexts();
}
const go = async (name: "Home" | "Library" | "Settings") => {
  await page.getByRole("navigation", { name: "Main" }).getByRole("link", { name }).click();
  await page.waitForURL(`${BASE}/${name === "Home" ? "" : name.toLowerCase()}`);
};
const seen = (text: string | RegExp, timeout = 15_000) => page.getByText(text).first().waitFor({ timeout }).then(() => true, () => false);
const spoken = () => page.locator("[role=status].vh").first().textContent();

/** Large files come from the disk, and the clock starts when the page gets them. */
async function timeToRefuse(names: string[], last: string, message: string): Promise<number | null> {
  await page.evaluate(() => {
    const w = window as unknown as { chosen: number; watched?: true };
    w.chosen = 0;
    if (w.watched) return;
    w.watched = true;
    const click = HTMLInputElement.prototype.click;
    HTMLInputElement.prototype.click = function () {
      if (this.type === "file") this.addEventListener("change", () => (w.chosen = performance.now()), { once: true });
      click.call(this);
    };
  });
  const [chooser] = await Promise.all([page.waitForEvent("filechooser"), page.getByRole("button", { name: /^(Choose files|Add a song)$/ }).click()]);
  await chooser.setFiles(names.map((n) => path.join(temp, n)));
  return page.evaluate(
    async ([name, text]) => {
      const w = window as unknown as { chosen: number };
      for (let i = 0; i < 1000; i++) {
        const found = [...document.querySelectorAll("li")].some((l) => l.textContent.includes(name!) && l.textContent.includes(text!));
        if (found && w.chosen) return Math.round(performance.now() - w.chosen);
        await new Promise((r) => setTimeout(r, 10));
      }
      return null;
    },
    [last, message],
  );
}

/** What a check of the whole page finds: names, sizes, overflow, one h1. */
async function sweep(where: string, smallest: number): Promise<void> {
  const found = await page.evaluate((least) => {
    const visible = (el: Element) => (el as HTMLElement).checkVisibility({ visibilityProperty: true }) && el.getBoundingClientRect().width > 1;
    const controls = [...document.querySelectorAll("a[href], button, input, select")].filter(visible);
    const nameOf = (el: Element) => (el.getAttribute("aria-label") ?? (el as HTMLInputElement).labels?.[0]?.textContent ?? el.textContent ?? "").trim();
    const small = controls.filter((el) => {
      // A link that is stretched over its row is as large as the row.
      const stretched = getComputedStyle(el, "::after").position === "absolute" && getComputedStyle(el).position === "static";
      const box = (el as HTMLInputElement).labels?.[0] ?? (stretched ? (el as HTMLElement).offsetParent! : el);
      const { width, height } = box.getBoundingClientRect();
      // Links and explained words inside a sentence are exempt (WCAG 2.5.8).
      return !el.closest("p") && Math.min(width, height) < least;
    });
    const levels = [...document.querySelectorAll("h1, h2, h3, h4")].filter(visible).map((h) => Number(h.tagName[1]));
    return {
      nameless: controls.filter((el) => !nameOf(el)).map((el) => el.outerHTML.slice(0, 90)),
      small: small.map((el) => `${nameOf(el).slice(0, 30)} ${Math.round(el.getBoundingClientRect().width)}x${Math.round(el.getBoundingClientRect().height)}`),
      wide: document.documentElement.scrollWidth - document.documentElement.clientWidth,
      h1: document.querySelectorAll("h1").length,
      mains: document.querySelectorAll("main").length,
      jumps: levels.filter((l, i) => i > 0 && l > levels[i - 1]! + 1).length,
    };
  }, smallest);
  check(`${where}: names, target sizes, headings and width are right`, !found.nameless.length && !found.small.length && found.wide <= 0 && found.h1 === 1 && found.mains === 1 && !found.jumps, found);
}

try {
  // --- An empty app ------------------------------------------------------------
  behave("good", 700);
  await startServer();

  section("First visit (L25)");
  await page.goto(BASE);
  const invite = page.getByRole("link", { name: "Play “Unfurling”, the demo song" });
  await invite.waitFor();
  check("the demo song is offered before anything is uploaded", (await invite.getAttribute("href")) === "/song/demo?play=1");
  await invite.getByText("G major").waitFor({ timeout: 15_000 }).catch(() => {});
  const chords = (await invite.innerText()).replace(/\s+/g, " ");
  check("its real first chords are shown", /C E ?m C E ?m A ?m D ?sus4/.test(chords), chords);
  check("the privacy facts are there", (await seen("Songs stay on this computer. Nothing is sent anywhere.")) && (await seen("Audio you do not save is removed after 30 days. The chart stays.")));
  await sweep("Home, first visit", 24);

  await invite.click();
  const player = page.locator("section[aria-label=Player]");
  await player.waitFor({ timeout: 30_000 });
  // The song starts before its first chord, so a chord name means that time runs.
  const plays = await player.getByText("Bar 1, beat 1").first().waitFor({ timeout: 10_000 }).then(() => true, () => false);
  check("one press leads to a playing chart", plays, await player.innerText());
  check("the address has no leftovers", page.url() === `${BASE}/song/demo`, page.url());

  section("Hints");
  const hint = page.locator("[data-hint]");
  await hint.waitFor({ timeout: 5000 });
  const said: string[] = [];
  while ((await hint.count()) && said.length < 5) {
    said.push(await hint.locator("h2").innerText());
    if (said.length === 2) {
      await page.keyboard.press("Escape");
      await page.waitForTimeout(150);
      check("Escape closes the hints", (await hint.count()) === 0);
      break;
    }
    await hint.getByRole("button", { name: "Next" }).click();
    await page.waitForTimeout(100);
  }
  await page.reload();
  await page.locator("[data-coach=player]").waitFor();
  await page.waitForTimeout(1800);
  check("they do not come back", (await hint.count()) === 0, said);

  // --- Adding songs --------------------------------------------------------------
  section("Files that cannot be read (L1)");
  await page.goto(BASE);
  for (const [name, buffer, expected] of [
    ["cover.jpg", Buffer.from([0xff, 0xd8, 0xff]), "This is a .jpg file."],
    ["words.mp3", Buffer.from("only words, no music ".repeat(5000)), "This is not an MP3 or WAV file, whatever its name says."],
    ["cut.wav", wav(1200, 300, 0.4), "This file is cut short"],
    ["empty.wav", Buffer.alloc(0), "This file is empty."],
  ] as const) {
    const at = Date.now();
    await choose(file(name, buffer));
    const shown = await seen(expected, 5000);
    const ms = Date.now() - at;
    check(`${name}: clear message in ${ms} ms`, shown && ms < 2000, await page.locator("main").innerText());
    check(`${name}: it is announced`, (await spoken())?.includes(name), await spoken());
    await row(name).getByRole("button", { name: /Dismiss/ }).click();
  }
  // The largest files there may be, and a bad one behind good ones.
  const fill = (name: string, start: Buffer, bytes: number) => writeFileSync(path.join(temp, name), Buffer.concat([start, Buffer.alloc(bytes, 5)]));
  const header = (bytes: number) => {
    const b = wav(1, 300).subarray(0, 44);
    b.writeUInt32LE(176_400, 28);
    b.writeUInt32LE(bytes, 40);
    return b;
  };
  fill("huge.wav", header(340e6), 340e6);
  fill("junk.mp3", Buffer.from("ID3\x03\0\0\0\0\0\0", "latin1"), 340e6);
  fill("large.wav", header(150e6), 150e6);
  fill("torn.wav", header(20e6), 1e6);
  for (const [files, last, message] of [
    [["huge.wav"], "huge.wav", "minutes long. The limit is 20 minutes."],
    [["junk.mp3"], "junk.mp3", "This file is damaged"],
    [["large.wav", "torn.wav"], "torn.wav", "This file is cut short"],
  ] as const) {
    const ms = await timeToRefuse([...files], last, message);
    check(`${files.join(" then ")}: clear message in ${ms} ms`, ms !== null && ms < 2000, await page.locator("main").innerText());
    await row(last).getByRole("button", { name: /Dismiss/ }).click();
  }
  await row("large").getByRole("button", { name: /Cancel/ }).click();
  const sure = page.getByRole("dialog");
  if (await sure.isVisible().catch(() => false)) await sure.getByRole("button", { name: "Stop and delete" }).click();
  await row("large").waitFor({ state: "detached", timeout: 20_000 });
  check("none of them became a song", (await projects()).length === 1, (await projects()).map((p) => p.title));

  mkdirSync(path.join(temp, "Album.mp3"));
  writeFileSync(path.join(temp, "Album.mp3", "inside.wav"), wav(4, 555));
  await drop(path.join(temp, "Album.mp3"));
  check("a dropped folder is called a folder", (await seen("This is a folder, not a song.", 4000)) && (await seen("Open the folder, select the songs in it, and drop those here.", 500)), await page.locator("main").innerText());
  await row("Album.mp3").getByRole("button", { name: /Dismiss/ }).click();

  section("A full disk");
  await page.route("**/api/projects", (route) =>
    route.request().method() === "POST"
      ? route.fulfill({ status: 507, json: { error: { code: "disk", what: "There is not enough free space on this computer to analyse this song.", next: "Free about 1.2 GB, then add the file again." } } })
      : route.continue(),
  );
  await choose(file("Full disk.wav"));
  check("the server's words are shown", (await seen("There is not enough free space")) && (await seen("Free about 1.2 GB")));
  await page.unroute("**/api/projects");
  await row("Full disk").getByRole("button", { name: /Try again/ }).click();
  check("trying again adds the song", await row("Full disk").getByRole("progressbar").waitFor({ timeout: 8000 }).then(() => true, () => false));
  await row("Full disk").getByRole("button", { name: /Cancel/ }).click();
  await row("Full disk").waitFor({ state: "detached" });

  section("Several songs at once");
  const cdp = await context.newCDPSession(page);
  await cdp.send("Network.enable");
  const streams = new Set<string>();
  let most = 0;
  cdp.on("Network.requestWillBeSent", (e) => {
    if (!e.request.url.endsWith("/events")) return;
    streams.add(e.requestId);
    most = Math.max(most, streams.size);
  });
  cdp.on("Network.loadingFinished", (e) => streams.delete(e.requestId));
  cdp.on("Network.loadingFailed", (e) => streams.delete(e.requestId));

  // Dropped on the page, not on the panel.
  const dropped = [file("First light.wav"), file("Ο δρόμος 🌿.wav"), file("Third rail, a rather long name that goes on and on until nobody can remember how it began.wav")];
  const transfer = await page.evaluateHandle((files) => {
    const t = new DataTransfer();
    for (const f of files) t.items.add(new File([Uint8Array.from(atob(f.data), (c) => c.charCodeAt(0))], f.name));
    return t;
  }, dropped.map((f) => ({ name: f.name, data: f.buffer.toString("base64") })));
  await page.dispatchEvent("h1", "dragover", { dataTransfer: transfer });
  check("holding files over the page says what a drop does", await seen("Drop to add the song", 2000));
  await page.dispatchEvent("h1", "drop", { dataTransfer: transfer });
  // The upload has a progress bar of its own, without steps.
  const bar = row("First light").locator("[role=progressbar][aria-valuetext^=Step]");
  await bar.waitFor();
  await page.locator("li", { hasText: "Waiting for its turn" }).nth(1).waitFor();
  check("waiting songs say so", (await page.getByText("Waiting for its turn. Songs are read one at a time.").count()) === 2);

  const names = new Set<string>();
  const sketch = row("First light").getByRole("link", { name: /Open the sketch/ });
  let away = "";
  while (await bar.count()) {
    const text = (await bar.getAttribute("aria-valuetext").catch(() => null)) ?? "";
    if (text) names.add(text.split(", ")[1]!);
    if (!away && (await sketch.count())) {
      check("the sketch is offered while the instruments are still read, and nothing opens by itself", page.url() === `${BASE}/`);
      await go("Settings");
      await go("Home");
      await bar.waitFor();
      const names = { decode: "Decoding", rhythm: "Finding the beat", sketch: "Sketching chords", stems: "Separating stems", notes: "Reading instruments" } as Record<string, string>;
      const stage = (await project("First light"))!.job.stage;
      away = (await bar.getAttribute("aria-valuetext"))!;
      check("coming back shows the state of the moment", away.includes(names[stage] ?? "?") || (await project("First light"))!.job.stage !== stage, [away, stage]);
    }
    await page.waitForTimeout(120);
  }
  check("the stages have their names", ["Decoding", "Sketching chords", "Separating stems", "Reading instruments"].every((n) => names.has(n)), [...names]);
  check("a finished song stays in place with its chart", await row("First light").getByRole("link", { name: /Open the chart/ }).isVisible());

  await go("Settings");
  await page.getByRole("region", { name: "News about your songs" }).getByText("The sketch is ready.").waitFor({ timeout: 15_000 });
  check("on another page a notice offers the sketch", page.url() === `${BASE}/settings`);
  check("a screen reader hears it", /The sketch of .* is ready/.test((await spoken()) ?? ""), await spoken());
  await go("Home");
  await row("Third rail").getByRole("button", { name: /Cancel/ }).click();
  const question = page.getByRole("dialog");
  if (await question.isVisible().catch(() => false)) await question.getByRole("button", { name: "Stop and delete" }).click();
  await row("Third rail").waitFor({ state: "detached" });
  check("cancelling removes the song", !(await projects()).some((p) => p.title.startsWith("Third rail")));
  check("at most one event stream was open at a time", most === 1, most);

  section("A bad file while another song is read (L1)");
  behave("good", 2500);
  await choose(file("Busy.wav"));
  await row("Busy").locator("[role=progressbar][aria-valuetext^=Step]").waitFor();
  behave("corrupt", 0);
  const waits: number[] = [];
  for (let i = 0; i < 4; i++) {
    await page.waitForTimeout(200 + i * 450);
    const at = Date.now();
    await choose(file(`Bad ${i}.wav`));
    await row(`Bad ${i}`).getByText("The file is damaged.").waitFor({ timeout: 8000 }).catch(() => {});
    waits.push(Date.now() - at);
    await row(`Bad ${i}`).getByRole("button", { name: /Delete/ }).click();
    await page.getByRole("dialog").getByRole("button", { name: "Delete song" }).click();
    await row(`Bad ${i}`).waitFor({ state: "detached" });
  }
  check(`what only the decoder can refuse is named in ${waits.join(", ")} ms`, waits.every((ms) => ms < 2000));
  behave("good", 100);
  await row("Busy").getByRole("button", { name: /Cancel/ }).click();
  const stop = page.getByRole("dialog").getByRole("button", { name: "Stop and delete" });
  if (await stop.isVisible().catch(() => false)) await stop.click();
  await row("Busy").waitFor({ state: "detached" });

  section("A recording that is cut short");
  await choose(file("Torn end.wav", wav(20, 410, 0.7)));
  check("the row says so, and the song is read all the same", (await row("Torn end").getByText("This recording seems to be cut short: 0:14 of 0:20 is there.").waitFor({ timeout: 8000 }).then(() => true, () => false)) && (await row("Torn end").getByText("Finished").waitFor({ timeout: 15_000 }).then(() => true, () => false)));
  await go("Library");
  check("the Library says it too", await row("Torn end").getByText("cut short").isVisible());
  await go("Home");
  check("and so does the row under Recent", await page.getByRole("link", { name: /Torn end/ }).getByText("cut short").waitFor({ timeout: 3000 }).then(() => true, () => false));

  section("An analysis that fails");
  behave("crash-after-sketch", 150);
  await choose(file("Fragile.wav"));
  await row("Fragile").getByRole("button", { name: /Analyse again/ }).waitFor({ timeout: 25_000 });
  check("it says what happened and what to do, and keeps the sketch", (await row("Fragile").getByRole("link", { name: /Open the sketch/ }).isVisible()) && (await seen("The analysis stopped before it was finished.")));
  // On its own page the status strip says it, and a notice there would say it twice.
  const fragile = (await project("Fragile"))!.id;
  await page.goto(`${BASE}/song/${fragile}`);
  await page.locator("[data-chord]").first().waitFor({ timeout: 20_000 });
  await page.evaluate((id) => fetch(`/api/projects/${id}/retry`, { method: "POST" }), fragile);
  await page.evaluate(() => document.dispatchEvent(new Event("visibilitychange")));
  for (let i = 0; i < 60 && (await project("Fragile"))!.job.stage !== "failed"; i++) await page.waitForTimeout(250);
  await page.waitForTimeout(3000);
  check("no notice about a song on its own page", (await news.count()) === 0, (await news.allInnerTexts()).join());
  await go("Home");
  behave("good", 100);
  await row("Fragile").getByRole("button", { name: /Analyse again/ }).click();
  await page.getByRole("dialog").getByRole("button", { name: "Analyse again" }).click();
  check("analysing it again finishes it", await row("Fragile").getByText("Finished. Every instrument has been read.").waitFor({ timeout: 25_000 }).then(() => true, () => false));

  section("Analysed again, and stopped");
  const own = (rest: string) => fetch(`${BASE}/api/projects/${rest}`);
  const takeOf = async (id: string) => ((await (await own(`${id}/evidence`)).json()) as { source: { tuningCents: number } }).source.tuningCents;
  const editsOf = async (id: string) => JSON.stringify(await (await own(`${id}/edits`)).json());
  /** Bm where the analysis says C. */
  const change = async (id: string): Promise<string> => {
    const edits = (await (await own(`${id}/edits`)).json()) as ChartEdits;
    edits.overrides = [{ id: "o1", lane: "combined", start: 0, end: 2, chord: { root: 11, quality: "min", bass: 11 }, origin: "typed" }];
    const answer = await fetch(`${BASE}/api/projects/${id}/edits`, { method: "PUT", headers: { "Content-Type": "application/json" }, body: JSON.stringify(edits) });
    if (!answer.ok) throw new Error(`The edit was refused: ${await answer.text()}`);
    return editsOf(id);
  };
  /** The song with its chart and its edit, as the server has it and as its page shows it. */
  const stillThere = async (title: string, id: string, take: number, edits: string) => {
    const now = await project(title);
    const found = { id: now?.id === id, chart: now?.job.sketchReady, audio: now?.audioAvailable, take: now && (await takeOf(id)), edits: now && (await editsOf(id)) === edits };
    await page.goto(`${BASE}/song/${id}`);
    await page.locator("[data-chord]").first().waitFor({ timeout: 20_000 }).catch(() => {});
    const chords = await page.locator("[data-chord]").allInnerTexts();
    check(`${title}: the song, its chart and the edit are still there`, found.id && found.chart && found.audio && found.take === take && found.edits && chords.some((t) => t.replace(/\s/g, "").includes("Bm")), { ...found, chords: chords.slice(0, 4) });
  };
  const settled = async (title: string) => {
    for (let i = 0; i < 100 && ["done", "failed"].includes((await project(title))?.job.stage ?? "done") === false; i++) await page.waitForTimeout(150);
    return (await project(title))?.job;
  };
  const dialogs = page.getByRole("dialog");

  behave("good", 50);
  await choose(file("Keeper.wav"));
  await row("Keeper").getByText("Finished. Every instrument has been read.").waitFor({ timeout: 25_000 });
  const keeper = (await project("Keeper"))!.id;
  const kept = await change(keeper);
  behave("good", 2500, 7);
  await go("Library");
  await row("Keeper").getByRole("button", { name: "Analyse again Keeper" }).click();
  check("the question says that the edits stay", await dialogs.getByText("Your edits stay, and the chart you have stays until the new one is whole.").isVisible());
  await dialogs.getByRole("button", { name: "Analyse again" }).click();
  const end = row("Keeper").getByRole("button", { name: "Stop the analysis of Keeper" });
  check("a song that has a chart can be stopped without deleting it", await end.waitFor({ timeout: 8000 }).then(() => true, () => false));
  await row("Keeper").getByText("Decoding").waitFor({ timeout: 10_000 });
  await end.click();
  await page.waitForTimeout(300);
  check("Stop asks nothing, because nothing is lost", (await dialogs.count()) === 0);
  await end.waitFor({ state: "detached", timeout: 8000 }).catch(() => {});
  check("the Library shows it as a finished song", (await settled("Keeper"))?.stage === "done" && (await row("Keeper").getByRole("button", { name: "Analyse again Keeper" }).isVisible()));
  await stillThere("Keeper", keeper, 0, kept);

  await go("Home");
  await look("analyse keeper");
  await page.keyboard.press("Enter");
  await dialogs.getByRole("button", { name: "Analyse again" }).click();
  await row("Keeper").getByText("your edits stay").waitFor({ timeout: 8000 });
  check("Home offers Stop, and not Cancel", (await end.isVisible()) && (await row("Keeper").getByRole("button", { name: /Cancel|Delete/ }).count()) === 0);
  await news.getByRole("button", { name: /^Close/ }).first().click().catch(() => {});
  await end.click();
  await row("Keeper").getByText("Stopped. Your chart and your edits are still here.").waitFor({ timeout: 8000 });
  await page.waitForTimeout(1200);
  check("and nothing claims that the stopped song is finished", (await dialogs.count()) === 0 && !/finished|ready/i.test((await spoken()) ?? "") && (await row("Keeper").getByText("Finished").count()) === 0, await spoken());
  await stillThere("Keeper", keeper, 0, kept);

  behave("good", 50, 7);
  await go("Library");
  await row("Keeper").getByRole("button", { name: "Analyse again Keeper" }).click();
  await dialogs.getByRole("button", { name: "Analyse again" }).click();
  await page.waitForTimeout(400);
  await settled("Keeper");
  await stillThere("Keeper", keeper, 7, kept);

  // A worker that lets go slowly, in both places that have the button.
  behave("good", 2500, 7);
  const slowly = "**/api/projects/*/analyse";
  await page.route(slowly, async (route) => {
    if (route.request().method() === "DELETE") await wait(1500);
    await route.continue();
  });
  for (const place of ["Library", "Home"] as const) {
    await go("Library");
    await row("Keeper").getByRole("button", { name: "Analyse again Keeper" }).click();
    await dialogs.getByRole("button", { name: "Analyse again" }).click();
    await end.waitFor({ timeout: 8000 });
    await go(place);
    await end.click();
    const busy = row("Keeper").getByRole("button", { name: "Stopping the analysis of Keeper" });
    check(`${place}: a slow stop shows that it is under way`, await busy.waitFor({ timeout: 1000 }).then(() => busy.isDisabled(), () => false));
    await busy.waitFor({ state: "detached", timeout: 8000 });
    await settled("Keeper");
  }
  await page.unroute(slowly);

  // The last pass lands at the moment of the stop.
  behave("good", 500);
  await go("Home");
  await choose(file("Photo finish.wav"));
  await row("Photo finish").getByRole("link", { name: /Open the sketch/ }).waitFor({ timeout: 25_000 });
  await page.route(slowly, async (route) => {
    await settled("Photo finish");
    await route.fulfill({ json: { project: await project("Photo finish") } });
  });
  const answered = page.waitForResponse((r) => r.request().method() === "DELETE");
  await row("Photo finish").getByRole("button", { name: /^Stop/ }).click();
  check("a song that finished just before the stop is called finished", await row("Photo finish").getByText("Finished. Every instrument has been read.").waitFor({ timeout: 20_000 }).then(() => true, () => false), await row("Photo finish").innerText());
  await answered;
  await page.unroute(slowly);

  // A first analysis that has only its sketch.
  await go("Home");
  behave("good", 900);
  await choose(file("Half way.wav"));
  await row("Half way").getByRole("link", { name: /Open the sketch/ }).waitFor({ timeout: 25_000 });
  const half = (await project("Half way"))!.id;
  const halfEdits = await change(half);
  await row("Half way").getByRole("button", { name: "Stop the analysis of Half way" }).click();
  await row("Half way").getByText("You stopped the analysis.").waitFor({ timeout: 8000 });
  check("a stopped sketch rests calmly, with a way to go on", (await row("Half way").getAttribute("data-problem")) === null && (await row("Half way").getByRole("button", { name: "Analyse again Half way" }).isVisible()));
  await stillThere("Half way", half, 0, halfEdits);
  await go("Home");
  check("later it is under Recent, not in progress", (await page.getByRole("link", { name: /Half way/ }).getByText("Sketch only, analysis stopped").waitFor({ timeout: 4000 }).then(() => true, () => false)) && (await row("Half way").count()) === 0);
  behave("good", 100);

  // --- Settings --------------------------------------------------------------------
  section("Settings");
  await go("Settings");
  await sweep("Settings", 24);
  const preview = page.getByRole("list", { name: "Preview" });
  check("the preview starts with the usual symbols", /Cmaj7/.test(await preview.innerText().then((t) => t.replace(/\s/g, ""))));
  await page.getByRole("radio", { name: "CΔ7" }).check();
  await page.getByRole("radio", { name: "C-7", exact: true }).check();
  check("the preview follows at once", /CΔ7.*A-7/.test((await preview.innerText()).replace(/\s/g, "")), await preview.innerText());
  await page.getByRole("combobox", { name: "Tuning" }).selectOption("Drop D");
  await page.getByRole("radio", { name: "Bass" }).check();
  check("the tuning depends on the instrument", (await page.getByRole("list", { name: "Strings, low to high" }).getByRole("listitem").count()) === 4);
  await page.getByRole("radio", { name: "Piano or keys" }).check();
  check("a piano has no tuning", (await page.getByRole("combobox", { name: "Tuning" }).count()) === 0);
  await page.getByRole("radio", { name: "Guitar" }).check();
  check("the guitar kept its own", (await page.getByRole("combobox", { name: "Tuning" }).inputValue()) === "Drop D");
  await page.getByRole("combobox", { name: "String 6, lowest" }).selectOption({ label: "C2" });
  await page.getByRole("radio", { name: "Deep" }).check({ force: true });
  await page.getByRole("radio", { name: "Light" }).check();
  await page.reload();
  await page.waitForTimeout(300);
  check(
    "everything survives a reload",
    (await page.getByRole("combobox", { name: "String 6, lowest" }).inputValue()) === "36" &&
      (await page.getByRole("radio", { name: "Deep" }).isChecked()) &&
      (await page.getByRole("radio", { name: "CΔ7" }).isChecked()) &&
      (await page.evaluate(() => document.documentElement.dataset.theme)) === "light",
  );
  await go("Home");
  await choose(file("Deep water.wav"));
  await row("Deep water").getByText("Finished").waitFor({ timeout: 15_000 });
  check("a new song opens at the chosen detail level", (await project("Deep water"))?.view.detail === "deep", (await project("Deep water"))?.view);

  section("Glossary");
  await go("Settings");
  await page.evaluate(() => {
    const connect = AudioNode.prototype.connect as (this: AudioNode, ...to: unknown[]) => AudioNode;
    const meters: AnalyserNode[] = [];
    AudioNode.prototype.connect = function (this: AudioNode, ...to: unknown[]) {
      if (to[0] instanceof AudioDestinationNode) {
        const meter = this.context.createAnalyser();
        connect.call(this, meter);
        meters.push(meter);
      }
      return connect.apply(this, to);
    } as typeof AudioNode.prototype.connect;
    const samples = new Float32Array(2048);
    Object.assign(window, { loudness: () => Math.max(0, ...meters.map((m) => (m.getFloatTimeDomainData(samples), Math.max(...samples.map(Math.abs))))) });
  });
  const word = page.getByRole("button", { name: "capo", exact: true });
  await page.getByRole("button", { name: "Half-diminished", exact: true }).click({ timeout: 3000 }).catch(() => {});
  check("Half-diminished is explained where it stands", await page.getByRole("dialog", { name: "Half-diminished chord" }).isVisible());
  await page.keyboard.press("Escape");
  await word.focus();
  await page.keyboard.press("Enter");
  const card = page.getByRole("dialog", { name: "Capo" });
  check("a word opens its meaning from the keyboard", await card.getByText("A clamp across the neck of a guitar").isVisible());
  await card.getByRole("button", { name: "Hear it" }).click();
  let peak = 0;
  for (let i = 0; i < 12; i++) {
    await page.waitForTimeout(60);
    peak = Math.max(peak, await page.evaluate(() => (window as unknown as { loudness: () => number }).loudness()));
  }
  check("the example sounds, without clipping", peak > 0.05 && peak < 1, peak);
  await page.keyboard.press("Escape");
  check("Escape closes it and gives the focus back", (await card.count()) === 0 && (await word.evaluate((el) => el === document.activeElement)));

  // --- The palette -------------------------------------------------------------------
  section("Command palette");
  await page.keyboard.press("Control+k");
  const input = page.getByRole("combobox", { name: "Command or song" });
  await input.waitFor();
  const active = () => input.evaluate((el) => document.getElementById(el.getAttribute("aria-activedescendant") ?? "")?.textContent ?? null);
  await page.keyboard.type("first li");
  check("it finds a song by its title", (await active())?.startsWith("First light"), await active());
  await page.keyboard.press("Escape");
  check("Escape closes it and gives the focus back", await word.evaluate((el) => el === document.activeElement));
  await page.keyboard.press("Control+k");
  await page.keyboard.type("library");
  await page.keyboard.press("Enter");
  await page.waitForURL(`${BASE}/library`);
  check("Enter runs the chosen line", true);
  await page.getByRole("searchbox").focus();
  await page.keyboard.press("Control+k");
  await page.keyboard.type("slash");
  await page.keyboard.press("Enter");
  check("it opens from a text field and explains words", await page.getByRole("dialog", { name: "Slash chord" }).getByText("C/E is a C chord over the note E").isVisible());
  await page.keyboard.press("Escape");
  for (const [query, first] of [["diminished", "Diminished chord"], ["mode", "Mode"], ["outside the key", "Outside the key"], ["borrowed", "Outside the key"], ["measure", "Bar"]] as const) {
    const lines = await look(query);
    check(`"${query}" finds the word`, lines.some((l) => l.startsWith(`${first}: what it means`)), lines);
  }
  for (const [query, first] of [["delete torn", "Delete “Torn end”"], ["remove torn", "Delete “Torn end”"], ["rename torn", "Rename “Torn end”"], ["save torn", "Save “Torn end”"], ["sort", "Go to the library"]] as const) {
    const lines = await look(query);
    check(`"${query}" finds the job`, lines[0]?.startsWith(first), lines.slice(0, 3));
  }
  await look("torn");
  check("a title alone does not bring up jobs", (await found.allInnerTexts()).every((l) => !/^(Delete|Rename|Save)/.test(l)));
  await look("rename torn");
  await page.keyboard.press("Enter");
  await page.getByRole("dialog").getByRole("textbox").fill("Short tale");
  await page.keyboard.press("Enter");
  await page.getByRole("dialog").waitFor({ state: "detached" });
  await look("save short");
  await page.keyboard.press("Enter");
  await news.getByText("Saved. Its audio stays.").waitFor();
  check("a song is renamed and saved from the palette", (await project("Short tale"))?.saved === true);
  // On the page of a song, that song comes first.
  await page.goto(`${BASE}/song/${(await project("Short tale"))!.id}`);
  await page.locator("[data-chord]").first().waitFor({ timeout: 20_000 });
  check("on its own page, \"delete\" means this song", (await look("delete"))[0]?.startsWith("Delete “Short tale”"), await found.allInnerTexts());
  await page.keyboard.press("Enter");
  await page.getByRole("dialog").getByRole("button", { name: "Delete song" }).click();
  await page.waitForURL(`${BASE}/library`);
  check("it is deleted after the question, and the Library opens", !(await project("Short tale")));
  await page.getByRole("button", { name: /^Find/ }).click();
  await page.keyboard.press("ArrowUp");
  const last = await active();
  await page.keyboard.press("ArrowDown");
  check("the arrow keys go round", last !== (await active()) && last !== null, last);
  await page.keyboard.press("Escape");

  // --- The library ----------------------------------------------------------------------
  section("Library (L24)");
  await sweep("Library", 24);
  await page.getByRole("searchbox").fill("δρομος");
  check("the search finds titles without their accents", (await page.getByRole("list", { name: "Songs" }).getByRole("listitem").count()) === 1);
  await page.getByRole("searchbox").fill("nothing like this");
  await page.getByRole("button", { name: "Show all songs" }).click();
  await page.getByRole("combobox", { name: "Order" }).selectOption("title");
  const titles = await page.getByRole("list", { name: "Songs" }).locator("h2").allInnerTexts();
  check("the order can be changed", titles[0] === "Deep water", titles);

  await row("Fragile").getByRole("button", { name: /^Rename/ }).click();
  await page.keyboard.type("<b>Sturdy</b> أغنية");
  await page.keyboard.press("Enter");
  await row("<b>Sturdy</b>").waitFor();
  check("a new title is stored, and shown as plain text", !!(await project("<b>Sturdy</b> أغنية")));
  await row("Sturdy").getByRole("button", { name: /^Save/ }).click();
  await row("Sturdy").getByText("Audio stays").waitFor();
  check("a song can be saved", (await project("<b>Sturdy</b> أغنية"))?.saved === true);
  await row("Deep water").getByRole("button", { name: /^Delete/ }).click();
  const ask = page.getByRole("dialog");
  check("deleting says what is lost", /its copy of the recording, the chart and any changes/.test(await ask.innerText()), await ask.innerText());
  await page.keyboard.press("Escape");
  check("Escape deletes nothing", !!(await project("Deep water")));
  await row("Deep water").getByRole("button", { name: /^Delete/ }).click();
  await ask.getByRole("button", { name: "Delete song" }).click();
  await row("Deep water").waitFor({ state: "detached" });
  check("the song is gone from the server", !(await project("Deep water")));

  // --- The server stops -------------------------------------------------------------------
  section("The app stops running, and starts again with old songs");
  await go("Home");
  await stopServer();
  await page.evaluate(() => document.dispatchEvent(new Event("visibilitychange")));
  check("the page says so and keeps the songs", (await seen("Fern Chord is not answering.", 8000)) && (await page.getByText("First light").first().isVisible()));

  const DAY = 86_400_000;
  const age = (title: string, days: number) => {
    for (const id of readdirSync(path.join(data, "projects"))) {
      const at = path.join(data, "projects", id, "project.json");
      const record = JSON.parse(readFileSync(at, "utf8")) as { meta: ProjectMeta; unsavedSince: string };
      if (!record.meta.title.startsWith(title)) continue;
      record.unsavedSince = record.meta.createdAt = new Date(Date.now() - days * DAY).toISOString();
      writeFileSync(at, JSON.stringify(record));
    }
  };
  age("First light", 25);
  age("Ο δρόμος", 31);
  await startServer();
  check("it finds the app again by itself", await page.getByText("Fern Chord is not answering.").waitFor({ state: "detached", timeout: 15_000 }).then(() => true, () => false));

  await go("Library");
  check("audio that goes soon is pointed out", (await seen(/The audio of “First light” is removed within 7 days/)) && (await seen("Audio kept for 5 more days")));
  // The clean-up runs just after the start, so the page may have been first.
  check("removed audio is named without a reload", await row("Ο δρόμος").getByText("Chart only, audio removed").waitFor({ timeout: 8000 }).then(() => true, () => false));
  await page.getByRole("button", { name: "Save the song" }).click();
  await row("First light").getByText("Audio stays").waitFor();
  check("saving from the notice keeps it", (await project("First light"))?.audioUntil === null);
  await row("Ο δρόμος").getByRole("link").click();
  check("a song without audio still opens", await page.locator("[data-chord]").first().waitFor({ timeout: 20_000 }).then(() => true, () => false));

  section("The sound comes back");
  const before = await projects();
  const silent = (await project("Ο δρόμος 🌿"))!;
  behave("good", 500);
  await go("Home");
  await choose({ ...dropped[1]!, name: "the same recording, other name.wav" });
  check("the file is taken as the sound of that song, not as a new one", await news.getByText("“Ο δρόμος 🌿” gets its sound back").waitFor({ timeout: 8000 }).then(() => true, () => false));
  check("while it is read again, nothing claims that the sound is there", (await news.getByText(/is back$/).count()) === 0);
  check("it is one row, with its own title", (await row("Ο δρόμος").count()) === 1 && (await page.getByText("the same recording").count()) === 0);
  check("then the page says plainly that the sound is back", await news.getByText("The sound of “Ο δρόμος 🌿” is back").waitFor({ timeout: 20_000 }).then(() => true, () => false), await news.allInnerTexts());
  const now = (await projects()).find((p) => p.id === silent.id);
  check("it is still the same song", (await projects()).length === before.length && now?.audioAvailable === true && now.title === silent.title, now);

  // --- Pages that do not exist, narrow windows ---------------------------------------------
  section("Edges");
  await page.goto(`${BASE}/song/nosuchsong`);
  check("a song that does not exist says so", await seen("This song is not here any more."));
  await sweep("Missing song", 24);
  await page.goto(`${BASE}/nowhere`);
  check("a page that does not exist says so", await seen("This page does not exist"));
  for (const [width, height] of [[1440, 900], [390, 844], [320, 640], [844, 390]] as const) {
    await page.setViewportSize({ width, height });
    await page.evaluate(() => localStorage.setItem("fern-settings", JSON.stringify({ ...JSON.parse(localStorage.getItem("fern-settings") ?? "{}"), hintsSeen: false })));
    await page.goto(`${BASE}/song/demo`);
    const blocked: string[] = [];
    let steps = 0;
    for (; steps < 3 && (await hint.waitFor({ timeout: 8000 }).then(() => true, () => false)); steps++) {
      await page.waitForTimeout(250);
      const over = await page.evaluate(() => {
        const card = document.querySelector("[data-hint]")!.getBoundingClientRect();
        const bar = document.querySelector("section[aria-label=Player]")!.getBoundingClientRect();
        const outside = card.left < 0 || card.top < 0 || card.right > innerWidth || card.bottom > innerHeight;
        const ring = document.querySelector("[data-hint]")!.previousElementSibling!.getBoundingClientRect();
        const crosses = ring.top < bar.top - 8 && ring.bottom > bar.top;
        return outside || crosses || (card.bottom > bar.top && card.top < bar.bottom && card.right > bar.left && card.left < bar.right) ? [card.top, card.bottom, ring.bottom, bar.top].map(Math.round).join(" ") : "";
      });
      if (over) blocked.push(`hint ${steps + 1}: ${over}`);
      if (steps === 0) {
        await player.getByRole("button", { name: "Play", exact: true }).click({ timeout: 3000 }).catch(() => blocked.push("play cannot be pressed"));
        await player.getByRole("button", { name: "Pause", exact: true }).click({ timeout: 3000 }).catch(() => blocked.push("nothing plays"));
      }
      await hint.getByRole("button", { name: /^(Next|Got it)$/ }).click();
    }
    check(`hints leave the player free at ${width} x ${height}`, steps === 3 && !blocked.length, [steps, blocked]);
  }
  for (const width of [390, 320]) {
    await page.setViewportSize({ width, height: 844 });
    for (const place of ["", "library", "settings"]) {
      await page.goto(`${BASE}/${place}`);
      await page.waitForTimeout(350);
      await sweep(`${place || "home"} at ${width}`, 44);
    }
  }
  check("no page reported an error", problems.length === 0, problems);
} catch (error) {
  failed += 1;
  console.log(`FAIL the check itself stopped: ${(error as Error).stack}`);
  await page.screenshot({ path: path.join(tmpdir(), "check-shell.png") }).catch(() => {});
  console.log(await page.locator("body").innerText().catch(() => ""));
} finally {
  await browser.close();
  await stopServer();
  rmSync(temp, { recursive: true, force: true, maxRetries: 10, retryDelay: 200 });
}
console.log(failed ? `\n${failed} checks failed` : "\nAll checks passed");
process.exit(failed ? 1 : 0);
