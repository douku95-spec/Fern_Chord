import type { ChartEvent, ChartInstrument, ChartLane } from "@fern/chart";
import { memo, useMemo } from "react";
import type { DetailLevel, LaneName, StemName } from "../../../../../contracts/evidence.ts";
import type { ChartIndex } from "../../../lib/chart-index.ts";
import type { Deck } from "../../../lib/deck.ts";
import type { Stretch } from "../../../lib/selection.ts";
import { LANE_NAME, functionOf } from "../../../lib/shown.ts";
import { Icon } from "../../icons.tsx";
import { SoloMute } from "../player/SoloMute.tsx";
import { useLeafActions } from "../useLeafActions.ts";
import { useAtPlayhead } from "../useWorkspace.ts";
import { Grips } from "./Grips.tsx";
import { Leaf } from "./Leaf.tsx";
import { RootLine, rootRange } from "./RootLine.tsx";
import s from "./Timeline.module.css";

const LANE_NOTE: Partial<Record<LaneName, string>> = { combined: "Whole band", bass: "Lowest notes", other: "Synths, strings" };

interface Props {
  lane: ChartLane;
  index: ChartIndex;
  detail: DetailLevel;
  pps: number;
  near: Stretch;
  width: number;
  deck: Deck;
  chosen: ChartEvent | null;
  range: Stretch | null;
  capo: number;
  /** Shows the solo and mute buttons of the instrument. */
  stems: boolean;
}

export const LaneRow = memo(function LaneRow({ lane, index, detail, pps, near, width, deck, chosen, range, capo, stems }: Props) {
  const { name, events } = lane;
  const { onHideLane } = useLeafActions();
  const live = useAtPlayhead(deck, (time) => index.eventIndex(name, time));
  const roots = useMemo(() => rootRange(events), [events]);
  const [first, last] = index.slice(name, near.start, near.end);
  const shown = events.slice(first, last);
  // The chosen chord stays in the page while it is out of view, so the focus is never lost.
  const at = chosen ? index.eventIndex(name, chosen.start) : -1;
  const drawn = at >= 0 && at < first ? [events[at]!, ...shown] : at >= last ? [...shown, events[at]!] : shown;
  const titleId = `lane-${name}`;
  const note = capo && (name === "combined" || name === "guitar") ? `Shapes, capo ${capo}` : LANE_NOTE[name];
  const large = name === "combined";

  return (
    <div className={s.row} data-lane={name}>
      <div className={s.head}>
        <h3 id={titleId}>{LANE_NAME[name]}</h3>
        {note && <small>{note}</small>}
        {stems && !large && (
          <span className={s.controls}>
            <SoloMute deck={deck} stem={name as StemName} />
            {name !== "vocals" && (
              <button type="button" className={s.hide} aria-label={`Hide the ${LANE_NAME[name]} lane`} title="Hide this lane" onClick={() => onHideLane(name as ChartInstrument["name"])}>
                <Icon name="hide" size={18} />
              </button>
            )}
          </span>
        )}
      </div>
      <div className={s.lane} style={{ width }}>
        <ol aria-labelledby={titleId} className={s.chords}>
          {drawn.map((event) => {
            const i = index.eventIndex(name, event.start);
            return (
              <li key={event.id} aria-posinset={i + 1} aria-setsize={events.length}>
                <Leaf
                  event={event}
                  fn={large ? functionOf(event, index) : null}
                  pps={pps}
                  large={large}
                  detail={detail}
                  chosen={i === at}
                  tabbable={i === at}
                  marked={range !== null && event.start < range.end - 0.002 && event.end > range.start + 0.002}
                  live={i === live}
                  coach={large && i === Math.min(1, events.length - 1)}
                />
              </li>
            );
          })}
        </ol>
        {chosen && <Grips event={chosen} index={index} pps={pps} />}
        <RootLine events={events.slice(Math.max(0, first - 1), last + 1)} range={roots} detail={detail} pps={pps} />
      </div>
    </div>
  );
});
