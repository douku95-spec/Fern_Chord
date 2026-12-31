import type { ChartEvent } from "@fern/chart";
import type { DetailLevel } from "../../../../../contracts/evidence.ts";
import { bassOf } from "../../../lib/shown.ts";
import { Signed } from "../../ChordName.tsx";
import s from "./Timeline.module.css";

const HEIGHT = 32;
const TOP = 9;
const BOTTOM = 22;

/** Lowest and highest root of a lane, so the line keeps its shape while only a part of it is drawn. */
export function rootRange(events: readonly ChartEvent[]): { low: number; high: number } {
  let [low, high] = [Infinity, -Infinity];
  for (const event of events) {
    const midi = bassOf(event)?.note.midi;
    if (midi === undefined) continue;
    low = Math.min(low, midi);
    high = Math.max(high, midi);
  }
  return { low, high };
}

interface Props {
  events: readonly ChartEvent[];
  range: { low: number; high: number };
  detail: DetailLevel;
  pps: number;
}

/**
 * The bass note under each chord, drawn as a root: it drops from the base of
 * the leaf, runs along, and bends to the next pitch. Higher on screen is higher
 * in pitch, within the lane.
 */
export function RootLine({ events, range: { low, high }, detail, pps }: Props) {
  const origin = (events[0]?.start ?? 0) * pps;
  const width = (events.at(-1)?.end ?? 0) * pps - origin;
  const points = events.flatMap((event) => {
    const note = bassOf(event)?.note;
    if (!note) return [];
    const text = detail === "deep" ? note.name : note.name.replace(/-?\d+$/, "");
    const x = event.start * pps - origin;
    const end = event.end * pps - origin;
    const room = end - x - 16;
    const wide = [...text].reduce((sum, c) => sum + (/[♭♯]/.test(c) ? 5.4 : 7.6), 0);
    return [{ id: event.id, midi: note.midi, text: room >= wide ? text : "", x, end, after: x + (room >= wide ? 14 + wide : 8) }];
  });
  const y = (midi: number) => (high === low ? (TOP + BOTTOM) / 2 : BOTTOM - ((midi - low) / (high - low)) * (BOTTOM - TOP));

  let path = "";
  points.forEach((p, i) => {
    const here = y(p.midi);
    path += `M${p.x + 4} 0V${here - 4}q0 4 4 4`;
    const next = points[i + 1];
    if (next && Math.abs(next.x - p.end) < 1) {
      const there = y(next.midi);
      const bend = Math.max(p.after, next.x - 22);
      const middle = (bend + next.x) / 2;
      path += `M${p.after} ${here}H${bend}C${middle} ${here} ${middle} ${there} ${next.x + 4} ${there}`;
    } else if (p.end - 8 > p.after) path += `M${p.after} ${here}H${p.end - 8}`;
  });

  return (
    <div className={s.roots} aria-hidden="true" style={{ left: origin }}>
      {points.length > 0 && (
        <>
          <svg width={width} height={HEIGHT} viewBox={`0 0 ${width} ${HEIGHT}`}>
            <path d={path} />
          </svg>
          {points.map(
            (p) =>
              p.text && (
                <span key={p.id} style={{ left: p.x + 11, top: y(p.midi) }}>
                  <Signed text={p.text} />
                </span>
              ),
          )}
        </>
      )}
    </div>
  );
}
