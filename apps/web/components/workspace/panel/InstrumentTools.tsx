import { setVocals } from "@fern/chart";
import { LANE_NAME } from "../../../lib/shown.ts";
import { Term } from "../../Term.tsx";
import { Switch } from "../Toolbar.tsx";
import { useWs } from "../useWorkspace.ts";
import s from "./Panel.module.css";

/** Corrects which instruments were found, and says whether the singing counts. */
export function InstrumentTools() {
  const { chart, edits, state, mode, lanesOpen, showLanes, apply, report, showLane } = useWs();
  const silent = chart.instruments.filter((i) => !i.heard).map((i) => (i.name === "other" ? "other instruments" : i.name));
  const vocalsHelp = chart.provisional
    ? "This takes effect once the instruments have been read."
    : state.evidence.notes?.vocals?.length
      ? "A sung melody often blurs the chords, so it is left out. Switch it on for a cappella and vocal harmony."
      : "No singing was heard in this song, so this changes nothing here.";
  return (
    <>
      {mode === "timeline" && <Switch on={lanesOpen} label="Show the instruments under the chart" onChange={showLanes} />}
      <section className={s.part}>
        <h4 id="instruments-title">Instruments in this song</h4>
        {chart.provisional ? (
          <p className={s.note}>The instruments can be chosen here once they have been read.</p>
        ) : (
          <>
            <p className={s.note}>Hide an instrument that is not really there, or show one that was missed. The combined chords stay the same.</p>
            <div className={s.switches} role="group" aria-labelledby="instruments-title">
              {chart.instruments
                .filter((i) => i.heard)
                .map(({ name, found, shown }) => (
                  <div key={name}>
                    <Switch on={shown} label={LANE_NAME[name]} onChange={(on) => showLane(name, on)} />
                    {shown !== found && <span className={s.yours}>set by you</span>}
                  </div>
                ))}
            </div>
            {silent.length > 0 && <p className={s.note}>Nothing was heard from: {silent.join(", ")}.</p>}
          </>
        )}
      </section>
      <section className={s.part}>
        <Switch on={chart.includeVocals} label="Count the vocals as harmony" describedBy="vocals-help" onChange={(on) => report(apply(setVocals(edits, on), on ? "Vocals count as harmony" : "Vocals left out"))} />
        <p id="vocals-help" className={s.note}>
          {vocalsHelp} <Term id="harmony">What is harmony?</Term>
        </p>
      </section>
    </>
  );
}
