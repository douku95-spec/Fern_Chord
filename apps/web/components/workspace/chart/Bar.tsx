import { type BarCell, type ChartBar, barCells } from "@fern/chart";
import { memo, useLayoutEffect, useMemo, useRef } from "react";
import type { DetailLevel } from "../../../../../contracts/evidence.ts";
import type { ChartIndex } from "../../../lib/chart-index.ts";
import { fitName } from "../../../lib/fit.ts";
import type { Deck } from "../../../lib/deck.ts";
import type { Stretch } from "../../../lib/selection.ts";
import { functionOf, shownLabel, spokenEvent } from "../../../lib/shown.ts";
import { ChordName, Signed } from "../../ChordName.tsx";
import { FunctionMark } from "../../FunctionMark.tsx";
import { Icon } from "../../icons.tsx";
import { useLeafActions } from "../useLeafActions.ts";
import s from "./ChartView.module.css";

interface Props {
  bar: ChartBar;
  index: ChartIndex;
  detail: DetailLevel;
  /** Width in px. */
  width: number;
  deck: Deck;
  live: boolean;
  /** Id of the chosen chord. */
  chosen: string | null;
  marked: boolean;
  looped: boolean;
  onChoose: (bar: Stretch, how: { extend?: boolean }) => void;
}

export const Bar = memo(
  function Bar({ bar, index, detail, width, deck, live, chosen, marked, looped, onChoose }: Props) {
    const cells = useMemo(() => barCells(index.chart, bar), [index, bar]);
    const meter = `${bar.beatsPerBar}/${bar.beatUnit}`;
    const beats = cells.reduce((sum, cell) => sum + cell.beats, 0);
    const room = width - 13 - (cells.length - 1) * 3;
    const name = bar.number > 0 ? `Bar ${bar.number}` : "Pickup bar";
    return (
      <li className={s.bar} data-bar={bar.index} data-live={live || undefined} data-marked={marked || undefined} data-looped={looped || undefined}>
        <div className={s.barHead}>
          <button type="button" className={s.number} aria-label={`${name}${bar.meterChange ? `, ${meter}` : ""}${bar.keyChange ? `, ${bar.keyChange.spoken}` : ""}`} aria-pressed={marked} onClick={(e) => onChoose(bar, { extend: e.shiftKey })}>
            {bar.number > 0 ? bar.number : "Pickup"}
          </button>
          {bar.meterChange && <b className={s.meter}>{meter}</b>}
          {bar.keyChange && bar.index > 0 && (
            <span className={s.key}>
              <Signed text={bar.keyChange.text} />
            </span>
          )}
        </div>
        <ol className={s.cells}>
          {cells.map((cell) => (
            <Cell key={`${cell.event.id}-${cell.offset}`} cell={cell} index={index} detail={detail} width={(room * cell.beats) / beats} chosen={cell.event.id === chosen} onHeld={(extend) => onChoose(bar, { extend })} />
          ))}
        </ol>
        {live && <Progress bar={bar} deck={deck} />}
      </li>
    );
  },
  // The handler always does the same, whichever render it comes from.
  (a, b) => (Object.keys(a) as (keyof Props)[]).every((k) => k === "onChoose" || a[k] === b[k]),
);

function Cell({ cell: { event, beats, held }, index, detail, width, chosen, onHeld }: { cell: BarCell; index: ChartIndex; detail: DetailLevel; width: number; chosen: boolean; onHeld: (extend: boolean) => void }) {
  const { onChoose, onEdit } = useLeafActions();
  const fn = functionOf(event, index);
  const spoken = shownLabel(event).spoken;
  const roomy = width >= 72;
  const marks = held || !roomy ? 0 : (fn ? (detail === "simple" ? 18 : 30) : 0) + (event.edited ? 20 : 0);
  const { size, stacked, label } = fitName(shownLabel(event), width - marks - (roomy ? 20 : 12), held ? 16 : 20, { least: 13, tall: true });
  return (
    <li style={{ flexGrow: beats }}>
      <button
        type="button"
        className={s.cell}
        data-chord={held ? undefined : event.id}
        data-fn={fn ?? undefined}
        data-held={held || undefined}
        data-narrow={!roomy || undefined}
        data-kind={event.kind}
        data-unsure={(event.confidence === "unsure" && !event.edited) || undefined}
        aria-current={chosen ? "true" : undefined}
        aria-label={held ? `${spoken}, held` : spokenEvent(event)}
        tabIndex={chosen && !held ? 0 : -1}
        onClick={(e) => (held ? onHeld(e.shiftKey) : onChoose(event, e.shiftKey))}
        onDoubleClick={() => onEdit(event)}
      >
        {!held && fn && roomy && <FunctionMark fn={fn} letter={detail !== "simple"} />}
        {size >= 9 && (
          <span className={s.name} style={{ fontSize: size }}>
            <ChordName label={label} stacked={stacked} />
          </span>
        )}
        {!held && event.edited && roomy && <Icon name="pencil" size={14} />}
      </button>
    </li>
  );
}

/** The playhead inside the bar that sounds. */
function Progress({ bar, deck }: { bar: ChartBar; deck: Deck }) {
  const line = useRef<HTMLElement>(null);
  // A layout effect, so that no frame comes in between the end of this part and the end of its subscription.
  useLayoutEffect(() => {
    const place = () => {
      const share = Math.min(1, Math.max(0, (deck.time() - bar.start) / (bar.end - bar.start)));
      line.current!.style.left = `${share * 100}%`;
    };
    place();
    return deck.onFrame(place);
  }, [bar, deck]);
  return <i ref={line} className={s.progress} aria-hidden="true" />;
}
