"use client";

import type { DetailLevel } from "../../../contracts/evidence.ts";
import { Fiddlehead } from "./Fiddlehead.tsx";
import s from "./DepthControl.module.css";

const LEVELS: { id: DetailLevel; label: string; open: number; shows: string }[] = [
  { id: "simple", label: "Simple", open: 0, shows: "Triads in one lane" },
  { id: "standard", label: "Standard", open: 0.5, shows: "Sevenths and slash basses" },
  { id: "deep", label: "Deep", open: 1, shows: "Extensions, every instrument" },
];

/** Three stops along a creeping stem; the frond at its base opens as the detail grows. */
export function DepthControl({ level, onChange, compact = false }: { level: DetailLevel; onChange: (level: DetailLevel) => void; /** Leaves the line of explanation to screen readers. */ compact?: boolean }) {
  const index = LEVELS.findIndex((l) => l.id === level);
  const active = LEVELS[index]!;
  return (
    <fieldset className={s.depth}>
      <legend className="vh">Detail level</legend>
      <Fiddlehead open={active.open} className={s.frond} />
      <div className={s.stops} style={{ "--reach": index / 2 } as React.CSSProperties}>
        {LEVELS.map((l) => (
          <label key={l.id} className={s.stop}>
            <input type="radio" name="detail" value={l.id} checked={l.id === level} onChange={() => onChange(l.id)} aria-describedby="detail-shows" />
            <span>{l.label}</span>
          </label>
        ))}
      </div>
      <p id="detail-shows" className={compact ? "vh" : s.shows}>
        {active.shows}
      </p>
    </fieldset>
  );
}
