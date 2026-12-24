"use client";

import { setTheme, useTheme } from "../lib/theme.ts";
import { Fiddlehead } from "./Fiddlehead.tsx";
import { Icon } from "./icons.tsx";
import s from "./Rail.module.css";

const PLACES = [
  { id: "home", label: "Home" },
  { id: "library", label: "Library" },
  { id: "settings", label: "Settings" },
] as const;

export function Rail({ onUnbuilt }: { onUnbuilt: (place: string) => void }) {
  const theme = useTheme();
  const next = theme === "dark" ? "light" : "dark";
  return (
    <header className={s.rail}>
      <span className={s.mark} role="img" aria-label="Fern Chord">
        <Fiddlehead open={0.3} />
      </span>
      <nav aria-label="Main">
        <ul className={s.places}>
          {PLACES.map((p) => (
            <li key={p.id}>
              <button type="button" className={s.item} aria-disabled="true" onClick={() => onUnbuilt(p.label)}>
                <Icon name={p.id} />
                {p.label}
                <span className="vh"> (not built yet)</span>
              </button>
            </li>
          ))}
        </ul>
      </nav>
      <button type="button" className={`${s.item} ${s.theme}`} onClick={() => setTheme(next)}>
        <Icon name={next === "light" ? "sun" : "moon"} />
        <span>
          {next === "light" ? "Light" : "Dark"}
          <span className="vh"> theme</span>
        </span>
      </button>
    </header>
  );
}
