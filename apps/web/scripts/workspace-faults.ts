/** Faults that were found in the song page once, each with a check that would find it again. */
import { readFileSync } from "node:fs";
import type { BrowserContext, Page } from "playwright-core";
import { pdfText } from "./pdf-text.ts";
import { type AppServer, evidenceOf, placeSong, tone } from "./song-kit.ts";
import { check, kitFor, section, sweep, watched } from "./workspace-kit.ts";

const [WARNED, PLAIN, KEYS, NARROW] = [21, 22, 23, 24].map((n) => String(n).padStart(20, "0")) as [string, string, string, string];

/** Before the server starts. */
export function placeFaultSongs(data: string): void {
  placeSong(data, { id: WARNED, title: "Cut short", bpm: 100, beatsPerChord: 4, beats: 32, chords: ["D:maj", "A:7"], warning: { what: "The file ends in the middle.", next: "Add it again if you have a longer copy." } });
  placeSong(data, { id: PLAIN, title: "Sixteen bars", bpm: 120, beatsPerChord: 4, beats: 64, chords: ["C:maj", "A:min", "F:maj", "G:7"], stems: ["bass", "guitar", "piano"] });
  placeSong(data, { id: KEYS, title: "雨の歌 🎸", bpm: 120, beatsPerChord: 4, beats: 64, chords: ["F#:maj", "B:maj", "C#:7", "Eb:min"], stems: ["bass", "guitar"] });
  // One beat of C, then seven of G: a narrow chord beside wide ones.
  placeSong(data, { id: NARROW, title: "Narrow", bpm: 200, beatsPerChord: 1, beats: 64, chords: ["C:maj", ...Array<string>(7).fill("G:maj")], stems: ["bass", "guitar"] });
}

const focused = (on: Page) =>
  on.evaluate(() => {
    const at = document.activeElement;
    return !at || at === document.body ? "nothing" : at.matches("[data-chord][aria-current=true]") ? "the chosen chord" : (at.getAttribute("aria-label") ?? at.textContent ?? "").trim();
  });

export async function checkFaults(app: AppServer, context: BrowserContext): Promise<void> {
  await typing(app, context);
  const page = watched(await context.newPage());
  await rhythm(app, page);
  await instruments(app, page);
  await names(app, page);
  await focus(app, page);
  await layout(app, page);
  await leaving(app, page);
  await page.close();
}

