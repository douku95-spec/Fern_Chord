import { Signed } from "../../ChordName.tsx";
import { Icon } from "../../icons.tsx";
import c from "../../shell/controls.module.css";
import { Term } from "../../Term.tsx";
import { useWs } from "../useWorkspace.ts";
import s from "./Panel.module.css";

const semitones = (n: number) => (n === 0 ? "Original key" : `${Math.abs(n)} semitone${Math.abs(n) === 1 ? "" : "s"} ${n > 0 ? "up" : "down"}`);

/** Moves the names, never the sound. */
export function NameTools() {
  const { view, setView, chart, index, deck, offersCapo, say } = useWs();
  const { transpose, capo } = view;
  const key = index.key(deck.time());
  return (
    <>
      <Stepper label="Transpose" text={semitones(transpose)} value={transpose} min={-12} max={12} onChange={(n) => (setView({ transpose: n }), say(semitones(n)))} />
      {offersCapo && <Stepper label="Capo" text={capo === 0 ? "No capo" : `Fret ${capo}`} value={capo} min={0} max={11} onChange={(n) => (setView({ capo: n }), say(n === 0 ? "No capo" : `Capo on fret ${n}`))} />}
      <p className={s.note} aria-live="polite">
        The chart is in <Signed text={key.text} />
        {key.shapes && (
          <>
            , played with shapes in <Signed text={key.shapes} />
          </>
        )}
        . {chart.keys.length > 1 && "Other parts of the song are in other keys. "}
        <Term id="transpose">Transposing</Term> changes the names, not the sound of the recording.
      </p>
      {(transpose !== 0 || capo !== 0) && (
        <button type="button" className={c.quiet} onClick={() => setView({ transpose: 0, capo: 0 })}>
          <Icon name="undo" /> Back to the original
        </button>
      )}
    </>
  );
}

function Stepper({ label, text, value, min, max, onChange }: { label: string; text: string; value: number; min: number; max: number; onChange: (value: number) => void }) {
  return (
    <div className={s.stepper} role="group" aria-label={label}>
      <span>{label}</span>
      <button type="button" className={c.icon} aria-label={`${label}: down`} aria-disabled={value <= min} onClick={() => value > min && onChange(value - 1)}>
        <Icon name="minus" />
      </button>
      <span className={s.stepperValue}>{text}</span>
      <button type="button" className={c.icon} aria-label={`${label}: up`} aria-disabled={value >= max} onClick={() => value < max && onChange(value + 1)}>
        <Icon name="plus" />
      </button>
    </div>
  );
}
