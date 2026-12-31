"use client";

import { barsBySection, type ChartBar, type ChartSection } from "@fern/chart";
import { type ReactNode, useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import { Icon } from "../../icons.tsx";
import c from "../../shell/controls.module.css";
import { useAtPlayhead, usePlayer, useWs } from "../useWorkspace.ts";
import { Bar } from "./Bar.tsx";
import s from "./ChartView.module.css";

/** Bars in one block, which is drawn or left empty as a whole. A multiple of every line length. */
const BLOCK = 16;
const LINE_REM = 6;

/** Bars in a grid, section by section: the view for playing along. */
export function ChartView({ onLines }: { onLines: (barsPerLine: number) => void }) {
  const ws = useWs();
  const { chart, index, deck, event, selection } = ws;
  const root = useRef<HTMLElement>(null);
  const groups = useMemo(() => barsBySection(chart), [chart]);
  const loop = usePlayer(deck).loop;
  const live = useAtPlayhead(deck, (time) => index.barIndex(time));
  const [width, setWidth] = useState(900);
  const perLine = width < 560 ? 2 : width > 1500 ? 8 : 4;

  useLayoutEffect(() => {
    const el = root.current!;
    // In steps, so dragging the window's edge does not draw every bar for every pixel.
    const measure = () => setWidth(Math.floor((el.clientWidth - 2 * parseFloat(getComputedStyle(el).paddingLeft)) / 16) * 16);
    measure();
    const resize = new ResizeObserver(measure);
    resize.observe(el);
    return () => resize.disconnect();
  }, []);
  useEffect(() => {
    onLines(perLine);
  }, [onLines, perLine]);

  const { following, showPlayhead } = useFollow(root, live, ws);

  if (chart.bars.length === 0) {
    return (
      <section ref={root} className={s.empty} aria-labelledby="chart-title">
        <h2 id="chart-title">No beats were found</h2>
        <p>Without beats there are no bars to draw. The timeline still shows the chords, and you can tap the tempo yourself.</p>
        <button type="button" className={c.primary} onClick={() => ws.openTool("rhythm")}>
          Tap the tempo
        </button>
      </section>
    );
  }

  const marked = (bar: ChartBar) => selection.range !== null && bar.start < selection.range.end - 0.002 && bar.end > selection.range.start + 0.002;
  const looped = (bar: ChartBar) => loop !== null && bar.start < loop.end - 0.002 && bar.end > loop.start + 0.002;

  return (
    <section ref={root} className={s.chart} style={{ "--per-line": perLine } as React.CSSProperties} aria-labelledby="chart-title">
      <h2 id="chart-title" className="vh">
        Chart
      </h2>
      {groups.map(({ section, bars }) => (
        <div key={section?.id ?? `from-${bars[0]!.start}`} className={s.group}>
          {section ? <SectionHeading section={section} bars={bars} /> : groups.length > 1 && <h3 className="vh">Bars without a section</h3>}
          {Array.from({ length: Math.ceil(bars.length / BLOCK) }, (_, i) => bars.slice(i * BLOCK, (i + 1) * BLOCK)).map((block) => (
            <Block key={block[0]!.start} height={`${Math.ceil(block.length / perLine) * LINE_REM}rem`} within={root} keep={block.some((b) => b.index === live) || (event !== null && block[0]!.start <= event.start && block.at(-1)!.end > event.start)}>
              {() => (
                <ol className={s.bars} aria-label={`Bars ${block[0]!.number} to ${block.at(-1)!.number}`}>
                  {block.map((bar) => (
                    <Bar
                      key={bar.start}
                      bar={bar}
                      index={index}
                      detail={ws.view.detail}
                      width={width / perLine}
                      deck={deck}
                      live={bar.index === live}
                      chosen={event?.lane === "combined" && event.start < bar.end - 0.002 && event.end > bar.start + 0.002 ? event.id : null}
                      marked={marked(bar)}
                      looped={looped(bar)}
                      onChoose={ws.selectBar}
                    />
                  ))}
                </ol>
              )}
            </Block>
          ))}
        </div>
      ))}
      {!following && (
        <button type="button" className={`${c.primary} ${s.back}`} onClick={showPlayhead}>
          <Icon name="grid" /> Show the playhead
        </button>
      )}
    </section>
  );
}

function SectionHeading({ section, bars }: { section: ChartSection; bars: ChartBar[] }) {
  const { openTool } = useWs();
  return (
    <div className={s.heading}>
      <h3>{section.label}</h3>
      <span>{bars.length === 1 ? `Bar ${bars[0]!.number}` : `Bars ${bars[0]!.number} to ${bars.at(-1)!.number}`}</span>
      <button type="button" className={c.icon} aria-label={`Change the section ${section.label}`} onClick={() => openTool("sections")}>
        <Icon name="pencil" />
      </button>
    </div>
  );
}

/** The nearest box around an element that scrolls up and down, or null for the page itself. */
function scrollerOf(el: HTMLElement): HTMLElement | null {
  for (let box = el.parentElement; box && box !== document.body; box = box.parentElement) {
    if (/auto|scroll/.test(getComputedStyle(box).overflowY)) return box;
  }
  return null;
}

/** Holds the room of its bars and draws them only near the view, so 20 minutes of music open as fast as two. */
function Block({ height, within, keep, children }: { height: string; within: React.RefObject<HTMLElement | null>; keep: boolean; children: () => ReactNode }) {
  const box = useRef<HTMLDivElement>(null);
  const [near, setNear] = useState(false);
  useEffect(() => {
    const observer = new IntersectionObserver(([entry]) => setNear(entry!.isIntersecting), { root: scrollerOf(within.current!), rootMargin: "800px 0px" });
    observer.observe(box.current!);
    return () => observer.disconnect();
  }, [within]);
  return (
    <div ref={box} style={{ minHeight: height }}>
      {(near || keep) && children()}
    </div>
  );
}

/** Keeps the bar that sounds in view, unless a person has scrolled it away to look at something else. */
function useFollow(root: React.RefObject<HTMLElement | null>, live: number, { deck, reveal, index }: ReturnType<typeof useWs>) {
  const [following, setFollowing] = useState(true);
  const follows = useRef(true);
  const mine = useRef(0);

  const follow = useCallback((on: boolean) => {
    follows.current = on;
    setFollowing(on);
  }, []);

  /** Where a bar is, against the box it scrolls in. */
  const place = useCallback((bar: number) => {
    const el = root.current?.querySelector(`[data-bar="${bar}"]`);
    if (!el) return null;
    const box = scrollerOf(root.current!);
    const view = box ? box.getBoundingClientRect() : { top: 0, bottom: innerHeight };
    const { top, bottom } = el.getBoundingClientRect();
    return { el, box, above: top - view.top, below: bottom - view.bottom, height: view.bottom - view.top };
  }, [root]);

  const show = useCallback((bar: number, always = false) => {
    const at = place(bar);
    if (!at || (!always && at.above >= 0 && at.below <= 0)) return;
    mine.current = performance.now();
    (at.box ?? window).scrollBy({ top: at.above - at.height * 0.25 });
  }, [place]);

  const showPlayhead = useCallback(() => {
    follow(true);
    show(index.barIndex(deck.time()));
  }, [deck, follow, index, show]);

  useEffect(() => {
    if (follows.current) show(live);
  }, [live, show]);

  useEffect(() => {
    const box = scrollerOf(root.current!) ?? window;
    const scrolled = () => {
      // The scroll event of this code's own scrolling comes within a frame or two.
      if (performance.now() - mine.current < 150) return;
      const at = place(index.barIndex(deck.time()));
      const seen = at !== null && at.above > -at.height * 0.1 && at.below < at.height * 0.1;
      if (seen !== follows.current) follow(seen);
    };
    let playing = deck.playing();
    const stop = deck.onState(() => {
      const now = deck.playing();
      if (now && !playing) showPlayhead();
      playing = now;
    });
    box.addEventListener("scroll", scrolled, { passive: true });
    return () => {
      box.removeEventListener("scroll", scrolled);
      stop();
    };
  }, [deck, follow, index, place, root, showPlayhead]);

  useEffect(() => {
    if (!reveal) return;
    show(index.barIndex(reveal.stretch.start));
    if (reveal.focus) root.current?.querySelector<HTMLElement>(`[data-chord="${CSS.escape(reveal.focus)}"]`)?.focus({ preventScroll: true });
    // Only a new wish moves the view.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [reveal]);

  return { following, showPlayhead };
}
