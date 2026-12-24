import { readFileSync } from "node:fs";
import { emptyEdits, eventAt, laneOf, type Chart, type ChartEdits, type ChartEvent, type EditResult, type Evidence, type LaneName } from "../src/index.ts";

/** Evidence the worker made from the benchmark's dev songs, kept here so a new worker does not change the tests. */
export function devEvidence(name: "jazz" | "prog" | "math" | "pop"): Evidence {
  return JSON.parse(readFileSync(new URL(`./evidence/dev-${name}-1.json`, import.meta.url), "utf8")) as Evidence;
}

/** What the worker has written after the quick pass only. */
export function sketchOnly(evidence: Evidence): Evidence {
  return { ...evidence, sketches: evidence.sketches.slice(0, 1), stems: null, notes: null };
}

export function must(result: EditResult): ChartEdits {
  if (!result.ok) throw new Error(result.message);
  return result.edits;
}

export function edits(changes: Partial<ChartEdits> = {}): ChartEdits {
  return { ...emptyEdits(), ...changes };
}

export function at(chart: Chart, time: number, lane: LaneName = "combined"): ChartEvent {
  return eventAt(chart, lane, time)!;
}

/** "Dm7@0 G7@4": names with the time they start. */
export function outline(chart: Chart, lane: LaneName = "combined"): string {
  return laneOf(chart, lane)!.events.map((e) => `${e.label.plain}@${Math.round(e.start * 100) / 100}`).join(" ");
}

/** Throws unless the lanes tile the song: back to back, no overlap, nothing thinner than half a beat but the engine's own. */
export function checkTiling(chart: Chart): void {
  for (const { name, events } of chart.lanes) {
    events.forEach((e, i) => {
      const before = i ? events[i - 1]!.end : 0;
      if (Math.abs(e.start - before) > 1e-6) throw new Error(`${name}: gap or overlap at ${e.start}`);
      if (e.edited && e.beats < 0.49) throw new Error(`${name}: edited sliver at ${e.start}`);
    });
    if (Math.abs(events.at(-1)!.end - chart.durationSec) > 1e-6) throw new Error(`${name}: stops at ${events.at(-1)!.end}`);
  }
}