async function typing(app: AppServer, context: BrowserContext) {
  section("Typing while the second pass arrives");
  const page = watched(await context.newPage());
  const { open, lane, spoken, button, savedEdits, seen } = kitFor(app, page);
  // The stand-in takes its time. What it "hears" is put in its place here, because it always hears one long C.
  app.behave({ stepMs: 1600 });
  const heard = { id: "", title: "Typing", bpm: 120, beats: 12 };
  const first = evidenceOf({ ...heard, beatsPerChord: 4, chords: ["C:maj", "A:min", "G:maj"], stems: null });
  const second = evidenceOf({ ...heard, beatsPerChord: 2, chords: ["C:maj7", "F:maj", "A:min7", "D:min", "G:7", "E:min"], stems: ["bass", "guitar"] });
  await page.route("**/api/projects/*/evidence", async (route) => {
    const real = await (await route.fetch()).json();
    // The stand-in puts the number of its take where the tuning goes.
    const take = real.source.tuningCents;
    await route.fulfill({ json: take === 5 ? fifth : take ? third : real.stems ? second : first });
  });
  const third = evidenceOf({ ...heard, beatsPerChord: 2, chords: ["D:maj", "F:maj", "A:min7", "D:min", "G:7", "E:min"], stems: ["bass", "guitar"] });
  const fifth = evidenceOf({ ...heard, beatsPerChord: 2, chords: ["E:maj", "F:maj", "A:min7", "D:min", "G:7", "E:min"], stems: ["bass", "guitar"] });
  const response = await fetch(`${app.base}/api/projects`, { method: "POST", headers: { "X-File-Name": "typing.wav" }, body: wave() });
  const { id } = ((await response.json()) as { project: { id: string } }).project;
  const field = page.getByLabel("Chord name");
  await open(id);
  const before = await spoken();
  await lane("combined").nth(1).click();
  await page.keyboard.press("Enter");
  check("Enter opens the name field with its text chosen", await field.evaluate((el: HTMLInputElement) => el === document.activeElement && el.selectionStart === 0 && el.selectionEnd! > 0 && el.selectionEnd === el.value.length));
  await page.keyboard.type("As", { delay: 120 });
  await page.waitForFunction(() => !document.body.textContent!.includes("first, quick chords"), null, { timeout: 20_000 });
  await page.waitForTimeout(250);
  const after = await spoken();
  check("the second pass brings other chords", before.length === 3 && after.length === 6, [before, after]);
  const state = JSON.stringify(await field.evaluate((el: HTMLInputElement) => [el.value, el.selectionStart, el === document.activeElement]));
  check("the field keeps its text, its caret and the focus", state === '["As",2,true]', state);
  await page.keyboard.type("us4", { delay: 120 });
  check("the rest of the word goes into it, and splits nothing", (await field.inputValue()) === "Asus4" && (await spoken()).length === 6, [await field.inputValue(), await spoken()]);
  await page.keyboard.press("Enter");
  await page.waitForTimeout(1500);
  const { overrides } = await savedEdits(id);
  check("the name lands on the music it was typed for", overrides.length === 1 && overrides[0]!.start === 2 && overrides[0]!.end === 4 && overrides[0]!.chord?.quality === "sus4", overrides);
  check("and the focus goes back to that chord", (await focused(page)) === "the chosen chord", await focused(page));

  const whole = (await spoken()).length;
  await page.keyboard.press("Enter");
  await page.keyboard.type("C");
  // The field goes away for a reason that is not the person's.
  await button("Close the editor").evaluate((el: HTMLElement) => el.click());
  await page.keyboard.type("smsl", { delay: 60 });
  check("letters for a field that has gone are no shortcuts", (await spoken()).length === whole && (await page.getByRole("slider", { name: "Loop end" }).count()) === 0, await spoken());
  await page.keyboard.press("Enter");
  await lane("combined").nth(1).focus();
  await page.keyboard.press("s");
  check("after Enter they are shortcuts again", (await spoken()).length === whole + 1);

  section("A song that is analysed again while it is open");
  await page.waitForTimeout(1300);
  app.behave({ stepMs: 500, take: 3 });
  await page.keyboard.press("Control+k");
  await page.keyboard.type("analyse");
  await page.waitForTimeout(150);
  await page.keyboard.press("Enter");
  await page.getByRole("dialog").getByRole("button", { name: "Analyse again" }).click();
  check("the page says so, and keeps the chart", (await seen(/is being analysed again/)) && /C major/.test((await spoken())[0]!), await spoken());
  await page.waitForFunction(() => !document.body.textContent!.includes("being analysed again"), null, { timeout: 20_000 });
  await page.waitForTimeout(300);
  check("the new chords arrive, and the edits stay", /D major$/.test((await spoken())[0]!) && (await spoken()).some((name) => /A suspended 4/.test(name)), await spoken());

  section("An analysis that is stopped");
  const palette = async (words: string) => {
    await page.keyboard.press("Control+k");
    await page.keyboard.type(words);
    await page.waitForTimeout(150);
    const best = await page.getByRole("dialog").getByRole("option").first().textContent();
    await page.keyboard.press("Enter");
    return best;
  };
  const alarms = page.locator("main [role=alert]");
  app.behave({ stepMs: 1500, take: 4 });
  const chart = JSON.stringify(await spoken());
  await palette("analyse");
  await page.getByRole("dialog").getByRole("button", { name: "Analyse again" }).click();
  await seen(/is being analysed again/);
  await palette("stop the analysis");
  await page.getByText(/is being analysed again/).waitFor({ state: "detached", timeout: 10_000 });
  check("a stop leaves the chart and the edits as they were", JSON.stringify(await spoken()) === chart && (await alarms.count()) === 0, [chart, await alarms.allTextContents()]);

  section("A song that is opened while it is being analysed again");
  // What the stand-in writes as sound cannot be played. Its pieces are three seconds long.
  await page.route("**/playback/*/*", (route) => route.fulfill({ body: tone(3), contentType: "audio/wav" }));
  app.behave({ stepMs: 1200, take: 5 });
  await palette("analyse");
  await page.getByRole("dialog").getByRole("button", { name: "Analyse again" }).click();
  await seen(/is being analysed again/);
  await open(id);
  await lane("combined").nth(4).click();
  await button("Loop").click();
  await button("Play").click();
  await page.waitForTimeout(600);
  check("the old chart opens and plays meanwhile", (await seen(/is being analysed again/)) && /D major$/.test((await spoken())[0]!) && (await button("Pause").isVisible()), await spoken());
  await page.getByText(/is being analysed again/).waitFor({ state: "detached", timeout: 20_000 });
  await page.waitForTimeout(400);
  check("the new chords arrive by themselves, and the edits stay", /E major$/.test((await spoken())[0]!) && (await spoken()).some((name) => /A suspended 4/.test(name)), await spoken());
  const place = () => page.getByLabel("Playback position").evaluate((el: HTMLInputElement) => Number(el.value));
  const places = [await place(), await page.waitForTimeout(350).then(place)];
  check("and the music goes on, in the same loop", places[0] !== places[1] && (await button("Pause").isVisible()) && (await page.getByRole("slider", { name: "Loop end" }).count()) === 1, places);
  await button("Pause").click();

  app.behave({ stepMs: 1500 });
  const other = await fetch(`${app.base}/api/projects`, { method: "POST", headers: { "X-File-Name": "stopped.wav" }, body: wave(1) });
  await open(((await other.json()) as { project: { id: string } }).project.id);
  const stop = await palette("stop the analysis");
  check("stopping after the first chords keeps them, and is no fault", (await seen("You stopped the analysis.")) && (await spoken()).length === 3 && (await alarms.count()) === 0, [stop, await spoken(), await alarms.allTextContents()]);
  await palette("analyse");
  await page.getByRole("dialog").getByRole("button", { name: "Analyse again" }).click();
  await page.waitForFunction(() => document.querySelectorAll("[data-lane=combined] [data-chord]").length > 3, null, { timeout: 25_000 }).catch(() => {});
  check("and starting it from the palette brings all the chords", (await spoken()).length === 6 && !(await seen("You stopped the analysis.", page, 300)), await spoken());
  app.behave({});
  await page.close();
}

