"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";
import { setTheme, useTheme } from "../lib/theme.ts";
import { Fiddlehead } from "./Fiddlehead.tsx";
import { Icon } from "./icons.tsx";
import s from "./Rail.module.css";
import { showPalette, usePaletteKeys } from "./shell/Palette.tsx";
import { isActive } from "./shell/progress.ts";
import { useSongs } from "./shell/songs.ts";

const PLACES = [
  { id: "home", label: "Home", href: "/" },
  { id: "library", label: "Library", href: "/library" },
  { id: "settings", label: "Settings", href: "/settings" },
] as const;

export function Rail() {
  const here = usePathname();
  const next = useTheme() === "dark" ? "light" : "dark";
  const keys = usePaletteKeys();
  const working = useSongs().songs?.filter((song) => isActive(song.job)).length ?? 0;
  return (
    <header className={s.rail}>
      <span className={s.mark} role="img" aria-label="Fern Chord">
        <Fiddlehead open={0.3} />
      </span>
      <nav aria-label="Main">
        <ul className={s.places}>
          {PLACES.map((p) => (
            <li key={p.id}>
              <Link href={p.href} className={s.item} aria-current={here === p.href ? "page" : undefined}>
                <Icon name={p.id} />
                {p.label}
                {p.id === "home" && working > 0 && here !== "/" && (
                  <span className={s.working}>
                    <span className="vh">
                      , {working} song{working === 1 ? "" : "s"} in progress
                    </span>
                  </span>
                )}
              </Link>
            </li>
          ))}
        </ul>
      </nav>
      <button type="button" className={`${s.item} ${s.find}`} aria-haspopup="dialog" onClick={() => showPalette()}>
        <Icon name="search" />
        <span className={s.word}>Find</span>
        <kbd className={s.keys} aria-hidden="true">
          {keys}
        </kbd>
      </button>
      <button type="button" className={`${s.item} ${s.theme}`} onClick={() => setTheme(next)}>
        <Icon name={next === "light" ? "sun" : "moon"} />
        <span className={s.word}>
          {next === "light" ? "Light" : "Dark"}
          <span className="vh"> theme</span>
        </span>
      </button>
    </header>
  );
}
