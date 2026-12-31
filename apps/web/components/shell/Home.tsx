"use client";

import Link from "next/link";
import { useEffect, useRef, useState } from "react";
import type { ProjectMeta } from "../../../../contracts/project.ts";
import { Icon } from "../icons.tsx";
import { AddSong } from "./AddSong.tsx";
import { DemoInvite, DemoLine } from "./Demo.tsx";
import { audioText, dayText, endsSoon, lengthSpoken, lengthText } from "./format.ts";
import s from "./Home.module.css";
import { JobRow, UploadRow } from "./JobRow.tsx";
import { Offline } from "./Offline.tsx";
import { isActive, isStopped } from "./progress.ts";
import { useLiveSongs } from "./songs.ts";
import { useUploads } from "./uploads.ts";

const RECENT = 6;

/** The songs to show as work in progress: running, waiting and failed ones, and those that finished while this page was open. */
function useProgress(songs: readonly ProjectMeta[]): ProjectMeta[] {
  const seen = useRef(new Set<string>());
  const [, redraw] = useState(0);
  useEffect(() => {
    // A finished song keeps its place, so nothing moves away under the pointer.
    const added = songs.filter((song) => isActive(song.job) && !seen.current.has(song.id));
    for (const song of added) seen.current.add(song.id);
    if (added.length) redraw((n) => n + 1);
  }, [songs]);
  // In the order they are read.
  return songs.filter((song) => (song.job.stage !== "done" && !isStopped(song.job)) || seen.current.has(song.id)).toReversed();
}

function RecentRow({ song, now }: { song: ProjectMeta; now: Date }) {
  const soon = endsSoon(song, now);
  return (
    <li>
      <Link className={s.song} href={`/song/${song.id}`}>
        <span className={s.name}>
          <bdi>{song.title}</bdi>
        </span>
        <span className={s.length} aria-hidden="true">
          {lengthText(song.durationSec)}
        </span>
        <span className="vh">{lengthSpoken(song.durationSec)}</span>
        <span className={s.when}>{dayText(song.createdAt, now)}</span>
        <span className={s.keep} data-soon={soon || undefined}>
          {soon && <Icon name="clock" size={16} />}
          {isStopped(song.job) ? "Sketch only, analysis stopped" : song.saved ? "Saved" : song.audioAvailable ? audioText(song, now) : "Chart only, audio removed"}
        </span>
        {song.warning && <span className={s.warning}>{song.warning.what}</span>}
      </Link>
    </li>
  );
}

export function Home() {
  const { songs, failure } = useLiveSongs();
  const uploads = useUploads();
  const heading = useRef<HTMLHeadingElement>(null);
  const now = new Date();

  const progress = useProgress(songs ?? []);
  const inProgress = new Set(progress.map((song) => song.id));
  const demo = songs?.find((song) => song.kind === "demo" && song.job.sketchReady);
  const own = (songs ?? []).filter((song) => song.kind === "audio");
  const recent = own.filter((song) => !inProgress.has(song.id));
  const isNew = own.length === 0;

  // Refused files first: they need an answer. The rest follow in the order they were added.
  const files = [...uploads.filter((u) => u.state === "refused"), ...uploads.filter((u) => u.state !== "refused")];
  const refocus = () => heading.current?.focus();

  const add = (
    <aside key="add" className={s.add} aria-label="Add songs">
      <AddSong />
    </aside>
  );
  const main = (
    <div key="main" className={s.main}>
      {failure && <Offline error={failure} />}
      {files.length + progress.length > 0 && (
        <section aria-labelledby="progress-title">
          <h2 id="progress-title" className={s.heading}>
            In progress
          </h2>
          <ul>
            {files.map((upload) => (
              <UploadRow key={upload.key} upload={upload} onGone={refocus} />
            ))}
            {progress.map((song) => (
              <JobRow key={song.id} song={song} onGone={refocus} />
            ))}
          </ul>
        </section>
      )}
      {isNew && demo && <DemoInvite song={demo} />}
      {recent.length > 0 && (
        <section aria-labelledby="recent-title">
          <h2 id="recent-title" className={s.heading}>
            Recent
          </h2>
          <ul>
            {recent.slice(0, RECENT).map((song) => (
              <RecentRow key={song.id} song={song} now={now} />
            ))}
          </ul>
          {recent.length > RECENT && (
            <Link className={s.more} href="/library">
              Show all {own.length} songs
            </Link>
          )}
        </section>
      )}
    </div>
  );

  return (
    <main className={s.home}>
      <div className={s.head}>
        {songs === null && !failure ? (
          <h1 className="vh">Fern Chord</h1>
        ) : (
          <h1 ref={heading} tabIndex={-1} className={s.hero}>
            {isNew ? "Hear the chords in a recording" : "Your songs"}
          </h1>
        )}
        {isNew && songs && <p className={s.lead}>Fern Chord listens to a song and writes out its chords, first for the whole band, then for each instrument.</p>}
      </div>
      {/* On a phone they follow each other: a first visitor meets the demo song first, everyone else the way to add a song. */}
      {isNew ? [main, add] : [add, main]}
      <div className={s.about}>
        <ul className={s.facts}>
          <li>Songs stay on this computer. Nothing is sent anywhere.</li>
          <li>Audio you do not save is removed after 30 days. The chart stays.</li>
          <li>Add only recordings you have the right to use.</li>
        </ul>
        {demo && !isNew && <DemoLine song={demo} />}
      </div>
    </main>
  );
}
