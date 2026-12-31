import type { ChartEvent } from "@fern/chart";
import { memo } from "react";
import type { DetailLevel } from "../../../../../contracts/evidence.ts";
import { fitName } from "../../../lib/fit.ts";
import type { HarmonicFunction } from "../../../lib/harmony.ts";
import { shownLabel, spokenEvent } from "../../../lib/shown.ts";
import { ChordName } from "../../ChordName.tsx";
import { FunctionMark } from "../../FunctionMark.tsx";
import { Icon } from "../../icons.tsx";
import { useLeafActions } from "../useLeafActions.ts";
import s from "./Timeline.module.css";

const GAP = 3;

interface Props {
  event: ChartEvent;
  fn: HarmonicFunction | null;
  pps: number;
  /** The combined lane, with its role in the key. */
  large: boolean;
  detail: DetailLevel;
  chosen: boolean;
  tabbable: boolean;
  /** Part of a selection of several chords. */
  marked: boolean;
  live: boolean;
  coach: boolean;
}

export const Leaf = memo(function Leaf({ event, fn, pps, large, detail, chosen, tabbable, marked, live, coach }: Props) {
  const { onChoose, onEdit } = useLeafActions();
  const width = Math.max(4, (event.end - event.start) * pps - GAP);
  // Narrow leaves give up some of the space beside the name.
  const room = width - (width < 40 ? 7 : 18);
  const { size, stacked, label } = large ? fitName(shownLabel(event), room, detail === "simple" ? 26 : 24, { least: 15, tall: true }) : fitName(shownLabel(event), room, 16);
  return (
    <button
      type="button"
      className={s.leaf}
      data-chord={event.id}
      data-fn={fn ?? undefined}
      data-kind={event.kind}
      data-unsure={(event.confidence === "unsure" && !event.edited) || undefined}
      data-live={live || undefined}
      data-marked={marked || undefined}
      data-coach={coach ? "chord" : undefined}
      aria-current={chosen ? "true" : undefined}
      aria-label={spokenEvent(event)}
      tabIndex={tabbable ? 0 : -1}
      data-narrow={width < 40 || undefined}
      style={{ left: event.start * pps, width }}
      onClick={(e) => onChoose(event, e.shiftKey)}
      onDoubleClick={() => onEdit(event)}
    >
      {large && (
        <span className={s.tags}>
          {fn && width >= 20 && <FunctionMark fn={fn} letter={detail !== "simple" && width >= 36} />}
          {event.edited && width >= 44 && <Icon name="pencil" size={14} />}
        </span>
      )}
      {size >= 9 && (
        <span className={s.name} style={{ fontSize: size }}>
          <ChordName label={label} stacked={stacked} />
        </span>
      )}
    </button>
  );
});
