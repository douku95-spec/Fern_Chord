"use client";

import { useSyncExternalStore } from "react";
import { type Song, clock, indexAt, positionAt } from "../lib/song.ts";
import type { Transport } from "../lib/transport.ts";
import type { ChordItem } from "../lib/view.ts";
import { ChordName } from "./ChordName.tsx";
import { Icon } from "./icons.tsx";
import s from "./PlayerBar.module.css";

const place = (time: number, song: Song) => {
  const { bar, beat } = positionAt(time, song.rhythm.beats);
  return `Bar ${bar}, beat ${beat}`;
};

/** The band's chords drive the previous and next buttons and the now-playing name. */
export function PlayerBar({ song, transport, combined, onStep }: { song: Song; transport: Transport; combined: ChordItem[]; onStep: (step: -1 | 1) => void }) {
  const playing = useSyncExternalStore(transport.subscribe, transport.playing, () => false);
  // A tenth of a second is as fine as the clock shows.
  const time = useSyncExternalStore(transport.subscribe, () => Math.floor(transport.time() * 10 + 0.001) / 10, () => 0);
  const now = useSyncExternalStore(transport.subscribe, () => indexAt(transport.time(), song.chart.lanes.combined), () => 0);
  const position = useSyncExternalStore(transport.subscribe, () => place(transport.time(), song), () => place(0, song));
  const chord = combined[now]?.view;

  return (
    <section className={s.player} aria-label="Player">
      <div className={s.buttons}>
        <button type="button" aria-label="Previous chord" onClick={() => onStep(-1)}>
          <Icon name="previous" />
        </button>
        <button type="button" className={s.play} aria-label={playing ? "Pause" : "Play"} aria-keyshortcuts="Space" onClick={transport.toggle}>
          <Icon name={playing ? "pause" : "play"} />
        </button>
        <button type="button" aria-label="Next chord" onClick={() => onStep(1)}>
          <Icon name="next" />
        </button>
      </div>
      <p className={s.now}>
        <span className={s.nowName}>
          <span className="vh">Now playing: </span>
          {chord ? <ChordName view={chord} speak /> : "N.C."}
        </span>
        <span className={s.position}>{position}</span>
      </p>
      <span className={s.clock}>{clock(time, true)}</span>
      <input
        type="range"
        className={s.scrub}
        aria-label="Playback position"
        aria-valuetext={position}
        min={0}
        max={transport.duration}
        step={0.1}
        value={time}
        style={{ "--done": time / transport.duration } as React.CSSProperties}
        onChange={(e) => transport.seek(Number(e.target.value))}
      />
      <span className={s.clock}>{clock(transport.duration, true)}</span>
      <p className={s.silent}>Mock-up: the playhead moves without sound</p>
    </section>
  );
}
