"use client";

import s from "./LensSwitch.module.css";

const LENSES = ["Listen", "Explore", "Scales"];

/** One chart, three lenses. Only Listen exists in this mock-up. */
export function LensSwitch({ onUnbuilt }: { onUnbuilt: (lens: string) => void }) {
  return (
    <nav aria-label="Lens" className={s.lenses}>
      {LENSES.map((lens, i) => (
        <button key={lens} type="button" className={s.lens} aria-current={i === 0 ? "page" : undefined} aria-disabled={i > 0 || undefined} onClick={i > 0 ? () => onUnbuilt(lens) : undefined}>
          {lens}
          {i > 0 && <small>Not built yet</small>}
        </button>
      ))}
    </nav>
  );
}
