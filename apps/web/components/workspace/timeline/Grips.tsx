import type { ChartEvent } from "@fern/chart";
import { type PointerEvent, useState } from "react";
import type { ChartIndex } from "../../../lib/chart-index.ts";
import { useWide, useWs } from "../useWorkspace.ts";
import s from "./Timeline.module.css";

/** The two edges of the chosen chord, for the mouse. The panel and the [ ] keys do the same from the keyboard. */
export function Grips({ event, index, pps }: { event: ChartEvent; index: ChartIndex; pps: number }) {
  const ws = useWs();
  const mouse = useWide("(pointer: fine) and (min-width: 720px)");
  const [drag, setDrag] = useState<{ edge: "start" | "end"; from: number; to: number } | null>(null);
  if (!mouse || (event.end - event.start) * pps < 44) return null;

  const grip = (edge: "start" | "end") => {
    const line = event[edge];
    if (edge === "start" ? line <= 0.002 : line >= index.chart.durationSec - 0.002) return null;
    const timeAt = (e: PointerEvent, from: number) => line + (e.clientX - from) / pps;
    return (
      <i
        className={s.grip}
        data-edge={edge}
        style={{ left: line * pps }}
        onPointerDown={(e) => {
          if (e.button !== 0) return;
          e.preventDefault();
          e.currentTarget.setPointerCapture(e.pointerId);
          setDrag({ edge, from: e.clientX, to: line });
        }}
        onPointerMove={(e) => drag && setDrag({ ...drag, to: index.nearestBeat(timeAt(e, drag.from)) })}
        onPointerUp={(e) => {
          if (!drag) return;
          setDrag(null);
          if (Math.abs(e.clientX - drag.from) < 3) return;
          ws.moveEdge(edge, timeAt(e, drag.from));
        }}
        onPointerCancel={() => setDrag(null)}
      />
    );
  };
  return (
    <div className={s.grips} aria-hidden="true">
      {grip("start")}
      {grip("end")}
      {drag && <b className={s.draft} style={{ left: drag.to * pps }} />}
    </div>
  );
}

