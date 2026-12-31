import { useState } from "react";
import type { Selection, Stretch } from "../../../lib/selection.ts";
import c from "../../shell/controls.module.css";
import { useWs } from "../useWorkspace.ts";
import s from "./Panel.module.css";

/** Why an edit was refused, right where it was asked for. */
export function Message({ text }: { text: string | null }) {
  return (
    <p className={s.message} role="alert">
      {text}
    </p>
  );
}

/**
 * From one bar to another. It starts from the bars that are chosen in the chart
 * and follows them until a number is typed. `to` says where a single chosen
 * chord leads: to the end of the song, or only as far as that bar.
 */
export function useBarRange(to: "song" | "bar") {
  const { index, selection, event } = useWs();
  const { bars, durationSec } = index.chart;
  const at = selection.range ?? { start: event?.start ?? 0, end: event?.end ?? durationSec };
  const start = index.bar(at.start)?.number ?? 1;
  const last = bars.at(-1)?.number ?? 1;
  const end = selection.range || to === "bar" ? (index.bar(at.end - 0.01)?.number ?? start) : last;

  const [typed, setTyped] = useState<{ for: Selection; from: string; to: string } | null>(null);
  const now = typed?.for === selection ? typed : { for: selection, from: String(start), to: String(end) };
  const set = (change: { from?: string; to?: string }) => setTyped({ ...now, ...change });

  const [a, b] = [bars.find((bar) => bar.number === Number(now.from)), bars.findLast((bar) => bar.number === Number(now.to))];
  const fine = now.from.trim() !== "" && now.to.trim() !== "" && a && b && b.start >= a.start;
  const stretch: Stretch | null = fine ? { start: a.start, end: bars[b.index + 1]?.start ?? durationSec } : null;
  const problem = `Choose bars from ${bars[0]?.number ?? 1} to ${last}, the first one before the last.`;
  return { index, from: now.from, to: now.to, set, stretch, problem, first: bars[0]?.number ?? 1, last };
}

export function BarRange({ range }: { range: ReturnType<typeof useBarRange> }) {
  const field = (label: string, value: string, change: (value: string) => void) => (
    <label>
      {label}
      <input className={c.field} type="number" inputMode="numeric" min={range.first} max={range.last} value={value} onChange={(e) => change(e.target.value)} />
    </label>
  );
  return (
    <>
      {field("From bar", range.from, (from) => range.set({ from }))}
      {field("to bar", range.to, (to) => range.set({ to }))}
    </>
  );
}