async function rhythm(app: AppServer, page: Page) {
  section("Time signature, tempo and first beats (L10)");
  const { open, level, tool, button, savedEdits } = kitFor(app, page);
  await open(PLAIN);
  await level("Standard");
  await tool("Bars and tempo");
  const barLines = () => page.locator("[class*=downbeat]:not([data-pickup])").evaluateAll((all) => all.map((el) => parseFloat((el as HTMLElement).style.left)));
  const lines = await barLines();
  const beat = (lines[1]! - lines[0]!) / 4;
  /** Whether the first bar lines are at these beats. */
  const linesAt = async (...beats: number[]) => {
    const now = await barLines();
    return beats.every((n, i) => Math.abs(now[i]! - lines[0]! - n * beat) <= 2);
  };
  const told = page.locator("[class*=done] p");
  await page.getByLabel("New", { exact: true }).fill("3/4");
  await page.getByLabel("From bar").first().fill("2");
  await page.getByLabel("Number of bars").fill("2");
  await button("Set 3/4").click();
  check("exactly two bars of 3/4, and the later ones follow on", await linesAt(0, 4, 7, 10, 14, 18), [await barLines(), beat]);
  const tale = (await told.textContent().catch(() => "")) ?? "";
  check("what happened to the later bars is told", /later|after|follow/i.test(tale), tale);
  await button("Undo this").click();
  check("and undone right there", JSON.stringify(await barLines()) === JSON.stringify(lines) && (await told.count()) === 0 && (await focused(page)) !== "nothing", await focused(page));
  await page.getByRole("radio", { name: /Leave them/ }).check();
  await button("Set 3/4").click();
  check("the later bar lines can stay where they are", await linesAt(0, 4, 7, 10, 12, 16), await barLines());
  await button("Undo this").click();

  const bpm = async () => Number(/(\d+) beats per minute/.exec(await page.getByRole("heading", { name: /beats per minute/ }).innerText())![1]);
  await button("Half, 60").click();
  check("half the tempo", (await bpm()) === 60 && (await linesAt(0, 8, 16)), [await bpm(), await barLines()]);
  await button("Double, 120").click();
  await button("Double, 240").click();
  check("and double", (await bpm()) === 240 && (await linesAt(0, 2, 4)), [await bpm(), await barLines()]);
  await button("Go back to the detected rhythm").click();
  check("the detected rhythm comes back", (await bpm()) === 120 && JSON.stringify(await barLines()) === JSON.stringify(lines));

  await page.getByLabel("Playback position").fill("1");
  await button("Start a bar at the playhead").click();
  const moved = (await barLines()).map((x) => Math.round((x - lines[0]!) / beat));
  check("a bar starts at the playhead", moved.includes(2) && moved.includes(6) && moved.includes(10), moved);
  await button("Go back to the detected rhythm").click();

  await page.getByLabel("Playback position").fill("0");
  await page.getByText("Tap the tempo instead").click();
  await button("Play the song").click();
  await page.waitForTimeout(400);
  // The song counts a beat every half second. One tap a second makes it 60.
  for (let i = 0; i < 6; i++) {
    await page.locator("[class*=tap] button").first().click();
    await page.waitForTimeout(940);
  }
  const use = page.getByRole("button", { name: /^Use \d+/ });
  const tapped = Number((await use.textContent())!.replace(/\D/g, ""));
  await use.click();
  await button("Pause").click();
  check("tapping sets the tempo", Math.abs(tapped - 60) < 8 && Math.abs((await bpm()) - tapped) <= 4, [tapped, await bpm()]);
  await button("Go back to the detected rhythm").click();
  await page.waitForTimeout(1300);
  const kept = await savedEdits(PLAIN);
  check("and nothing of it is left in the saved edits", kept.meters.length === 0 && kept.beats === null, kept);
}

