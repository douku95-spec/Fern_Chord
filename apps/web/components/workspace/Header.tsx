import type { ChartKey } from "@fern/chart";
import { KeyName } from "../ChordName.tsx";
import { LensSwitch } from "../LensSwitch.tsx";
import { Term } from "../Term.tsx";
import { useWs } from "./useWorkspace.ts";
import s from "./Workspace.module.css";

const SAVING = { saved: "", waiting: "Saving", saving: "Saving", failing: "Not saved", conflict: "Not saved" } as const;

export function Header({ openExplore }: { openExplore: () => void }) {
  const { project, chart, view, state, plain } = useWs();
  const keys = chart.keys.filter((k, i, all) => all.findIndex((o) => o.text === k.text) === i);
  const meters = [...new Set(chart.meters.map((m) => `${m.beatsPerBar}/${m.beatUnit}`))];
  const bpm = Math.round(chart.tempoBpm);
  const tuning = Math.round(chart.tuningCents);
  return (
    <header className={s.top}>
      <div className={s.names}>
        <h1 className={s.title}>{project.title}</h1>
        <ul className={s.meta} aria-label="About this song">
          {project.kind === "demo" && <li>Demo song</li>}
          <li>
            <Keys keys={keys} />
          </li>
          {bpm > 0 && (
            <li>
              {bpm} <Term id="tempo">BPM</Term>
            </li>
          )}
          {meters.length > 0 && <li>{meters.length > 3 ? `${meters.length} time signatures` : meters.join(", ")}</li>}
          {!plain && Math.abs(tuning) >= 5 && (
            <li>
              <Term id="tuning-offset">
                {tuning > 0 ? "+" : "−"}
                {Math.abs(tuning)} cents
              </Term>
            </li>
          )}
          {view.transpose !== 0 && (
            <li data-changed>
              Transposed {view.transpose > 0 ? "+" : "−"}
              {Math.abs(view.transpose)}
            </li>
          )}
          {view.capo > 0 && <li data-changed>Capo {view.capo}</li>}
          {SAVING[state.saving] && <li>{SAVING[state.saving]}</li>}
        </ul>
      </div>
      <LensSwitch id={project.id} lens="listen" onExplore={openExplore} />
    </header>
  );
}

function Keys({ keys }: { keys: ChartKey[] }) {
  if (keys.length > 3) return `${keys.length} keys`;
  return keys.map((k, i) => (
    <span key={k.start}>
      {i > 0 && ", "}
      <KeyName text={k.text} spoken={k.spoken} />
    </span>
  ));
}
