"use client";

import { type ReactNode, useEffect, useRef, useState } from "react";
import type { ChordLabel } from "@fern/chart";
import type { Note, TermId } from "../../lib/glossary.ts";
import { changeSettings, FEWEST_STRINGS, MOST_STRINGS, type Settings, useSettings } from "../../lib/settings.ts";
import { setTheme, useTheme } from "../../lib/theme.ts";
import { ChordName } from "../ChordName.tsx";
import { DepthControl } from "../DepthControl.tsx";
import { Icon } from "../icons.tsx";
import { Term } from "../Term.tsx";
import { announce } from "./announce.ts";
import c from "./controls.module.css";
import s from "./SettingsPage.module.css";
import { symbolOf } from "./symbol.ts";
import { playNotes } from "./synth.ts";
import { isStrung, pitchName, pitchSpoken, presetOf, type Strung, TUNINGS, withInstrument } from "./tunings.ts";

function Part({ title, about, children }: { title: string; about?: ReactNode; children: ReactNode }) {
  return (
    <section className={s.part} aria-label={title}>
      <div>
        <h2 className={s.heading}>{title}</h2>
        {about && <p className={s.about}>{about}</p>}
      </div>
      <div className={s.controls}>{children}</div>
    </section>
  );
}

interface ChoiceProps<T extends string> {
  legend: string;
  /** The word in the glossary that the legend is about. */
  term?: TermId;
  /** Hidden when the heading beside it says the same. */
  hideLegend?: boolean;
  options: readonly { value: T; show: ReactNode }[];
  value: T;
  onChange: (value: T) => void;
}

function Choice<T extends string>({ legend, term, hideLegend, options, value, onChange }: ChoiceProps<T>) {
  return (
    <fieldset className={s.choice}>
      <legend className={hideLegend ? "vh" : s.legend}>{term ? <Term id={term}>{legend}</Term> : legend}</legend>
      <div className={s.options}>
        {options.map((o) => (
          <label key={o.value} className={s.option}>
            <input type="radio" name={legend} value={o.value} checked={o.value === value} onChange={() => onChange(o.value)} />
            <span>{o.show}</span>
          </label>
        ))}
      </div>
    </fieldset>
  );
}

const Named = ({ label }: { label: ChordLabel }) => (
  <>
    <ChordName label={label} />
    <span className="vh">{label.text}</span>
  </>
);

const INSTRUMENTS = [
  { value: "guitar", show: "Guitar" },
  { value: "bass", show: "Bass" },
  { value: "piano", show: "Piano or keys" },
  { value: "other", show: "Something else" },
] as const;

const CAPO = <Term id="capo">capo</Term>;
const EFFECT: Record<Settings["instrument"], ReactNode> = {
  guitar: <>The guitar lane comes right under the combined lane, and songs offer a {CAPO}.</>,
  bass: "The bass lane comes right under the combined lane.",
  piano: "The piano lane comes right under the combined lane.",
  other: <>Lanes stay in their usual order, and songs offer a {CAPO}.</>,
};

function Strings({ instrument, tuning }: { instrument: Strung; tuning: readonly number[] }) {
  const preset = presetOf(instrument, tuning);
  const [playing, setPlaying] = useState(false);
  const stop = useRef<(() => void) | null>(null);
  useEffect(() => () => stop.current?.(), []);

  const set = (strings: readonly number[]) => {
    stop.current?.();
    changeSettings({ tuning: strings });
  };
  const hear = () => {
    if (stop.current) return stop.current();
    const notes = tuning.map((midi, i): Note => ({ voice: "tone", midi, at: i * 0.45, seconds: 1.4, loud: 0.8 }));
    setPlaying(true);
    stop.current = playNotes(notes, tuning.length * 0.45 + 1, (at) => {
      if (at !== null) return;
      stop.current = null;
      setPlaying(false);
    });
  };
  const [lowest, highest] = instrument === "guitar" ? [28, 76] : [16, 60];
  const choices = [...new Set([...Array.from({ length: highest - lowest + 1 }, (_, i) => lowest + i), ...tuning])].sort((a, b) => a - b);

  return (
    <>
      <div className={s.line}>
        <select className={c.select} aria-label="Tuning" value={preset?.name ?? ""} onChange={(e) => set(TUNINGS[instrument].find((t) => t.name === e.target.value)!.strings)}>
          {!preset && (
            <option value="" disabled>
              Your own tuning
            </option>
          )}
          {TUNINGS[instrument].map((t) => (
            <option key={t.name} value={t.name}>
              {t.name}
            </option>
          ))}
        </select>
        <button type="button" className={c.quiet} onClick={hear}>
          <Icon name={playing ? "pause" : "hear"} />
          {playing ? "Stop" : "Hear the strings"}
        </button>
      </div>
      <ol className={s.strings} aria-label="Strings, low to high">
        {tuning.map((midi, i) => {
          const number = tuning.length - i;
          const place = i === 0 ? ", lowest" : number === 1 ? ", highest" : "";
          return (
            <li key={number}>
              <span aria-hidden="true">{number}</span>
              <select
                className={`${c.select} ${s.string}`}
                aria-label={`String ${number}${place}`}
                value={midi}
                onChange={(e) => set(tuning.map((m, k) => (k === i ? Number(e.target.value) : m)))}
              >
                {choices.map((m) => (
                  <option key={m} value={m} aria-label={pitchSpoken(m)}>
                    {pitchName(m)}
                  </option>
                ))}
              </select>
            </li>
          );
        })}
      </ol>
      <div className={s.line}>
        <button type="button" className={c.quiet} disabled={tuning.length >= MOST_STRINGS} onClick={() => set([Math.max(12, tuning[0]! - 5), ...tuning])}>
          <Icon name="plus" />
          Add a low string
        </button>
        <button type="button" className={c.quiet} disabled={tuning.length <= FEWEST_STRINGS} onClick={() => set(tuning.slice(1))}>
          <Icon name="minus" />
          Remove the lowest
        </button>
      </div>
    </>
  );
}

