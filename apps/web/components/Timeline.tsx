"use client";

import { type RefObject, memo, useEffect, useMemo, useRef, useSyncExternalStore } from "react";
import type { DetailLevel, LaneName } from "../../../contracts/evidence.ts";
import { spellInKey } from "../lib/chords.ts";
import { LANE_LABEL, type Selection, type Song, indexAt } from "../lib/song.ts";
import type { Transport } from "../lib/transport.ts";
import type { ChordItem, Lane } from "../lib/view.ts";
import { ChordName, KeyName, Note } from "./ChordName.tsx";
import { FunctionMark } from "./FunctionMark.tsx";
import { RootLine } from "./RootLine.tsx";
import { Waveform } from "./Waveform.tsx";
import { Icon } from "./icons.tsx";
import s from "./Timeline.module.css";

const PX_PER_SECOND = 63;

const LANE_NOTE: Partial<Record<LaneName, string>> = {
  combined: "Whole band",
  bass: "Lowest notes",
  other: "Synths and the rest",
};

interface Props {
  song: Song;
  lanes: Lane[];
  level: DetailLevel;
  selected: Selection;
  transport: Transport;
  onSelect: (selection: Selection) => void;
}

export function Timeline({ song, lanes, level, selected, transport, onSelect }: Props) {
  const scroller = useRef<HTMLDivElement>(null);
  const width = Math.round(transport.duration * PX_PER_SECOND);

  return (
    <section className={s.timeline} data-solo={lanes.length === 1 || undefined} data-level={level} aria-labelledby="timeline-title">
      <h2 id="timeline-title" className="vh">
        Timeline
      </h2>
      <div ref={scroller} className={s.scroller}>
        <div className={s.track} style={{ "--width": `${width}px` } as React.CSSProperties}>
          <Ruler song={song} />
          <div className={s.row}>
            <p className={s.head}>
              Mix <small>Full recording</small>
            </p>
            <Waveform song={song} transport={transport} pxPerSecond={PX_PER_SECOND} scroller={scroller} />
          </div>
          {lanes.map((lane) => (
            <LaneRow
              key={lane.name}
              lane={lane}
              level={level}
              width={width}
              selectedIndex={selected.lane === lane.name ? selected.index : -1}
              transport={transport}
              onSelect={onSelect}
            />
          ))}
          <Playhead transport={transport} scroller={scroller} />
        </div>
      </div>
    </section>
  );
}

const Ruler = memo(function Ruler({ song }: { song: Song }) {
  const { beats } = song.rhythm;
  const bars = beats.filter((b) => b.beatInBar === 1);
  return (
    <div className={s.row} aria-hidden="true">
      <div className={`${s.head} ${s.rulerHead}`}>
        <span>Key</span>
        <span>Bar</span>
      </div>
      <div className={s.ruler}>
        {song.chart.keys.map((k) => (
          <div key={k.start} className={s.key} style={{ left: k.start * PX_PER_SECOND, width: (k.end - k.start) * PX_PER_SECOND }}>
            <span>
              <KeyName tonic={spellInKey(k.tonic, k)} mode={k.mode} />
            </span>
          </div>
        ))}
        {beats.map((b) => (
          <i key={b.time} className={b.beatInBar === 1 ? s.downbeat : s.beat} style={{ left: b.time * PX_PER_SECOND }} />
        ))}
        {bars.map((b, i) => (
          <span key={b.time} className={s.bar} style={{ left: b.time * PX_PER_SECOND }}>
            {i + 1}
          </span>
        ))}
      </div>
    </div>
  );
});

const LaneRow = memo(function LaneRow({
  lane,
  level,
  width,
  selectedIndex,
  transport,
  onSelect,
}: {
  lane: Lane;
  level: DetailLevel;
  width: number;
  selectedIndex: number;
  transport: Transport;
  onSelect: Props["onSelect"];
}) {
  const events = useMemo(() => lane.items.map((i) => i.event), [lane]);
  const live = useSyncExternalStore(
    transport.subscribe,
    () => indexAt(transport.time(), events),
    () => 0,
  );
  const titleId = `lane-${lane.name}`;
  return (
    <div className={s.row} data-lane={lane.name}>
      <h3 id={titleId} className={s.head}>
        {LANE_LABEL[lane.name]} {LANE_NOTE[lane.name] && <small>{LANE_NOTE[lane.name]}</small>}
      </h3>
      <div className={s.lane}>
        <ol aria-labelledby={titleId} className={s.chords}>
          {lane.items.map((item) => (
            <li key={item.id}>
              <Leaf item={item} letters={level !== "simple"} selected={item.index === selectedIndex} live={item.index === live} onSelect={onSelect} />
            </li>
          ))}
        </ol>
        <RootLine items={lane.items} level={level} pxPerSecond={PX_PER_SECOND} width={width} />
      </div>
    </div>
  );
});

const Leaf = memo(function Leaf({ item, letters, selected, live, onSelect }: { item: ChordItem; letters: boolean; selected: boolean; live: boolean; onSelect: Props["onSelect"] }) {
  const { event, fn } = item;
  return (
    <button
      type="button"
      className={s.leaf}
      data-chord={item.id}
      data-fn={fn ?? undefined}
      data-unsure={item.unsure || undefined}
      data-held={item.held ? true : undefined}
      data-empty={!item.view && !item.held ? true : undefined}
      data-live={live || undefined}
      aria-current={selected ? "true" : undefined}
      aria-label={item.label}
      tabIndex={selected ? 0 : -1}
      style={{ left: event.start * PX_PER_SECOND, width: (event.end - event.start) * PX_PER_SECOND - 3 }}
      onClick={() => onSelect({ lane: item.lane, index: item.index })}
    >
      {item.lane === "combined" && (
        <span className={s.tags}>
          {fn && <FunctionMark fn={fn} letter={letters} />}
          {item.edited && <Icon name="pencil" size={14} />}
        </span>
      )}
      <span className={s.name}>{item.view ? <ChordName view={item.view} /> : item.held ? <Note note={item.held} /> : <span aria-hidden="true">N.C.</span>}</span>
    </button>
  );
});

/** Moves outside React, so playback does not re-render the chart. Turns the page when it leaves the view. */
function Playhead({ transport, scroller }: { transport: Transport; scroller: RefObject<HTMLDivElement | null> }) {
  const ref = useRef<HTMLDivElement>(null);
  useEffect(() => {
    const line = ref.current!;
    const view = scroller.current!;
    const place = () => {
      const x = transport.time() * PX_PER_SECOND;
      line.style.transform = `translateX(${x}px)`;
      if (!transport.playing()) return;
      const visible = view.clientWidth - line.offsetLeft;
      if (x < view.scrollLeft || x > view.scrollLeft + visible - 24) view.scrollLeft = Math.max(0, x - 24);
    };
    place();
    return transport.subscribe(place);
  }, [transport, scroller]);
  return <div ref={ref} className={s.playhead} aria-hidden="true" />;
}