async function instruments(app: AppServer, page: Page) {
  section("Lanes that are wrong (L8) and the palette");
  const { open, level, tool, button, savedEdits, lane } = kitFor(app, page);
  const lanes = () => page.locator("[data-lane]").evaluateAll((all) => all.map((el) => (el as HTMLElement).dataset.lane).join(" "));
  await open(PLAIN);
  await level("Deep");
  await lane("piano").nth(1).click();
  await button("Hide the Piano lane").click();
  check("a lane can be hidden where it is", (await lanes()) === "combined guitar bass" && (await page.locator("[data-chord][aria-current=true]").count()) === 1, await lanes());
  check("the focus is not lost", (await focused(page)) !== "nothing", await focused(page));
  await button("Mixer").click();
  check("the mixer follows", (await button("Solo Piano").count()) === 0 && (await button("Solo Guitar").count()) === 2);
  await button("An instrument is missing or wrong").click();
  const piano = page.getByRole("switch", { name: "Piano" });
  check("the mixer leads to the list, which offers only what was heard", (await piano.getAttribute("aria-checked")) === "false" && (await page.getByRole("switch", { name: "Other", exact: true }).count()) === 0);
  await page.waitForTimeout(1300);
  check("it is saved", JSON.stringify((await savedEdits(PLAIN)).lanes) === '{"piano":false}', (await savedEdits(PLAIN)).lanes);
  await piano.click();
  check("and can be shown again", (await lanes()) === "combined guitar piano bass", await lanes());
  await button("Undo").click();
  check("undo hides it again", (await lanes()) === "combined guitar bass", await lanes());
  await button("Undo").click();
  check("and once more shows it", (await lanes()) === "combined guitar piano bass", await lanes());
  await tool("Instruments and vocals");
  await sweep("Instruments", page);
  await button("Close the song tools").click();

  const ask = async (words: string) => {
    await page.keyboard.press("Control+k");
    await page.keyboard.type(words);
    await page.waitForTimeout(150);
    const best = (await page.getByRole("dialog").getByRole("option").first().textContent().catch(() => "")) ?? "";
    await page.keyboard.press("Enter");
    await page.waitForTimeout(100);
    return best;
  };
  const speed = () => page.getByLabel("Speed").inputValue();
  check("the palette mutes the bass", /^Mute Bass/.test(await ask("mute bass")) && (await button("Mute Bass").first().getAttribute("aria-pressed")) === "true");
  check("and solos the guitar", /^Solo Guitar/.test(await ask("solo guitar")) && (await button("Solo Guitar").first().getAttribute("aria-pressed")) === "true");
  await ask("slower");
  check("slower is found", (await speed()) === "0.95", await speed());
  await ask("faster");
  await ask("faster");
  check("faster is found", (await speed()) === "1.05", await speed());

  await open(WARNED);
  const note = page.getByRole("note").filter({ hasText: "The file ends in the middle." });
  check("what is wrong with the file is told", await note.isVisible());
  await button("Close this note").click();
  await page.reload();
  await lane("combined").first().waitFor();
  check("until it is closed", (await note.count()) === 0);
}

