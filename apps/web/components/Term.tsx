"use client";

import { type ReactNode, useCallback, useEffect, useId, useLayoutEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { GLOSSARY, type TermId } from "../lib/glossary.ts";
import { Icon } from "./icons.tsx";
import c from "./shell/controls.module.css";
import { TermCard } from "./shell/TermCard.tsx";
import s from "./Term.module.css";

/** A theory word that explains itself. Use it on the first or main place a word appears on a screen, not on each one. */
export function Term({ id, children }: { id: TermId; children: ReactNode }) {
  const [open, setOpen] = useState(false);
  const button = useRef<HTMLButtonElement>(null);
  return (
    <>
      <button ref={button} type="button" className={s.term} aria-haspopup="dialog" aria-expanded={open} onClick={() => setOpen(!open)}>
        {children}
      </button>
      {open && <Popover id={id} button={button} onClose={() => setOpen(false)} />}
    </>
  );
}

const GAP = 8;

function Popover({ id, button, onClose }: { id: TermId; button: React.RefObject<HTMLButtonElement | null>; onClose: () => void }) {
  const card = useRef<HTMLDivElement>(null);
  const close = useRef(onClose);
  close.current = onClose;
  const labels = useId();

  /** Below the word, or above it when there is more room, and always inside the window. */
  const settle = useCallback(() => {
    const [word, box] = [button.current?.getBoundingClientRect(), card.current];
    if (!word || !box) return;
    if (word.bottom < 0 || word.top > innerHeight) return close.current();
    const width = document.documentElement.clientWidth;
    const below = innerHeight - word.bottom - 2 * GAP;
    const above = word.top - 2 * GAP;
    const under = box.scrollHeight <= below || below >= above;
    Object.assign(box.style, {
      left: `${Math.max(GAP, Math.min(word.left, width - box.offsetWidth - GAP))}px`,
      top: under ? `${word.bottom + GAP}px` : "auto",
      bottom: under ? "auto" : `${innerHeight - word.top + GAP}px`,
      maxHeight: `${under ? below : above}px`,
    });
  }, [button]);

  useLayoutEffect(() => {
    card.current!.showPopover();
    settle();
    card.current!.focus();
  }, [settle]);

  useEffect(() => {
    const inside = (e: Event) => card.current?.contains(e.target as Node) || button.current?.contains(e.target as Node);
    const onPointer = (e: PointerEvent) => !inside(e) && close.current();
    // In the capture phase, so that Escape closes this and not something behind it as well.
    const onKey = (e: KeyboardEvent) => {
      if (e.key !== "Escape") return;
      e.stopPropagation();
      e.preventDefault();
      close.current();
      button.current?.focus();
    };
    addEventListener("pointerdown", onPointer, true);
    addEventListener("keydown", onKey, true);
    addEventListener("scroll", settle, true);
    addEventListener("resize", settle);
    return () => {
      removeEventListener("pointerdown", onPointer, true);
      removeEventListener("keydown", onKey, true);
      removeEventListener("scroll", settle, true);
      removeEventListener("resize", settle);
    };
  }, [button, settle]);

  const onKeyDown = (e: React.KeyboardEvent) => {
    // Space and letters are for this card, not for the player behind it.
    e.stopPropagation();
    if (e.key !== "Tab") return;
    const stops = [...card.current!.querySelectorAll("button")];
    const last = e.shiftKey ? stops[0] : stops.at(-1);
    const atEdge = document.activeElement === last || (e.shiftKey && document.activeElement === card.current);
    if (!atEdge) return;
    // The card lies outside the text, so leaving it goes back to the word: onto it, or past it.
    if (e.shiftKey) e.preventDefault();
    button.current?.focus();
    close.current();
  };

  return createPortal(
    <div
      ref={card}
      popover="manual"
      className={s.card}
      role="dialog"
      aria-labelledby={`${labels}-name`}
      aria-describedby={`${labels}-says`}
      tabIndex={-1}
      onKeyDown={onKeyDown}
      onClick={(e) => e.stopPropagation()}
    >
      <div className={s.head}>
        <h2 id={`${labels}-name`} className={s.name}>
          {GLOSSARY[id].name}
        </h2>
        <button type="button" className={c.icon} aria-label="Close" onClick={() => (onClose(), button.current?.focus())}>
          <Icon name="close" />
        </button>
      </div>
      <TermCard id={id} textId={`${labels}-says`} />
    </div>,
    // A dialog that is open makes everything outside it unusable.
    button.current?.closest("dialog") ?? document.body,
  );
}
