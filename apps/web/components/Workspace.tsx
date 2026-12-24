"use client";

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import type { DetailLevel, LaneName } from "../../../contracts/evidence.ts";
import { spellInKey } from "../lib/chords.ts";
import { type Selection, type Song, eventKey, nearestIndex } from "../lib/song.ts";
import { createTransport } from "../lib/transport.ts";
import { type Choices, buildLanes } from "../lib/view.ts";
import { KeyName } from "./ChordName.tsx";
import { DepthControl } from "./DepthControl.tsx";
import { EvidencePanel } from "./EvidencePanel.tsx";
import { FunctionLegend } from "./FunctionMark.tsx";
import { LensSwitch } from "./LensSwitch.tsx";
import { PlayerBar } from "./PlayerBar.tsx";
import { Rail } from "./Rail.tsx";
import { Timeline } from "./Timeline.tsx";
import s from "./Workspace.module.css";

/** The mock-up opens at Deep to show every part. The PRD's default for a new user is Simple. */
const FIRST_LEVEL: DetailLevel = "deep";

/** What each level opens by itself. Either panel can be overridden until the level changes. */
const OPENS: Record<DetailLevel, { instruments: boolean; evidence: boolean }> = {
  simple: { instruments: false, evidence: false },
  standard: { instruments: false, evidence: true },
  deep: { instruments: true, evidence: true },
};

