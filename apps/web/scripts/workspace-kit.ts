/** What the checks of the song page share: how to report, and how to do what a person does. */
import type { Page } from "playwright-core";
import type { ChartEdits } from "../../../contracts/project.ts";
import type { AppServer } from "./song-kit.ts";

let failed = 0;
export const failures = () => failed;
export function check(name: string, ok: unknown, detail: unknown = ""): void {
  if (!ok) failed += 1;
  console.log(`${ok ? "ok  " : "FAIL"} ${name}${ok || detail === "" ? "" : `  -> ${JSON.stringify(detail)}`}`);
}
export const section = (name: string) => console.log(`\n${name}`);

/** Errors of all pages that are watched. */
export const problems: string[] = [];
export const watched = (page: Page) => {
  page.on("pageerror", (e) => problems.push(String(e)));
  page.on("console", (m) => m.type() === "error" && !/Failed to load resource|ERR_CONNECTION/.test(m.text()) && problems.push(m.text().slice(0, 300)));
  return page;
};

export type Kit = ReturnType<typeof kitFor>;

/** Actions on the song page. They go to `page` unless another one is named. */
export function kitFor(app: AppServer, page: Page) {
  const open = async (id: string, on: Page = page) => {
    await on.goto(`${app.base}/song/${id}`);
    await on.locator("[data-chord]").first().waitFor({ timeout: 60_000 });
  };
  const lane = (name: string, on: Page = page) => on.locator(`[data-lane=${name}] [data-chord]`);
  /** Accessible names, such as "C major seven, bar 1, beat 1, 4 beats". */
  const spoken = (name = "combined", on: Page = page) => lane(name, on).evaluateAll((all) => all.map((el) => el.getAttribute("aria-label")!));
  const seconds = (on: Page = page) => on.getByLabel("Playback position").inputValue().then(Number);
  const level = (name: "Simple" | "Standard" | "Deep") => page.getByRole("radio", { name }).check();
  const mode = (name: "Timeline" | "Chart") => page.getByRole("radio", { name, exact: true }).check();
  const button = (name: string | RegExp, on: Page = page) => on.getByRole("button", { name, exact: typeof name === "string" });
  const tool = async (name: string) => {
    if (!(await page.getByRole("heading", { name: "Song tools" }).isVisible())) await button("Song tools").click();
    const heading = page.getByRole("heading", { name });
    if (!(await heading.evaluate((h) => h.closest("details")!.open))) await heading.click();
  };
  const seen = (text: string | RegExp, on: Page = page, timeout = 5000) => on.getByText(text).first().waitFor({ timeout }).then(() => true, () => false);
  const savedEdits = async (id: string) => (await (await fetch(`${app.base}/api/projects/${id}/edits`)).json()) as ChartEdits;
  const saved = async (id: string, revision: number) => {
    for (let i = 0; i < 40; i++) {
      const edits = await savedEdits(id);
      if (edits.revision >= revision) return edits;
      await page.waitForTimeout(100);
    }
    return savedEdits(id);
  };
  /** Milliseconds from an action until something is true in the page, looked at on every frame. */
  const timed = async (act: () => Promise<unknown>, done: string) => {
    await page.evaluate((code) => {
      const test = new Function(`return ${code}`);
      const w = window as unknown as { began: number; took: number | null };
      w.took = null;
      for (const kind of ["pointerdown", "keydown", "change"]) addEventListener(kind, () => (w.began = performance.now()), { capture: true, once: true });
      const look = () => (w.began && test() ? (w.took = performance.now() - w.began) : requestAnimationFrame(look));
      w.began = 0;
      look();
    }, done);
    await act();
    return page.waitForFunction(() => (window as unknown as { took: number | null }).took, null, { timeout: 5000 }).then((h) => h.jsonValue() as Promise<number>, () => Infinity);
  };
  return { open, lane, spoken, seconds, level, mode, button, tool, seen, savedEdits, saved, timed };
}

