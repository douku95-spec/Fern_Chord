import type { ChartBar } from "@fern/chart";
import { memo, type PointerEvent, useRef, useState } from "react";
import type { ChartIndex } from "../../../lib/chart-index.ts";
import type { Deck } from "../../../lib/deck.ts";
import type { Stretch } from "../../../lib/selection.ts";
import { Signed } from "../../ChordName.tsx";
import { usePlayer, useWs } from "../useWorkspace.ts";
import { LoopBand } from "./LoopBand.tsx";
import s from "./Timeline.module.css";

const DRAG_PX = 4;

/** Sections, keys and bars. Dragging along it sets the loop, a click moves the playhead. */
export function Ruler({ index, pps, near, deck }: { index: ChartIndex; pps: number; near: Stretch; deck: Deck }) {
  const { setLoop } = useWs();
  const loop = usePlayer(deck).loop;
  const [draft, setDraft] = useState<Stretch | null>(null);
  const from = useRef<{ x: number; time: number } | null>(null);
  const { sections } = index.chart;

  const timeAt = (e: PointerEvent) => (e.clientX - e.currentTarget.getBoundingClientRect().left) / pps;
  /** From beat to beat, and never empty. */
  const between = (a: number, b: number): Stretch => {
    const [start, end] = [index.nearestBeat(Math.min(a, b)), index.nearestBeat(Math.max(a, b))];
    return { start, end: end > start ? end : index.beatFrom(start, 1) };
  };

  return (
    <div className={s.row}>
      <div className={`${s.head} ${s.rulerHead}`} aria-hidden="true">
        {sections.length > 0 && <span>Section</span>}
        <span>Key</span>
        <span>Bar</span>
      </div>
      <div
        className={s.ruler}
        data-sections={sections.length > 0 || undefined}
        onPointerDown={(e) => {
          if (e.button !== 0 || (e.target as HTMLElement).closest("[role=slider]")) return;
          from.current = { x: e.clientX, time: timeAt(e) };
          // A finger here scrolls. It loops with the button, then drags the two ends.
          if (e.pointerType !== "touch") e.currentTarget.setPointerCapture(e.pointerId);
        }}
        onPointerMove={(e) => {
          if (!from.current || e.pointerType === "touch") return;
          if (draft || Math.abs(e.clientX - from.current.x) > DRAG_PX) setDraft(between(from.current.time, timeAt(e)));
        }}
        onPointerUp={(e) => {
          if (!from.current) return;
          if (draft) setLoop(draft);
          else deck.seek(timeAt(e));
          from.current = null;
          setDraft(null);
        }}
        onPointerCancel={() => {
          from.current = null;
          setDraft(null);
        }}
      >
        <Marks index={index} pps={pps} near={near} />
        <LoopBand index={index} pps={pps} loop={draft ?? loop} fixed={draft !== null} />
      </div>
    </div>
  );
}

const Marks = memo(function Marks({ index, pps, near }: { index: ChartIndex; pps: number; near: Stretch }) {
  const { bars, keys, sections } = index.chart;
  const first = Math.max(0, index.barIndex(near.start));
  const shown = bars.slice(first, index.barIndex(near.end) + 1);
  const longest = shown.reduce((sum, b) => sum + b.end - b.start, 0) / (shown.length || 1);
  // Bar numbers thin out as the bars get narrow.
  const every = [1, 2, 4, 8, 16, 32].find((n) => n * longest * pps >= 38) ?? 64;
  const beatWidth = (longest * pps) / (shown[0]?.beats.length || 4);
  /** A pickup is often too short for its time signature, which then stands at the first full bar. */
  const cramped = (bar: ChartBar | undefined) => bar !== undefined && bar.number === 0 && (bar.end - bar.start) * pps < 48;
  const overlaps = (part: Stretch) => part.end > near.start && part.start < near.end;
  return (
    <div aria-hidden="true">
      {sections.filter(overlaps).map((section) => (
        <div key={section.id} className={s.section} style={{ left: section.start * pps, width: (section.end - section.start) * pps }}>
          <span>{section.label}</span>
        </div>
      ))}
      {keys.filter(overlaps).map((k) => (
        <div key={k.start} className={s.key} style={{ left: k.start * pps, width: (k.end - k.start) * pps }}>
          <span>
            <Signed text={k.text} />
          </span>
        </div>
      ))}
      {shown.map((bar) => {
        const meter = (bar.meterChange && !cramped(bar)) || cramped(bars[bar.index - 1]);
        return (
        <span key={bar.start}>
          <i className={s.downbeat} data-pickup={bar.firstBeat > 1 || undefined} style={{ left: bar.start * pps }} />
          {beatWidth >= 9 && bar.beats.slice(1).map((t) => <i key={t} className={s.beat} style={{ left: t * pps }} />)}
          {(meter || (bar.number - 1) % every === 0) && (
            <span className={s.bar} style={{ left: bar.start * pps }}>
              {bar.number > 0 && <span>{bar.number}</span>}
              {meter && (
                <b>
                  {bar.beatsPerBar}/{bar.beatUnit}
                </b>
              )}
            </span>
          )}
        </span>
        );
      })}
    </div>
  );
});
