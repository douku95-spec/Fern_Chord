"use client";

import { useEffect, useRef, useState } from "react";
import { FROND_VIEW_BOX, frond } from "../lib/fern.ts";

const UNFURL_MS = 250;

/** A fern that unfurls to `open` (0 to 1). Decoration: the control beside it carries the meaning. */
export function Fiddlehead({ open, className }: { open: number; className?: string }) {
  const [shown, setShown] = useState(open);
  const shownRef = useRef(open);

  useEffect(() => {
    const from = shownRef.current;
    if (from === open) return;
    const still = matchMedia("(prefers-reduced-motion: reduce)").matches;
    const started = performance.now();
    let handle = requestAnimationFrame(function step(now) {
      const t = still ? 1 : Math.min(1, Math.max(0, now - started) / UNFURL_MS);
      shownRef.current = t === 1 ? open : from + (open - from) * (1 - (1 - t) ** 3);
      setShown(shownRef.current);
      if (t < 1) handle = requestAnimationFrame(step);
    });
    return () => cancelAnimationFrame(handle);
  }, [open]);

  const { stem, leaflets } = frond(shown);
  return (
    <svg className={className} viewBox={FROND_VIEW_BOX} aria-hidden="true">
      <path d={leaflets} fill="currentColor" />
      <path d={stem} fill="none" stroke="currentColor" strokeWidth="2.4" strokeLinecap="round" strokeLinejoin="round" />
    </svg>
  );
}
