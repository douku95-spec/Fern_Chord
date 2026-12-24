/**
 * Runs the built page in a real browser: keyboard, mouse, themes, widths and
 * names for screen readers, then saves screenshots to docs/.
 * Build first. Pass --shots to skip the checks.
 */
import { spawn } from "node:child_process";
import { mkdirSync, writeFileSync } from "node:fs";
import path from "node:path";
import { setTimeout as wait } from "node:timers/promises";
import { openPage, until } from "./cdp.ts";

const web = path.join(import.meta.dirname, "..");
const docs = path.join(web, "docs");
const PORT = 4317;
const url = `http://127.0.0.1:${PORT}/`;

const server = spawn(process.execPath, [path.join(web, "../../node_modules/next/dist/bin/next"), "start", "-H", "127.0.0.1", "-p", String(PORT)], { cwd: web, stdio: "ignore" });
const page = await openPage().catch((e) => {
  server.kill();
  throw e;
});
const { send, evaluate, errors } = page;

let failed = 0;
const check = (name: string, ok: boolean, detail: unknown = "") => {
  if (!ok) failed += 1;
  console.log(`${ok ? "ok  " : "FAIL"} ${name}${ok || detail === "" ? "" : `  -> ${JSON.stringify(detail)}`}`);
};

const size = (width: number, height: number) => send("Emulation.setDeviceMetricsOverride", { width, height, deviceScaleFactor: 1, mobile: false });
const KEYS: Record<string, [string, number, string?]> = { " ": ["Space", 32, " "], ArrowRight: ["ArrowRight", 39], ArrowLeft: ["ArrowLeft", 37], ArrowDown: ["ArrowDown", 40], ArrowUp: ["ArrowUp", 38], Tab: ["Tab", 9], End: ["End", 35], Home: ["Home", 36] };
async function press(key: string) {
  const [code, vk, text] = KEYS[key]!;
  await send("Input.dispatchKeyEvent", { type: text ? "keyDown" : "rawKeyDown", key, code, windowsVirtualKeyCode: vk, text });
  await send("Input.dispatchKeyEvent", { type: "keyUp", key, code, windowsVirtualKeyCode: vk });
  await wait(60);
}
async function click(selector: string) {
  const at = await evaluate<{ x: number; y: number } | null>(`(() => {
    const el = document.querySelector(${JSON.stringify(selector)});
    if (!el) return null;
    el.scrollIntoView({ block: "center", inline: "center" });
    const b = el.getBoundingClientRect();
    return { x: b.x + b.width / 2, y: b.y + b.height / 2 };
  })()`);
  if (!at) throw new Error(`Nothing to click: ${selector}`);
  for (const type of ["mousePressed", "mouseReleased"]) await send("Input.dispatchMouseEvent", { type, ...at, button: "left", clickCount: 1 });
  await wait(60);
}
const load = async () => {
  await send("Page.navigate", { url });
  await until(() => evaluate<boolean>(`document.readyState === "complete" && document.querySelectorAll("[data-chord]").length > 0 && document.querySelector("canvas")?.width > 300`), "page load");
  await evaluate(`document.fonts.ready.then(() => true)`);
  await wait(350);
};
const selected = () => evaluate<string>(`document.querySelector('[aria-current="true"][data-chord]')?.getAttribute("aria-label") ?? ""`);
const focused = () => evaluate<string>(`document.activeElement?.getAttribute("aria-label") ?? ""`);
const chordAt = (id: string) => evaluate<string>(`document.querySelector('[data-chord="${id}"]')?.getAttribute("aria-label") ?? ""`);
const count = (selector: string) => evaluate<number>(`document.querySelectorAll(${JSON.stringify(selector)}).length`);
const clockNow = () => evaluate<number>(`Number(document.querySelector('input[type="range"]').value)`);
const depth = (level: string) => click(`input[name="detail"][value="${level}"]`);
const setTheme = async (theme: string) => {
  if ((await evaluate(`document.documentElement.dataset.theme`)) !== theme) await evaluate(`[...document.querySelectorAll("header button")].at(-1).click()`);
  await wait(200);
};

