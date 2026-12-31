"use client";

import { type ExploreHandoff, buildChart, toExplore } from "@fern/chart";
import { type Key, formatChordParts, keyName, toUnicodeAccidentals, transpose, transposeKey } from "@fern/theory";
import Link from "next/link";
import { useEffect, useState } from "react";
import type { UserError } from "../../../../../contracts/project.ts";
import { ApiFailure, getEdits, getEvidence, getProject } from "../../../lib/api.ts";
import { type HarmonicFunction, harmonicFunction } from "../../../lib/harmony.ts";
import { useSettings } from "../../../lib/settings.ts";
import { ChordName, Signed } from "../../ChordName.tsx";
import { FunctionLegend, FunctionMark } from "../../FunctionMark.tsx";
import { LensSwitch } from "../../LensSwitch.tsx";
import { Icon } from "../../icons.tsx";
import c from "../../shell/controls.module.css";
import { Problem } from "../../shell/Problem.tsx";
import s from "./ExplorePage.module.css";

/** Reads the saved chart and hands it over the way Explore will get it: Deep, with the edits, as plain data. */
async function handOver(id: string): Promise<Opened> {
  const [project, evidence, edits] = await Promise.all([getProject(id), getEvidence(id), getEdits(id)]);
  const chart = buildChart(evidence, edits, { ...project.view, detail: "deep" });
  return { song: toExplore(chart, { title: project.title, projectId: project.id }), capo: project.view.capo };
}

interface Opened {
  song: ExploreHandoff;
  capo: number;
}

/** What Explore starts from. Suggestions come with the next phase, so this only shows what arrived. */
export function ExplorePage({ id }: { id: string }) {
  const [opened, setOpened] = useState<Opened | null>(null);
  const [problem, setProblem] = useState<UserError | null>(null);
  const [tries, setTries] = useState(0);

  useEffect(() => {
    let left = false;
    handOver(id).then(
      (found) => !left && setOpened(found),
      (cause: unknown) => !left && setProblem(cause instanceof ApiFailure ? cause.error : { code: "worker", what: "The chart could not be handed over.", next: "Try again." }),
    );
    return () => {
      left = true;
    };
  }, [id, tries]);
  const title = opened?.song.title;
  useEffect(() => {
    if (title) document.title = `Explore ${title} · Fern Chord`;
  }, [title]);

  if (problem) {
    const again = () => {
      setProblem(null);
      setTries(tries + 1);
    };
    return <Problem title="Explore did not open" what={problem.what} next={problem.next} onRetry={problem.code === "not-found" ? undefined : again} />;
  }
  if (!opened) {
    return (
      <main className={s.page} aria-busy="true">
        <p role="status">Handing over the chart</p>
      </main>
    );
  }
  return <Handoff id={id} {...opened} />;
}

const nameOf = (key: Key) => toUnicodeAccidentals(keyName(key));

function Handoff({ id, song, capo }: { id: string } & Opened) {
  const { notation } = useSettings();
  const edited = song.chords.filter((chord) => chord.edited).length;
  const chordsOf = song.bars.map((_, bar) => song.chords.filter((chord) => chord.bar === bar));
  const keyAt = (time: number) => song.keys.findLast((k) => k.start <= time + 0.001) ?? song.keys[0]!;

  const inSection = new Set(song.sections.flatMap((x) => Array.from({ length: x.barCount }, (_, i) => x.firstBar + i)));
  const groups: { id: string; label: string | null; bars: number[] }[] = [];
  song.bars.forEach((_, bar) => {
    const section = inSection.has(bar) ? song.sections.find((x) => bar >= x.firstBar && bar < x.firstBar + x.barCount)! : null;
    const last = groups.at(-1);
    if (last && last.id === (section?.id ?? "none")) last.bars.push(bar);
    else groups.push({ id: section?.id ?? "none", label: section?.label ?? null, bars: [bar] });
  });

  return (
    <main className={s.page}>
      <header className={s.top}>
        <div>
          <h1>{song.title}</h1>
          <ul className={s.facts} aria-label="What came over from Listen">
            <li>
              <Signed text={[...new Set(song.keys.map((k) => nameOf(transposeKey(k, song.transpose))))].join(", ")} />
            </li>
            <li>{Math.round(song.tempoBpm)} BPM</li>
            <li>
              {song.chords.length} chords in {song.bars.length} bars
            </li>
            <li>{song.sections.length === 0 ? "No sections" : song.sections.length === 1 ? "1 section" : `${song.sections.length} sections`}</li>
            <li>{edited === 0 ? "No edits" : edited === 1 ? "1 chord changed by you" : `${edited} chords changed by you`}</li>
          </ul>
          {capo > 0 && <p className={s.capo}>These are the chords as they sound. Listen shows the shapes to play with the capo on fret {capo}.</p>}
        </div>
        <LensSwitch id={id} lens="explore" />
      </header>
      <section className={s.soon} aria-labelledby="soon-title">
        <h2 id="soon-title">Your chart is here. The suggestions are not built yet.</h2>
        <p>Explore will suggest other chords for the bars you choose, each with a reason. That comes in the next phase. Until then this page shows what it will start from, and nothing here can be changed.</p>
        <Link className={c.secondary} href={`/song/${encodeURIComponent(id)}`}>
          Back to Listen
        </Link>
      </section>
      {groups.map((group, g) => (
        <section key={`${group.id}-${g}`} className={s.group} aria-label={group.label ?? "Bars without a section"}>
          {group.label && <h2>{group.label}</h2>}
          <ol className={s.bars}>
            {group.bars.map((bar) => (
              <li key={bar} className={s.bar}>
                <span className={s.number}>{song.bars[bar]!.number || "Pickup"}</span>
                <ul>
                  {chordsOf[bar]!.map((chord) => (
                    <Chord key={chord.start} chord={chord} keyRegion={keyAt(chord.start)} up={song.transpose} notation={notation} />
                  ))}
                  {chordsOf[bar]!.length === 0 && <li className={s.held}>held</li>}
                </ul>
              </li>
            ))}
          </ol>
        </section>
      ))}
      <FunctionLegend plain={false} />
    </main>
  );
}

function Chord({ chord, keyRegion, up, notation }: { chord: ExploreHandoff["chords"][number]; keyRegion: Key; up: number; notation: object }) {
  const mark = chord.edited && (
    <>
      <Icon name="pencil" size={14} />
      <span className="vh">changed by you</span>
    </>
  );
  if (!chord.chord) {
    return (
      <li className={s.chord} data-none>
        N.C. {mark}
      </li>
    );
  }
  const shown = transpose(chord.chord, up)!;
  const parts = formatChordParts(shown, { ...notation, key: transposeKey(keyRegion, up), accidentals: "unicode" });
  const base = /^(?:maj|m(?!aj)|M|Δ|ø|-|dim|aug)?/.exec(parts.quality)![0];
  const text = parts.root + parts.quality + (parts.bass ? `/${parts.bass}` : "");
  const fn: HarmonicFunction = harmonicFunction(chord.chord, keyRegion);
  return (
    <li className={s.chord} data-fn={fn}>
      <FunctionMark fn={fn} letter />
      <ChordName label={{ text, plain: text, root: parts.root, base, raised: parts.quality.slice(base.length), bass: parts.bass, spoken: text.replaceAll("♭", " flat ").replaceAll("♯", " sharp ") }} speak />
      {mark}
    </li>
  );
}
