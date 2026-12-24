"use client";

import { type RefObject, useEffect, useRef } from "react";
import type { Song } from "../lib/song.ts";
import { useTheme } from "../lib/theme.ts";
import type { Transport } from "../lib/transport.ts";
import s from "./Timeline.module.css";

const BAR = 2;
const GAP = 1;

/**
 * Draws only the visible slice, so a 20-minute song costs the same as a short
 * one. Clicking moves the playhead; the slider in the player does the same from
 * the keyboard, so this stays hidden from screen readers.
 */
export function Waveform({ song, transport, pxPerSecond, scroller }: { song: Song; transport: Transport; pxPerSecond: number; scroller: RefObject<HTMLDivElement | null> }) {
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const theme = useTheme();

  useEffect(() => {
    const canvas = canvasRef.current!;
    const view = scroller.current!;
    const row = canvas.parentElement!;
    const pen = canvas.getContext("2d")!;
    const { peaks, peaksPerSecond } = song;
    const style = getComputedStyle(canvas);
    const ahead = style.getPropertyValue("--wave");
    const played = style.getPropertyValue("--wave-played");
    const pinnedAt = parseFloat(style.left);

    const draw = () => {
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
      const playedTo = transport.time() * pxPerSecond;
      for (let x = Math.floor(left / step) * step; x < left + width; x += step) {
        const from = Math.floor((x / pxPerSecond) * peaksPerSecond);
        const to = Math.max(from + 1, Math.floor(((x + step) / pxPerSecond) * peaksPerSecond));
        let level = 0;
        for (let i = from; i < to; i++) level = Math.max(level, peaks[i] ?? 0);
        const tall = Math.max(2, level * (height - 8));
        pen.fillStyle = x < playedTo ? played : ahead;
        pen.fillRect(x - left, (height - tall) / 2, BAR, tall);
      }
    };

    draw();
    const resize = new ResizeObserver(draw);
    resize.observe(view);
    view.addEventListener("scroll", draw, { passive: true });
    const stop = transport.subscribe(draw);
    return () => {
      resize.disconnect();
      view.removeEventListener("scroll", draw);
      stop();
    };
  }, [song, transport, pxPerSecond, scroller, theme]);

  return (
    <div
      className={s.wave}
      onClick={(e) => transport.seek((e.clientX - e.currentTarget.getBoundingClientRect().left) / pxPerSecond)}
    >
      <canvas ref={canvasRef} aria-hidden="true" />
    </div>
  );
}
