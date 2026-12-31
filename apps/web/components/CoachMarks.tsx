"use client";

import { usePathname } from "next/navigation";
import { useEffect, useRef, useState } from "react";
import { changeSettings, useSettings } from "../lib/settings.ts";
import s from "./CoachMarks.module.css";
import { Icon } from "./icons.tsx";
import { announce } from "./shell/announce.ts";
import c from "./shell/controls.module.css";

/** At most three. Each points at the element with this `data-coach` value, and is left out when there is none. */
const HINTS = [
  { target: "chord", title: "Select a chord", text: "See the notes that were heard, how sure the reading is, and what else the chord could be called." },
  { target: "depth", title: "Start simple, go deeper", text: "Simple shows plain chords. Standard and Deep add sevenths, extensions and a lane for each instrument." },
  { target: "player", title: "Practise with the player", text: "Slow the song down, repeat a few bars, or listen to one instrument on its own." },
] as const;
type Target = (typeof HINTS)[number]["target"];

const GAP = 12;
const EDGE = 8;

function find(target: Target): HTMLElement | null {
  const all = document.querySelectorAll<HTMLElement>(`[data-coach="${target}"]`);
  return [...all].find((el) => el.checkVisibility() && el.getBoundingClientRect().width > 0) ?? null;
}

/** Hints on the first song that a person opens. They cover little, take no focus, and never come back once closed. */
export function CoachMarks() {
  const path = usePathname();
  const { hintsSeen } = useSettings();
  const onSong = /^\/song\/[^/]+$/.test(path);
  return onSong && !hintsSeen ? <Hints key={path} /> : null;
}

function Hints() {
  const [targets, setTargets] = useState<Target[]>([]);
  const [at, setAt] = useState(0);

  // The chart can take a while, for example during an analysis.
  useEffect(() => {
    if (targets.length) return;
    const timer = setInterval(() => {
      const found = HINTS.map((h) => h.target).filter(find);
      if (found.length) setTargets(found);
    }, 700);
    return () => clearInterval(timer);
  }, [targets]);

  // Whoever leaves the song after seeing a hint has had them.
  const shown = useRef(false);
  shown.current = targets.length > 0;
  useEffect(
    () => () => {
      if (shown.current && !location.pathname.startsWith("/song/")) finish();
    },
    [],
  );

  const target = targets[at];
  if (!target) return null;
  return <Hint key={target} target={target} place={at + 1} count={targets.length} onNext={() => (at + 1 < targets.length ? setAt(at + 1) : finish())} />;
}

const finish = () => changeSettings({ hintsSeen: true });

function Hint({ target, place, count, onNext }: { target: Target; place: number; count: number; onNext: () => void }) {
  const { title, text } = HINTS.find((h) => h.target === target)!;
  const card = useRef<HTMLDivElement>(null);
  const ring = useRef<HTMLDivElement>(null);

  useEffect(() => {
    announce(`Hint ${place} of ${count}. ${title}. ${text} Press Escape to close the hints.`);
    let frame = requestAnimationFrame(function follow() {
      // Looked up again each time: the chart is redrawn, and it scrolls while a song plays.
      const el = find(target);
      if (el && card.current && ring.current) settle(seenPart(el), card.current, ring.current);
      frame = requestAnimationFrame(follow);
    });
    const onKey = (e: KeyboardEvent) => {
      const busy = e.target instanceof HTMLElement && e.target.closest("input, select, textarea, [contenteditable], dialog, [popover]:not([data-hint])");
      if (e.key !== "Escape" || busy || document.querySelector("dialog:modal")) return;
      e.stopPropagation();
      finish();
    };
    addEventListener("keydown", onKey, true);
    return () => {
      cancelAnimationFrame(frame);
      removeEventListener("keydown", onKey, true);
    };
  }, [target, title, text, place, count]);

  return (
    <>
      <div ref={ring} className={s.ring} aria-hidden="true" />
      <div ref={card} className={s.hint} role="group" aria-label={`Hint ${place} of ${count}`} data-hint onKeyDown={(e) => e.stopPropagation()}>
        <div className={s.head}>
          <h2 className={s.title}>{title}</h2>
          <button type="button" className={c.icon} aria-label="Close the hints" onClick={finish}>
            <Icon name="close" />
          </button>
        </div>
        <p>{text}</p>
        <div className={s.foot}>
          <span className={s.count} aria-hidden="true">
            {place} of {count}
          </span>
          <button type="button" className={c.primary} onClick={onNext}>
            {place < count ? "Next" : "Got it"}
          </button>
        </div>
      </div>
    </>
  );
}

/** The part of the element that is not scrolled out of the boxes around it. */
function seenPart(el: HTMLElement): DOMRect {
  const { left, top, right, bottom } = el.getBoundingClientRect();
  const seen = { left, top, right, bottom };
  for (let box = el.parentElement; box && box !== document.body; box = box.parentElement) {
    const { overflowX, overflowY } = getComputedStyle(box);
    if (overflowX === "visible" && overflowY === "visible") continue;
    const edge = box.getBoundingClientRect();
    seen.left = Math.max(seen.left, edge.left);
    seen.top = Math.max(seen.top, edge.top);
    seen.right = Math.min(seen.right, edge.right);
    seen.bottom = Math.min(seen.bottom, edge.bottom);
  }
  return new DOMRect(seen.left, seen.top, Math.max(0, seen.right - seen.left), Math.max(0, seen.bottom - seen.top));
}

/**
 * Beside the element where there is room, never over it if that can be helped,
 * and always inside the window. The player stays free: play is what most people
 * reach for first, and on a phone a hint is as wide as the screen.
 */
function settle(at: DOMRect, card: HTMLElement, ring: HTMLElement): void {
  const [w, h] = [document.documentElement.clientWidth, innerHeight];
  const [cw, ch] = [card.offsetWidth, card.offsetHeight];
  const floor = Math.min(h, find("player")?.getBoundingClientRect().top ?? h);
  const clamp = (n: number, size: number, room: number) => Math.round(Math.max(EDGE, Math.min(room - size - EDGE, n)));
  let [x, y] = [at.left, at.bottom + GAP];
  if (at.bottom + GAP + ch > floor - EDGE) {
    if (at.top - GAP - ch >= EDGE) y = at.top - GAP - ch;
    else [x, y] = [at.right + GAP + cw <= w ? at.right + GAP : at.left - GAP - cw, at.top];
  }
  card.style.transform = `translate(${clamp(x, cw, w)}px, ${clamp(y, ch, floor)}px)`;
  card.style.visibility = "visible";

  // What lies behind the player is not seen, so the ring ends there. The player itself begins at the floor.
  const end = at.top < floor ? floor : h;
  const [left, top, right, bottom] = [Math.max(2, at.left - 4), Math.max(2, at.top - 4), Math.min(w - 2, at.right + 4), Math.min(end - 2, at.bottom + 4)];
  ring.style.visibility = right - left > 8 && bottom - top > 8 ? "visible" : "hidden";
  Object.assign(ring.style, { left: `${left}px`, top: `${top}px`, width: `${right - left}px`, height: `${bottom - top}px` });
}
