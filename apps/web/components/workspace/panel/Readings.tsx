import type { ChartEvent, ChartReading, ChordLabel } from "@fern/chart";
import { sameChord } from "@fern/theory";
import { shownLabel, showsShape } from "../../../lib/shown.ts";
import { ChordName } from "../../ChordName.tsx";
import { Term } from "../../Term.tsx";
import { useWs } from "../useWorkspace.ts";
import s from "./ChordPanel.module.css";

interface Row {
  label: ChordLabel;
  score: number | null;
  best: boolean;
  /** Null for the reading the chart shows now. */
  reading: ChartReading | null;
}

/** The engine's own order, so a choice moves the mark and not the list. */
function rowsOf(event: ChartEvent, heard: readonly { chord: unknown; score: number }[]): Row[] {
  const shape = showsShape(event);
  const rows: Row[] = [];
  let current = false;
  heard.forEach((r, i) => {
    const chord = r.chord as ChartEvent["chord"];
    if (!chord) return;
    if (sameChord(chord, event.chord)) {
      current = true;
      rows.push({ label: shownLabel(event), score: r.score, best: i === 0, reading: null });
      return;
    }
    const reading = event.alternates.find((a) => sameChord(a.chord, chord));
    if (reading) rows.push({ label: (shape && reading.shape) || reading.label, score: r.score, best: i === 0, reading });
  });
  if (!current) rows.unshift({ label: shownLabel(event), score: null, best: false, reading: null });
  // At a lower detail level two readings can come down to one name.
  return rows.filter((row, i) => row.reading === null || !rows.some((o, j) => o.label.text === row.label.text && (o.reading === null || j < i)));
}

/** Up to three other names for the same notes. Choosing one changes the chart. */
export function Readings({ event }: { event: ChartEvent }) {
  const ws = useWs();
  const middle = (event.start + event.end) / 2;
  const heard = ws.chart.song.lanes[event.lane]?.findLast((e) => e.start <= middle);
  const rows = rowsOf(event, heard ? [heard.reading, ...heard.alternates] : []);
  if (rows.length < 2) return null;
  return (
    <fieldset className={`${s.block} ${s.readings}`}>
      <legend>Readings</legend>
      <p className={s.plain}>
        The same notes can have <Term id="alternate-reading">more than one name</Term>. Choose the one that suits the music.
      </p>
      {rows.map((row) => (
        <label key={row.label.text} className={s.reading}>
          <input type="radio" name="reading" checked={row.reading === null} onChange={() => row.reading && ws.report(ws.chooseReading(row.reading))} />
          <span className={s.readingName}>
            <ChordName label={row.label} speak />
            {row.best ? <small>Best fit</small> : row.score === null && <small>Typed by you</small>}
          </span>
          {row.score !== null && (
            <span className={s.score}>
              <i style={{ "--score": row.score } as React.CSSProperties} />
              <span className="vh">Score </span>
              {row.score.toFixed(2)}
            </span>
          )}
        </label>
      ))}
    </fieldset>
  );
}
