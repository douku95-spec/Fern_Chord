import { type ChartSection, addSection, moveSection, removeSection, renameSection } from "@fern/chart";
import { type FormEvent, useState } from "react";
import { Icon } from "../../icons.tsx";
import c from "../../shell/controls.module.css";
import { useWs } from "../useWorkspace.ts";
import { BarRange, Message, useBarRange } from "./parts.tsx";
import s from "./Panel.module.css";

const COMMON = ["Intro", "Verse", "Pre-chorus", "Chorus", "Bridge", "Solo", "Interlude", "Outro"];

export function SectionTools() {
  const { edits, chart, apply } = useWs();
  const range = useBarRange("bar");
  const [name, setName] = useState("");
  const [message, setMessage] = useState<string | null>(null);

  const add = (e: FormEvent) => {
    e.preventDefault();
    if (!range.stretch) return setMessage(range.problem);
    const refused = apply(addSection(edits, chart, range.stretch, name), `Section ${name.trim()} added`);
    setMessage(refused);
    if (!refused) setName("");
  };

  return (
    <>
      <datalist id="section-names">
        {COMMON.map((n) => (
          <option key={n} value={n} />
        ))}
      </datalist>
      {chart.sections.length > 0 && (
        <ul className={s.sections}>
          {chart.sections.map((section) => (
            <SectionRow key={section.id} section={section} />
          ))}
        </ul>
      )}
      <form className={s.part} onSubmit={add}>
        <h4>Add a section</h4>
        <p className={s.note}>Choose bars in the chart first (Shift extends the choice), or type the numbers.</p>
        <div className={s.line}>
          <label className={s.grow}>
            Name
            <input className={c.field} list="section-names" value={name} maxLength={60} onChange={(e) => setName(e.target.value)} />
          </label>
          <BarRange range={range} />
        </div>
        <button type="submit" className={c.secondary}>
          Add the section
        </button>
        <Message text={message} />
      </form>
    </>
  );
}

function SectionRow({ section }: { section: ChartSection }) {
  const { edits, chart, index, apply, report } = useWs();
  const [name, setName] = useState(section.label);
  const [shown, setShown] = useState(section.label);
  // Undo changes the name from outside.
  if (shown !== section.label) {
    setShown(section.label);
    setName(section.label);
  }
  const first = index.bar(section.start + 0.01);
  const last = index.bar(section.end - 0.01);
  const rename = () => {
    if (name === section.label) return;
    const refused = apply(renameSection(edits, section.id, name), `Renamed to ${name.trim()}`);
    if (refused) {
      report(refused);
      setName(section.label);
    }
  };
  const move = (edge: "start" | "end", number: number) => {
    const bar = chart.bars.find((b) => b.number === number);
    if (!bar) return;
    report(apply(moveSection(edits, chart, section.id, { [edge]: edge === "start" ? bar.start : (chart.bars[bar.index + 1]?.start ?? chart.durationSec) }), `${section.label} moved`));
  };
  const edge = (which: "start" | "end", number: number | undefined) => (
    <select className={c.select} aria-label={which === "start" ? `First bar of ${section.label}` : `Last bar of ${section.label}`} value={number} onChange={(e) => move(which, Number(e.target.value))}>
      {chart.bars
        .filter((b) => (which === "start" ? b.start < section.end - 0.01 : b.start >= section.start - 0.01))
        .map((b) => (
          <option key={b.start} value={b.number}>
            {b.number === 0 ? "Pickup" : b.number}
          </option>
        ))}
    </select>
  );
  return (
    <li>
      <input className={c.field} list="section-names" aria-label={`Name of the section ${section.label}`} value={name} maxLength={60} onChange={(e) => setName(e.target.value)} onBlur={rename} onKeyDown={(e) => e.key === "Enter" && rename()} />
      <button type="button" className={c.icon} aria-label={`Remove the section ${section.label}`} onClick={() => report(apply(removeSection(edits, section.id), `Section ${section.label} removed`))}>
        <Icon name="trash" />
      </button>
      <span className={s.bars}>
        Bars {edge("start", first?.number)} to {edge("end", last?.number)}
      </span>
    </li>
  );
}
