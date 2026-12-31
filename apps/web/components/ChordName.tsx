import type { ChordLabel } from "@fern/chart";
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

/** Any text with true signs in it: "B♭3", "G♭ major". */
export function Signed({ text }: { text: string }) {
  return text.split(/([♭♯])/).map((part, i) => (part === "♭" || part === "♯" ? <Sign key={i} sharp={part === "♯"} /> : part));
}

interface Props {
  label: ChordLabel;
  /** Where nothing else names it for a screen reader. */
  speak?: boolean;
  /** Two lines, for a narrow leaf: the extension and the bass go under the root. */
  stacked?: boolean;
}

/** A chord symbol with a raised extension. */
export function ChordName({ label, speak = false, stacked = false }: Props) {
  const slash = label.bass && (
    <span className={s.slash}>
      /<Signed text={label.bass} />
    </span>
  );
  return (
    <>
      <span className={stacked ? s.stacked : s.chord} aria-hidden="true">
        <span>
          <Signed text={label.root} />
          {label.base && <span className={s.base}>{label.base}</span>}
        </span>
        {stacked ? (
          (label.raised || slash) && (
            <span className={s.under}>
              <Signed text={label.raised} />
              {slash}
            </span>
          )
        ) : (
          <>
            {label.raised && (
              <span className={s.raised} key={label.raised}>
                <Signed text={label.raised} />
              </span>
            )}
            {slash}
          </>
        )}
      </span>
      {speak && <span className="vh">{label.spoken}</span>}
    </>
  );
}

export function KeyName({ text, spoken }: { text: string; spoken: string }) {
  return (
    <>
      <span aria-hidden="true" className={s.key}>
        <Signed text={text} />
      </span>
      <span className="vh">{spoken}</span>
    </>
  );
}
