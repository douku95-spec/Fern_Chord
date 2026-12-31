import { useRef } from "react";
import type { StemName } from "../../../../../contracts/evidence.ts";
import { hiddenStems, STEM_NAME } from "../../../lib/shown.ts";
import { Icon } from "../../icons.tsx";
import c from "../../shell/controls.module.css";
import { Term } from "../../Term.tsx";
import { useReturnFocus } from "../useKeepFocus.ts";
import { usePlayer, useWs } from "../useWorkspace.ts";
import { SoloMute } from "./SoloMute.tsx";
import s from "./PlayerBar.module.css";

/** Solo, mute and level of each instrument that is there, and the volume of everything. */
export function Mixer() {
  const { deck, state, edits, chart, setMixer, openTool } = useWs();
  const { stems, tracks, volume, approximated } = usePlayer(deck);
  const hidden = hiddenStems(state.evidence, edits.lanes);
  const there = stems.filter((name) => !hidden.includes(name));
  const box = useRef<HTMLDivElement>(null);
  useReturnFocus(box);
  const changed = there.some((name) => tracks[name].solo || tracks[name].muted || tracks[name].gain !== 1);

  return (
    <div ref={box} id="mixer" className={s.mixer} role="group" aria-labelledby="mixer-title">
      <div className={s.mixerHead}>
        <h2 id="mixer-title">Mixer</h2>
        {there.length > 0 && (
          <p>
            Each <Term id="stem">stem</Term> is one instrument taken out of the recording.
          </p>
        )}
        {changed && (
          <button type="button" className={c.quiet} onClick={() => there.forEach((name) => deck.setTrack(name, { solo: false, muted: false, gain: 1 }))}>
            Reset
          </button>
        )}
        <button type="button" className={c.icon} aria-label="Close the mixer" onClick={() => setMixer(false)}>
          <Icon name="close" />
        </button>
      </div>
      {there.length === 0 ? (
        <p className={s.none}>{chart.provisional ? "The instruments can be mixed here once they have been separated." : "This song has no separate instruments to mix."}</p>
      ) : (
        <ul className={s.channels}>
          {there.map((name) => (
            <Channel key={name} name={name} />
          ))}
        </ul>
      )}
      <label className={s.volumeRow}>
        Volume
        <Level value={volume} max={1} text={`${Math.round(volume * 100)}%`} onChange={deck.setVolume} />
      </label>
      {!chart.provisional && (
        <button type="button" className={c.quiet} onClick={() => (setMixer(false), openTool("instruments"))}>
          An instrument is missing or wrong
        </button>
      )}
      {approximated.length > 0 && (
        <p className={s.none} role="status">
          This phone mixes three instruments at a time, so the level of {approximated.map((n) => STEM_NAME[n].toLowerCase()).join(" and ")} is not followed right now.
        </p>
      )}
    </div>
  );
}

function Channel({ name }: { name: StemName }) {
  const { deck } = useWs();
  const { tracks } = usePlayer(deck);
  const { gain, muted, solo } = tracks[name];
  const other = Object.values(tracks).some((t) => t.solo) && !solo;
  return (
    <li className={s.channel} data-silent={(!solo && muted) || other || undefined}>
      <span className={s.stem}>{STEM_NAME[name]}</span>
      <SoloMute deck={deck} stem={name} />
      <Level value={gain} max={2} label={`${STEM_NAME[name]} level`} text={`${Math.round(gain * 100)}%`} onChange={(v) => deck.setTrack(name, { gain: v })} />
    </li>
  );
}

function Level({ value, max, label, text, onChange }: { value: number; max: number; label?: string; text: string; onChange: (value: number) => void }) {
  return (
    <span className={s.level}>
      <input
        type="range"
        className={s.scrub}
        aria-label={label}
        aria-valuetext={text}
        min={0}
        max={max}
        step={0.05}
        value={value}
        style={{ "--done": value / max } as React.CSSProperties}
        onChange={(e) => onChange(Number(e.target.value))}
      />
      <span className={s.percent}>{text}</span>
    </span>
  );
}
