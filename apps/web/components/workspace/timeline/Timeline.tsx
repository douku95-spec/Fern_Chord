"use client";

import type { CSSProperties } from "react";
import { Icon } from "../../icons.tsx";
import c from "../../shell/controls.module.css";
import { useWs } from "../useWorkspace.ts";
import { LaneRow } from "./LaneRow.tsx";
import { Ruler } from "./Ruler.tsx";
import { useNear, useStage } from "./useStage.ts";
import { Waveform } from "./Waveform.tsx";
import s from "./Timeline.module.css";

/** Lanes over the waveform. Only what is near the view is in the page, so length does not matter. */
export function Timeline() {
  const ws = useWs();
  const { chart, index, deck, pps, shownLanes, lanesOpen, event, selection, view, state } = ws;
  const { scroller, line, following, showPlayhead } = useStage(deck, pps, ws.reveal);
  const near = useNear(scroller, pps);
  const width = Math.max(1, Math.round(chart.durationSec * pps));

  return (
    <section className={s.timeline} data-solo={shownLanes.length === 1 || undefined} aria-labelledby="timeline-title">
      <h2 id="timeline-title" className="vh">
        Timeline
      </h2>
      <div ref={scroller} className={s.scroller}>
        <div className={s.track} style={{ "--width": `${width}px` } as CSSProperties}>
          <Ruler index={index} pps={pps} near={near} deck={deck} />
          {state.peaks && (
            <div className={s.row}>
              <p className={s.head}>
                Mix <small>Full recording</small>
              </p>
              <Waveform peaks={state.peaks} deck={deck} pps={pps} scroller={scroller} />
            </div>
          )}
          {shownLanes.map((lane) => (
            <LaneRow
              key={lane.name}
              lane={lane}
              index={index}
              detail={view.detail}
              pps={pps}
              near={near}
              width={width}
              deck={deck}
              chosen={event?.lane === lane.name ? event : null}
              range={event?.lane === lane.name ? selection.range : null}
              capo={view.capo}
              stems={lanesOpen}
            />
          ))}
          <div ref={line} className={s.playhead} aria-hidden="true" />
        </div>
      </div>
      {lanesOpen && chart.provisional && <p className={s.coming}>The instrument lanes appear here once their parts have been read.</p>}
      {!following && (
        <button type="button" className={`${c.primary} ${s.back}`} onClick={showPlayhead}>
          <Icon name="timeline" /> Show the playhead
        </button>
      )}
    </section>
  );
}
