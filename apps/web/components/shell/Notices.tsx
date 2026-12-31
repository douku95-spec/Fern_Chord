"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";
import { useEffect, useRef, useState } from "react";
import type { ProjectMeta } from "../../../../contracts/project.ts";
import { Icon } from "../icons.tsx";
import { announce } from "./announce.ts";
import c from "./controls.module.css";
import s from "./Notices.module.css";
import { isActive } from "./progress.ts";
import { onMilestone } from "./songs.ts";
import { onUpload } from "./uploads.ts";

interface Notice {
  /** A new notice about the same thing takes the place of the old one. */
  about: string;
  /** Set when `about` is not the song itself. */
  song?: string;
  /** Changes each time, so that the time to read starts again. */
  key: number;
  title: string;
  text: string;
  link: { href: string; label: string } | null;
  trouble: boolean;
  /** For news that no page shows by itself. */
  everywhere?: true;
}

const HOME = { href: "/", label: "Show progress" };
const READ_MS = 12_000;
const MOST = 3;

type News = Omit<Notice, "key">;
const newsListeners = new Set<(news: News) => void>();
/** Tells the outcome of something that was done away from the place where it shows. */
export const notify = (news: News): void => newsListeners.forEach((l) => l(news));

/**
 * News about songs for people who are on another page. Nothing opens by itself:
 * a finished sketch is offered here and on Home, and announced to screen readers.
 */
export function Notices() {
  const path = usePathname();
  const here = useRef(path);
  const [notices, setNotices] = useState<Notice[]>([]);

  useEffect(() => {
    here.current = path;
    setNotices((all) => all.filter((n) => n.everywhere || (path !== "/" && path !== `/song/${n.song ?? n.about}`)));
  }, [path]);

  useEffect(() => {
    let count = 0;
    let adding = 0;
    const show = (notice: News, spoken: string) => {
      announce(spoken);
      // Home and the library show the state of every song themselves, and a song page that of its own.
      if (!notice.everywhere && ["/", "/library", `/song/${notice.song ?? notice.about}`].includes(here.current)) return;
      count += 1;
      setNotices((all) => [...all.filter((n) => n.about !== notice.about && n.song !== notice.about), { ...notice, key: count }].slice(-MOST));
    };
    const onNews = (news: News) => show(news, `${news.title}. ${news.text}`);
    newsListeners.add(onNews);
    const soundIsBack = ({ id, title }: ProjectMeta) => {
      const text = "Its chart and your changes are as you left them.";
      show({ about: id, title: `The sound of “${title}” is back`, text, link: { href: `/song/${id}`, label: "Open the chart" }, trouble: false, everywhere: true }, `The sound of ${title} is back. ${text}`);
    };
    const offs = [
      () => void newsListeners.delete(onNews),
      onUpload((e) => {
        if (e.kind === "refused") {
          const text = `${e.error.what} ${e.error.next}`;
          return show({ about: `file-${e.name}`, title: e.name, text, link: { href: "/", label: "Go to Home" }, trouble: true }, `${e.name} was not added. ${text}`);
        }
        const { id, title, job, warning } = e.song;
        const href = `/song/${id}`;
        if (e.kind === "back") {
          if (job.fullReady && !isActive(job)) return soundIsBack(e.song);
          // The parts were removed with the audio, so they have to be made again.
          const text = job.sketchReady ? "The recording is read once more, which takes about as long as the first time. The chart opens meanwhile." : "The recording is read from the start.";
          const link = job.sketchReady ? { href, label: "Open the chart" } : HOME;
          return show({ about: id, title: `“${title}” gets its sound back`, text, link, trouble: false, everywhere: true }, `${title} gets its sound back. ${text}`);
        }
        adding += 1;
        const careful = warning ? ` ${warning.what} ${warning.next}` : "";
        // The same file was analysed before.
        if (job.fullReady) return show({ about: id, title, text: `The chart is ready.${careful}`, link: { href, label: "Open the chart" }, trouble: false }, `${title} is ready.${careful}`);
        const text = (adding === 1 ? "Added. The sketch comes first." : `Added, with ${adding - 1} more.`) + careful;
        show({ about: "adding", song: id, title, text, link: HOME, trouble: false }, `${title} was added.${careful}`);
      }),
      onMilestone(({ kind, song }) => {
        const { id, title, job } = song;
        if (kind === "sound") return soundIsBack(song);
        const href = `/song/${id}`;
        if (kind === "sketch") return show({ about: id, title, text: "The sketch is ready.", link: { href, label: "Open the sketch" }, trouble: false }, `The sketch of ${title} is ready.`);
        if (kind === "done") return show({ about: id, title, text: "Every instrument has been read.", link: { href, label: "Open the chart" }, trouble: false }, `${title} is finished.`);
        const text = `${job.error?.what ?? "The analysis stopped."} ${job.error?.next ?? ""}`;
        show({ about: id, title, text, link: { href: "/", label: "Go to Home" }, trouble: true }, `${title} stopped. ${text}`);
      }),
    ];
    return () => offs.forEach((off) => off());
  }, []);

  const drop = (key: number) => setNotices((all) => all.filter((n) => n.key !== key));
  if (notices.length === 0) return null;
  return (
    <section className={s.notices} aria-label="News about your songs">
      {notices.map((n) => (
        <NoticeCard key={n.key} notice={n} onDrop={() => drop(n.key)} />
      ))}
    </section>
  );
}

function NoticeCard({ notice: { title, text, link, trouble }, onDrop }: { notice: Notice; onDrop: () => void }) {
  const [held, setHeld] = useState(false);
  const drop = useRef(onDrop);
  drop.current = onDrop;
  useEffect(() => {
    // Trouble stays until someone has dealt with it, and nothing goes while it is being read.
    if (held || trouble) return;
    const timer = setTimeout(() => drop.current(), READ_MS);
    return () => clearTimeout(timer);
  }, [held, trouble]);
  return (
    <div
      className={s.notice}
      data-trouble={trouble || undefined}
      onPointerEnter={() => setHeld(true)}
      onPointerLeave={() => setHeld(false)}
      onFocus={() => setHeld(true)}
      onBlur={() => setHeld(false)}
    >
      <p className={s.title}>
        <bdi>{title}</bdi>
      </p>
      <button type="button" className={`${c.icon} ${s.close}`} aria-label={`Close the message about ${title}`} onClick={onDrop}>
        <Icon name="close" />
      </button>
      <p className={s.text}>{text}</p>
      {link && (
        <Link className={s.link} href={link.href}>
          {link.label}
        </Link>
      )}
    </div>
  );
}