async function names(app: AppServer, page: Page) {
  section("Names, keys and the PDF");
  const { open, level, tool, button, lane, spoken } = kitFor(app, page);
  await open(KEYS);
  await level("Deep");
  await lane("combined").nth(1).click();
  await page.keyboard.press("Enter");
  const field = page.getByLabel("Chord name");
  await field.fill("Cadd13");
  const note = await page.locator("#chord-name-help").textContent();
  check("a name that will be written differently says so", /^Written as /.test(note ?? ""), note);
  await field.press("Escape");
  await tool("Key and tuning");
  const key = page.getByLabel("New key");
  await key.waitFor();
  const options = async () => (await key.locator("option").allTextContents()).join(" ");
  check("major offers both F♯ and G♭", /F♯ G♭/.test(await options()), await options());
  await key.selectOption("G♭");
  await button("Set the key").click();
  const header = page.locator("main header").first();
  check("G♭ major is written with flats", /G\s*♭\s*major/.test(await header.innerText()) && /G flat/.test((await spoken())[0]!), [await header.innerText(), (await spoken()).slice(0, 3)]);
  check("and stays chosen in the list", (await key.inputValue()) === "G♭", await key.inputValue());
  await page.getByLabel("Mode").selectOption("minor");
  check("minor offers both D♯ and E♭", /D♯ E♭/.test(await options()), await options());
  await button("Go back to the detected keys").click();

  await level("Simple");
  await button("Close the song tools").click();
  await button("Export").click();
  const [file] = await Promise.all([page.waitForEvent("download", { timeout: 20_000 }), page.getByRole("dialog").getByRole("button", { name: "Download" }).click()]);
  const { lines, pictures } = await pdfText(readFileSync(await file.path()));
  const text = lines.join("").replaceAll(/\s+/g, " ");
  check("the PDF has the chords of the chart as text", /G♭C♭D♭E♭m/.test(text) && ["4/4", "120", "Page 1 of 1"].every((part) => text.includes(part)), text);
  check("letters that its font lacks are printed as pictures, without a warning", pictures >= 1 && !text.includes("?"), { text, pictures });

  await tool("Transpose");
  await button("Capo: up").click();
  await page.waitForTimeout(700);
  await page.goto(`${app.base}/song/${KEYS}/explore`);
  check("Explore says that it shows the sound and not the shapes", await page.getByText(/chords as they sound/).waitFor({ timeout: 15_000 }).then(() => true, () => false));
  await sweep("Explore with a capo", page);
}