async function runChecks() {
  await size(1440, 900);
  await load();

  check("opens on the PRD example", (await selected()) === "Bar 1, beat 1, C major 9", await selected());
  check("Guitar plays Em7 in bar 1", (await chordAt("guitar:0")) === "Bar 1, beat 1, E minor 7", await chordAt("guitar:0"));
  check("the bass holds C in bar 1", (await chordAt("bass:0")) === "Bar 1, beat 1, note C", await chordAt("bass:0"));
  check("five lanes at Deep", (await count("ol")) === 5);

  const tree = await send<{ nodes: any[] }>("Accessibility.getFullAXTree");
  const byId = new Map(tree.nodes.map((n) => [n.nodeId, n]));
  const target = tree.nodes.find((n) => n.name?.value === "Bar 5, beat 1, D minor 9");
  const parents: string[] = [];
  for (let n = target && byId.get(target.parentId); n; n = byId.get(n.parentId)) if (!n.ignored) parents.push(`${n.role.value}${n.name?.value ? `:${n.name.value}` : ""}`);
  check("chart reads as a list: bar 5, beat 1, D minor 9", parents[0] === "listitem" && parents[1]?.startsWith("list:Combined") === true, parents.slice(0, 3));
  const nameless = tree.nodes.filter((n) => !n.ignored && ["button", "radio", "slider", "switch", "image"].includes(n.role?.value) && !n.name?.value);
  check("every control has a name", nameless.length === 0, nameless.map((n) => n.role.value));

  await press("ArrowRight");
  check("right arrow selects the next chord from the page", (await selected()) === "Bar 2, beat 1, A minor 9", await selected());
  check("focus follows the selection", (await focused()) === "Bar 2, beat 1, A minor 9", await focused());
  check("focus is visible", (await evaluate<string>(`getComputedStyle(document.activeElement).outlineStyle + getComputedStyle(document.activeElement).outlineWidth`)) === "solid2px");
  await press("ArrowDown");
  check("down arrow moves to the guitar lane", (await focused()) === "Bar 2, beat 1, A minor 7", await focused());
  await press("End");
  check("End goes to the last chord of the lane", (await focused()).startsWith("Bar 16"), await focused());
  const inView = await evaluate<boolean>(`(() => { const b = document.activeElement.getBoundingClientRect(), v = document.activeElement.closest('section > div').getBoundingClientRect(); return b.left >= v.left + 119 && b.right <= v.right + 1; })()`);
  check("the focused chord scrolls into view", inView);
  await press("Home");
  await press("ArrowUp");
  check("Home then up returns to bar 1, combined", (await focused()) === "Bar 1, beat 1, C major 9", await focused());

  await press(" ");
  await wait(600);
  const moving = await clockNow();
  await press(" ");
  const stopped = await clockNow();
  await wait(300);
  check("Space starts the playhead", moving > 0.3, moving);
  check("Space stops it", Math.abs((await clockNow()) - stopped) < 0.11, [stopped, await clockNow()]);
  check("Space keeps the selected chord", (await selected()) === "Bar 1, beat 1, C major 9");

  await click('[data-chord="combined:4"]');
  check("a click selects a chord", (await selected()) === "Bar 4, beat 1, E minor 7", await selected());
  check("the player names the chord under the playhead", (await evaluate<string>(`document.querySelector("section[aria-label=Player] p").textContent`)).endsWith("E minor 7Bar 4, beat 1"), await evaluate(`document.querySelector("section[aria-label=Player] p").textContent`));
  check("and moves a paused playhead there", Math.abs((await clockNow()) - 8.6) < 0.11, await clockNow());

  await click('[data-chord="combined:0"]');
  await depth("simple");
  check("Simple shows triads in one lane", (await count("ol")) === 1 && (await chordAt("combined:0")) === "Bar 1, beat 1, C major", await chordAt("combined:0"));
  check("Simple folds the evidence away", (await count("aside table")) === 0);
  await press(" ");
  await wait(250);
  check("Space also plays from the depth control", (await clockNow()) > 0.1, await clockNow());
  await press(" ");
  await click("aside button[aria-expanded]");
  check("evidence opens on its own at Simple", (await count("aside table")) === 1);
  await depth("standard");
  check("Standard shows sevenths", (await chordAt("combined:0")) === "Bar 1, beat 1, C major 7", await chordAt("combined:0"));
  check("Standard shows slash basses", (await chordAt("combined:9")) === "Bar 7, beat 1, C major over E", await chordAt("combined:9"));
  await click('button[role="switch"]');
  check("instrument lanes open on their own at Standard", (await count("ol")) === 5);
  await depth("deep");
  check("Deep comes back complete", (await count("ol")) === 5 && (await chordAt("combined:0")) === "Bar 1, beat 1, C major 9");

  check("three alternates and the best fit are offered", (await count('input[name="reading"]')) === 4);
  await click('label:has(input[name="reading"]):nth-of-type(2)');
  check("an alternate changes the chart", (await chordAt("combined:0")) === "Bar 1, beat 1, E minor 7 over C, changed by you", await chordAt("combined:0"));
  await depth("simple");
  await depth("deep");
  check("the choice survives a change of level", (await chordAt("combined:0")).includes("E minor 7 over C"));
  await click("aside fieldset button");
  check("the best fit can be restored", (await chordAt("combined:0")) === "Bar 1, beat 1, C major 9");

  const background = () => evaluate<string>(`getComputedStyle(document.body).backgroundColor`);
  const dark = await background();
  await evaluate(`document.querySelectorAll("header button").length`);
  await click("header > button");
  const light = await background();
  check("the theme switches", dark === "rgb(14, 21, 18)" && light === "rgb(245, 241, 230)", [dark, light]);
  await load();
  check("the theme is kept after a reload", (await background()) === light);
  await setTheme("dark");

  await load();
  const stops: string[] = [];
  for (let i = 0; i < 24; i++) {
    await press("Tab");
    stops.push(await evaluate<string>(`(() => { const e = document.activeElement; return e === document.body ? "end" : (e.getAttribute("aria-label") || e.closest("label")?.innerText || e.innerText || e.tagName).split("\\n")[0].trim(); })()`));
    if (stops.at(-1) === "end") break;
  }
  check("Tab reaches everything once", new Set(stops).size === stops.length && ["Listen", "Deep", "Instrument lanes", "Play", "Playback position"].every((x) => stops.includes(x)), stops);
  console.log(`     tab order: ${stops.join(" > ")}`);

  await send("Emulation.setEmulatedMedia", { features: [{ name: "prefers-reduced-motion", value: "reduce" }] });
  await load();
  const animated = `document.getAnimations().filter((a) => a.effect.getComputedTiming().duration > 0).length`;
  await evaluate(`document.querySelector('input[value="simple"]').click()`);
  await evaluate(`new Promise((r) => requestAnimationFrame(r))`);
  const running = await evaluate<number>(animated);
  await evaluate(`document.querySelector('input[value="deep"]').click()`);
  check("reduced motion: nothing animates", running === 0 && (await evaluate<number>(animated)) === 0, running);
  await send("Emulation.setEmulatedMedia", { features: [] });

  for (const width of [1440, 1024, 390, 320]) {
    await size(width, 900);
    await load();
    for (const level of ["simple", "standard", "deep"]) {
      await depth(level);
      const wide = await evaluate<string[]>(`(() => {
        const d = document.documentElement;
        if (d.scrollWidth <= d.clientWidth) return [];
        return [d.scrollWidth + ">" + d.clientWidth];
      })()`);
      check(`${width} px, ${level}: no sideways page scroll`, wide.length === 0, wide);
      const clipped = await evaluate<string[]>(`[...document.querySelectorAll("[data-chord]")].filter((e) => { const n = e.lastElementChild.firstElementChild ?? e.lastElementChild; return n.getBoundingClientRect().right > e.getBoundingClientRect().right - 3; }).map((e) => e.dataset.chord + " " + e.getAttribute("aria-label"))`);
      check(`${width} px, ${level}: no chord name is cut off`, clipped.length === 0, clipped);
    }
    const small = await evaluate<string[]>(`[...document.querySelectorAll("button, label:has(input), input[type=range]")].map((e) => [e, e.getBoundingClientRect()]).filter(([, b]) => b.width < 24 || b.height < 24).map(([e, b]) => (e.getAttribute("aria-label") || e.innerText) + " " + Math.round(b.width) + "x" + Math.round(b.height))`);
    check(`${width} px: every target is at least 24 by 24`, small.length === 0, small);
    const overlap = await evaluate<string[]>(`(() => {
      const texts = [...document.querySelectorAll("aside h2, aside h3, aside p, aside dl, aside table, aside fieldset, main > div")].filter((e) => e.offsetWidth);
      return texts.filter((e) => e.scrollWidth > e.clientWidth + 1 && !e.closest("section[aria-labelledby=timeline-title]")).map((e) => e.className + " " + e.scrollWidth + ">" + e.clientWidth);
    })()`);
    check(`${width} px: text stays inside its box`, overlap.length === 0, overlap);
  }
  check("no console errors", errors.length === 0, errors.slice(0, 5));
}

