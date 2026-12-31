import { buildChart } from "@fern/chart";
import { useMemo } from "react";
import type { Confidence } from "../../../../../contracts/evidence.ts";
import { atDetail } from "@fern/theory";
import { ChartIndex, clock, placeText } from "../../../lib/chart-index.ts";
import { chordKinds } from "../../../lib/harmony.ts";
import { useSettings } from "../../../lib/settings.ts";
import { LANE_NAME, functionOf, shownLabel, showsShape } from "../../../lib/shown.ts";
import { ChordName, KeyName } from "../../ChordName.tsx";
import { FunctionMark, FunctionWord } from "../../FunctionMark.tsx";
import { Term } from "../../Term.tsx";
import { useWs } from "../useWorkspace.ts";
import { ChordEditor } from "./ChordEditor.tsx";
import { NotesHeard } from "./NotesHeard.tsx";
import { Readings } from "./Readings.tsx";
import s from "./ChordPanel.module.css";

const CONFIDENCE: Record<Confidence, { label: string; filled: number }> = {
  solid: { label: "Solid", filled: 3 },
  likely: { label: "Likely", filled: 2 },
  unsure: { label: "Unsure", filled: 1 },
};

/** Everything about the chosen chord: what it is, how sure that is, what was heard, and how to change it. */
export function ChordPanel() {
  const ws = useWs();
  const { event, index, plain, notesOpen, chart } = ws;
  const deep = useDeep();

  if (!event) return <p className={s.plain}>There are no chords in this song yet.</p>;

  const whole = deep.event(event.lane, event.start);
  const full = whole?.kind === "chord" && whole.id === event.id && whole.label.text !== event.label.text ? shownLabel(whole) : null;
  const label = shownLabel(event);
  const chord = event.kind === "chord";
  const fn = functionOf(event, index);
  const key = index.key(event.start);
  const heard = Object.values(event.notesHeard).some((notes) => notes.length > 0);
  const readings = event.alternates.length > 0;
  const more = heard || readings;
  const what = [heard && "notes", readings && "readings"].filter(Boolean).join(" and ");

  return (
    <div className={s.body}>
      <p className={s.where}>
        <span>{LANE_NAME[event.lane]}</span>
        <span>{placeText(event.position)}</span>
        <span className={s.time}>
          {clock(event.start, true)}
          <span aria-hidden="true">–</span>
          <span className="vh"> to </span>
          {clock(event.end, true)}
        </span>
      </p>
      <h2 id="chord-title" className={s.hero}>
        <ChordName label={label} speak />
      </h2>
      {event.kind === "note" && <p className={s.fullName}>One held note, so no chord is named.</p>}
      {event.kind === "none" && <p className={s.fullName}>{event.edited ? "You marked this as no chord." : "No chord was heard here."}</p>}
      {showsShape(event) && chord && (
        <p className={s.fullName}>
          Shape with the <Term id="capo">capo</Term>. It sounds as <ChordName label={event.label} speak />
        </p>
      )}
      {full && (
        <p className={s.fullName}>
          Heard in full as <ChordName label={full} speak />
        </p>
      )}
      {chord && !plain && (
        <p className={s.kinds}>
          {chordKinds(atDetail(event.chord, ws.view.detail)!).map((kind) => (
            <Term key={kind.id} id={kind.id}>
              {kind.name}
            </Term>
          ))}
        </p>
      )}
      {chord && (
        <dl className={s.facts}>
          {fn && (
            <div>
              <dt>{plain ? "Role" : <Term id="function">Function</Term>}</dt>
              <dd>
                <FunctionMark fn={fn} />
                <span>
                  <FunctionWord fn={fn} plain={plain} />
                  {!plain && fn !== "other" && (
                    <>
                      {" in "}
                      <KeyName text={key.text} spoken={key.spoken} />
                    </>
                  )}
                </span>
              </dd>
            </div>
          )}
          <div>
            <dt>Confidence</dt>
            <dd data-level={event.confidence ?? "edited"}>
              {event.confidence ? (
                <>
                  <Leaflets filled={CONFIDENCE[event.confidence].filled} /> {CONFIDENCE[event.confidence].label}
                </>
              ) : (
                "Set by you"
              )}
            </dd>
          </div>
        </dl>
      )}
      <ChordEditor event={event} />
      {more && (
        <button type="button" className={s.toggle} aria-expanded={notesOpen} onClick={() => ws.showNotes(!notesOpen)}>
          {notesOpen ? "Hide" : "Show"} {what}
        </button>
      )}
      {more && notesOpen && (
        <>
          {readings && <Readings event={event} />}
          {heard && <NotesHeard event={event} deep={deep} />}
        </>
      )}
      {chart.provisional && <p className={s.plain}>The notes of each instrument appear here once they have been read.</p>}
    </div>
  );
}

/** The chart at Deep, where no note is left out of a name. */
function useDeep(): ChartIndex {
  const { state, edits, view, index } = useWs();
  const { notation } = useSettings();
  return useMemo(
    () => (view.detail === "deep" ? index : new ChartIndex(buildChart(state.evidence, edits, { ...view, detail: "deep" }, notation))),
    // The index changes whenever any of what it is made from does.
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [index],
  );
}

function Leaflets({ filled }: { filled: number }) {
  return (
    <svg className={s.leaflets} viewBox="0 0 40 14" aria-hidden="true">
      {[0, 1, 2].map((i) => (
        <path key={i} data-filled={i < filled || undefined} d="M0 12C0 5 4 1 11 1 11 8 7 12 0 12Z" transform={`translate(${1 + i * 13} .5)`} />
      ))}
    </svg>
  );
}
