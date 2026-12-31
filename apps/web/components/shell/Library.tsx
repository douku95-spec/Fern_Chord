"use client";

import Link from "next/link";
import { useRef, useState } from "react";
import type { ProjectMeta, UserError } from "../../../../contracts/project.ts";
import { Icon } from "../icons.tsx";
import { canAnalyseAgain, canSave, canStop } from "./abilities.ts";
import { chooseFiles } from "./AddSong.tsx";
import { AnalyseAgain } from "./AnalyseAgain.tsx";
import { announce } from "./announce.ts";
import c from "./controls.module.css";
import { DeleteSong } from "./DeleteSong.tsx";
import { audioText, dayText, endsSoon, lengthSpoken, lengthText, shorten, SOON_DAYS } from "./format.ts";
import { UploadRow } from "./JobRow.tsx";
import { arrange, type Order, ORDERS } from "./library-order.ts";
import s from "./Library.module.css";
import { Offline } from "./Offline.tsx";
import { isActive, isStopped, stageText } from "./progress.ts";
import { Rename } from "./Rename.tsx";
import { changeSong, errorOf, retrySong, stopSong, useIsNext, useLiveSongs } from "./songs.ts";
import { useUploads } from "./uploads.ts";

function State({ song, now }: { song: ProjectMeta; now: Date }) {
  const { job } = song;
  const isNext = useIsNext(song);
  if (isActive(job)) {
    const done = job.fraction !== null && job.fraction > 0 && job.stage !== "store" ? ` ${Math.floor(job.fraction * 100)}%` : "";
    return (
      <>
        {isNext ? "Starting" : stageText(job)}
        {done}
        {job.sketchReady && (job.fullReady ? ". Your chart stays until the new one is whole." : ". The sketch is ready.")}
      </>
    );
  }
  if (isStopped(job)) return `${job.error!.what} ${job.error!.next}`;
  if (job.stage === "failed") {
    return (
      <span className={s.trouble}>
        <strong>{job.error?.what ?? "The analysis stopped."}</strong> {job.error?.next}
      </span>
    );
  }
  if (song.kind === "demo") return "Demo song";
  if (!song.audioAvailable) return "Chart only, audio removed";
  if (song.saved) return "Audio stays";
  return (
    <span className={s.until} data-soon={endsSoon(song, now) || undefined}>
      {endsSoon(song, now) && <Icon name="clock" size={16} />}
      {audioText(song, now)}
    </span>
  );
}

function SongRow({ song, now, onDeleted }: { song: ProjectMeta; now: Date; onDeleted: () => void }) {
  const [mode, setMode] = useState<"show" | "rename" | "delete" | "analyse">("show");
  const [error, setError] = useState<UserError | null>(null);
  const [isStopping, setStopping] = useState(false);
  const renameButton = useRef<HTMLButtonElement>(null);
  const { title, job, saved } = song;

  const act = async (action: () => Promise<unknown>, said: string) => {
    setError(null);
    try {
      if ((await action()) !== false) announce(said);
    } catch (cause) {
      setError(errorOf(cause));
    }
  };
  const canRepeat = canAnalyseAgain(song);
  const stop = async () => {
    setStopping(true);
    await act(() => stopSong(song.id), `The analysis of ${title} was stopped. What you have, with your edits, is still there.`);
    setStopping(false);
  };

  if (mode === "rename") {
    return (
      <li className={s.row}>
        <Rename
          song={song}
          onDone={() => {
            setMode("show");
            // The button is back after the next draw.
            requestAnimationFrame(() => renameButton.current?.focus());
          }}
        />
      </li>
    );
  }
  return (
    <li className={s.row}>
      <h2 className={s.name}>
        {job.sketchReady ? (
          <Link className={s.open} href={`/song/${song.id}`}>
            <bdi>{title}</bdi>
          </Link>
        ) : (
          <bdi>{title}</bdi>
        )}
      </h2>
      <div className={s.facts}>
        <span className={s.length}>
          <span aria-hidden="true">{lengthText(song.durationSec)}</span>
          <span className="vh">{lengthSpoken(song.durationSec)}</span>
        </span>
        <span>
          <span className="vh">Added </span>
          {dayText(song.createdAt, now)}
        </span>
        <div className={s.state}>
          <State song={song} now={now} />
          {song.warning && job.stage !== "failed" && (
            <p className={s.warning}>
              <strong>{song.warning.what}</strong> {song.warning.next}
            </p>
          )}
          {error && (
            <p role="alert" className={s.wrong}>
              {error.what} {error.next}
            </p>
          )}
        </div>
      </div>
      <div className={s.actions}>
        {canStop(song) && (
          <button type="button" className={`${c.secondary} ${s.retry}`} disabled={isStopping} onClick={stop}>
            {isStopping ? "Stopping" : "Stop"}
            <span className="vh"> the analysis of {title}</span>
          </button>
        )}
        {canRepeat &&
          (job.stage === "failed" ? (
            <button type="button" className={`${c.secondary} ${s.retry}`} onClick={() => setMode("analyse")}>
              <Icon name="retry" />
              Analyse again<span className="vh"> {title}</span>
            </button>
          ) : (
            <button type="button" className={c.icon} aria-label={`Analyse again ${title}`} title="Analyse again: your edits stay" onClick={() => setMode("analyse")}>
              <Icon name="retry" />
            </button>
          ))}
        {job.stage === "failed" && !job.sketchReady && (
          <button type="button" className={`${c.secondary} ${s.retry}`} onClick={() => act(() => retrySong(song.id), `${title} is waiting for its turn.`)}>
            <Icon name="retry" />
            Analyse again<span className="vh"> {title}</span>
          </button>
        )}
        {canSave(song) && (
          <button
            type="button"
            className={`${c.quiet} ${s.save}`}
            data-saved={saved || undefined}
            title={saved ? "Stop saving: the audio is then removed after 30 days" : "Save: the audio stays"}
            onClick={() => act(() => changeSong(song.id, { saved: !saved }), saved ? `${title} is no longer saved. Its audio is removed after 30 days.` : `${title} is saved. Its audio stays.`)}
          >
            <Icon name="keep" />
            {saved ? "Saved" : "Save"}
            <span className="vh">{saved ? `: ${title}. Press to stop saving.` : ` ${title}`}</span>
          </button>
        )}
        <button ref={renameButton} type="button" className={c.icon} aria-label={`Rename ${title}`} title="Rename" onClick={() => setMode("rename")}>
          <Icon name="pencil" />
        </button>
        <button type="button" className={c.icon} aria-label={`Delete ${title}`} title="Delete" onClick={() => setMode("delete")}>
          <Icon name="trash" />
        </button>
      </div>
      {mode === "analyse" && <AnalyseAgain song={song} onClose={() => setMode("show")} onError={setError} />}
      {mode === "delete" && <DeleteSong song={song} onClose={() => setMode("show")} onDeleted={onDeleted} onError={setError} />}
    </li>
  );
}

