import type { HarmonicFunction } from "../lib/chords.ts";
import s from "./FunctionMark.module.css";

export const FUNCTIONS: Record<HarmonicFunction, { label: string; plain: string; letter: string }> = {
  tonic: { label: "Tonic", plain: "At rest", letter: "T" },
  subdominant: { label: "Subdominant", plain: "Moving away", letter: "S" },
  dominant: { label: "Dominant", plain: "Tension", letter: "D" },
  other: { label: "Outside the key", plain: "Outside the key", letter: "O" },
};

/** Round for rest, a triangle for moving away, a diamond for tension, a hollow ring for the rest. */
const SHAPES: Record<HarmonicFunction, React.ReactNode> = {
  tonic: <circle cx="6" cy="6" r="4.6" />,
  subdominant: <path d="M6 1.2 11.2 10.4H.8Z" />,
  dominant: <path d="M6 .4 11.6 6 6 11.6.4 6Z" />,
  other: <circle cx="6" cy="6" r="4" fill="none" stroke="currentColor" strokeWidth="2" />,
};

export function FunctionMark({ fn, letter = false }: { fn: HarmonicFunction; letter?: boolean }) {
  return (
    <span className={s.mark} data-fn={fn} aria-hidden="true">
      <svg viewBox="0 0 12 12">{SHAPES[fn]}</svg>
      {letter && <span className={s.letter}>{FUNCTIONS[fn].letter}</span>}
    </span>
  );
}

/** Simple uses everyday words and leaves the letters out. */
export function FunctionLegend({ plain }: { plain: boolean }) {
  return (
    <ul className={s.legend} aria-label="Chord function">
      {(Object.keys(FUNCTIONS) as HarmonicFunction[]).map((fn) => (
        <li key={fn}>
          <FunctionMark fn={fn} letter={!plain} />
          {plain ? FUNCTIONS[fn].plain : FUNCTIONS[fn].label}
        </li>
      ))}
    </ul>
  );
}
