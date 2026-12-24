/**
 * Plays test songs in Edge through the real player and checks the sound it
 * sends out. Takes about a minute and is silent.
 *
 *   node apps/web/lib/audio/check/run.ts [worker output folder] [the 16-bit WAV it was made from]
 *
 * With a folder that `fern_worker analyze --playback` wrote, it also checks the
 * worker's own chunks, against the song itself when the WAV is given.
 */
import { execFile, spawn } from "node:child_process";
import { existsSync, mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { promisify } from "node:util";
import { chromium, type Browser, type Page } from "playwright-core";
import { encode, serve } from "./server.ts";
import type { SongName } from "./signals.ts";

const [real = null, source = null] = process.argv.slice(2);
const folder = mkdtempSync(path.join(tmpdir(), "fern-audio-check-"));
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));
const began = performance.now();
let failed = 0;

function check(name: string, ok: boolean, detail: string) {
  if (!ok) failed++;
  console.log(`${ok ? "ok  " : "FAIL"} ${name}: ${detail}`);
}

const songs: SongName[] = ["noise", "tones", "clicks", "sweep", "band", "short", "long"];
await Promise.all(songs.map((name) => encode(name, folder)));
const server = await serve(folder, real, source);
console.log(`     test songs ready after ${Math.round((performance.now() - began) / 1000)} s`);

const problems: string[] = [];
const launch = () => chromium.launch({ channel: "msedge", ignoreDefaultArgs: ["--mute-audio"] });
async function open(browser: Browser, hash = ""): Promise<Page> {
  const page = await browser.newPage();
  page.on("pageerror", (e) => problems.push(e.message));
  page.on("console", (m) => ["error", "warning"].includes(m.type()) && !m.text().includes("status of 500") && problems.push(m.text()));
  await page.goto(server.url + hash);
  await page.waitForSelector("body[data-ready]");
  await page.click("button");
  return page;
}
const ask = <T = any>(page: Page, call: string) => page.evaluate<T>(call);

/**
 * Opens a page that runs its check by itself, in an Edge of its own. With the
 * test driver attached a tab never counts as hidden, and Edge keeps a copy of
 * everything it downloads.
 */
async function alone(name: string, each?: (profile: string) => Promise<void>): Promise<any> {
  const edge = [process.env["ProgramFiles(x86)"], process.env.ProgramFiles].map((p) => path.join(p ?? "", "Microsoft/Edge/Application/msedge.exe")).find((p) => existsSync(p));
  if (!edge) throw new Error("Edge was not found.");
  const profile = path.join(folder, `profile-${name}`);
  const child = spawn(edge, ["--headless=new", "--remote-debugging-port=0", `--user-data-dir=${profile}`, "--no-first-run", "--disable-extensions", "--disable-popup-blocking", "--autoplay-policy=no-user-gesture-required", `${server.url}#${name}`], { stdio: "ignore" });
  try {
    let result: any;
    const done = Promise.race([server.report(name), sleep(60000).then(() => null)]).then((r) => (result = r));
    while (result === undefined) {
      await each?.(profile);
      await Promise.race([done, sleep(700)]);
    }
    return result;
  } finally {
    child.kill();
  }
}

async function background() {
  const r = await alone("background");
  check("a hidden tab plays on", r?.hidden && r.waits === 0 && r.gaps === 0 && Math.abs(r.played / r.seconds - 1.5) < 0.02, r ? `${r.played.toFixed(1)} s of song in ${r.seconds.toFixed(1)} s at 150%, ${r.waits} waits, ${r.gaps} gaps` : "no report");
}

