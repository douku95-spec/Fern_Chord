import type { DetailLevel } from "../../../contracts/evidence.ts";
import { chordTones, midiName } from "../lib/chords.ts";
import type { ChordItem } from "../lib/view.ts";
import { Note } from "./ChordName.tsx";
import s from "./Timeline.module.css";

const HEIGHT = 32;
const TOP = 9;
const BOTTOM = 22;

/**
 * The lowest note under each chord, drawn as a root: it drops from the base of
 * the leaf, runs along, and bends to the next pitch. Higher on screen is higher
 * in pitch, within the lane.
 */
export function RootLine({ items, level, pxPerSecond, width }: { items: ChordItem[]; level: DetailLevel; pxPerSecond: number; width: number }) {
  const points = items.flatMap((item) => {
    const heard = Object.values(item.event.notesHeard).flat();
    if (heard.length === 0) return [];
    const midi = Math.min(...heard);
    const tones = item.reading.chord ? chordTones(item.reading.chord, item.key) : [];
    const { note, octave } = midiName(midi, item.key, tones);
    const x = item.event.start * pxPerSecond;
    const text = level === "deep" ? octave : undefined;
    const label = 1 + Math.abs(note.accidental) * 0.7 + (text === undefined ? 0 : 1);
    return [{ id: item.id, midi, note, octave: text, x, end: item.event.end * pxPerSecond, after: x + 14 + label * 7.6 }];
  });
  if (points.length === 0) return null;

  const low = Math.min(...points.map((p) => p.midi));
  const high = Math.max(...points.map((p) => p.midi));
  const y = (midi: number) => (high === low ? (TOP + BOTTOM) / 2 : BOTTOM - ((midi - low) / (high - low)) * (BOTTOM - TOP));

  let path = "";
  points.forEach((p, i) => {
    const here = y(p.midi);
    path += `M${p.x + 4} 0V${here - 4}q0 4 4 4`;
    const next = points[i + 1];
    if (next && Math.abs(next.x - p.end) < 1) {
      const there = y(next.midi);
      const bend = Math.max(p.after, next.x - 22);
      const middle = (bend + next.x) / 2;
      path += `M${p.after} ${here}H${bend}C${middle} ${here} ${middle} ${there} ${next.x + 4} ${there}`;
    } else path += `M${p.after} ${here}H${p.end - 8}`;
  });

  return (
    <div className={s.roots} aria-hidden="true">
      <svg width={width} height={HEIGHT} viewBox={`0 0 ${width} ${HEIGHT}`}>
        <path d={path} />
      </svg>
      {points.map((p) => (
        <span key={p.id} style={{ left: p.x + 11, top: y(p.midi) }}>
          <Note note={p.note} octave={p.octave} />
        </span>
      ))}
    </div>
  );
}