async function focus(app: AppServer, page: Page) {
  section("The focus stays where the person was");
  const { open, level, button, lane, tool } = kitFor(app, page);
  await open(PLAIN);
  await level("Deep");
  const kept = async (what: string, wanted: string | RegExp) => {
    await page.waitForTimeout(120);
    const now = await focused(page);
    check(what, typeof wanted === "string" ? now === wanted : wanted.test(now), now);
  };
  const somewhere = /^(?!nothing$)/;
  const press = async (name: string | RegExp) => {
    await button(name).first().focus();
    await page.keyboard.press("Enter");
  };
  await press("Export");
  await page.keyboard.press("Escape");
  await kept("after Escape in Export", "Export");
  await press("Export");
  await press("Cancel");
  await kept("after Cancel in Export", "Export");
  await lane("combined").nth(2).click();
  await page.keyboard.press("Shift+?");
  await page.keyboard.press("Escape");
  await kept("after Escape in the shortcuts", "the chosen chord");
  await page.keyboard.press("Enter");
  await page.keyboard.type("Dm");
  await page.keyboard.press("Enter");
  await kept("after typing over a chord", "the chosen chord");
  await page.keyboard.press("Enter");
  await page.keyboard.press("Escape");
  await kept("after Escape in the name field", "the chosen chord");
  await press(/^Go back to/);
  await kept("after going back to what was heard", somewhere);
  await press("Undo");
  await page.keyboard.press("Enter");
  await page.keyboard.press("Enter");
  await kept("on Undo when nothing is left to undo", "Undo");
  await press("Mixer");
  await press("Close the mixer");
  await kept("after closing the mixer", "Mixer");
  await press("Song tools");
  await press("Close the song tools");
  await kept("after closing the song tools", "Song tools");
  await tool("Sections");
  await page.getByLabel("Name", { exact: true }).fill("Verse");
  await button("Add the section").click();
  await press(/^Remove/);
  await kept("after removing a section", somewhere);
  await button("Close the song tools").click();

  await page.setViewportSize({ width: 800, height: 900 });
  await press(/Details/);
  await page.waitForTimeout(300);
  await page.keyboard.press("Escape");
  await kept("after closing the sheet", /Details/);
  await page.setViewportSize({ width: 1440, height: 900 });

  // Last, because the page does not know that the field has been taken out.
  await tool("Bars and tempo");
  const fields = () => page.locator("aside input:not([type=radio]):not([type=checkbox])").evaluateAll((all) => all.map((el) => (el as HTMLInputElement).value).join(" "));
  const bar = page.getByLabel("From bar").first();
  await bar.focus();
  await bar.evaluate((el) => el.remove());
  const [values, chords] = [await fields(), await lane("combined").count()];
  await page.keyboard.type("s2 7", { delay: 40 });
  check("a field that goes away while typing leaves the others as they are", values !== "" && (await fields()) === values && (await lane("combined").count()) === chords, [values, await fields(), await focused(page)]);
}

