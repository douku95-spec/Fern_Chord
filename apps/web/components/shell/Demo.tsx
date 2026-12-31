"use client";

import Link from "next/link";
import { useEffect, useState } from "react";
import type { Chart, ChartEvent } from "@fern/chart";
import type { Peaks, ProjectMeta } from "../../../../contracts/project.ts";
import { getEdits, getEvidence, getPeaks } from "../../lib/api.ts";
import { useSettings } from "../../lib/settings.ts";
import { ChordName } from "../ChordName.tsx";
import { Icon } from "../icons.tsx";
import s from "./Demo.module.css";
import { lengthSpoken, lengthText } from "./format.ts";

export const playHref = (id: string) => `/song/${id}?play=1`;

interface Excerpt {
  bars: { number: number; at: number }[];
  chords: { event: ChartEvent; from: number; to: number }[];
  /** Loudness from 0 to 1, evenly spread. */
  wave: number[];
  keyName: string;
}

const BARS = 8;
const STEPS = 150;

/** The first bars as the song page shows them. Positions run from 0 to 1. */
function excerptOf(chart: Chart, peaks: Peaks): Excerpt | null {
  const first = chart.bars.findIndex((b) => b.number > 0);
  const bars = chart.bars.slice(first, first + BARS);
  if (first < 0 || bars.length < BARS) return null;
  const start = bars[0]!.start;
  const end = bars.at(-1)!.end;
  const place = (time: number) => Math.min(1, Math.max(0, (time - start) / (end - start)));
  const loud = peaks.tracks.mix ?? [];
  const steps = Array.from({ length: STEPS }, (_, i) => {
    const at = (t: number) => Math.floor((start + ((end - start) * t) / STEPS) * peaks.perSecond);
    return Math.max(0, ...loud.slice(at(i), Math.max(at(i) + 1, at(i + 1))));
  });
  const loudest = Math.max(1, ...steps);
  const wave = steps.map((v) => v / loudest);
  return {
    bars: bars.map((b) => ({ number: b.number, at: place(b.start) })),
    chords: chart.lanes[0]!.events
      .filter((e) => e.kind === "chord" && e.end > start && e.start < end)
      .map((event) => ({ event, from: place(event.start), to: place(event.end) })),
    wave,
    keyName: chart.keys[0]?.text ?? "",
  };
}

/** The demo song as an invitation: its real first bars, and one thing to press. */
export function DemoInvite({ song }: { song: ProjectMeta }) {
  const { notation } = useSettings();
  const [excerpt, setExcerpt] = useState<Excerpt | null>(null);

  useEffect(() => {
    let current = true;
    void (async () => {
      const [{ buildChart }, evidence, edits, peaks] = await Promise.all([import("@fern/chart"), getEvidence(song.id), getEdits(song.id), getPeaks(song.id)]);
      if (current) setExcerpt(excerptOf(buildChart(evidence, edits, song.view, notation), peaks));
    })().catch((error: unknown) => {
      // The invitation works without its picture.
      console.warn(error);
    });
    return () => {
      current = false;
    };
  }, [song, notation]);

  return (
    <Link className={s.demo} href={playHref(song.id)} aria-label={`Play “${song.title}”, the demo song`}>
      <span className={s.head}>
        <span className={s.play}>
          <Icon name="play" size={28} />
        </span>
        <span>
          <span className={s.title}>Play “{song.title}”</span>
          <span className={s.meta}>
            <span>Demo song</span>
            <span>{lengthText(song.durationSec)}</span>
            {excerpt && <span>{excerpt.keyName}</span>}
          </span>
        </span>
      </span>
      <span className={s.strip} aria-hidden="true">
        {excerpt && (
          <>
            <span className={s.bars}>
              {excerpt.bars.map((b) => (
                <span key={b.number} style={{ left: `${b.at * 100}%` }}>
                  {b.number}
                </span>
              ))}
            </span>
            <svg className={s.wave} viewBox={`0 0 ${STEPS} 2`} preserveAspectRatio="none">
              <path d={excerpt.wave.map((v, i) => `M${i + 0.5} ${1 - Math.max(0.03, v * 0.95)}V${1 + Math.max(0.03, v * 0.95)}`).join("")} />
            </svg>
            <span className={s.chords}>
              {excerpt.chords.map(({ event, from, to }) => (
                <span key={event.id} className={s.leaf} style={{ left: `${from * 100}%`, width: `calc(${(to - from) * 100}% - 3px)` }}>
                  <ChordName label={event.label} />
                </span>
              ))}
            </span>
          </>
        )}
      </span>
    </Link>
  );
}

/** Once there are songs, one line is enough. */
export function DemoLine({ song }: { song: ProjectMeta }) {
  return (
    <Link className={s.line} href={playHref(song.id)}>
      <Icon name="play" size={20} />
      <span>
        Play the demo song<span className="vh">, {song.title}, {lengthSpoken(song.durationSec)}</span>
      </span>
    </Link>
  );
}
