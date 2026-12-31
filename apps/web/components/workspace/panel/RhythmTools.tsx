import { resetRhythm, scaleTempo, setDownbeat, tapTempo } from "@fern/chart";
import { useRef, useState } from "react";
import { placeText } from "../../../lib/chart-index.ts";
import { Icon } from "../../icons.tsx";
import c from "../../shell/controls.module.css";
import { Term } from "../../Term.tsx";
import { useAtPlayhead, usePlayer, useWs } from "../useWorkspace.ts";
import { MeterTools } from "./MeterTools.tsx";
import { Message } from "./parts.tsx";
import s from "./Panel.module.css";

/** Corrects where bars begin, how many beats they have, and how fast the beats go. */
export function RhythmTools() {
  const { edits, apply, report } = useWs();
  const changed = edits.meters.length > 0 || edits.beats !== null;
  return (
    <>
      <Downbeat />
      <MeterTools />
      <Tempo />
      {changed && (
        <button type="button" className={c.quiet} onClick={() => report(apply(resetRhythm(edits), "Back to the detected bars and beats"))}>
          <Icon name="undo" /> Go back to the detected rhythm
        </button>
      )}
    </>
  );
}

function Downbeat() {
  const { edits, chart, index, deck, apply } = useWs();
  const [earlier, setEarlier] = useState(false);
  const [message, setMessage] = useState<string | null>(null);
  const place = useAtPlayhead(deck, (time) => placeText(index.position(index.nearestBeat(time))));
  const set = () => setMessage(apply(setDownbeat(edits, chart, deck.time(), { earlier: earlier ? "recount" : "keep" }), "A bar starts at the playhead"));
  return (
    <section className={s.part}>
      <h4>
        <Term id="downbeat">First beat</Term> of a bar
      </h4>
      <p className={s.note}>Put the playhead on a beat that should be “one”. It is at: {place.toLowerCase()}.</p>
      <label className={s.check}>
        <input type="checkbox" checked={earlier} onChange={(e) => setEarlier(e.target.checked)} />
        Move the bars before it too
      </label>
      <button type="button" className={c.secondary} onClick={set}>
        Start a bar at the playhead
      </button>
      <Message text={message} />
    </section>
  );
}

function Tempo() {
  const { edits, chart, apply } = useWs();
  const [message, setMessage] = useState<string | null>(null);
  const bpm = chart.tempoBpm;
  const scale = (factor: 2 | 0.5) => setMessage(apply(scaleTempo(edits, chart, factor), factor === 2 ? "Tempo doubled" : "Tempo halved"));
  return (
    <section className={s.part}>
      <h4>
        <Term id="tempo">Tempo</Term>: {Math.round(bpm)} beats per minute
      </h4>
      <p className={s.note}>If the beats go by twice as fast or half as fast as you count them, fix that first.</p>
      <div className={s.pair}>
        <button type="button" className={c.secondary} onClick={() => scale(0.5)}>
          Half, {Math.round(bpm / 2)}
        </button>
        <button type="button" className={c.secondary} onClick={() => scale(2)}>
          Double, {Math.round(bpm * 2)}
        </button>
      </div>
      <Message text={message} />
      <Tap />
    </section>
  );
}

const PAUSE_SECONDS = 4;

/** Taps are places in the song, so tapping along works at any speed. */
function Tap() {
  const { edits, chart, deck, apply } = useWs();
  const { playing, duration } = usePlayer(deck);
  const taps = useRef<number[]>([]);
  const [count, setCount] = useState(0);
  const [message, setMessage] = useState<string | null>(null);
  if (duration === 0) return null;

  const clear = () => {
    taps.current = [];
    setCount(0);
  };
  const tap = () => {
    setMessage(null);
    if (!playing) return deck.play();
    const now = deck.time();
    const before = taps.current.at(-1);
    // After a jump or a long pause the counting starts again.
    if (before !== undefined && (now <= before || now - before > PAUSE_SECONDS)) taps.current = [];
    taps.current.push(now);
    setCount(taps.current.length);
  };
  const [first, last] = [taps.current[0], taps.current.at(-1)];
  const bpm = count > 1 ? Math.round((60 * (count - 1)) / (last! - first!)) : null;
  const use = () => {
    const refused = apply(tapTempo(edits, chart, taps.current), "Tempo set from your taps");
    setMessage(refused);
    if (!refused) clear();
  };

  return (
    <details className={s.tap}>
      <summary>Tap the tempo instead</summary>
      <p className={s.note}>Play the song and press the button on every beat, at least four times. Eight or more work better. Check the bars afterwards: tapping is less exact than doubling or halving.</p>
      <div className={s.pair}>
        <button type="button" className={c.primary} onClick={tap}>
          {!playing ? "Play the song" : count === 0 ? "Tap on each beat" : `Tap (${count})`}
        </button>
        <button type="button" className={c.secondary} aria-disabled={count < 4} onClick={() => count >= 4 && use()}>
          {bpm && count >= 4 ? `Use ${bpm}` : "Use my taps"}
        </button>
      </div>
      <Message text={message} />
    </details>
  );
}
