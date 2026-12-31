import { type RefObject, useEffect, useRef } from "react";
import type { Peaks } from "../../../../../contracts/project.ts";
import type { Deck } from "../../../lib/deck.ts";
import { useTheme } from "../../../lib/theme.ts";
import s from "./Timeline.module.css";

const BAR = 2;
const GAP = 1;

/**
 * Draws only the visible slice, so a 20-minute song costs the same as a short
 * one. Clicking moves the playhead; the slider in the player does the same from
 * the keyboard, so this stays hidden from screen readers.
 */
export function Waveform({ peaks, deck, pps, scroller }: { peaks: Peaks; deck: Deck; pps: number; scroller: RefObject<HTMLDivElement | null> }) {
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const theme = useTheme();

  useEffect(() => {
    const canvas = canvasRef.current!;
    const view = scroller.current!;
    const row = canvas.parentElement!;
    const pen = canvas.getContext("2d")!;
    const levels = peaks.tracks.mix ?? [];
    const style = getComputedStyle(canvas);
    const ahead = style.getPropertyValue("--wave");
    const played = style.getPropertyValue("--wave-played");
    const loudest = levels.reduce((a, b) => Math.max(a, b), 1);

    const draw = () => {
      // Phones have no column of lane names, so there the music starts at the edge of the view.
      const pinnedAt = parseFloat(getComputedStyle(canvas).left) || 0;
      const width = Math.min(view.clientWidth - pinnedAt, row.clientWidth);
      const height = row.clientHeight;
      const ratio = devicePixelRatio || 1;
      if (canvas.width !== Math.round(width * ratio) || canvas.height !== Math.round(height * ratio)) {
        canvas.width = Math.round(width * ratio);
        canvas.height = Math.round(height * ratio);
        canvas.style.width = `${width}px`;
      }
      pen.setTransform(ratio, 0, 0, ratio, 0, 0);
      pen.clearRect(0, 0, width, height);
      const step = BAR + GAP;
      // The canvas is sticky: how far it has slid along its row is the time offset.
      const left = Math.max(0, canvas.getBoundingClientRect().left - row.getBoundingClientRect().left);
      const playedTo = deck.time() * pps;
      for (let x = Math.floor(left / step) * step; x < left + width; x += step) {
        const from = Math.floor((x / pps) * peaks.perSecond);
        const to = Math.max(from + 1, Math.floor(((x + step) / pps) * peaks.perSecond));
        let level = 0;
        for (let i = from; i < to; i++) level = Math.max(level, levels[i] ?? 0);
        const tall = Math.max(2, (level / loudest) * (height - 8));
        pen.fillStyle = x < playedTo ? played : ahead;
        pen.fillRect(x - left, (height - tall) / 2, BAR, tall);
      }
    };

    draw();
    const resize = new ResizeObserver(draw);
    resize.observe(view);
    view.addEventListener("scroll", draw, { passive: true });
    const stop = deck.onFrame(draw);
    return () => {
      resize.disconnect();
      view.removeEventListener("scroll", draw);
      stop();
    };
  }, [peaks, deck, pps, scroller, theme]);

  return (
    <div className={s.wave} onClick={(e) => deck.seek((e.clientX - e.currentTarget.getBoundingClientRect().left) / pps)}>
      <canvas ref={canvasRef} aria-hidden="true" />
    </div>
  );
}