async function layout(app: AppServer, page: Page) {
  section("Between a phone and a full window");
  const { open, level, button, lane } = kitFor(app, page);
  await open(PLAIN);
  const boxOf = async (what: ReturnType<typeof lane>) => (await what.first().boundingBox())!;
  for (const [width, height] of [[720, 450], [720, 900], [768, 1024], [820, 600], [960, 600], [1024, 768], [1100, 800]] as const) {
    await page.setViewportSize({ width, height });
    for (const detail of ["Simple", "Deep"] as const) {
      await level(detail);
      await page.evaluate(() => scrollTo(0, 0));
      await page.waitForTimeout(150);
      const [slider, player, mixer, tools, chord] = [
        await boxOf(page.getByLabel("Playback position")), await boxOf(page.locator("section[aria-label=Player]")), await boxOf(button("Mixer")),
        await boxOf(page.getByRole("group", { name: "Chart tools" })), await boxOf(lane("combined")),
      ];
      const wide = await page.evaluate(() => document.documentElement.scrollWidth - innerWidth);
      const fits = wide <= 0 && slider.width >= 110 && mixer.x + mixer.width <= width && chord.y + chord.height <= player.y && tools.height < 90;
      check(`${width} x ${height}, ${detail}: everything fits, and the first chords are in view`, fits, { wide, slider, mixer, chord, player, tools });
    }
    await button("Song tools").click();
    await page.waitForTimeout(400);
    const plus = await boxOf(button("Transpose: up"));
    check(`${width} x ${height}: the song tools fit`, plus.x + plus.width <= width - 8, plus);
    if (width === 720 || width === 1024) await sweep(`${width} x ${height} with song tools`, page);
    await button(/^Close/).first().click();
  }
  await page.setViewportSize({ width: 1440, height: 900 });

  await open(NARROW);
  await level("Simple");
  // Every part of a narrow chord can be clicked while a chord beside it is chosen.
  const narrow = lane("combined").nth(2);
  for (const side of [1, 3]) {
    const missed: number[] = [];
    for (const share of [0.08, 0.3, 0.5, 0.7, 0.92]) {
      await lane("combined").nth(side).click();
      const box = await boxOf(narrow);
      await page.mouse.click(box.x + box.width * share, box.y + box.height / 2);
      if ((await narrow.getAttribute("aria-current")) !== "true") missed.push(share);
    }
    check(`a narrow chord can be clicked while the one ${side === 1 ? "before" : "after"} it is chosen`, missed.length === 0, missed);
  }

  for (const theme of ["light", "dark"]) {
    await page.evaluate((name) => localStorage.setItem("fern-theme", name), theme);
    await open(PLAIN);
    await level("Deep");
    await button("Loop").click();
    await button("Mixer").click();
    await button("Mute Bass").first().click();
    await sweep(`Deep with loop and mixer, ${theme}`, page);
  }
}

async function leaving(app: AppServer, page: Page) {
  section("Leaving Listen");
  const { open, button } = kitFor(app, page);
  const errors: string[] = [];
  page.on("pageerror", (e) => errors.push(String(e)));
  for (let i = 0; i < 8; i++) {
    await open(PLAIN);
    if (i % 2) await button("Play").click();
    await page.waitForTimeout(80 * i);
    await page.getByRole("link", { name: "Library" }).click();
    await page.waitForURL(/library/);
  }
  check("eight visits end without a script error", errors.length === 0, errors);
}

/** Half a second of near silence as a WAV file. Another `salt` makes another file. */
function wave(salt = 0): Uint8Array<ArrayBuffer> {
  const samples = 22_050;
  const bytes = new Uint8Array(44 + samples * 2);
  const view = new DataView(bytes.buffer);
  const text = (at: number, letters: string) => [...letters].forEach((letter, i) => view.setUint8(at + i, letter.charCodeAt(0)));
  text(0, "RIFF");
  view.setUint32(4, 36 + samples * 2, true);
  text(8, "WAVEfmt ");
  view.setUint32(16, 16, true);
  for (const [at, value] of [[20, 1], [22, 1], [32, 2], [34, 16]] as const) view.setUint16(at, value, true);
  view.setUint32(24, 44_100, true);
  view.setUint32(28, 88_200, true);
  text(36, "data");
  view.setUint32(40, samples * 2, true);
  view.setInt16(44, salt, true);
  return bytes;
}
