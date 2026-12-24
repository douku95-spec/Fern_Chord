/**
 * Reads app/tokens.css and checks every text and background pair in both themes
 * (4.5:1), every mark against what it sits on (3:1), and that the function
 * colours stay apart for colour-blind readers. Exits 1 on a failure.
 */
import { readFileSync } from "node:fs";
import path from "node:path";

type Rgb = [number, number, number];
type Theme = Record<string, string>;

const css = readFileSync(path.join(import.meta.dirname, "../app/tokens.css"), "utf8");

function themeTokens(name: string): Theme {
  const start = css.indexOf(`[data-theme="${name}"] {`);
  const block = css.slice(start, css.indexOf("\n}", start));
  return Object.fromEntries([...block.matchAll(/--([\w-]+):\s*(#[0-9a-f]{6});/gi)].map((m) => [m[1]!, m[2]!]));
}

const linear = (hex: string): Rgb => {
  const channel = (i: number) => {
    const c = parseInt(hex.slice(i, i + 2), 16) / 255;
    return c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4;
  };
  return [channel(1), channel(3), channel(5)];
};
const luminance = ([r, g, b]: Rgb) => 0.2126 * r + 0.7152 * g + 0.0722 * b;
const ratio = (a: string, b: string) => {
  const [x, y] = [luminance(linear(a)), luminance(linear(b))];
  return (Math.max(x, y) + 0.05) / (Math.min(x, y) + 0.05);
};

const fills = ["fn-tonic-fill", "fn-subdominant-fill", "fn-dominant-fill", "fn-other-fill"];
const canvases = ["bg", "surface", "raised"];
const functions = ["fn-tonic", "fn-subdominant", "fn-dominant", "fn-other"];

const textPairs: [string[], string[]][] = [
  [["text"], [...canvases, "primary-soft", ...fills]],
  [["text-muted"], [...canvases, "primary-soft"]],
  [["primary", "live", "warm"], canvases],
  [["on-primary"], ["primary"]],
];
const markPairs: [string[], string[]][] = [
  [["line-strong", "focus", "root-line"], canvases],
  [["primary", "live", "warm"], [...canvases, ...fills]],
  [["wave", "wave-played"], ["bg"]],
  [functions, canvases],
  ...functions.map((f): [string[], string[]] => [[f], [`${f}-fill`]]),
];

/** Machado, Oliveira and Fernandes (2009), full severity, in linear RGB. */
const vision: Record<string, Rgb[]> = {
  full: [[1, 0, 0], [0, 1, 0], [0, 0, 1]],
  protan: [[0.152286, 1.052583, -0.204868], [0.114503, 0.786281, 0.099216], [-0.003882, -0.048116, 1.051998]],
  deutan: [[0.367322, 0.860646, -0.227968], [0.280085, 0.672501, 0.047413], [-0.01182, 0.04294, 0.968881]],
  tritan: [[1.255528, -0.076749, -0.178779], [-0.078411, 0.930809, 0.147602], [0.004733, 0.691367, 0.3039]],
};
function oklab(hex: string, kind: string): Rgb {
  const c = linear(hex);
  const [r, g, b] = vision[kind]!.map((row) => Math.min(1, Math.max(0, row[0] * c[0] + row[1] * c[1] + row[2] * c[2]))) as Rgb;
  const l = Math.cbrt(0.4122214708 * r + 0.5363325363 * g + 0.0514459929 * b);
  const m = Math.cbrt(0.2119034982 * r + 0.6806995451 * g + 0.1073969566 * b);
  const s = Math.cbrt(0.0883024619 * r + 0.2817188376 * g + 0.6299787005 * b);
  return [
    0.2104542553 * l + 0.793617785 * m - 0.0040720468 * s,
    1.9779984951 * l - 2.428592205 * m + 0.4505937099 * s,
    0.0259040371 * l + 0.7827717662 * m - 0.808675766 * s,
  ];
}
const distance = (a: string, b: string, kind: string) => {
  const [x, y] = [oklab(a, kind), oklab(b, kind)];
  return 100 * Math.hypot(x[0] - y[0], x[1] - y[1], x[2] - y[2]);
};

let failed = 0;
function check(theme: Theme, pairs: [string[], string[]][], minimum: number, title: string) {
  const rows = pairs.flatMap(([fronts, backs]) =>
    fronts.flatMap((f) =>
      backs.map((b) => {
        if (!theme[f] || !theme[b]) throw new Error(`Missing token: ${f} or ${b}`);
        return { pair: `${f} on ${b}`, value: ratio(theme[f], theme[b]) };
      }),
    ),
  );
  rows.sort((a, b) => a.value - b.value);
  const low = rows.filter((r) => r.value < minimum);
  failed += low.length;
  console.log(`  ${title}: ${rows.length} pairs, ${low.length} below ${minimum}:1`);
  for (const r of rows.slice(0, Math.max(3, low.length))) console.log(`    ${r.value.toFixed(2)}  ${r.pair}${r.value < minimum ? "  FAIL" : ""}`);
  if (process.argv.includes("--all")) for (const r of rows.slice(Math.max(3, low.length))) console.log(`    ${r.value.toFixed(2)}  ${r.pair}`);
}

for (const name of ["dark", "light"]) {
  const theme = themeTokens(name);
  console.log(`\n${name} theme`);
  check(theme, textPairs, 4.5, "Text");
  check(theme, markPairs, 3, "Marks");
  for (const [kind, minimum] of [["full", 15], ["protan", 8], ["deutan", 8], ["tritan", 8]] as const) {
    const pairs = functions.flatMap((a, i) => functions.slice(i + 1).map((b) => ({ pair: `${a} / ${b}`, value: distance(theme[a]!, theme[b]!, kind) })));
    const worst = pairs.reduce((a, b) => (b.value < a.value ? b : a));
    if (worst.value < minimum) failed += 1;
    console.log(`  Function colours, ${kind}: closest ${worst.value.toFixed(1)} (needs ${minimum})  ${worst.pair}${worst.value < minimum ? "  FAIL" : ""}`);
  }
}
console.log(failed ? `\n${failed} checks failed` : "\nAll checks pass");
process.exit(failed ? 1 : 0);
