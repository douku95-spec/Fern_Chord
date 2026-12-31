import type { ChartEvent, HeardNote } from "@fern/chart";
import type { PitchedStem } from "../../../../../contracts/evidence.ts";
import type { ChartIndex } from "../../../lib/chart-index.ts";
import { explain } from "../../../lib/explain.ts";
import { bassOf, STEM_NAME } from "../../../lib/shown.ts";
import { ChordName, Signed } from "../../ChordName.tsx";
import { Term } from "../../Term.tsx";
import { useWs } from "../useWorkspace.ts";
import s from "./ChordPanel.module.css";

/** The bass sits last, at the root of the table. */
const STEMS: PitchedStem[] = ["guitar", "piano", "other", "vocals", "bass"];

/** "♭3" as "flat 3" */
const degreeSpoken = (degree: string) => (degree === "R" ? "Root" : degree.replace("♭♭", "double flat ").replace("♭", "flat ").replace("♯", "sharp "));

/** Which instrument plays which note of the chord. */
export function NotesHeard({ event, deep }: { event: ChartEvent; deep: ChartIndex }) {
  const { index } = useWs();
  const heard = (stem: PitchedStem) => event.notesHeard[stem] ?? [];
  const plays = (stem: PitchedStem) => index.has(stem) || stem === "vocals";
  // An instrument without a lane is silent or only a trace of the others.
  const traces = new Map(STEMS.filter((stem) => !plays(stem)).flatMap(heard).map((n) => [n.midi, n]));
  const rows = [...STEMS.filter(plays).map((stem) => ({ name: STEM_NAME[stem], notes: heard(stem) })), { name: "Faint", notes: [...traces.values()] }].filter((r) => r.notes.length > 0);
  const all = rows.flatMap((r) => r.notes);
  const bass = bassOf(event)!;
  const { tones } = event;
  const named = new Set(tones.map((t) => t.pc));
  const extra = new Map(all.filter((n) => tones.length > 0 && !named.has(n.midi % 12)).map((n) => [n.midi, n]));
  const others = [...extra.values()].sort((a, b) => a.midi - b.midi);

  return (
    <section className={s.block} aria-labelledby="notes-title">
      <h3 id="notes-title">Notes heard</h3>
      {event.lane === "combined" && event.kind === "chord" && !event.edited && <Together event={event} deep={deep} />}
      {tones.length > 0 ? (
        <div className={s.wide} tabIndex={tones.length > 6 ? 0 : undefined}>
          <table className={s.notes}>
            <thead>
              <tr>
                <td>
                  <Term id="degree">Degree</Term>
                </td>
                {tones.map((t) => (
                  <th key={t.pc} scope="col">
                    <span className="vh">{degreeSpoken(t.degree)}, </span>
                    <span aria-hidden="true">{t.degree === "R" ? "Root" : <Signed text={t.degree} />}</span>
                    <b>
                      <Signed text={t.name} />
                    </b>
                  </th>
                ))}
              </tr>
            </thead>
            <tbody>
              {rows.map((row) => (
                <tr key={row.name}>
                  <th scope="row">{row.name}</th>
                  {tones.map((t) => (
                    <td key={t.pc}>
                      {row.notes
                        .filter((n) => n.midi % 12 === t.pc)
                        .map((n) => (
                          <span key={n.midi} className={s.heard}>
                            <Signed text={n.name} />
                          </span>
                        ))}
                    </td>
                  ))}
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      ) : (
        <ul className={s.plain}>
          {rows.map((r) => (
            <li key={r.name}>
              {r.name}: <Names notes={r.notes} />
            </li>
          ))}
        </ul>
      )}
      {others.length > 0 && (
        <p className={s.plain}>
          Also heard, not in the name: <Names notes={others} />
        </p>
      )}
      <p className={s.bass}>
        <svg viewBox="0 0 24 16" aria-hidden="true">
          <path d="M3 0v7q0 5 6 5h12" />
        </svg>
        <span>
          <Term id="bass-note">Bass note</Term>{" "}
          <b>
            <Signed text={bass.note.name} />
          </b>
          {plays(bass.stem) && `, from ${bass.stem === "other" ? "the other lane" : `the ${STEM_NAME[bass.stem].toLowerCase()}`}`}
        </span>
      </p>
    </section>
  );
}

const Names = ({ notes }: { notes: readonly HeardNote[] }) =>
  notes.map((n, i) => (
    <span key={n.midi}>
      {i > 0 && ", "}
      <Signed text={n.name} />
    </span>
  ));

/** "The bass holds C and the guitar plays Em7. Together that is Cmaj9." Told at Deep, where no note is left out. */
function Together({ event, deep }: { event: ChartEvent; deep: ChartIndex }) {
  const whole = deep.event("combined", event.start);
  const phrase = whole && explain(whole, deep);
  if (!phrase) return null;
  return (
    <p className={s.together}>
      {phrase.map((part, i) =>
        typeof part === "string" ? (
          part
        ) : (
          <b key={i}>
            <ChordName label={part} speak />
          </b>
        ),
      )}
    </p>
  );
}
