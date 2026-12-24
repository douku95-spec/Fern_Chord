/**
 * Writes public/audio/player-worklet.js: the stretch core from npm, the
 * renderer and the worklet in one plain script, so the browser loads a single
 * local file. Run it after changing one of the PARTS below or updating
 * signalsmith-stretch:
 *
 *   node apps/web/lib/audio/build-worklet.ts
 */
import { readFileSync, writeFileSync } from "node:fs";
import { createRequire, stripTypeScriptTypes } from "node:module";
import path from "node:path";
import type { StretchCore } from "./renderer.ts";

const here = import.meta.dirname;
export const WORKLET_FILE = path.join(here, "../../public/audio/player-worklet.js");
const PARTS = ["protocol.ts", "time-map.ts", "renderer.ts", "resampler.ts", "worklet.ts"];

const LICENSE = `/*
 * Made by apps/web/lib/audio/build-worklet.ts. Do not edit.
 *
 * Contains Signalsmith Stretch (https://signalsmith-audio.co.uk/code/stretch/).
 *
 * MIT License
 *
 * Copyright (c) 2022 Geraint Luff / Signalsmith Audio Ltd.
 *
 * Permission is hereby granted, free of charge, to any person obtaining a copy
 * of this software and associated documentation files (the "Software"), to deal
 * in the Software without restriction, including without limitation the rights
 * to use, copy, modify, merge, publish, distribute, sublicense, and/or sell
 * copies of the Software, and to permit persons to whom the Software is
 * furnished to do so, subject to the following conditions:
 *
 * The above copyright notice and this permission notice shall be included in all
 * copies or substantial portions of the Software.
 *
 * THE SOFTWARE IS PROVIDED "AS IS", WITHOUT WARRANTY OF ANY KIND, EXPRESS OR
 * IMPLIED, INCLUDING BUT NOT LIMITED TO THE WARRANTIES OF MERCHANTABILITY,
 * FITNESS FOR A PARTICULAR PURPOSE AND NONINFRINGEMENT. IN NO EVENT SHALL THE
 * AUTHORS OR COPYRIGHT HOLDERS BE LIABLE FOR ANY CLAIM, DAMAGES OR OTHER
 * LIABILITY, WHETHER IN AN ACTION OF CONTRACT, TORT OR OTHERWISE, ARISING FROM,
 * OUT OF OR IN CONNECTION WITH THE SOFTWARE OR THE USE OR OTHER DEALINGS IN THE
 * SOFTWARE.
 */
`;

/** The WebAssembly module's own factory, without the package's node and worklet around it. */
function stretchSource(): string {
  const source = readFileSync(createRequire(import.meta.url).resolve("signalsmith-stretch"), "utf8").replaceAll("\r\n", "\n");
  const start = source.indexOf("var SignalsmithStretch = (() => {");
  const end = source.indexOf("if (typeof exports === 'object'");
  if (start < 0 || end < start) throw new Error("signalsmith-stretch changed its layout. Update stretchSource() in build-worklet.ts.");
  return source.slice(start, end).trim().replace("var SignalsmithStretch =", "const createStretchCore =");
}

export function buildWorklet(): string {
  const parts = PARTS.map((file) => {
    const code = stripTypeScriptTypes(readFileSync(path.join(here, file), "utf8").replaceAll("\r\n", "\n"));
    return code.replace(/^import .*$/gm, "").replace(/^export (?=\w)/gm, "").replace(/[ \t]+$/gm, "").replace(/\n{3,}/g, "\n\n").trim();
  });
  return [LICENSE, stretchSource(), ...parts, ""].join("\n");
}

/** For the tests in Node. */
export async function loadStretchCore(): Promise<StretchCore> {
  const create = new Function(`${stretchSource()}\nreturn createStretchCore;`)() as () => Promise<StretchCore>;
  const core = await create();
  core._main();
  return core;
}

if (import.meta.main) {
  writeFileSync(WORKLET_FILE, buildWorklet());
  console.log(`Wrote ${WORKLET_FILE}`);
}