export function Workspace({ song }: { song: Song }) {
  const [level, setLevel] = useState<DetailLevel>(FIRST_LEVEL);
  const [open, setOpen] = useState(OPENS[FIRST_LEVEL]);
  const [selected, setSelected] = useState<Selection>({ lane: "combined", index: 0 });
  const [choices, setChoices] = useState<Choices>({});
  const [notice, setNotice] = useState({ text: "", visible: false });
  const [transport] = useState(() => createTransport(song.source.durationSec));
  const chart = useRef<HTMLDivElement>(null);

  const lanes = useMemo(() => buildLanes(song, level, choices), [song, level, choices]);
  const shown = useMemo(() => (open.instruments ? lanes : lanes.filter((l) => l.name === "combined")), [lanes, open.instruments]);
  const combined = lanes[0]!.items;
  const item = lanes.find((l) => l.name === selected.lane)!.items[selected.index]!;

  /** While paused the playhead goes to the chosen chord; during playback it is left alone. */
  const select = useCallback(
    (next: Selection, focus = false) => {
      setSelected(next);
      const event = song.chart.lanes[next.lane]![next.index]!;
      if (!transport.playing()) transport.seek(event.start);
      const leaf = chart.current?.querySelector<HTMLElement>(`[data-chord="${eventKey(next)}"]`);
      if (focus) leaf?.focus({ preventScroll: true });
      leaf?.scrollIntoView({ block: "nearest", inline: "nearest" });
    },
    [song, transport],
  );

  const showInstruments = (instruments: boolean) => {
    setOpen((o) => ({ ...o, instruments }));
    if (!instruments && selected.lane !== "combined") {
      const start = item.event.start;
      setSelected({ lane: "combined", index: nearestIndex(start, song.chart.lanes.combined) });
    }
  };

  const changeLevel = (next: DetailLevel) => {
    setLevel(next);
    showInstruments(OPENS[next].instruments);
    setOpen(OPENS[next]);
  };

  const choose = (choice: number) => {
    setChoices((c) => ({ ...c, [item.id]: choice }));
    const reading = choice > 0 ? item.event.alternates[choice - 1]! : item.event.reading;
    setNotice({ text: `Bar ${item.position.bar}, beat ${item.position.beat} is now ${reading.symbol}`, visible: false });
  };

  const unbuilt = useCallback((place: string) => setNotice({ text: `${place} is not built yet.`, visible: true }), []);

  useEffect(() => {
    if (!notice.visible) return;
    const timer = setTimeout(() => setNotice({ text: "", visible: false }), 4000);
    return () => clearTimeout(timer);
  }, [notice]);

  useEffect(() => {
    const move = (lane: LaneName, index: number) => {
      const count = song.chart.lanes[lane]!.length;
      select({ lane, index: Math.min(count - 1, Math.max(0, index)) }, true);
    };
    const changeLane = (step: -1 | 1): boolean => {
      const next = shown[shown.findIndex((l) => l.name === selected.lane) + step];
      if (!next) return false;
      const { start, end } = song.chart.lanes[selected.lane]![selected.index]!;
      const from = Math.min(Math.max(transport.time(), start), end - 0.01);
      select({ lane: next.name, index: nearestIndex(from, song.chart.lanes[next.name]!) }, true);
      return true;
    };

    const onKeyDown = (e: KeyboardEvent) => {
      if (e.defaultPrevented || e.ctrlKey || e.metaKey || e.altKey) return;
      const target = e.target as HTMLElement;
      const onChord = target.closest("[data-chord]") !== null;
      const input = target.closest("input");
      const onControl = !onChord && target.closest("button, a, input") !== null;

      if (e.key === " ") {
        // Space does nothing by itself on a slider or a chosen radio, so there it can play too.
        const free = onChord || !onControl || (input !== null && (input.type === "range" || input.checked));
        if (!free) return;
        e.preventDefault();
        if (!e.repeat) transport.toggle();
        return;
      }
      if (onControl) return;
      let handled = true;
      if (e.key === "ArrowRight") move(selected.lane, selected.index + 1);
      else if (e.key === "ArrowLeft") move(selected.lane, selected.index - 1);
      else if (!onChord) return;
      else if (e.key === "ArrowDown") handled = changeLane(1);
      else if (e.key === "ArrowUp") handled = changeLane(-1);
      else if (e.key === "Home") move(selected.lane, 0);
      else if (e.key === "End") move(selected.lane, Infinity);
      else return;
      if (handled) e.preventDefault();
    };
    // Firefox clicks a button when Space is released, even if the press was handled.
    const onKeyUp = (e: KeyboardEvent) => {
      if (e.key === " " && (e.target as HTMLElement).closest("[data-chord]")) e.preventDefault();
    };
    addEventListener("keydown", onKeyDown);
    addEventListener("keyup", onKeyUp);
    return () => {
      removeEventListener("keydown", onKeyDown);
      removeEventListener("keyup", onKeyUp);
    };
  }, [select, selected, shown, song, transport]);

  const step = (by: -1 | 1) => {
    const here = nearestIndex(transport.time(), song.chart.lanes.combined);
    const index = Math.min(combined.length - 1, Math.max(0, here + by));
    transport.seek(combined[index]!.event.start);
    select({ lane: "combined", index });
  };

  const { rhythm, chart: derived } = song;
  const keys = derived.keys.filter((k, i, all) => all.findIndex((o) => o.tonic === k.tonic && o.mode === k.mode) === i);

  return (
    <div className={s.workspace}>
      <Rail onUnbuilt={unbuilt} />
      <main className={s.main}>
        <div className={s.top}>
          <div>
            <h1 className={s.title}>{song.title}</h1>
            <ul className={s.meta} aria-label="About this song">
              <li>Demo song</li>
              <li>
                {keys.map((k, i) => (
                  <span key={k.start}>
                    {i > 0 && ", "}
                    <KeyName tonic={spellInKey(k.tonic, k)} mode={k.mode} />
                  </span>
                ))}
              </li>
              <li>{rhythm.tempoBpm} BPM</li>
              <li>{rhythm.beatsPerBar}/4</li>
            </ul>
          </div>
          <LensSwitch onUnbuilt={unbuilt} />
        </div>
        <div className={s.tools}>
          <DepthControl level={level} onChange={changeLevel} />
          <button type="button" role="switch" aria-checked={open.instruments} className={s.switch} onClick={() => showInstruments(!open.instruments)}>
            <i aria-hidden="true" />
            Instrument lanes
          </button>
        </div>
        <div ref={chart}>
          <Timeline song={song} lanes={shown} level={level} selected={selected} transport={transport} onSelect={select} />
        </div>
        <div className={s.foot}>
          <FunctionLegend plain={level === "simple"} />
          <p className={s.keys}>
            <kbd>Space</kbd> plays, <kbd>←</kbd> <kbd>→</kbd> step through chords
            {open.instruments && (
              <>
                , <kbd>↑</kbd> <kbd>↓</kbd> change lane
              </>
            )}
          </p>
        </div>
      </main>
      <div className={s.side}>
        <EvidencePanel
          item={item}
          lanes={lanes}
          plain={level === "simple"}
          open={open.evidence}
          choice={choices[item.id] ?? 0}
          onOpen={(evidence) => setOpen((o) => ({ ...o, evidence }))}
          onChoose={choose}
        />
      </div>
      <PlayerBar song={song} transport={transport} combined={combined} onStep={step} />
      <p role="status" className={notice.visible ? s.notice : "vh"}>
        {notice.text}
      </p>
    </div>
  );
}
