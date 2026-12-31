/**
 * Uses the song page like a person does, in Edge: opens songs, plays, loops,
 * edits, reloads, exports. It starts and stops its own server on its own data,
 * with made-up songs and a stand-in for the analysis program.
 *
 *   node scripts/check-workspace.ts            with "next dev"
 *   node scripts/check-workspace.ts --built    with the build in FERN_DIST_DIR (default .next-workspace)
 *
 * "--faults" runs only the checks in workspace-faults.ts.
 * With FERN_SONGS set to a data folder of analysed songs, "dev-math-1" is checked too.
 */
import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { chromium } from "playwright-core";
import type { JobState } from "../../../contracts/project.ts";
import type { Evidence } from "../../../contracts/evidence.ts";
import { AppServer, placeSong } from "./song-kit.ts";
import { check, failures, kitFor, problems, section, sweep, watched } from "./workspace-kit.ts";
import { checkFaults, placeFaultSongs } from "./workspace-faults.ts";

const temp = mkdtempSync(path.join(tmpdir(), "fern-workspace-"));
const app = new AppServer(temp, Number(process.env.PORT ?? 3924), process.argv.includes("--built"));

// Ids look like the ones the server gives out.
const [IN_B, TINY, LONG, QUIET, HALF, TITLED] = [1, 2, 3, 4, 5, 6].map((n) => String(n).padStart(20, "0")) as [string, string, string, string, string, string];

const browser = await chromium.launch({ channel: "msedge", args: ["--autoplay-policy=no-user-gesture-required", "--mute-audio"] });
const context = await browser.newContext({ viewport: { width: 1440, height: 900 }, acceptDownloads: true });
// The hints of a first visit would lie over what is clicked here.
await context.addInitScript(() => localStorage.setItem("fern-settings", JSON.stringify({ ...JSON.parse(localStorage.getItem("fern-settings") ?? "{}"), hintsSeen: true })));
const page = watched(await context.newPage());

const { open, lane, spoken, seconds, level, mode, button, tool, seen, savedEdits, saved, timed } = kitFor(app, page);

try {
  // The app puts the demo song only into an empty library, so it starts once before the other songs are there.
  await app.start();
  await app.stop();
  placeSong(app.data, { id: IN_B, title: "In B", bpm: 120, beatsPerChord: 4, beats: 64, chords: ["B:maj", "E:maj", "F#:7", "G#:min"], stems: ["bass", "guitar"] });
  placeSong(app.data, { id: TINY, title: "Tiny", bpm: 85, beatsPerChord: 1, beats: 2, chords: ["C:maj", "G:maj"] });
  placeSong(app.data, { id: LONG, title: "Twenty minutes", bpm: 180, beatsPerChord: 1, beats: 3600, chords: ["C:maj", "G:7", "A:min7", "F:maj7", "D:min"], stems: ["bass", "guitar", "piano"], sound: "demo" });
  placeSong(app.data, { id: QUIET, title: "Without sound", bpm: 100, beatsPerChord: 4, beats: 32, chords: ["D:maj", "A:7"], sound: "none", tuningCents: -14 });
  const emptyJob: JobState = { stage: "failed", fraction: null, sketchReady: true, fullReady: false, error: { code: "worker", what: "The instruments could not be separated.", next: "Try again." } };
  placeSong(app.data, { id: HALF, title: "Half way", bpm: 100, beatsPerChord: 4, beats: 32, chords: ["D:maj", "A:7"], stems: null, job: emptyJob });
  placeSong(app.data, { id: TITLED, title: "雨 🎸 / ..\\Rain?", bpm: 100, beatsPerChord: 4, beats: 16, chords: ["D:maj", "A:7"] });
  placeFaultSongs(app.data);
  if (process.env.FERN_SONGS) app.copySongs(process.env.FERN_SONGS);
  await app.start();

  if (process.argv.includes("--faults")) await checkFaults(app, context);
  else await checkAll();
} finally {
  await browser.close();
  await app.stop();
  rmSync(temp, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 });
}
const failed = failures();
console.log(failed ? `\n${failed} checks failed.` : "\nAll checks passed.");
process.exit(failed ? 1 : 0);