async function memory() {
  const sizes: number[] = [];
  const r = await alone("memory", async (profile) => {
    // The largest tab process that belongs to this browser.
    const query = `Get-CimInstance Win32_Process -Filter "Name='msedge.exe'" | Where-Object { $_.CommandLine -like '*${path.basename(profile)}*' -and $_.CommandLine -like '*--type=renderer*' } | ForEach-Object { $_.PrivatePageCount }`;
    const { stdout } = await promisify(execFile)("powershell", ["-NoProfile", "-Command", query]);
    if (stdout.trim()) sizes.push(Math.max(...stdout.trim().split(/\s+/).map(Number)) / 1e6);
  });
  const peak = Math.round(Math.max(...sizes));
  check("memory for a 20-minute song", r?.steps === 269 && r.peakMb < 80 && peak < 250, r ? `${r.peakMb} MB of audio held at most, over ${r.steps} places in the song; the whole tab never above ${peak} MB. Whole tracks would need ${r.wholeSongMb} MB` : "no report");
}

async function timing(browser: Browser) {
  const [a, b] = [await open(browser), await open(browser)];
  const [late, places] = await Promise.all([ask(a, "check.latency()"), ask(b, "check.positions()")]);
  console.log(`     this device adds ${Math.round(late.outputLatencyMs)} ms by itself`);
  for (const c of late.changes) check(`${c.what} is heard within 200 ms`, c.totalMs > 0 && c.totalMs < 200, `${c.totalMs} ms after the call, of which the player ${c.engineMs} ms`);
  for (const p of places) check(`position() at ${p.speed * 100}%`, p.clicks > 5 && p.worstMs < 20 && p.backwardsMs === 0, `at most ${p.worstMs} ms from the sound, on average ${p.meanMs} ms, over ${p.clicks} clicks`);
}

async function behaviour(browser: Browser) {
  const page = await open(browser, "#blocked");
  const first = await ask(page, "clicked()");
  check("before any click", first.status === "blocked" && !first.playing, `play() reports "${first.status}"; after a click there is sound in ${first.firstSoundMs} ms, browser start included`);

  const stems = await ask(page, "check.arrival()");
  check("the mix plays alone", stems.before.mix > -12 && stems.before.vocals < -80, `mix ${stems.before.mix} dB`);
  check("stems join while it plays", stems.stems === 6 && stems.starts === 1 && stems.after.vocals > -20 && stems.after.mix < -80 && stems.again.mix > -12, `solo takes over: vocals ${stems.after.vocals} dB, mix ${stems.after.mix} dB, and back`);
  check("without a gap or a click", stems.quietestDb > -25 && stems.clickDb < -80, `never below ${stems.quietestDb} dB, clicks below ${stems.clickDb} dB`);

  const end = await ask(page, "check.songEnd()");
  check("the end of the song", !end.playing && end.duration === 6.7 && end.states.includes("ended") && !end.states.includes("error"), end.states.join(", "));

  const h = await ask(page, "check.hasty()");
  check("seek, speed and loop while the song still loads", h.status === "playing" && h.clicks > 8 && h.worstMs < 6 && h.places.every((p: number) => p > 11.3 && p < 13.3), `plays the loop at once, first click at ${h.first.toFixed(2)} s, ${h.clicks} clicks in place`);

  const other = await ask(page, "check.otherRate()");
  check("a device that refuses 44.1 kHz", other.rate === 48000 && Math.abs(other.centsOff) < 0.1 && Math.abs(other.level - 0.25) < 0.003 && other.clickDb < -80, `runs at ${other.rate} Hz, ${other.centsOff} cents off, chunk edges and loops below ${other.clickDb} dB`);

  const moved = await ask(page, "check.deviceChange()");
  check("the sound moves to another device and back", moved.clicks >= 8 && moved.unevenMs < 20, `${moved.clicks} clicks, spacing off by at most ${moved.unevenMs} ms`);
  for (const kind of ["held up", "passed over"]) {
    const r = await ask(page, `check.hiccup("${kind}")`);
    check(`position() after the player was ${kind} for half a second`, r.clicks >= 5 && r.worstMs < 20, `at most ${r.worstMs} ms from the sound, over ${r.clicks} clicks`);
  }
  check("a broken output is replaced", moved.playing && Math.abs(moved.resumed - moved.before) < 0.1, `goes on at ${moved.resumed.toFixed(2)} s after ${moved.before.toFixed(2)} s, silent for ${moved.silentMs} ms`);

  server.faults.set("/tones/mix/4", 2);
  const twice = await ask(page, "check.failuresThenRecovery(9.5)");
  check("a chunk that fails twice", !twice.error && !twice.states.includes("waiting"), "is fetched again and nobody notices");
  server.faults.set("/tones/mix/12", 999);
  const lost = await ask(page, "check.failuresThenRecovery(33.5)");
  check("a chunk that keeps failing", lost.error && !lost.playing && Math.abs(lost.stoppedAt - 36) < 0.2 && Math.abs(lost.resumed - lost.stoppedAt) < 0.05 && lost.after === "playing", `stops at ${lost.stoppedAt.toFixed(2)} s with "${lost.error?.what} ${lost.error?.next}" and goes on from there`);
}

