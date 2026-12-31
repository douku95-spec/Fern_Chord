"use client";

import Link from "next/link";
import { useEffect, useState, type ReactNode } from "react";
import type { JobState, ProjectMeta, UserError } from "../../../../contracts/project.ts";
import { Fiddlehead } from "../Fiddlehead.tsx";
import { Icon } from "../icons.tsx";
import { canStop } from "./abilities.ts";
import { AnalyseAgain } from "./AnalyseAgain.tsx";
import { announce } from "./announce.ts";
import c from "./controls.module.css";
import { DeleteSong } from "./DeleteSong.tsx";
import s from "./JobRow.module.css";
import { growth, isActive, isStopped, STAGES, stageIndex, stageText } from "./progress.ts";
import { errorOf, removeSong, retrySong, stopSong, useIsNext } from "./songs.ts";
import { dropUpload, sendAgain, type Upload } from "./uploads.ts";

const percent = (fraction: number) => `${Math.floor(fraction * 100)}%`;

/** The five stages along a creeping stem, like the stops of the depth control. */
function Stages({ job, label }: { job: JobState; label: string }) {
  const at = stageIndex(job) ?? 0;
  const within = job.stage === "store" ? 1 : (job.fraction ?? 0);
  const reach = Math.min(1, (at + within) / STAGES.length);
  const done = job.fraction !== null && job.fraction > 0 && job.stage !== "store" && <span className={s.percent}> {percent(job.fraction)}</span>;
  return (
    <div
      className={s.stages}
      style={{ "--reach": reach } as React.CSSProperties}
      role="progressbar"
      aria-label={label}
      aria-valuemin={0}
      aria-valuemax={100}
      aria-valuenow={Math.round(growth(job) * 100)}
      aria-valuetext={`Step ${at + 1} of ${STAGES.length}, ${stageText(job)}`}
    >
      {STAGES.map((name, i) => (
        <span key={name} className={s.stage} data-state={i < at ? "done" : i === at ? "now" : "next"}>
          <span className={s.name}>
            {name}
            {i === at && done}
          </span>
        </span>
      ))}
      <span className={s.current}>
        Step {at + 1} of {STAGES.length}: {stageText(job)}
        {done}
      </span>
    </div>
  );
}

interface RowProps {
  title: string;
  /** How far the frond has opened; null draws it resting. */
  open: number | null;
  problem?: boolean;
  children: ReactNode;
  actions: ReactNode;
}

function Row({ title, open, problem, children, actions }: RowProps) {
  return (
    <li className={s.row} data-problem={problem || undefined} data-resting={open === null || undefined}>
      <Fiddlehead className={s.frond} open={open ?? 0} />
      <div className={s.about}>
        <h3 className={s.title}>
          <bdi>{title}</bdi>
        </h3>
        {children}
      </div>
      <div className={s.actions}>{actions}</div>
    </li>
  );
}

function Trouble({ error }: { error: Pick<UserError, "what" | "next"> }) {
  return (
    <p className={s.trouble}>
      <strong>{error.what}</strong> {error.next}
    </p>
  );
}

/** The worker loads its models before its first song, which took 20 seconds when measured. */
function Starting() {
  const [isSlow, setSlow] = useState(false);
  useEffect(() => {
    const timer = setTimeout(() => setSlow(true), 3000);
    return () => clearTimeout(timer);
  }, []);
  return isSlow ? "Starting. The first song after Fern Chord was opened can wait about half a minute." : "Starting";
}

