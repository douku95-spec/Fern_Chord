"use client";

import { useEffect, useMemo, useState, useSyncExternalStore } from "react";
import { chunkUrl } from "../../lib/api.ts";
import { Deck } from "../../lib/deck.ts";
import { SongSession, type SessionState } from "../../lib/session.ts";
import { hiddenStems } from "../../lib/shown.ts";
import { Problem } from "../shell/Problem.tsx";
import { STAGES, growth, stageIndex, stageText } from "../shell/progress.ts";
import { useSongs } from "../shell/songs.ts";
import { onUpload } from "../shell/uploads.ts";
import { Fiddlehead } from "../Fiddlehead.tsx";
import { Workspace } from "./Workspace.tsx";
import type { Opened } from "./useWorkspace.ts";
import s from "./SongPage.module.css";

function useSession(id: string): [SongSession, SessionState] {
  const [session] = useState(() => new SongSession(id));
  useEffect(() => session.start(), [session]);
  useEffect(() => onUpload((e) => void (e.kind === "back" && e.song.id === id && session.follow())), [session, id]);
  useEffect(() => {
    const hidden = () => document.visibilityState === "hidden" && session.leave();
    const leave = () => session.leave();
    const warn = (e: BeforeUnloadEvent) => session.atRisk() && e.preventDefault();
    document.addEventListener("visibilitychange", hidden);
    addEventListener("pagehide", leave);
    addEventListener("beforeunload", warn);
    return () => {
      document.removeEventListener("visibilitychange", hidden);
      removeEventListener("pagehide", leave);
      removeEventListener("beforeunload", warn);
    };
  }, [session]);
  return [session, useSyncExternalStore(session.subscribe, session.state, session.state)];
}

function useDeck(id: string, { playback, evidence, analysis, history: { present } }: SessionState): Deck {
  const [deck] = useState(() => new Deck());
  const hidden = useMemo(() => hiddenStems(evidence, present.lanes), [evidence, present.lanes]);
  const audible = playback !== null;
  useEffect(() => {
    if (audible) return deck.open(playback, hidden, chunkUrl(id, playback.version));
    // The stems of the second pass go through `update`. Only another analysis has other sound.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [deck, id, audible, analysis]);
  useEffect(() => {
    if (playback) deck.update(playback, hidden);
  }, [deck, playback, hidden]);
  // "/song/demo?play=1": the click on Home that led here counts as leave to make sound.
  useEffect(() => {
    const address = new URL(location.href);
    if (!audible || !address.searchParams.has("play")) return;
    address.searchParams.delete("play");
    history.replaceState(history.state, "", address);
    deck.play();
  }, [deck, audible]);
  return deck;
}

/** Tells the session when the song is being analysed again, whoever asked for it. Draws nothing, so news about songs does not draw the chart again. */
function Follow({ id, session }: { id: string; session: SongSession }) {
  const stage = useSongs().songs?.find((song) => song.id === id)?.job.stage;
  const busy = stage !== undefined && stage !== "done" && stage !== "failed";
  useEffect(() => {
    if (busy) void session.follow();
  }, [session, busy]);
  return null;
}

/** Follows one song from its analysis to the open chart. */
export function SongPage({ id }: { id: string }) {
  const [session, state] = useSession(id);
  const deck = useDeck(id, state);
  const title = state.project?.title;
  useEffect(() => {
    if (title) document.title = `${title} · Fern Chord`;
  }, [title]);

  return (
    <>
      <Follow id={id} session={session} />
      <Content session={session} state={state} deck={deck} />
    </>
  );
}

function Content({ session, state, deck }: { session: SongSession; state: SessionState; deck: Deck }) {
  const { project, evidence, problem, job } = state;
  if (problem) {
    const missing = problem.code === "not-found";
    return <Problem title={missing ? "This song is not here" : "This song did not open"} what={problem.what} next={problem.next} onRetry={missing ? undefined : () => void session.retry()} />;
  }
  if (project && evidence) {
    return <Workspace session={session} state={state as Opened} deck={deck} />;
  }
  if (project && job?.stage === "failed" && !job.sketchReady) {
    const { what, next } = job.error ?? { what: "The analysis stopped.", next: "Try again." };
    return <Problem title={project.title} what={what} next={next} onRetry={() => void session.retry()} />;
  }
  return <Waiting state={state} />;
}

/** Until the first chords are there. The fern unfurls with the analysis. */
function Waiting({ state: { project, job } }: { state: SessionState }) {
  const running = project !== null && job !== null && !job.sketchReady;
  const at = job ? stageIndex(job) : null;
  const queued = job?.stage === "queued";
  return (
    <main className={s.waiting} aria-busy="true">
      <Fiddlehead open={running ? growth(job) : 0} className={s.frond} />
      <h1 className={s.title}>{project?.title ?? "Opening the song"}</h1>
      {running && (
        <>
          <p role="status">{queued ? "Waiting to start" : stageText(job)}</p>
          <ol className={s.stages} aria-label="Stages of the analysis">
            {STAGES.map((name, i) => (
              <li key={name} data-state={at === null ? "ahead" : i < at ? "done" : i === at ? "now" : "ahead"} aria-current={i === at ? "step" : undefined}>
                {name}
              </li>
            ))}
          </ol>
          <p className={s.hint}>
            {queued ? "This can take half a minute, and longer while another song is being read." : `The chart opens after “${STAGES[2]}”. The instruments follow while you play.`}
          </p>
        </>
      )}
    </main>
  );
}
