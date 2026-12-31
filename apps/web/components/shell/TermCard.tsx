"use client";

import { useEffect, useRef, useState } from "react";
import { GLOSSARY, type TermId } from "../../lib/glossary.ts";
import { useSettings } from "../../lib/settings.ts";
import { ChordName } from "../ChordName.tsx";
import { Icon } from "../icons.tsx";
import c from "./controls.module.css";
import { symbolOf } from "./symbol.ts";
import { playNotes } from "./synth.ts";
import s from "./TermCard.module.css";

/** What a theory word means, and how it sounds. */
export function TermCard({ id, textId }: { id: TermId; textId?: string }) {
  const { says, example } = GLOSSARY[id];
  const { notation } = useSettings();
  const [step, setStep] = useState<number | null>(null);
  const stop = useRef<(() => void) | null>(null);
  useEffect(() => () => stop.current?.(), []);

  const play = () => {
    if (stop.current) return stop.current();
    stop.current = playNotes(example.notes, example.seconds, (seconds) => {
      if (seconds === null) stop.current = null;
      setStep(seconds === null ? null : example.steps.findLastIndex((part) => part.at <= seconds + 0.02));
    });
  };
  const playing = step !== null;
  return (
    <>
      <p id={textId} className={s.says}>
        {says}
      </p>
      <div className={s.example}>
        <button type="button" className={c.secondary} onClick={play}>
          <Icon name={playing ? "pause" : "hear"} />
          {playing ? "Stop" : "Hear it"}
        </button>
        <ol className={s.steps} aria-label="What you hear">
          {example.steps.map((part, i) => (
            <li key={i} data-now={i === step || undefined}>
              {part.chord ? (
                <>
                  <ChordName label={symbolOf(part.label, notation)} />
                  <span className="vh">{part.label}</span>
                </>
              ) : (
                part.label
              )}
            </li>
          ))}
        </ol>
      </div>
    </>
  );
}