async function checkAll() {
  section("Arriving and playing (L16, strict mode)");
  await page.goto(app.base);
  await page.getByRole("link", { name: /Play the demo song/ }).click();
  await page.locator("[data-chord]").first().waitFor({ timeout: 60_000 });
  await button("Pause").waitFor({ timeout: 10_000 }).catch(() => {});
  await page.waitForFunction(() => Number((document.querySelector("[aria-label='Playback position']") as HTMLInputElement).value) > 1, null, { timeout: 15_000 }).catch(() => {});
  check("the demo plays on arrival", (await seconds()) > 1, await seconds());
  check("the address no longer asks for it", !page.url().includes("play="), page.url());
  await button("Pause").click();
  const stopped = await seconds();
  await page.waitForTimeout(400);
  check("pause stops it", Math.abs((await seconds()) - stopped) < 0.25);
  check("a new song opens at Simple, in one lane", (await page.getByRole("radio", { name: "Simple" }).isChecked()) && (await page.locator("[data-lane]").count()) === 1);
  check("Simple keeps to the essentials, and Export is one of them", (await button("Export").isVisible()) && (await page.getByText("Readings", { exact: true }).count()) === 0 && (await page.getByRole("switch").count()) === 0);

  await sweep("Simple", page);

  section("Levels (L14) and lanes (L8)");
  await lane("combined").nth(3).click();
  const placeBefore = await seconds();
  await level("Deep");
  const evidence = (await (await fetch(`${app.base}/api/projects/demo/evidence`)).json()) as Evidence;
  const present = (["guitar", "piano", "bass", "other"] as const).filter((n) => evidence.stems![n].present);
  const shown = await page.locator("[data-lane]").evaluateAll((all) => all.map((el) => (el as HTMLElement).dataset.lane));
  check("Deep shows a lane for each instrument that plays", JSON.stringify([...shown].sort()) === JSON.stringify(["combined", ...present].sort()), { shown, present });
  check("the chosen chord and the playhead stay", (await page.locator("[data-chord][aria-current=true]").count()) === 1 && Math.abs((await seconds()) - placeBefore) < 0.05);
  const deep = await spoken();
  await level("Simple");
  await level("Deep");
  check("going to Simple and back loses nothing", JSON.stringify(await spoken()) === JSON.stringify(deep));

  await sweep("Deep", page);

  section("Keyboard");
  await lane("combined").nth(2).focus();
  await page.keyboard.press("Enter");
  await page.keyboard.press("ArrowRight");
  const focused = () => page.evaluate(() => document.activeElement?.getAttribute("aria-label") ?? "");
  check("the arrows go from chord to chord", (await focused()) === (await spoken())[3], await focused());
  await page.keyboard.press("Shift+ArrowRight");
  check("Shift makes the choice longer", (await page.locator("[data-lane=combined] [data-marked]").count()) === 2);
  await page.keyboard.press("l");
  const band = page.getByRole("slider", { name: "Loop end" });
  const loopEnd = async () => Number(await band.getAttribute("aria-valuenow"));
  const firstEnd = await loopEnd();
  await band.focus();
  await page.keyboard.press("ArrowRight");
  check("L loops it, and the arrows move the end of the loop by a beat", (await loopEnd()) > firstEnd + 0.4 && (await loopEnd()) < firstEnd + 0.9, [firstEnd, await loopEnd()]);
  await page.keyboard.press("l");
  check("L again ends the loop", (await band.count()) === 0);
  const ruler = (await page.locator("[class*=ruler]").first().boundingBox())!;
  await page.mouse.move(ruler.x + 300, ruler.y + ruler.height - 10);
  await page.mouse.down();
  await page.mouse.move(ruler.x + 520, ruler.y + ruler.height - 10, { steps: 5 });
  await page.mouse.up();
  check("dragging on the ruler makes a loop", (await band.count()) === 1);
  await button("Loop").click();
  await lane("combined").nth(3).focus();
  await page.keyboard.press("ArrowDown");
  check("down goes to the lane below", (await focused()) !== "" && (await page.evaluate(() => (document.activeElement!.closest("[data-lane]") as HTMLElement).dataset.lane)) !== "combined");
  await page.keyboard.press("Control+k");
  await page.keyboard.type("set a capo");
  await page.waitForTimeout(150);
  await page.keyboard.press("Enter");
  check("the palette reaches the tools", await page.getByRole("heading", { name: "Transpose and capo" }).isVisible());
  await page.keyboard.press("Shift+?");
  check("? shows the shortcuts", await page.getByRole("dialog").getByText("Keyboard shortcuts").isVisible());
  await page.getByRole("switch", { name: "Single-key shortcuts" }).click();
  await page.keyboard.press("Escape");
  await lane("combined").nth(3).focus();
  const whole = await lane("combined").count();
  await page.keyboard.press("s");
  check("single keys can be switched off", (await lane("combined").count()) === whole);
  await page.evaluate(() => localStorage.removeItem("fern-letter-keys"));
  for (const name of ["Bars and tempo", "Key and tuning", "Sections", "Instruments and vocals"]) await tool(name);
  await button("Mixer").click();
  await sweep("Song tools and mixer", page);
  await button("Mixer").click();
  await button("Close the song tools").click();

  section("Editing (L7, L19)");
  await lane("combined").nth(3).click();
  await page.keyboard.press("Enter");
  const field = page.getByLabel("Chord name");
  await field.fill("Hmaj7");
  check("a name that is no chord is refused at once", (await field.getAttribute("aria-invalid")) === "true" && (await button("Apply").isDisabled()));
  const refusal = await page.locator("#chord-help, [id*=help][data-problem]").first().textContent().catch(() => "");
  check("and the reason is given", Boolean(refusal && refusal.length > 10), refusal);
  await field.fill("F#m7b5/E");
  await field.press("Enter");
  await page.waitForTimeout(150);
  check("a typed chord over a bass note appears", /F sharp minor 7 flat 5 over E/.test((await spoken())[3]!), (await spoken())[3]);
  check("it is marked as changed by you", /edited|changed/i.test((await spoken())[3]!), (await spoken())[3]);
  await lane("combined").nth(3).focus();
  await page.keyboard.press("Control+z");
  check("Ctrl+Z takes it back", JSON.stringify(await spoken()) === JSON.stringify(deep));
  await page.keyboard.press("Control+Shift+Z");
  check("Shift+Ctrl+Z brings it again", /F sharp/.test((await spoken())[3]!), (await spoken())[3]);
  const count = await lane("combined").count();
  await lane("combined").nth(5).click();
  await page.keyboard.press("s");
  check("S splits the chosen chord", (await lane("combined").count()) === count + 1);
  const keptFocus = () => page.evaluate(() => document.activeElement?.matches("[data-chord][aria-current=true]"));
  check("the focus goes to the half that is chosen", await keptFocus());
  await page.keyboard.press("m");
  check("M joins it with the next again", (await lane("combined").count()) === count && (await keptFocus()));
  /** Length of the chosen chord on screen. */
  const end = () => page.locator("[data-chord][aria-current=true]").evaluate((el) => (el as HTMLElement).offsetWidth);
  await lane("combined").nth(7).click();
  const longer = await end();
  await page.keyboard.press("[");
  const shorter = await end();
  check("[ ends the chord a beat earlier", shorter < longer - 10, [longer, shorter]);
  const grip = page.locator("[class*=grip][data-edge=end], [class*=Timeline][class*=grip]:not([class*=grips])").last();
  const box = (await grip.boundingBox())!;
  await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2);
  await page.mouse.down();
  await page.mouse.move(box.x + 28, box.y + box.height / 2, { steps: 4 });
  await page.mouse.up();
  check("dragging the edge puts it back, on the beat", Math.abs((await end()) - longer) < 1, [await end(), longer]);
  const edited = await spoken();
  await page.waitForTimeout(100);
  await page.getByText("Saving", { exact: true }).waitFor({ state: "detached" });
  const before = await savedEdits("demo");
  await page.reload();
  await lane("combined").first().waitFor({ timeout: 60_000 });
  // How many chords are drawn depends on where the view is.
  const again = await spoken();
  check("edits survive a reload", again.every((now, i) => i >= edited.length || now === edited[i]) && before.overrides.length > 0, { before, again });

  section("Readings (L9)");
  await lane("combined").nth(1).click();
  const wasNamed = (await spoken())[1];
  await page.getByRole("radio", { name: /./ }).and(page.locator("[name=reading]")).nth(1).check();
  await page.waitForTimeout(150);
  const nowNamed = (await spoken())[1];
  check("choosing another reading changes the chart", wasNamed !== nowNamed, [wasNamed, nowNamed]);
  await page.goto(`${app.base}/library`);
  await open("demo");
  check("it is remembered even when the page is left at once", (await spoken())[1] === nowNamed, (await spoken())[1]);
  await lane("combined").nth(1).click();
  await button(/Go back to|Remove your|Undo your|Revert/).first().click();
  check("one chord can go back to what was heard", (await spoken())[1] === wasNamed, (await spoken())[1]);

  section("Loop, speed and stems (L4, L16)");
  await lane("combined").nth(4).click();
  await button("Play").click();
  await page.waitForTimeout(500);
  const loopTook = await timed(() => button("Loop").click(), "document.querySelector('[aria-pressed=true][aria-keyshortcuts=L]')");
  const [from] = [await seconds()];
  check(`a loop takes effect within 200 ms (${Math.round(loopTook)} ms on screen)`, loopTook < 200);
  await page.waitForTimeout(3500);
  const after = await seconds();
  check("playback stays inside the loop", after >= from - 3 && after <= from + 3, [from, after]);
  const clockSpeed = () =>
    page.evaluate(async () => {
      const input = document.querySelector("[aria-label='Playback position']") as HTMLInputElement;
      const [a, t] = [Number(input.value), performance.now()];
      await new Promise((r) => setTimeout(r, 1500));
      return (Number(input.value) - a) / ((performance.now() - t) / 1000);
    });
  await button("Loop").click();
  await page.getByLabel("Speed").selectOption("0.5");
  const slow = await clockSpeed();
  check("half speed plays at half speed", Math.abs(slow - 0.5) < 0.12, slow);
  await page.getByLabel("Speed").selectOption("1");
  await button("Mixer").click();
  const mixer = page.locator("#mixer");
  const rows = await mixer.getByRole("button", { name: /^Solo/ }).count();
  check("the mixer has solo, mute and level for each stem", rows > 2 && (await mixer.getByRole("button", { name: /^Mute/ }).count()) === rows && (await mixer.getByRole("slider").count()) === rows + 1, rows);
  await mixer.getByRole("button", { name: /^Solo bass/i }).click();
  check("solo is shown as on", (await mixer.getByRole("button", { name: /^Solo bass/i }).getAttribute("aria-pressed")) === "true");
  await mixer.getByRole("button", { name: /^Solo bass/i }).click();
  await button("Mixer").click();

  section("Following the playhead (L15)");
  await open(LONG);
  const drawn = await page.locator("[data-chord]").count();
  const nodes = await page.locator("body *").count();
  check("a 20-minute song draws only what is near the view", drawn < 150 && nodes < 4000, { drawn, nodes });
  const scroller = page.locator("[class*=scroller]").first();
  const left = () => scroller.evaluate((el) => el.scrollLeft);
  await page.getByLabel("Playback position").fill("600");
  await page.waitForTimeout(200);
  check("a jump to the middle brings the playhead into view", (await left()) > 5000 && (await lane("combined").count()) > 5, await left());
  await button("Play").click();
  await page.waitForTimeout(700);
  await scroller.evaluate((el) => (el.scrollLeft -= 6000));
  await page.waitForTimeout(700);
  const away = await left();
  await page.waitForTimeout(900);
  check("a person who scrolls away is left alone", (await left()) === away && (await button(/Show the playhead/).isVisible()));
  await button(/Show the playhead/).click();
  check("and can come back", (await left()) > away + 3000);
  await mode("Chart");
  await page.waitForTimeout(500);
  const liveBar = page.locator("[data-live]").first();
  check("the chart view follows too", await liveBar.isVisible(), await page.locator("[data-live]").count());
  await button("Pause").click();
  await sweep("Chart view", page);
  const bars = page.locator("ol[class*=bars] > li");
  check("and draws only what is near", (await bars.count()) < 400, await bars.count());
  await page.getByRole("button", { name: /^Bar 4[0-9]{2}\b/ }).first().click();
  await page.waitForTimeout(200);
  check("a click on a bar moves the playhead and chooses it", (await page.locator("[data-marked]").count()) > 0 && (await seconds()) > 500, await seconds());
  await mode("Timeline");

  await open(TINY);
  await page.waitForTimeout(400);
  check("a song of 1.4 seconds opens with both chords", (await lane("combined").count()) === 2, await spoken());
  await button("Play").click();
  await page.waitForTimeout(2200);
  check("and plays to its end", (await button("Play").count()) === 1 && (await seconds()) >= 1.3, await seconds());

  section("Keys and names (L11, L17, L18)");
  await open(IN_B);
  await level("Standard");
  const names = async () => (await lane("combined").evaluateAll((all) => all.map((el) => el.textContent!.replace(/^[TSDO]/, "")))).slice(0, 4);
  check("in B major the dominant is F♯7, never G♭7", (await spoken())[2]!.endsWith(", F sharp 7"), await spoken());
  await tool("Transpose and capo");
  await button("Transpose: down").click();
  check("one semitone down is spelled in B♭ major", /B flat/.test((await spoken())[0]!) && /E flat/.test((await spoken())[1]!), (await spoken()).slice(0, 4));
  await button("Capo: up").click();
  await page.waitForTimeout(100);
  check("a capo shows shapes", /^A\b/.test((await names())[0]!.trim()), await names());
  await button("Close the song tools").click();
  await lane("combined").nth(2).click();
  await page.keyboard.press("Enter");
  await page.getByLabel("Chord name").fill("E7");
  await page.getByLabel("Chord name").press("Enter");
  const typed = await saved(IN_B, 1);
  check("a typed shape is kept at its real pitch", typed.overrides.length === 0 || typed.overrides[0]!.chord?.root === 6, typed.overrides);
  await page.waitForTimeout(600);

  section("Export (L21)");
  await button("Export").click();
  const dialog = page.getByRole("dialog");
  const fetchAs = async (format: string, press = "Download") => {
    if (!(await dialog.isVisible())) await button("Export").click();
    await dialog.getByRole("radio", { name: new RegExp(`^${format}`) }).check();
    const [file] = await Promise.all([page.waitForEvent("download", { timeout: 20_000 }), dialog.getByRole("button", { name: press }).click()]);
    return { name: file.suggestedFilename(), content: readFileSync(await file.path()) };
  };
  const text = await fetchAs("Plain text");
  check("text matches the chart, transposed and with the capo", text.name === "In B.txt" && /capo/i.test(text.content.toString()) && /\bA\b/.test(text.content.toString()) && !/F#7|F♯7/.test(text.content.toString()), text.content.toString().slice(0, 400));
  const pro = await fetchAs("ChordPro");
  check("ChordPro carries title, key and capo", pro.name === "In B.cho" && /\{title: ?In B\}/.test(pro.content.toString()) && /\{capo: ?1\}/.test(pro.content.toString()), pro.content.toString().slice(0, 300));
  const pdf = await fetchAs("PDF");
  check("the PDF is one", pdf.name === "In B.pdf" && pdf.content.subarray(0, 5).toString() === "%PDF-" && pdf.content.length > 3000, pdf.content.length);
  await open(TITLED);
  await button("Export").click();
  const [odd] = await Promise.all([page.waitForEvent("download"), dialog.getByRole("button", { name: "Download" }).click()]);
  check("the file name is a safe one", !/[\\/:*?"<>|]|\.\./.test(odd.suggestedFilename()) && odd.suggestedFilename().endsWith(".pdf"), odd.suggestedFilename());

  section("Sections, meter, key and vocals (L6, L10, L11)");
  await open(QUIET);
  check("a song whose sound is gone still opens", (await seen(/sound of this song has been removed/)) && (await button("Play").isDisabled()));
  await level("Deep");
  check("the tuning is shown", await seen(/14 cents/));
  await tool("Sections");
  await page.getByLabel("Name", { exact: true }).fill("Verse");
  await page.getByLabel("From bar").last().fill("2");
  await page.getByLabel("to bar").last().fill("5");
  await button("Add the section").click();
  check("a section can be added", await page.getByLabel("Name of the section Verse").isVisible());
  await page.getByLabel("Name of the section Verse").fill("Chorus");
  await page.getByLabel("Name of the section Verse").press("Enter");
  await page.getByLabel("Last bar of Chorus").selectOption("4");
  const sections = (await saved(QUIET, 1)).sections;
  await page.waitForTimeout(1300);
  const kept = (await savedEdits(QUIET)).sections;
  check("renamed and moved", kept.length === 1 && kept[0]!.label === "Chorus" && Math.abs(kept[0]!.end - 16 * 0.6) < 0.01, [sections, kept]);
  await mode("Chart");
  check("the chart view groups the bars by it", await page.getByRole("heading", { name: "Chorus" }).isVisible());
  await mode("Timeline");
  await tool("Bars and tempo");
  await page.getByLabel("New", { exact: true }).fill("3/4");
  await page.getByLabel("From bar").first().fill("3");
  await page.getByLabel("Number of bars").fill("2");
  await button("Set 3/4").click();
  check("a time signature for some bars only", (await seen(/3\/4/)) && (await saved(QUIET, 2)).meters.length >= 2, (await savedEdits(QUIET)).meters);
  await tool("Key and tuning");
  await page.getByLabel("New key").selectOption("A");
  await button("Set the key").click();
  check("the key can be set", (await page.locator("main header").innerText()).includes("A major"), await page.locator("main header").innerText());
  await tool("Instruments and vocals");
  await page.getByRole("switch", { name: /vocals/i }).click();
  await page.waitForTimeout(1400);
  check("the vocals switch is saved with the edits", (await savedEdits(QUIET)).includeVocals);

  section("Handing over to Explore (L23)");
  await page.getByRole("link", { name: "Explore" }).click();
  await page.waitForURL(/explore$/);
  check("Explore says what is not there yet", await seen(/suggestions are not built yet/i, page, 20_000));
  check("key, section and edits arrive", (await seen("A major")) && (await page.getByRole("heading", { name: "Chorus" }).isVisible()));
  await sweep("Explore", page);
  await page.getByRole("link", { name: "Listen", exact: true }).click();
  await page.locator("[data-chord]").first().waitFor();

  section("The second pass takes the place of the first (L3)");
  const full = evidence;
  const sketch: Evidence = { ...full, stems: null, notes: null };
  let pass: "sketch" | "full" = "sketch";
  const job = (): JobState => (pass === "sketch" ? { stage: "stems", fraction: 0.4, sketchReady: true, fullReady: false, error: null } : { stage: "done", fraction: 1, sketchReady: true, fullReady: true, error: null });
  const swap = watched(await context.newPage());
  await swap.route("**/api/projects/demo", async (route) => {
    if (route.request().method() !== "GET") return route.continue();
    const answer = await route.fetch();
    const { project } = await answer.json();
    await route.fulfill({ json: { project: { ...project, job: job() } } });
  });
  await swap.route("**/api/projects/demo/events", (route) => route.fulfill({ contentType: "text/event-stream", body: `retry: 200\ndata: ${JSON.stringify(job())}\n\n` }));
  await swap.route("**/api/projects/demo/evidence", (route) => route.fulfill({ json: pass === "sketch" ? sketch : full }));
  await swap.route("**/api/projects/demo/playback", async (route) => {
    const manifest = await (await route.fetch()).json();
    await route.fulfill({ json: pass === "sketch" ? { ...manifest, tracks: ["mix"] } : manifest });
  });
  await open("demo", swap);
  check("the first chords can be played while the analysis goes on", (await seen(/first, quick chords/, swap)) && (await button("Play", swap).isEnabled()));
  await lane("combined", swap).nth(2).click();
  await swap.keyboard.press("Enter");
  await swap.getByLabel("Chord name").fill("Bb13");
  await swap.getByLabel("Chord name").press("Enter");
  await lane("combined", swap).nth(2).focus();
  await swap.keyboard.press("l");
  await button("Play", swap).click();
  await swap.waitForTimeout(600);
  const [loopBefore, chosenBefore] = [await swap.locator("[class*=loop]").first().getAttribute("style"), await swap.locator("[data-chord][aria-current=true]").getAttribute("aria-label")];
  pass = "full";
  await swap.waitForFunction(() => !document.body.textContent!.includes("first, quick chords"), null, { timeout: 15_000 }).catch(() => {});
  await swap.waitForTimeout(300);
  check("the lanes arrive without a reload", (await swap.locator("[data-lane]").count()) > 1 || (await button("Song tools", swap).isVisible()));
  check("loop, choice, edit and playback survive", (await swap.locator("[class*=loop]").first().getAttribute("style")) === loopBefore && (await button("Pause", swap).count()) === 1 && (await swap.locator("[data-chord][aria-current=true]").getAttribute("aria-label")) === chosenBefore && /B flat/.test(chosenBefore ?? ""), { loopBefore, chosenBefore, now: await swap.locator("[data-chord][aria-current=true]").getAttribute("aria-label") });
  await button("Pause", swap).click().catch(() => {});
  await swap.waitForTimeout(1300);
  await swap.close();

  section("When something goes wrong");
  await open(HALF);
  check("a chart whose second pass failed opens, with a way to try again", (await seen("The instruments could not be separated.")) && (await button("Analyse again").isVisible()));
  await open("demo");
  const other = watched(await context.newPage());
  await open("demo", other);
  await lane("combined", other).nth(1).click();
  await other.keyboard.press("Enter");
  await other.getByLabel("Chord name").fill("C6");
  await other.getByLabel("Chord name").press("Enter");
  await other.waitForTimeout(1600);
  await lane("combined").nth(1).click();
  await page.keyboard.press("Enter");
  await page.getByLabel("Chord name").fill("Eb");
  await page.getByLabel("Chord name").press("Enter");
  const asked = "This song was also changed in another window.";
  check("a second window is told that the other one saved first", await seen(asked, page, 6000));
  await sweep("Two versions", page);
  await button("Use the other window’s version").click();
  await page.waitForTimeout(400);
  check("it can take the other version", /, C (6|six)/i.test((await spoken())[1]!) && (await page.getByText(asked).count()) === 0, (await spoken())[1]);
  await page.keyboard.press("Control+z");
  await page.waitForTimeout(1500);
  check("and undo does not reach back before it", /, C (6|six)/i.test((await spoken())[1]!) && (await savedEdits("demo")).overrides.some((o) => o.chord?.quality === "6"), await spoken());
  await lane("combined", other).nth(1).click();
  await other.keyboard.press("Enter");
  await other.getByLabel("Chord name").fill("Am");
  await other.getByLabel("Chord name").press("Enter");
  await other.waitForTimeout(1600);
  await lane("combined").nth(1).click();
  await page.keyboard.press("Enter");
  await page.getByLabel("Chord name").fill("Eb");
  await page.getByLabel("Chord name").press("Enter");
  await seen(asked, page, 6000);
  await button("Keep this window’s version").click();
  await page.waitForTimeout(500);
  check("or keep its own, which is saved", /E flat/.test((await spoken())[1]!) && (await savedEdits("demo")).overrides.some((o) => o.chord?.root === 3) && (await page.getByText(asked).count()) === 0, (await savedEdits("demo")).overrides);
  await other.close();
  await page.route("**/api/projects/demo/edits", (route) => (route.request().method() === "PUT" ? route.abort() : route.continue()));
  await lane("combined").nth(1).click();
  await page.keyboard.press("s");
  check("a change that cannot be saved is reported", await seen("Your last change is not saved yet.", page, 6000));
  await page.unroute("**/api/projects/demo/edits");
  await button("Try again").click();
  await page.waitForTimeout(700);
  check("and saved when the server is back", !(await seen("Your last change is not saved yet.", page, 200)));
  await page.goto(`${app.base}/song/nobody`);
  check("a song that is not there says so", await seen("This song is not here", page, 20_000));

  if (process.env.FERN_SONGS) {
    section("dev-math-1 (L10)");
    await open("bd9934dca88d731708fe");
    await tool("Bars and tempo");
    const barLines = () => page.locator("[class*=downbeat]").evaluateAll((all) => all.map((el) => (el as HTMLElement).style.left));
    const lines = await barLines();
    await page.getByLabel("From bar").first().fill("1");
    await page.getByLabel("Number of bars").fill("8");
    await button("Set 7/8").click();
    await page.waitForTimeout(300);
    check("marking bars as 7/8 moves the bar lines", JSON.stringify(await barLines()) !== JSON.stringify(lines) && (await page.locator("main header").innerText()).includes("7/8"), await page.locator("[role=alert]").allInnerTexts());
  }

  await checkFaults(app, context);

  section("On a phone");
  const phone = watched(await (await browser.newContext({ viewport: { width: 390, height: 844 }, hasTouch: true, isMobile: true })).newPage());
  await phone.addInitScript(() => localStorage.setItem("fern-settings", JSON.stringify({ hintsSeen: true })));
  await open("demo", phone);
  await lane("combined", phone).nth(1).tap();
  await phone.getByRole("button", { name: /Details/ }).tap();
  const sheet = phone.locator("aside");
  await phone.waitForTimeout(600);
  const [over, player] = [(await sheet.boundingBox())!, (await phone.locator("section[aria-label=Player]").boundingBox())!];
  check("the details open in a sheet above the player", over.y + over.height <= player.y + 1 && over.height > 200, [over, player]);
  await phone.keyboard.press("Escape");
  check("which closes again", (await sheet.count()) === 0);
  await sweep("Phone", phone, 44);
  await phone.setViewportSize({ width: 390, height: 664 });
  await phone.evaluate(() => scrollTo(0, 0));
  await phone.waitForTimeout(300);
  const [line, short] = [(await phone.getByRole("button", { name: /Details/ }).boundingBox())!, (await phone.locator("section[aria-label=Player]").boundingBox())!];
  check("on a short screen the chosen chord stays in view, right above the player", Math.abs(line.y + line.height - short.y) <= 2, [line, short]);
  await phone.context().close();

  section("Overall");
  check("no errors in the console", problems.length === 0, problems.slice(0, 5));
}
