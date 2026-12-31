import { changeMeter } from "@fern/chart";
import { useState } from "react";
import type { MeterRegion } from "../../../../../contracts/project.ts";
import type { Selection } from "../../../lib/selection.ts";
import { Icon } from "../../icons.tsx";
import c from "../../shell/controls.module.css";
import { Term } from "../../Term.tsx";
import { useWs } from "../useWorkspace.ts";
import { Message } from "./parts.tsx";
import s from "./Panel.module.css";

const COMMON = ["3/4", "4/4", "5/4", "7/4", "6/8", "7/8", "9/8", "12/8"];

const barName = (n: number | undefined) => (n === undefined ? "the start" : n === 0 ? "the pickup" : `bar ${n}`);

interface Reach {
  for: Selection;
  from: string;
  length: "end" | "bars";
  bars: string;
}

/** Sets how many beats the bars have: from one bar to the end, or for a number of bars. */
export function MeterTools() {
  const { edits, chart, index, selection, event, state, apply, undo } = useWs();
  const [text, setText] = useState("7/8");
  const [later, setLater] = useState<"recount" | "keep">("recount");
  const [message, setMessage] = useState<string | null>(null);
  const [done, setDone] = useState<{ meters: MeterRegion[]; note: string } | null>(null);

  // Chosen bars are taken over. A single chosen chord only says where to begin.
  const { range } = selection;
  const first = index.bar(range?.start ?? event?.start ?? 0)?.number ?? 1;
  const chosen = range ? (index.bar(range.end - 0.01)?.number ?? first) - first + 1 : 0;
  const [typed, setTyped] = useState<Reach | null>(null);
  const reach: Reach = typed?.for === selection ? typed : { for: selection, from: String(first), length: chosen ? "bars" : "end", bars: String(chosen || 4) };
  const change = (part: Partial<Reach>) => setTyped({ ...reach, ...part });

  const read = /^\s*(\d{1,2})\s*\/\s*(\d{1,2})\s*$/.exec(text);
  const last = chart.bars.at(-1)?.number ?? 1;
  const counted = reach.length === "bars";
  const set = () => {
    setDone(null);
    if (!read) return setMessage("Write it as two numbers, such as 7/8.");
    const bar = reach.from.trim() ? chart.bars.find((b) => b.number === Number(reach.from)) : undefined;
    if (!bar) return setMessage(`Choose a first bar from ${chart.bars[0]?.number ?? 1} to ${last}.`);
    const bars = Number(reach.bars);
    if (counted && !(Number.isInteger(bars) && bars > 0)) return setMessage("Say for how many bars, such as 4.");
    const meter = { beatsPerBar: Number(read[1]), beatUnit: Number(read[2]) as 2 | 4 | 8 | 16 };
    const result = changeMeter(edits, chart, bar.start, meter, counted ? { bars, later } : {});
    const refused = apply(result, result.ok ? result.change.note : undefined);
    setMessage(refused);
    if (result.ok && !refused) setDone({ meters: result.edits.meters, note: result.change.note });
  };

  // What happened is told until something else changes, so that Undo beside it always undoes this.
  const fresh = done && edits.meters === done.meters && state.history.past.at(-1)?.meters !== edits.meters;

  return (
    <section className={s.part}>
      <h4>
        <Term id="time-signature">Time signature</Term>
      </h4>
      <ul className={s.list}>
        {chart.meters.map((m) => (
          <li key={m.start}>
            <b>
              {m.beatsPerBar}/{m.beatUnit}
            </b>{" "}
            from {barName(index.bar(m.start)?.number)}
            {m.edited && <span className={s.yours}>set by you</span>}
          </li>
        ))}
      </ul>
      <div className={s.line}>
        <label>
          New
          <input className={c.field} list="meters" value={text} size={5} maxLength={5} onChange={(e) => setText(e.target.value)} />
        </label>
        <datalist id="meters">
          {COMMON.map((name) => (
            <option key={name} value={name} />
          ))}
        </datalist>
        <label>
          From bar
          <input className={c.field} type="number" inputMode="numeric" min={chart.bars[0]?.number ?? 1} max={last} value={reach.from} onChange={(e) => change({ from: e.target.value })} />
        </label>
      </div>
      <fieldset className={s.ways}>
        <legend>For how many bars?</legend>
        <label className={s.check}>
          <input type="radio" name="meter-length" checked={!counted} onChange={() => change({ length: "end" })} />
          All bars that follow
        </label>
        <div className={s.counted}>
          <label className={s.check}>
            <input type="radio" name="meter-length" checked={counted} onChange={() => change({ length: "bars" })} />
            Only this many:
          </label>
          <input className={c.field} type="number" inputMode="numeric" min={1} aria-label="Number of bars" value={reach.bars} onChange={(e) => change({ length: "bars", bars: e.target.value })} />
        </div>
      </fieldset>
      {counted && (
        <fieldset className={s.ways}>
          <legend>And the bar lines after them?</legend>
          <label className={s.check}>
            <input type="radio" name="meter-later" checked={later === "recount"} onChange={() => setLater("recount")} />
            Count on from there, so they can move
          </label>
          <label className={s.check}>
            <input type="radio" name="meter-later" checked={later === "keep"} onChange={() => setLater("keep")} />
            Leave them. A short bar fills any gap
          </label>
        </fieldset>
      )}
      <button type="button" className={c.secondary} onClick={set}>
        Set {read ? `${read[1]}/${read[2]}` : "the time signature"}
      </button>
      <Message text={message} />
      {fresh && (
        <div className={s.done}>
          <p>{done.note}</p>
          <button type="button" className={c.quiet} onClick={undo}>
            <Icon name="undo" /> Undo this
          </button>
        </div>
      )}
    </section>
  );
}