/** One song on its way from recording to chart. */
export function JobRow({ song, onGone }: { song: ProjectMeta; onGone: () => void }) {
  const [asking, setAsking] = useState<"delete" | "analyse" | null>(null);
  const [busy, setBusy] = useState(false);
  const [wasStopped, setStopped] = useState(false);
  const [error, setError] = useState<UserError | null>(null);
  const { job, title } = song;
  const isNext = useIsNext(song);
  const active = isActive(job);
  useEffect(() => {
    if (active) setStopped(false);
  }, [active]);

  const act = async (action: () => Promise<void>) => {
    setBusy(true);
    setError(null);
    try {
      await action();
    } catch (cause) {
      setError(errorOf(cause));
    } finally {
      setBusy(false);
    }
  };
  const stop = () =>
    act(async () => {
      if (!(await stopSong(song.id))) return;
      setStopped(true);
      announce(`The analysis of ${title} was stopped. What you have, with your edits, is still there.`);
    });
  // Nothing has been made yet, so there is nothing to lose and nothing to ask.
  const cancel = () =>
    act(async () => {
      await removeSong(song.id);
      announce(`${title} was cancelled.`);
      onGone();
    });

  const rests = isStopped(job);
  const failed = job.stage === "failed" && !rests;
  const canEnd = canStop(song);
  return (
    <Row
      title={title}
      open={job.stage === "queued" ? null : growth(job)}
      problem={failed}
      actions={
        <>
          {job.sketchReady && (
            <Link className={c.primary} href={`/song/${song.id}`}>
              {job.fullReady ? "Open the chart" : "Open the sketch"}
              <span className="vh"> of {title}</span>
            </Link>
          )}
          {failed && !job.sketchReady && (
            <button type="button" className={c.primary} disabled={busy} onClick={() => act(() => retrySong(song.id))}>
              <Icon name="retry" />
              Analyse again<span className="vh"> {title}</span>
            </button>
          )}
          {(rests || (failed && job.sketchReady)) && (
            <button type="button" className={c.secondary} onClick={() => setAsking("analyse")}>
              <Icon name="retry" />
              Analyse again<span className="vh"> {title}</span>
            </button>
          )}
          {job.stage !== "done" && (
            <button type="button" className={c.quiet} disabled={busy} onClick={!active ? () => setAsking("delete") : canEnd ? stop : cancel}>
              {!active ? "Delete" : !canEnd ? "Cancel" : busy ? "Stopping" : "Stop"}
              <span className="vh">
                {canEnd && " the analysis of"} {title}
              </span>
            </button>
          )}
        </>
      }
    >
      {job.stage === "queued" && <p className={s.note}>{isNext ? <Starting /> : "Waiting for its turn. Songs are read one at a time."}</p>}
      {active && job.stage !== "queued" && <Stages job={job} label={`Analysis of ${title}`} />}
      {active && job.fullReady && <p className={s.note}>The chart you have stays until the new one is whole, and your edits stay.</p>}
      {job.stage === "done" && <p className={s.note}>{wasStopped ? "Stopped. Your chart and your edits are still here." : "Finished. Every instrument has been read."}</p>}
      {rests && (
        <p className={s.note}>
          {job.error!.what} {job.error!.next}
        </p>
      )}
      {failed && job.error && <Trouble error={job.error} />}
      {!failed && song.warning && <Trouble error={song.warning} />}
      {error && (
        <div role="alert">
          <Trouble error={error} />
        </div>
      )}
      {asking === "analyse" && <AnalyseAgain song={song} onClose={() => setAsking(null)} onError={setError} />}
      {asking === "delete" && <DeleteSong song={song} onClose={() => setAsking(null)} onDeleted={onGone} onError={setError} />}
    </Row>
  );
}

/** A file on its way in, or one that was refused. */
export function UploadRow({ upload, onGone }: { upload: Upload; onGone: () => void }) {
  const { key, file, state, fraction, error } = upload;
  const note = state === "waiting" ? "Waiting to be copied" : state === "checking" ? "Checking the file" : `Copying the file, ${percent(fraction)}`;
  const canRepeat = error && ["worker", "disk"].includes(error.code);
  const drop = () => {
    dropUpload(key);
    onGone();
  };
  return (
    <Row
      title={file.name}
      open={null}
      problem={state === "refused"}
      actions={
        <>
          {canRepeat && (
            <button type="button" className={c.primary} onClick={() => sendAgain(key)}>
              <Icon name="retry" />
              Try again<span className="vh"> with {file.name}</span>
            </button>
          )}
          <button type="button" className={c.quiet} onClick={drop}>
            {state === "refused" ? "Dismiss" : "Cancel"}
            <span className="vh"> {file.name}</span>
          </button>
        </>
      }
    >
      {error ? (
        <Trouble error={error} />
      ) : (
        <>
          <p className={s.note}>{note}</p>
          {state !== "waiting" && (
            <div
              className={s.bar}
              style={{ "--reach": fraction } as React.CSSProperties}
              role="progressbar"
              aria-label={`Copy of ${file.name}`}
              aria-valuemin={0}
              aria-valuemax={100}
              aria-valuenow={Math.round(fraction * 100)}
              aria-valuetext={note}
            />
          )}
        </>
      )}
    </Row>
  );
}
