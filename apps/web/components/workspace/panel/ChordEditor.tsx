import type { ChartEvent } from "@fern/chart";
import { type FormEvent, useLayoutEffect, useRef, useState } from "react";
import { beatsText, placeText } from "../../../lib/chart-index.ts";
import { isSame, type Selection, type Stretch } from "../../../lib/selection.ts";
import { shownLabel } from "../../../lib/shown.ts";
import { Icon } from "../../icons.tsx";
import c from "../../shell/controls.module.css";
import { chosenChord, giveBack, isUsable } from "../useKeepFocus.ts";
import { useWide, useWs } from "../useWorkspace.ts";
import s from "./ChordPanel.module.css";

/** Types over the chosen chord and changes where it begins and ends. */
export function ChordEditor({ event }: { event: ChartEvent }) {
  const ws = useWs();
  const field = useRef<HTMLInputElement>(null);
  /** The person came to the field from a chord, and goes back there when they are done. */
  const cameFromChord = useRef(false);
  const { typing, takeTyping, editing: open } = ws;

  // Enter on a chord, a double click or the palette asks for the name field. It has the focus before the
  // next key can be pressed, so that the first letter of a name is not taken for a shortcut.
  useLayoutEffect(() => {
    if (!takeTyping()) return;
    if (document.activeElement?.matches("[data-chord]")) cameFromChord.current = true;
    field.current?.focus();
    field.current?.select();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [typing]);

  /** False when there is nowhere to go back to: the person came another way, or the sheet covers the chart. */
  const back = (): boolean => {
    const there = cameFromChord.current && isUsable(chosenChord());
    cameFromChord.current = false;
    if (there) giveBack(null);
    return there;
  };

  if (!open) {
    return (
      <div className={s.actions}>
        <button type="button" className={c.secondary} onClick={ws.typeChord}>
          <Icon name="pencil" /> Change this chord
        </button>
        {event.overrideId && <Revert />}
      </div>
    );
  }
  return (
    <section className={s.editor} aria-labelledby="editor-title">
      <div className={s.editorHead}>
        <h3 id="editor-title">Change this chord</h3>
        <button type="button" className={c.icon} aria-label="Close the editor" onClick={() => ws.setEditing(false)}>
          <Icon name="close" />
        </button>
      </div>
      <NameField event={event} field={field} onDone={back} />
      <Edges event={event} />
      {event.overrideId && <Revert then={() => field.current?.focus()} />}
    </section>
  );
}

/** What was typed so far, and the music it is meant for. */
interface Draft {
  for: Selection;
  text: string;
  at: Stretch;
}

/**
 * The name of the chosen chord as text. The second pass of the analysis can
 * arrive in the middle of a word and put other chords here. What is being typed
 * then stays, and still names the stretch of music it was begun for.
 */
function NameField({ event, field, onDone }: { event: ChartEvent; field: React.RefObject<HTMLInputElement | null>; onDone: () => boolean }) {
  const ws = useWs();
  const now = shownLabel(event).plain;
  const [typed, setTyped] = useState<Draft | null>(null);
  const [written, setWritten] = useState<{ for: string; note: string } | null>(null);
  // Choosing another chord drops what was typed. A chart that changes by itself does not.
  const draft = typed?.for === ws.selection ? typed : null;
  const at = draft?.at ?? event;
  const text = draft?.text ?? now;
  const changed = draft !== null && (text !== now || !isSame(at, event));
  const { problem, suggestion, note } = changed ? ws.checkChord(text, at) : {};

  const type = (next: string) => setTyped({ for: ws.selection, text: next, at: { start: at.start, end: at.end } });
  const submit = (e: FormEvent) => {
    e.preventDefault();
    if (problem || !changed) return;
    ws.report(ws.retypeChord(text, at));
    setTyped(null);
    setWritten(note ? { for: `${event.lane}@${at.start}`, note } : null);
    onDone();
  };

  // A name that was chosen as a whole, ready to be typed over, stays that way when it changes.
  useLayoutEffect(() => {
    if (!changed && document.activeElement === field.current) field.current?.select();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [now]);

  const moved = draft && !isSame(at, event);
  const help = problem ?? note ?? (written?.for === `${event.lane}@${event.start}` && !changed ? written.note : null);
  return (
    <form className={s.nameForm} onSubmit={submit}>
      <label htmlFor="chord-name">{event.lane === "bass" ? "Note" : "Chord name"}</label>
      <div>
        <input
          ref={field}
          id="chord-name"
          className={c.field}
          value={text}
          autoComplete="off"
          autoCapitalize="characters"
          spellCheck={false}
          maxLength={40}
          aria-invalid={problem !== undefined}
          aria-describedby="chord-name-help"
          onChange={(e) => type(e.target.value)}
          onKeyDown={(e) => {
            if (e.key !== "Escape") return;
            if (changed) setTyped(null);
            else if (!onDone()) return;
            e.preventDefault();
          }}
        />
        <button type="submit" className={c.primary} aria-disabled={problem !== undefined || !changed}>
          Apply
        </button>
      </div>
      <p id="chord-name-help" className={s.help} data-problem={problem !== undefined || undefined} aria-live="polite">
        {help ?? (event.lane === "bass" ? "Such as Eb or F#. N.C. stands for silence." : "Such as Dm7, Bb/D or F#7b9. N.C. stands for no chord.")}
      </p>
      {suggestion && (
        <button type="button" className={c.quiet} onClick={() => (type(suggestion), field.current?.focus())}>
          Use {suggestion}
        </button>
      )}
      {moved && (
        <p className={s.help} role="status">
          The chords here have just changed. Your text still names the music from {placeText(ws.index.position(at.start)).toLowerCase()} up to {placeText(ws.index.position(at.end)).toLowerCase()}.
        </p>
      )}
    </form>
  );
}

function Edges({ event }: { event: ChartEvent }) {
  const ws = useWs();
  const roomy = useWide("(min-width: 720px)");
  const { index } = ws;
  if (!roomy) return <p className={s.help}>Splitting, merging and moving chords need a wider screen.</p>;
  const ends = event.end >= index.chart.durationSec - 0.01 ? "End of the song" : placeText(index.position(event.end));
  const edge = (which: "start" | "end", text: string) => (
    <div className={s.edge} role="group" aria-label={which === "start" ? "Start of the chord" : "End of the chord"}>
      <span>{which === "start" ? "Starts" : "Ends"}</span>
      <button type="button" className={c.icon} aria-label="One beat earlier" title={which === "start" ? "One beat earlier (Shift+[)" : "One beat earlier ([)"} onClick={() => ws.report(ws.nudgeEdge(which, -1))}>
        <Icon name="minus" />
      </button>
      <span className={s.edgeAt}>{text}</span>
      <button type="button" className={c.icon} aria-label="One beat later" title={which === "start" ? "One beat later (Shift+])" : "One beat later (])"} onClick={() => ws.report(ws.nudgeEdge(which, 1))}>
        <Icon name="plus" />
      </button>
    </div>
  );
  return (
    <>
      {edge("start", placeText(event.position))}
      {edge("end", ends)}
      <p className={s.help}>{beatsText(event.beats)} long. You can also drag the edges in the timeline.</p>
      <div className={s.actions}>
        <button type="button" className={c.secondary} onClick={() => ws.report(ws.splitChord())}>
          Split
        </button>
        <button type="button" className={c.secondary} aria-disabled={!ws.neighbour(-1)} onClick={() => ws.report(ws.mergeChord(-1))}>
          Merge with previous
        </button>
        <button type="button" className={c.secondary} aria-disabled={!ws.neighbour(1)} onClick={() => ws.report(ws.mergeChord(1))}>
          Merge with next
        </button>
      </div>
    </>
  );
}

function Revert({ then }: { then?: () => void }) {
  const ws = useWs();
  return (
    <button type="button" className={c.quiet} onClick={() => (ws.report(ws.revertChord()), then?.())}>
      <Icon name="undo" /> Go back to what was heard
    </button>
  );
}
