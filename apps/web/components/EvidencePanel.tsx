"use client";

import type { Confidence, PitchedStem } from "../../../contracts/evidence.ts";
import { chordTones, midiName, spellInKey, viewChord } from "../lib/chords.ts";
import { LANE_LABEL, clock, indexAt } from "../lib/song.ts";
import type { ChordItem, Lane } from "../lib/view.ts";
import { ChordName, KeyName, Note, Signed } from "./ChordName.tsx";
import { FUNCTIONS, FunctionMark } from "./FunctionMark.tsx";
import s from "./EvidencePanel.module.css";

const CONFIDENCE: Record<Confidence, { label: string; filled: number }> = {
  solid: { label: "Solid", filled: 3 },
  likely: { label: "Likely", filled: 2 },
  unsure: { label: "Unsure", filled: 1 },
};

/** The bass sits last, at the root of the table. */
const STEMS: PitchedStem[] = ["guitar", "piano", "other", "vocals", "bass"];

interface Props {
  item: ChordItem;
  lanes: Lane[];
  /** Everyday words in place of theory terms. */
  plain: boolean;
  open: boolean;
  choice: number;
  onOpen: (open: boolean) => void;
  onChoose: (choice: number) => void;
}

export function EvidencePanel({ item, lanes, plain, open, choice, onOpen, onChoose }: Props) {
  const { event, key, view, held, reading, fn } = item;
  const full = reading.chord ? viewChord(reading.chord, key) : null;
  const shortened = view && full && full.text !== view.text;
  const heard = Object.keys(event.notesHeard).length > 0;

  return (
    <aside className={s.panel} aria-labelledby="evidence-title">
      <div className={s.identity}>
        <p className={s.where}>
          <span>{LANE_LABEL[item.lane]}</span>
          <span>
            Bar {item.position.bar}, beat {item.position.beat}
          </span>
          <span className={s.time}>
            {clock(event.start, true)}
            <span aria-hidden="true">–</span>
            <span className="vh"> to </span>
            {clock(event.end, true)}
          </span>
        </p>
        <h2 id="evidence-title" className={s.hero}>
          {view ? <ChordName view={view} speak /> : held ? <Note note={held} /> : "N.C."}
        </h2>
        {!view && <p className={s.fullName}>{held ? "One held note, so no chord is named." : "No chord: nothing with a pitch was heard here."}</p>}
        {shortened && (
          <p className={s.fullName}>
            Heard in full as <ChordName view={full} speak />
          </p>
        )}
        {view && (
          <dl className={s.facts}>
            {fn && (
              <div>
                <dt>{plain ? "Role" : "Function"}</dt>
                <dd>
                  <FunctionMark fn={fn} />
                  <span>
                    {plain ? FUNCTIONS[fn].plain : FUNCTIONS[fn].label}
                    {fn !== "other" && !plain && (
                      <>
                        {" in "}
                        <KeyName tonic={spellInKey(key.tonic, key)} mode={key.mode} />
                      </>
                    )}
                  </span>
                </dd>
              </div>
            )}
            <div>
              <dt>Confidence</dt>
              <dd data-level={item.edited ? "edited" : event.confidence}>
                {item.edited ? (
                  "Set by you"
                ) : (
                  <>
                    <Leaflets filled={CONFIDENCE[event.confidence].filled} /> {CONFIDENCE[event.confidence].label}
                  </>
                )}
              </dd>
            </div>
          </dl>
        )}
        {heard && (
          <button type="button" className={s.toggle} aria-expanded={open} onClick={() => onOpen(!open)}>
            {open ? "Hide notes and readings" : "Show notes and readings"}
          </button>
        )}
      </div>
      {heard && open && (
        <>
          <NotesHeard item={item} lanes={lanes} />
          {reading.chord && <Readings item={item} choice={choice} onChoose={onChoose} />}
        </>
      )}
    </aside>
  );
}

function Leaflets({ filled }: { filled: number }) {
  return (
    <svg className={s.leaflets} viewBox="0 0 40 14" aria-hidden="true">
      {[0, 1, 2].map((i) => (
        <path key={i} data-filled={i < filled || undefined} d="M0 12C0 5 4 1 11 1 11 8 7 12 0 12Z" transform={`translate(${1 + i * 13} .5)`} />
      ))}
    </svg>
  );
}

/** "The guitar plays Em7, the piano plays G and the bass holds C. Together that is Cmaj9." */
function Together({ item, lanes }: { item: ChordItem; lanes: Lane[] }) {
  const parts = lanes.flatMap((lane) => {
    if (lane.name === "combined") return [];
    const part = lane.items[indexAt(item.event.start + 0.05, lane.items.map((i) => i.event))];
    return part && (part.view || part.held) ? [part] : [];
  });
  parts.sort((a, b) => Number(a.lane === "bass") - Number(b.lane === "bass"));
  if (parts.length < 2 || !item.view) return null;
  const who: Partial<Record<string, string>> = { other: "the other lane" };
  return (
    <p className={s.together}>
      {parts.map((part, i) => {
        const name = who[part.lane] ?? `the ${part.lane}`;
        return (
          <span key={part.lane}>
            {i === 0 ? name.replace(/^t/, "T") : `${i === parts.length - 1 ? " and " : ", "}${name}`} {part.held ? "holds" : "plays"}{" "}
            <b>{part.view ? <ChordName view={part.view} speak /> : <Note note={part.held!} />}</b>
          </span>
        );
      })}
      . Together that is{" "}
      <b>
        <ChordName view={item.view} speak />
      </b>
      .
    </p>
  );
}

