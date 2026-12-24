import type { ChordView, NoteName } from "../lib/chords.ts";
import { noteSpoken } from "../lib/chords.ts";
import s from "./ChordName.module.css";

/**
 * None of the three typefaces ships ♭ or ♯, so the signs are drawn here. The
 * real character stays in the text for copying.
 */
function Sign({ sharp }: { sharp: boolean }) {
  return (
    <span className={sharp ? s.sharp : s.flat}>
      <svg viewBox={sharp ? "0 0 12 26" : "0 0 11 26"} aria-hidden="true">
        {sharp ? (
          <>
            <path d="M4 4.5V25M8 1V21.5" strokeWidth="2" />
            <path d="M1 10.8 11 7.4M1 18.6 11 15.2" strokeWidth="3.4" strokeLinecap="butt" />
          </>
        ) : (
          <path d="M2 1V23.4C6 20.6 9.4 17.8 9.4 14.6 9.4 12.4 8 11.4 6.4 11.4 4.6 11.4 3 12.6 2 14.2" strokeWidth="2.3" strokeLinejoin="round" />
        )}
      </svg>
      <span className={s.character}>{sharp ? "♯" : "♭"}</span>
    </span>
  );
}

export function Signed({ text }: { text: string }) {
  return text.split(/([♭♯])/).map((part, i) => (part === "♭" || part === "♯" ? <Sign key={i} sharp={part === "♯"} /> : part));
}

export function Note({ note, octave }: { note: NoteName; octave?: number }) {
  return (
    <span className={s.note}>
      {note.letter}
      {Array.from({ length: Math.abs(note.accidental) }, (_, i) => (
        <Sign key={i} sharp={note.accidental > 0} />
      ))}
      {octave}
    </span>
  );
}

/** A chord symbol with a raised extension. Pass `speak` where no label names it already. */
export function ChordName({ view, speak = false }: { view: ChordView; speak?: boolean }) {
  return (
    <>
      <span className={s.chord} aria-hidden="true">
        <Note note={view.root} />
        {view.base && <span className={s.base}>{view.base}</span>}
        {view.raised && (
          <span className={s.raised} key={view.raised}>
            <Signed text={view.raised} />
          </span>
        )}
        {view.bass && (
          <span className={s.slash}>
            /<Note note={view.bass} />
          </span>
        )}
      </span>
      {speak && <span className="vh">{view.spoken}</span>}
    </>
  );
}

export function KeyName({ tonic, mode }: { tonic: NoteName; mode: string }) {
  return (
    <>
      <span aria-hidden="true">
        <Note note={tonic} /> {mode}
      </span>
      <span className="vh">{`${noteSpoken(tonic)} ${mode}`}</span>
    </>
  );
}
