import { Fiddlehead } from "../Fiddlehead.tsx";
import { growth, isActive, stageText } from "../shell/progress.ts";
import c from "../shell/controls.module.css";
import { giveBack } from "./useKeepFocus.ts";
import { useWs } from "./useWorkspace.ts";
import s from "./Workspace.module.css";

/** One calm line about what is still going on, or what went wrong and the way out of it. */
export function StatusStrip() {
  const { session, state, chart, say } = useWs();
  const { job, saving, trouble, project } = state;
  const retry = () => void session.retry();

  if (saving === "conflict") {
    const choose = async (choice: Promise<boolean>, said: string) => {
      if (!(await choice)) return;
      say(said);
      giveBack(null);
    };
    return (
      <div className={s.strip} data-tone="problem" data-choices>
        <p role="alert">
          <b>This song was also changed in another window.</b> Only one of the two versions can stay. {trouble && `${trouble.what} ${trouble.next}`}
        </p>
        <div>
          <button type="button" className={c.secondary} aria-describedby="theirs-costs" onClick={() => void choose(session.useTheirs(), "This is the other window's version")}>
            Use the other window’s version
          </button>
          <small id="theirs-costs">You lose what you changed here since the last save.</small>
        </div>
        <div>
          <button type="button" className={c.secondary} aria-describedby="mine-costs" onClick={() => void choose(session.keepMine(), "This window's version is saved")}>
            Keep this window’s version
          </button>
          <small id="mine-costs">What was changed in the other window is lost.</small>
        </div>
      </div>
    );
  }
  if (trouble) {
    return (
      <Trouble what={saving === "failing" ? "Your last change is not saved yet." : trouble.what} next={saving === "failing" ? `${trouble.what} ${trouble.next}` : trouble.next} onRetry={retry} />
    );
  }
  if (job?.stage === "failed") {
    const { code, what, next } = job.error ?? { code: "worker", what: "The analysis stopped.", next: "Try again." };
    return <Trouble what={what} next={next} onRetry={retry} label="Analyse again" chosen={code === "stopped"} />;
  }
  if (job && isActive(job)) {
    return (
      <div className={s.strip}>
        <Fiddlehead open={growth(job)} className={s.stripFrond} />
        <p role="status">
          <b>{stageText(job)}.</b> {chart.provisional ? "These are the first, quick chords. You can play and edit now, and your changes stay." : "This song is being analysed again. The chart changes when that is done, and your edits stay."}
        </p>
      </div>
    );
  }
  if (!project.audioAvailable) {
    return (
      <div className={s.strip}>
        <p>
          <b>The sound of this song has been removed.</b> The chart and your edits are kept. To hear it again, add the file once more on Home.
        </p>
      </div>
    );
  }
  return null;
}

/** `chosen`: the person did this, so it is no fault. */
function Trouble({ what, next, onRetry, label = "Try again", chosen = false }: { what: string; next: string; onRetry: () => void; label?: string; chosen?: boolean }) {
  return (
    <div className={s.strip} data-tone={chosen ? undefined : "problem"} role={chosen ? "status" : "alert"}>
      <p>
        <b>{what}</b> {next}
      </p>
      <button type="button" className={c.secondary} onClick={onRetry}>
        {label}
      </button>
    </div>
  );
}