function NotesHeard({ item, lanes }: { item: ChordItem; lanes: Lane[] }) {
  const { event, key, reading } = item;
  const tones = reading.chord ? chordTones(reading.chord, key) : [];
  const rows = STEMS.flatMap((stem) => (event.notesHeard[stem]?.length ? [{ stem, midi: event.notesHeard[stem]! }] : []));
  const lowest = Math.min(...rows.flatMap((r) => r.midi));
  const lowestStem = rows.find((r) => r.midi.includes(lowest))!.stem;
  const named = new Set(tones.map((t) => t.pc));
  const extra = [...new Set(rows.flatMap((r) => r.midi))].filter((m) => tones.length > 0 && !named.has(m % 12)).sort((a, b) => a - b);
  const cells = (midi: number[], pc: number) => midi.filter((m) => m % 12 === pc);

  return (
    <section className={s.block} aria-labelledby="notes-title">
      <h3 id="notes-title">Notes heard</h3>
      {item.lane === "combined" && <Together item={item} lanes={lanes} />}
      {tones.length > 0 ? (
        <table className={s.notes}>
          <thead>
            <tr>
              <td />
              {tones.map((t) => (
                <th key={t.pc} scope="col">
                  <span className="vh">{t.degree === "R" ? "Root" : t.degree.replace("♭♭", "double flat ").replace("♭", "flat ").replace("♯", "sharp ")}, </span>
                  <span aria-hidden="true">{t.degree === "R" ? "Root" : <Signed text={t.degree} />}</span>
                  <b>
                    <Note note={t.note} />
                  </b>
                </th>
              ))}
            </tr>
          </thead>
          <tbody>
            {rows.map((row) => (
              <tr key={row.stem}>
                <th scope="row">{LANE_LABEL[row.stem]}</th>
                {tones.map((t) => (
                  <td key={t.pc}>
                    {cells(row.midi, t.pc).map((m) => {
                      const { note, octave } = midiName(m, key, tones);
                      return (
                        <span key={m} className={s.heard}>
                          <Note note={note} octave={octave} />
                        </span>
                      );
                    })}
                  </td>
                ))}
              </tr>
            ))}
          </tbody>
        </table>
      ) : (
        <p className={s.plain}>
          {rows.map((r) => (
            <span key={r.stem}>
              {LANE_LABEL[r.stem]}: {r.midi.map((m) => <Note key={m} {...midiName(m, key)} />)}
            </span>
          ))}
        </p>
      )}
      {extra.length > 0 && (
        <p className={s.plain}>
          Also heard, outside this chord:{" "}
          {extra.map((m, i) => (
            <span key={m}>
              {i > 0 && ", "}
              <Note {...midiName(m, key)} />
            </span>
          ))}
        </p>
      )}
      <p className={s.bass}>
        <svg viewBox="0 0 24 16" aria-hidden="true">
          <path d="M3 0v7q0 5 6 5h12" />
        </svg>
        <span>
          Bass note{" "}
          <b>
            <Note {...midiName(lowest, key, tones)} />
          </b>
          , from the {lowestStem === "other" ? "other lane" : lowestStem}
        </span>
      </p>
    </section>
  );
}

function Readings({ item, choice, onChoose }: { item: ChordItem; choice: number; onChoose: (choice: number) => void }) {
  const { event, key } = item;
  const readings = [event.reading, ...event.alternates];
  return (
    <fieldset className={`${s.block} ${s.readings}`}>
      <legend>Readings</legend>
      {event.alternates.length === 0 ? (
        <p className={s.plain}>No other name fits these notes well.</p>
      ) : (
        readings.map((r, i) => (
          <label key={r.symbol} className={s.reading}>
            <input type="radio" name="reading" checked={choice === i} onChange={() => onChoose(i)} />
            <span className={s.readingName}>
              {r.chord && <ChordName view={viewChord(r.chord, key)} speak />}
              {i === 0 && <small>Best fit</small>}
            </span>
            <span className={s.score}>
              <i style={{ "--score": r.score } as React.CSSProperties} />
              <span className="vh">Score </span>
              {r.score.toFixed(2)}
            </span>
          </label>
        ))
      )}
      {event.alternates.length > 0 && (
        <p className={s.plain}>Scores compare names for this chord only.</p>
      )}
      {choice > 0 && (
        <button type="button" className={s.toggle} onClick={() => onChoose(0)}>
          Go back to the best fit
        </button>
      )}
    </fieldset>
  );
}
