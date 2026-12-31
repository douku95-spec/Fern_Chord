import { type RefObject, useLayoutEffect, useRef } from "react";
import { clock, placeText } from "../../../lib/chart-index.ts";
import { shownLabel } from "../../../lib/shown.ts";
import { ChordName } from "../../ChordName.tsx";
import { Icon } from "../../icons.tsx";
import { SPEEDS } from "../useKeys.ts";
import { useAtPlayhead, usePlayer, useWs } from "../useWorkspace.ts";
import { Mixer } from "./Mixer.tsx";
import s from "./PlayerBar.module.css";

/** Tells the styles how high the bar is. On a short phone screen the line with the chosen chord stays right above it. */
function useBarHeight(bar: RefObject<HTMLDivElement | null>) {
  useLayoutEffect(() => {
    const page = bar.current!.closest<HTMLElement>("[data-detail]")!;
    const seen = new ResizeObserver(([entry]) => page.style.setProperty("--player-bar", `${entry!.borderBoxSize[0]!.blockSize}px`));
    seen.observe(bar.current!);
    return () => seen.disconnect();
  }, [bar]);
}

export function PlayerBar() {
  const ws = useWs();
  const bar = useRef<HTMLDivElement>(null);
  useBarHeight(bar);
  const { deck, chart } = ws;
  const player = usePlayer(deck);
  const audible = player.duration > 0;
  const { playing, status, loop, error } = player;
  const waiting = playing && status === "waiting";

  return (
    <section className={s.player} aria-label="Player" data-coach="player">
      {ws.mixer && <Mixer />}
      {error && (
        <p className={s.error} role="alert">
          <b>{error.what}</b> {error.next}
        </p>
      )}
      {status === "blocked" && (
        <p className={s.error} role="status">
          <b>Your browser wants a click before it makes sound.</b> Press Play to start.
        </p>
      )}
      <div ref={bar} className={s.bar}>
        <div className={s.buttons}>
          <button type="button" className={s.round} aria-label="Previous chord" onClick={() => ws.skip(-1)}>
            <Icon name="previous" />
          </button>
          <button type="button" className={s.play} data-blocked={status === "blocked" || undefined} data-waiting={waiting || undefined} aria-label={playing ? "Pause" : "Play"} aria-keyshortcuts="Space" disabled={!audible} onClick={deck.toggle}>
            <Icon name={playing ? "pause" : "play"} />
          </button>
          <button type="button" className={s.round} aria-label="Next chord" onClick={() => ws.skip(1)}>
            <Icon name="next" />
          </button>
        </div>
        <Now />
        <Scrub duration={chart.durationSec} />
        {audible && (
          <div className={s.extras}>
            <button type="button" className={s.toggle} aria-pressed={loop !== null} aria-keyshortcuts="L" title={loop ? "Stop looping" : "Loop the chosen chord or bars"} onClick={() => (loop ? ws.setLoop(null) : ws.loopSelection())}>
              <Icon name="loop" /> <span>Loop</span>
            </button>
            <label className={s.speed} data-changed={player.speed !== 1 || undefined}>
              <span>Speed</span>
              <select value={player.speed} onChange={(e) => deck.setSpeed(Number(e.target.value))}>
                {SPEEDS.toReversed().map((speed) => (
                  <option key={speed} value={speed}>
                    {Math.round(speed * 100)}%
                  </option>
                ))}
              </select>
            </label>
            <button type="button" className={s.toggle} aria-expanded={ws.mixer} aria-controls="mixer" title="Mixer" onClick={() => ws.setMixer(!ws.mixer)}>
              <Icon name="mixer" /> <span>Mixer</span>
            </button>
          </div>
        )}
      </div>
    </section>
  );
}

/** The chord that sounds, and where that is. */
function Now() {
  const { deck, index } = useWs();
  // The silence before the first beat needs no name.
  const event = useAtPlayhead(deck, (time) => (index.position(time) ? index.event("combined", time) : null));
  const place = useAtPlayhead(deck, (time) => placeText(index.position(time)));
  return (
    <p className={s.now}>
      {event && (
        <span className={s.nowName}>
          <span className="vh">Now playing: </span>
          <ChordName label={shownLabel(event)} speak />
        </span>
      )}
      <span className={s.position}>{place}</span>
    </p>
  );
}

function Scrub({ duration }: { duration: number }) {
  const { deck, index } = useWs();
  // A tenth of a second is as fine as the clock shows.
  const time = useAtPlayhead(deck, (t) => Math.floor(t * 10 + 0.001) / 10);
  const share = duration > 0 ? Math.min(1, time / duration) : 0;
  return (
    <div className={s.track}>
      <span className={s.clock}>{clock(time, true)}</span>
      <input
        type="range"
        className={s.scrub}
        aria-label="Playback position"
        aria-valuetext={`${placeText(index.position(time))}, ${clock(time)}`}
        min={0}
        max={duration}
        step={0.1}
        value={time}
        style={{ "--done": share } as React.CSSProperties}
        onChange={(e) => deck.seek(Number(e.target.value))}
      />
      <span className={s.clock}>{clock(duration, true)}</span>
    </div>
  );
}
