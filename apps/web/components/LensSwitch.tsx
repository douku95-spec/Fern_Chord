"use client";

import Link from "next/link";
import s from "./LensSwitch.module.css";

interface Props {
  id: string;
  lens: "listen" | "explore";
  /** Runs instead of the plain link, to save the last change first. */
  onExplore?: () => void;
}

/** One chart, three lenses. */
export function LensSwitch({ id, lens, onExplore }: Props) {
  const song = `/song/${encodeURIComponent(id)}`;
  return (
    <nav aria-label="Lens" className={s.lenses}>
      <Link className={s.lens} href={song} aria-current={lens === "listen" ? "page" : undefined}>
        Listen
      </Link>
      <Link
        className={s.lens}
        href={`${song}/explore`}
        aria-current={lens === "explore" ? "page" : undefined}
        onClick={(e) => {
          if (!onExplore || e.ctrlKey || e.metaKey || e.shiftKey || e.button !== 0) return;
          e.preventDefault();
          onExplore();
        }}
      >
        Explore
      </Link>
      <span className={s.lens} data-unbuilt>
        Scales <small>Not built yet</small>
      </span>
    </nav>
  );
}