async function shot(name: string, width: number, height: number, full: boolean) {
  await size(width, height);
  await load();
  if (full) {
    const tall = await evaluate<number>(`document.documentElement.scrollHeight`);
    await size(width, tall);
    await wait(150);
  }
  await wait(150);
  const { data } = await send<{ data: string }>("Page.captureScreenshot", { format: "png" });
  writeFileSync(path.join(docs, `${name}.png`), Buffer.from(data, "base64"));
}

async function runShots() {
  mkdirSync(docs, { recursive: true });
  for (const theme of ["dark", "light"]) {
    await size(1440, 900);
    await load();
    await setTheme(theme);
    await shot(`workspace-${theme}-1440`, 1440, 900, false);
    await shot(`workspace-${theme}-1024`, 1024, 768, true);
    await shot(`workspace-${theme}-390`, 390, 844, true);
  }
  await setTheme("dark");
  await size(1440, 900);
  for (const level of ["simple", "standard"]) {
    await load();
    await depth(level);
    await wait(400);
    const { data } = await send<{ data: string }>("Page.captureScreenshot", { format: "png" });
    writeFileSync(path.join(docs, `workspace-dark-1440-${level}.png`), Buffer.from(data, "base64"));
  }
}

try {
  await until(() => fetch(url).then((r) => r.ok, () => false), "server start");
  if (!process.argv.includes("--shots")) await runChecks();
  await runShots();
  console.log(failed ? `\n${failed} checks failed` : "\nAll checks pass");
} finally {
  await page.close();
  server.kill();
}
process.exit(failed ? 1 : 0);
