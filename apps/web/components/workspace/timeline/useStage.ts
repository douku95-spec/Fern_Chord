import { type RefObject, useCallback, useEffect, useLayoutEffect, useRef, useState, useSyncExternalStore } from "react";
import type { Deck } from "../../../lib/deck.ts";
import type { Stretch } from "../../../lib/selection.ts";
import type { Reveal } from "../useWorkspace.ts";

const CHUNK = 600;

/** The part of the song near the view, in seconds. It changes in steps, so scrolling seldom renders. */
export function useNear(scroller: RefObject<HTMLElement | null>, pps: number): Stretch {
  const subscribe = useCallback(
    (listener: () => void) => {
      const view = scroller.current!;
      const resize = new ResizeObserver(listener);
      resize.observe(view);
      view.addEventListener("scroll", listener, { passive: true });
      return () => {
        resize.disconnect();
        view.removeEventListener("scroll", listener);
      };
    },
    [scroller],
  );
  const chunks = () => {
    const view = scroller.current;
    const [left, width] = [view?.scrollLeft ?? 0, view?.clientWidth || 1600];
    return `${Math.floor(left / CHUNK) - 1} ${Math.ceil((left + width) / CHUNK) + 1}`;
  };
  const [first, last] = useSyncExternalStore(subscribe, chunks, () => "-1 4").split(" ").map(Number) as [number, number];
  return { start: Math.max(0, (first * CHUNK) / pps), end: (last * CHUNK) / pps };
}

/** Room for the playhead at either end of the view, as a share of its width. */
const MARGIN = 0.08;
/** A larger step than this is a jump, not playback. */
const JUMP_SECONDS = 0.4;

/**
 * Keeps the playhead in view, a page at a time. When a person scrolls it out of
 * view they are looking at something else, so following stops until the playhead
 * is in view again or they ask for it.
 */
export function useStage(deck: Deck, pps: number, reveal: Reveal | null) {
  const scroller = useRef<HTMLDivElement>(null);
  const line = useRef<HTMLDivElement>(null);
  const [following, setFollowing] = useState(true);
  const follows = useRef(true);
  /** Where this code last scrolled to, to tell its own scrolling from a person's. */
  const mine = useRef(-1);
  const left = useRef(0);

  const follow = useCallback((on: boolean) => {
    follows.current = on;
    setFollowing(on);
  }, []);

  const scrollTo = useCallback((x: number) => {
    const view = scroller.current!;
    view.scrollLeft = Math.max(0, x);
    mine.current = left.current = view.scrollLeft;
  }, []);

  /** Width of the music in view, without the lane names. */
  const room = useCallback(() => scroller.current!.clientWidth - line.current!.offsetLeft, []);
  const inView = useCallback((time: number) => {
    const x = time * pps - scroller.current!.scrollLeft;
    return x >= -1 && x <= room();
  }, [pps, room]);

  const showPlayhead = useCallback(() => {
    follow(true);
    if (!inView(deck.time())) scrollTo(deck.time() * pps - room() * MARGIN);
  }, [deck, follow, inView, pps, room, scrollTo]);

  // The playhead moves outside React, so playback does not render the chart. A layout effect stops
  // before the page takes its parts away; an ordinary one can still be called for a frame after that.
  useLayoutEffect(() => {
    const view = scroller.current!;
    let before = deck.time();
    const place = () => {
      const time = deck.time();
      line.current!.style.transform = `translateX(${time * pps}px)`;
      const jumped = Math.abs(time - before) > JUMP_SECONDS;
      const moved = time !== before;
      before = time;
      if (!moved) return;
      const x = time * pps - view.scrollLeft;
      const width = room();
      if (!follows.current) {
        if (x >= 0 && x <= width) follow(true);
        else if (jumped && !deck.playing()) follow(true);
        else return;
      }
      const loop = deck.state().loop;
      // A loop that fits the view stays put instead of turning the page each time round.
      if (deck.playing() && loop && time >= loop.start && time < loop.end && (loop.end - loop.start) * pps < width * (1 - MARGIN)) {
        const start = loop.start * pps - view.scrollLeft;
        if (start < -1 || loop.end * pps - view.scrollLeft > width) scrollTo(loop.start * pps - width * MARGIN * 0.5);
      } else if (x < 0 || x > width || (deck.playing() && !jumped && x > width * (1 - MARGIN))) scrollTo(time * pps - width * MARGIN);
    };
    const scrolled = () => {
      left.current = view.scrollLeft;
      if (Math.abs(view.scrollLeft - mine.current) <= 1) return;
      mine.current = -1;
      const seen = inView(deck.time());
      if (seen !== follows.current) follow(seen);
    };
    let playing = deck.playing();
    const state = () => {
      const now = deck.playing();
      if (now && !playing) showPlayhead();
      playing = now;
    };
    line.current!.style.transform = `translateX(${before * pps}px)`;
    view.addEventListener("scroll", scrolled, { passive: true });
    const stopFrames = deck.onFrame(place);
    const stopState = deck.onState(state);
    return () => {
      view.removeEventListener("scroll", scrolled);
      stopFrames();
      stopState();
    };
  }, [deck, pps, follow, inView, room, scrollTo, showPlayhead]);

  // Zooming keeps the playhead where it is on screen, or else the middle of the view.
  const drawn = useRef(pps);
  useLayoutEffect(() => {
    const old = drawn.current;
    if (old === pps) return;
    drawn.current = pps;
    const width = room();
    const head = deck.time() * old - left.current;
    const fixed = head >= 0 && head <= width ? head : width / 2;
    scrollTo(((left.current + fixed) / old) * pps - fixed);
  }, [deck, pps, room, scrollTo]);

  // Something was chosen from the keyboard, the player or a panel.
  useEffect(() => {
    if (!reveal) return;
    const { stretch, focus } = reveal;
    const view = scroller.current!;
    const width = room();
    const [from, to] = [stretch.start * pps - view.scrollLeft, stretch.end * pps - view.scrollLeft];
    if (from < 0 || (to > width && from > width * 0.6)) {
      scrollTo(stretch.start * pps - width * (from < 0 ? 0.4 : 0.2));
      follow(inView(deck.time()));
    }
    if (focus) view.querySelector<HTMLElement>(`[data-chord="${CSS.escape(focus)}"]`)?.focus({ preventScroll: true });
    // Only a new wish moves the view, not a later zoom.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [reveal]);

  return { scroller, line, following, showPlayhead };
}