/** Between them these show every part of the notation that can be chosen. */
const SAMPLES = ["Cmaj7", "Am7", "Bm7b5", "E7b9", "Dm9", "Gsus4", "Fmaj9/A"];

export function SettingsPage() {
  const settings = useSettings();
  const { instrument, tuning, notation, detail, hintsSeen } = settings;
  const theme = useTheme();
  const setNotation = (change: Partial<Settings["notation"]>) => changeSettings({ notation: { ...notation, ...change } });
  const sample = (chord: string, change: Partial<Settings["notation"]>) => <Named label={symbolOf(chord, { ...notation, ...change })} />;

  return (
    <main className={s.settings}>
      <h1 className={s.title}>Settings</h1>
      <p className={s.lead}>Changes apply at once and are kept in this browser.</p>

      <Part title="Instrument" about={EFFECT[instrument]}>
        <Choice legend="Instrument" hideLegend options={INSTRUMENTS} value={instrument} onChange={(to) => changeSettings(withInstrument(settings, to))} />
      </Part>

      {isStrung(instrument) && (
        <Part title="Tuning" about="Kept for fingering diagrams, which are not built yet. It does not change the charts.">
          <Strings key={instrument} instrument={instrument} tuning={tuning} />
        </Part>
      )}

      <Part title="Chord symbols" about="How charts and exports write the same chords.">
        <Choice
          legend="Major seventh"
          term="seventh"
          options={(["maj7", "M7", "Δ7"] as const).map((v) => ({ value: v, show: sample("Cmaj7", { major7: v }) }))}
          value={notation.major7}
          onChange={(major7) => setNotation({ major7 })}
        />
        <Choice legend="Minor" term="minor" options={(["m", "-"] as const).map((v) => ({ value: v, show: sample("Cm7", { minor: v }) }))} value={notation.minor} onChange={(minor) => setNotation({ minor })} />
        <Choice
          legend="Half-diminished"
          term="half-diminished"
          options={(["m7b5", "ø"] as const).map((v) => ({ value: v, show: sample("Cm7b5", { halfDiminished: v }) }))}
          value={notation.halfDiminished}
          onChange={(halfDiminished) => setNotation({ halfDiminished })}
        />
        <div>
          <p className={s.legend} id="preview">
            Preview
          </p>
          <ul className={s.preview} aria-labelledby="preview">
            {SAMPLES.map((chord) => (
              <li key={chord}>{sample(chord, {})}</li>
            ))}
          </ul>
        </div>
      </Part>

      <Part title="Detail" about="The level at which songs you add from now on open. Every song keeps its own level after that.">
        <DepthControl level={detail} onChange={(to) => changeSettings({ detail: to })} />
      </Part>

      <Part title="Theme">
        <Choice
          legend="Theme"
          hideLegend
          options={[
            { value: "dark", show: "Dark" },
            { value: "light", show: "Light" },
          ]}
          value={theme}
          onChange={setTheme}
        />
      </Part>

      <Part title="Hints" about="Three short hints show what the song page can do.">
        {hintsSeen ? (
          <button
            type="button"
            className={c.secondary}
            onClick={() => {
              changeSettings({ hintsSeen: false });
              announce("The hints appear when you open a song.");
            }}
          >
            Show the hints again
          </button>
        ) : (
          <p className={s.ready}>
            <Icon name="check" size={20} />
            The hints appear when you open a song.
          </p>
        )}
      </Part>
    </main>
  );
}