/** Points out audio that goes soon, while there is still time to keep it. */
function Leaving({ songs }: { songs: readonly ProjectMeta[] }) {
  const [error, setError] = useState<UserError | null>(null);
  const one = songs.length === 1;
  const saveAll = async () => {
    setError(null);
    try {
      for (const song of songs) await changeSong(song.id, { saved: true });
      announce(one ? "The song is saved. Its audio stays." : `${songs.length} songs are saved. Their audio stays.`);
    } catch (cause) {
      setError(errorOf(cause));
    }
  };
  return (
    <div className={s.leaving}>
      <Icon name="clock" />
      <p>
        {one ? (
          <>
            The audio of “<bdi>{shorten(songs[0]!.title)}</bdi>” is removed within {SOON_DAYS} days. Save the song to keep it.
          </>
        ) : (
          `The audio of ${songs.length} songs is removed within ${SOON_DAYS} days. Save the songs to keep it.`
        )}
        {error && ` ${error.what} ${error.next}`}
      </p>
      <button type="button" className={c.secondary} onClick={saveAll}>
        {one ? "Save the song" : `Save all ${songs.length}`}
      </button>
    </div>
  );
}

export function Library() {
  const { songs, failure } = useLiveSongs();
  const uploads = useUploads();
  const [query, setQuery] = useState("");
  const [order, setOrder] = useState<Order>("newest");
  const heading = useRef<HTMLHeadingElement>(null);
  const now = new Date();

  const all = songs ?? [];
  const shown = arrange(all, query, order);
  const leaving = all.filter((song) => endsSoon(song, now) && !isActive(song.job));
  const onlyDemo = all.length > 0 && all.every((song) => song.kind === "demo");
  const refocus = () => heading.current?.focus();
  const add = (
    <button type="button" className={c.secondary} onClick={chooseFiles}>
      <Icon name="plus" />
      Add a song
    </button>
  );

  return (
    <main className={s.library}>
      <header className={s.head}>
        <h1 ref={heading} tabIndex={-1} className={s.title}>
          Library
        </h1>
        {all.length > 0 && (
          <div className={s.tools}>
            <input className={`${c.field} ${s.search}`} type="search" aria-label="Search by title" placeholder="Search by title" value={query} onChange={(e) => setQuery(e.target.value)} />
            <select className={c.select} aria-label="Order" value={order} onChange={(e) => setOrder(e.target.value as Order)}>
              {Object.entries(ORDERS).map(([id, label]) => (
                <option key={id} value={id}>
                  {label}
                </option>
              ))}
            </select>
            {add}
          </div>
        )}
      </header>

      <div className={s.list}>
        {failure && <Offline error={failure} />}
        {leaving.length > 0 && <Leaving songs={leaving} />}
        {uploads.length > 0 && (
          <ul aria-label="Files on their way in">
            {uploads.map((upload) => (
              <UploadRow key={upload.key} upload={upload} onGone={refocus} />
            ))}
          </ul>
        )}
        {shown.length > 0 && (
          <ul aria-label="Songs" className={s.songs}>
            {shown.map((song) => (
              <SongRow key={song.id} song={song} now={now} onDeleted={refocus} />
            ))}
          </ul>
        )}
        {songs && all.length === 0 && uploads.length === 0 && (
          <div className={s.empty}>
            <p>There are no songs here yet. Add an MP3 or WAV file, and its chart stays in this library.</p>
            {add}
          </div>
        )}
        {onlyDemo && !query && <p className={s.quiet}>Songs you add appear here.</p>}
        {all.length > 0 && shown.length === 0 && (
          <div className={s.empty}>
            <p>No title fits “{query.trim()}”.</p>
            <button type="button" className={c.secondary} onClick={() => setQuery("")}>
              Show all songs
            </button>
          </div>
        )}
        <p className="vh" role="status">
          {query.trim() && `${shown.length} song${shown.length === 1 ? "" : "s"} found`}
        </p>
      </div>
    </main>
  );
}