/** Words with less contrast than WCAG AA asks for, with their ratio. */
export const faintWords = (on: Page): Promise<string[]> =>
  on.evaluate(() => {
    type Color = [number, number, number, number];
    const pen = document.createElement("canvas").getContext("2d", { willReadFrequently: true })!;
    const read = (css: string): Color => {
      pen.clearRect(0, 0, 1, 1);
      pen.fillStyle = css;
      pen.fillRect(0, 0, 1, 1);
      const [r, g, b, a] = pen.getImageData(0, 0, 1, 1).data;
      return [r!, g!, b!, a! / 255];
    };
    const over = (top: Color, under: Color) => [0, 1, 2].map((i) => top[i]! * top[3] + under[i]! * (1 - top[3])).concat(1) as Color;
    const light = (c: Color) => {
      const [r, g, b] = c.slice(0, 3).map((v) => ((v /= 255) <= 0.04045 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4)) as [number, number, number];
      return 0.2126 * r + 0.7152 * g + 0.0722 * b;
    };
    const faint = new Set<string>();
    const words = document.createTreeWalker(document.body, NodeFilter.SHOW_TEXT);
    while (words.nextNode()) {
      const el = words.currentNode.parentElement!;
      const text = words.currentNode.textContent!.trim();
      if (!text || !el.checkVisibility({ visibilityProperty: true, opacityProperty: true }) || el.closest(".vh, script, style, option, [inert], :disabled, [aria-disabled=true]")) continue;
      if (el.getBoundingClientRect().width < 2) continue;
      const layers: Color[] = [];
      let opacity = 1;
      for (let at: Element | null = el; at; at = at.parentElement) {
        const style = getComputedStyle(at);
        opacity *= Number(style.opacity);
        layers.push(read(style.backgroundColor));
        if (layers.at(-1)![3] === 1) break;
      }
      const under = layers.reduceRight((sum, layer) => over(layer, sum), [255, 255, 255, 1] as Color);
      const { color, fontSize, fontWeight } = getComputedStyle(el);
      const own = read(color);
      const [a, b] = [light(over([own[0], own[1], own[2], own[3] * opacity], under)), light(under)].sort((x, y) => y - x) as [number, number];
      const size = parseFloat(fontSize);
      const ratio = (a + 0.05) / (b + 0.05);
      if (ratio < (size >= 24 || (size >= 18.66 && Number(fontWeight) >= 700) ? 3 : 4.5)) faint.add(`${text.slice(0, 24)} ${ratio.toFixed(2)}`);
    }
    return [...faint];
  });

/** Names, sizes, contrast, headings and landmarks of all that is on the page now. */
export async function sweep(where: string, on: Page, least = 24): Promise<void> {
  const found = await on.evaluate((smallest) => {
    const visible = (el: Element) => (el as HTMLElement).checkVisibility({ visibilityProperty: true }) && el.getBoundingClientRect().width > 1 && !el.closest("[inert]");
    const controls = [...document.querySelectorAll("a[href], button, input, select, summary, [role=slider]")].filter(visible);
    const nameOf = (el: Element) => (el.getAttribute("aria-label") ?? (el as HTMLInputElement).labels?.[0]?.textContent ?? el.textContent ?? "").trim();
    const small = controls.filter((el) => {
      // A label around a control can be pressed too. One above it adds nothing.
      const { width, height } = (el.closest("label") ?? el).getBoundingClientRect();
      // Words explained inside a sentence, and chords as wide as they are long in time, are exempt (WCAG 2.5.8).
      return !el.closest("p, li, h4, dl") && !(el as HTMLElement).dataset.chord && Math.min(width, height) < smallest;
    });
    const levels = [...document.querySelectorAll("h1, h2, h3, h4")].filter((h) => (h as HTMLElement).checkVisibility()).map((h) => Number(h.tagName[1]));
    const ids = [...document.querySelectorAll("[id]")].map((el) => el.id);
    return {
      nameless: controls.filter((el) => !nameOf(el)).map((el) => el.outerHTML.slice(0, 90)),
      small: small.map((el) => `${nameOf(el).slice(0, 30)} ${Math.round(el.getBoundingClientRect().width)}x${Math.round(el.getBoundingClientRect().height)}`),
      wide: document.documentElement.scrollWidth - document.documentElement.clientWidth,
      h1: document.querySelectorAll("h1").length,
      mains: document.querySelectorAll("main").length,
      jumps: levels.filter((l, i) => i > 0 && l > levels[i - 1]! + 1),
      twice: ids.filter((id, i) => ids.indexOf(id) !== i),
      nested: document.querySelectorAll("button button, a button, button a, label button").length,
      tabStops: document.querySelectorAll("[data-chord][tabindex='0']").length,
    };
  }, least);
  // A chord that is still unfolding is fainter than it will be.
  await on.evaluate(() => Promise.all(document.getAnimations().filter((a) => a.effect?.getTiming().iterations !== Infinity).map((a) => a.finished.catch(() => {}))));
  const faint = await faintWords(on);
  const fine = !faint.length && !found.nameless.length && !found.small.length && found.wide <= 0 && found.h1 === 1 && found.mains === 1 && !found.jumps.length && !found.twice.length && !found.nested;
  check(`${where}: names, sizes, contrast, headings and landmarks are right`, fine, { ...found, faint });
}