async function sound(browser: Browser) {
  const [a, b] = [await open(browser), await open(browser)];
  const drift = ask(a, "check.alignment(242)");
  const joints = await ask(b, "check.joints()");
  check("chunk edges do not click", joints.chunkEdgesDb < -80 && joints.slowChunkEdgesDb < -80, `${joints.chunkEdgesDb} dB, at 75% ${joints.slowChunkEdgesDb} dB; a bare cut gives ${joints.hardCutDb} dB`);
  check("loop joints do not click", joints.loopsDb < -80 && joints.slowLoopsDb < -80, `${joints.loopsDb} dB, at 75% ${joints.slowLoopsDb} dB`);
  for (const t of await ask(b, "check.tempo()")) {
    const worst = Math.max(...t.centsOff.map(Math.abs));
    check(`tempo and pitch at ${t.speed * 100}%`, t.runs.every((n: number) => n === 1) && t.startsAt < 8 && Math.abs(t.percentOff) < 0.5 && worst < 5, `tempo ${t.percentOff.toFixed(4)}% off, pitch ${worst.toFixed(4)} cents off`);
  }
  const small = await ask(b, "check.phone()");
  check("the limit for phones", small.worstStep < 0.01 && small.chunks <= 12 && small.starts === 1, `two stems muted: at most ${small.chunks} chunks instead of 28, the other four stems exact`);
  if (real) {
    const r = await ask(b, `check.realMusic(${JSON.stringify(source && "/source")})`);
    check("the worker's chunks join into the song", (r.offBySteps ?? 0) <= 1 && r.starts.every((n: number) => n === 1), `at most ${r.offBySteps} of 32768 steps from the WAV over 40 s`);
    check("speed keeps the loudness of real music", Math.abs(r.slowDb - r.mixDb) < 1.5, `${r.slowDb} dB at 75%, ${r.mixDb} dB at 100%`);
    console.log(`     its stems added up differ from the mix by ${r.stemsMinusMixDb} dB (the mix is ${r.mixDb} dB)`);
  }
  const d = await drift;
  check("six stems stay together", d.comparedSeconds > 200 && d.worstStep < 0.01 && d.lagPerStem.every((l: number) => l === 0) && d.sidesDiffer === 0, `over ${d.comparedSeconds} s with ${d.moves} jumps, every stem 0 frames late, largest error ${d.worstStep.toExponential(1)} of ${d.ofSteps} steps`);
}

const browser = await launch();
try {
  // The measurements of time first, while the machine has little else to do.
  await Promise.all([timing(browser), background()]);
  await Promise.all([behaviour(browser), sound(browser), memory()]);
  check("nothing in the console", problems.length === 0, problems.join("; ") || "no errors or warnings");
} finally {
  await browser.close();
  server.close();
  await sleep(1000);
  try {
    rmSync(folder, { recursive: true, force: true, maxRetries: 10, retryDelay: 500 });
  } catch {
    console.log(`     could not remove ${folder}`);
  }
}
console.log(`${failed ? `${failed} failed` : "All passed"} in ${Math.round((performance.now() - began) / 1000)} s`);
process.exitCode = failed ? 1 : 0;
