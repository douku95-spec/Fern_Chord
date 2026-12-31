import { resetKeys, setKey } from "@fern/chart";
import { hasTwoNames } from "@fern/theory";
import { useState } from "react";
import type { KeyRegion } from "../../../../../contracts/evidence.ts";
import { Signed } from "../../ChordName.tsx";
import { Icon } from "../../icons.tsx";
import c from "../../shell/controls.module.css";
import { Term } from "../../Term.tsx";
import { useWs } from "../useWorkspace.ts";
import { BarRange, Message, useBarRange } from "./parts.tsx";
import s from "./Panel.module.css";

const TONICS = {
  major: ["C", "D♭", "D", "E♭", "E", "F", "F♯", "G", "A♭", "A", "B♭", "B"],
  minor: ["C", "C♯", "D", "E♭", "E", "F", "F♯", "G", "G♯", "A", "B♭", "B"],
} as const;

type Choice = Pick<KeyRegion, "tonic" | "mode" | "spelling">;

/** Every key by the name it is written with. Two of them can be written either way, with six sharps or six flats. */
const choices = (mode: "major" | "minor"): (Choice & { name: string })[] =>
  (TONICS[mode] as readonly string[]).flatMap((name, tonic): (Choice & { name: string })[] => {
    if (!hasTwoNames({ tonic, mode })) return [{ name, tonic, mode }];
    const [sharp, flat] = mode === "major" ? ["F♯", "G♭"] : ["D♯", "E♭"];
    return [{ name: sharp, tonic, mode, spelling: "sharp" }, { name: flat, tonic, mode, spelling: "flat" }];
  });


export function KeyTools() {
  const { edits, chart, index, event, apply, report } = useWs();
  const range = useBarRange("song");
  const here = index.key(event?.start ?? 0);
  const [choice, setChoice] = useState<Choice | null>(null);
  const { tonic, mode, spelling = "flat" } = choice ?? here;
  const list = choices(mode);
  const now = list.find((k) => k.tonic === tonic && (!k.spelling || k.spelling === spelling))!;
  const [message, setMessage] = useState<string | null>(null);

  const set = () => {
    if (!range.stretch) return setMessage(range.problem);
    const refused = apply(setKey(edits, chart, range.stretch, now), "Key set");
    setMessage(refused);
    if (!refused) setChoice(null);
  };
  const cents = Math.round(chart.tuningCents);

  return (
    <>
      <section className={s.part}>
        <h4>
          <Term id="key">Key</Term>
        </h4>
        <ul className={s.list}>
          {chart.keys.map((k) => (
            <li key={k.start}>
              <b>
                <Signed text={k.text} />
              </b>{" "}
              from {k.start <= 0.01 ? "the start" : `bar ${index.bar(k.start + 0.01)?.number}`}
              {k.edited && <span className={s.yours}>set by you</span>}
            </li>
          ))}
        </ul>
        <div className={s.line}>
          <label>
            New key
            <select className={c.select} value={now.name} onChange={(e) => setChoice(list.find((k) => k.name === e.target.value)!)}>
              {list.map(({ name }) => (
                <option key={name}>{name}</option>
              ))}
            </select>
          </label>
          <label>
            Mode
            <select className={c.select} value={mode} onChange={(e) => setChoice({ tonic, mode: e.target.value as "major" | "minor" })}>
              <option value="major">major</option>
              <option value="minor">minor</option>
            </select>
          </label>
        </div>
        <div className={s.line}>
          <BarRange range={range} />
        </div>
        <button type="button" className={c.secondary} onClick={set}>
          Set the key
        </button>
        <Message text={message} />
        {edits.keys && (
          <button type="button" className={c.quiet} onClick={() => report(apply(resetKeys(edits), "Back to the detected keys"))}>
            <Icon name="undo" /> Go back to the detected keys
          </button>
        )}
      </section>
      <section className={s.part}>
        <h4>
          <Term id="tuning-offset">Tuning</Term>
        </h4>
        <p className={s.note}>
          {cents === 0 ? "The recording is in tune with A = 440 Hz." : `The recording is ${Math.abs(cents)} cent${Math.abs(cents) === 1 ? "" : "s"} ${cents > 0 ? "higher" : "lower"} than A = 440 Hz.`}
          {Math.abs(cents) >= 10 && " Tune your instrument to match it before you play along."}
        </p>
      </section>
    </>
  );
}
