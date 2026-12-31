import { type KeyboardEvent, useState } from "react";
import { MIN_LOOP_SECONDS } from "../../../lib/audio/song-player.ts";
import { type ChartIndex, clock, placeText } from "../../../lib/chart-index.ts";
import type { Stretch } from "../../../lib/selection.ts";
import { useWs } from "../useWorkspace.ts";
import s from "./Timeline.module.css";

/** The stretch that repeats. Both ends can be dragged, or moved with the arrow keys: a beat, or a bar with Shift. */
export function LoopBand({ index, pps, loop, fixed }: { index: ChartIndex; pps: number; loop: Stretch | null; fixed: boolean }) {
  const { deck } = useWs();
  const [drag, setDrag] = useState<{ end: keyof Stretch; stretch: Stretch } | null>(null);
  if (!loop) return null;
  const shown = drag?.stretch ?? loop;

  const moved = (end: keyof Stretch, time: number): Stretch | null => {
    const next = { ...shown, [end]: Math.min(index.chart.durationSec, Math.max(0, time)) };
    return next.end - next.start >= MIN_LOOP_SECONDS ? next : null;
  };

  const handle = (end: keyof Stretch) => {
    const onKeyDown = (e: KeyboardEvent) => {
      const by = { ArrowLeft: -1, ArrowDown: -1, ArrowRight: 1, ArrowUp: 1, PageDown: -4, PageUp: 4 }[e.key];
      if (!by) return;
      e.preventDefault();
      const size = e.shiftKey ? (index.bar(loop[end])?.beatsPerBar ?? 4) : 1;
      const next = moved(end, index.beatFrom(loop[end], by * size));
      if (next) deck.setLoop(next);
    };
    return (
      <div
        role="slider"
        tabIndex={0}
        className={s.loopEnd}
        data-end={end}
        aria-label={end === "start" ? "Loop start" : "Loop end"}
        aria-valuemin={0}
        aria-valuemax={Math.round(index.chart.durationSec * 10) / 10}
        aria-valuenow={Math.round(shown[end] * 10) / 10}
        aria-valuetext={`${placeText(index.position(shown[end]))}, ${clock(shown[end], true)}`}
        onKeyDown={onKeyDown}
        onPointerDown={(e) => {
          if (e.button !== 0) return;
          e.stopPropagation();
          e.currentTarget.setPointerCapture(e.pointerId);
          setDrag({ end, stretch: loop });
        }}
        onPointerMove={(e) => {
          if (!drag) return;
          const left = e.currentTarget.parentElement!.parentElement!.getBoundingClientRect().left;
          const stretch = moved(end, index.nearestBeat((e.clientX - left) / pps));
          if (stretch) setDrag({ end, stretch });
        }}
        onPointerUp={() => {
          if (drag) deck.setLoop(drag.stretch);
          setDrag(null);
        }}
        onPointerCancel={() => setDrag(null)}
      />
    );
  };

  return (
    <div className={s.loop} style={{ left: shown.start * pps, width: (shown.end - shown.start) * pps }}>
      {!fixed && handle("start")}
      {!fixed && handle("end")}
    </div>
  );
}
