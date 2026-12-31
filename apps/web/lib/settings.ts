import { useSyncExternalStore } from "react";
import type { NotationStyle } from "@fern/theory";
import type { DetailLevel } from "../../../contracts/evidence.ts";

/** Kept in this browser. Settings change how charts look, never what is stored about a song. */
export interface Settings {
  instrument: "guitar" | "bass" | "piano" | "other";
  /** Open strings from low to high, as MIDI numbers. */
  tuning: readonly number[];
  /** The last tuning of each other instrument, so that switching back and forth loses nothing. */
  otherTunings: Partial<Record<"guitar" | "bass", readonly number[]>>;
  notation: Required<Pick<NotationStyle, "major7" | "minor" | "halfDiminished">>;
  /** The detail level a new song opens at. */
  detail: DetailLevel;
  /** True after the first-visit hints were seen or closed. */
  hintsSeen: boolean;
}

export const DEFAULTS: Settings = {
  instrument: "guitar",
  tuning: [40, 45, 50, 55, 59, 64],
  otherTunings: {},
  notation: { major7: "maj7", minor: "m", halfDiminished: "m7b5" },
  detail: "simple",
  hintsSeen: false,
};

const KEY = "fern-settings";
const CHOICES = {
  instrument: ["guitar", "bass", "piano", "other"],
  detail: ["simple", "standard", "deep"],
  major7: ["maj7", "M7", "Δ7"],
  minor: ["m", "-"],
  halfDiminished: ["m7b5", "ø"],
} as const;

const pick = <T extends string>(allowed: readonly T[], value: unknown, otherwise: T): T => (allowed.includes(value as T) ? (value as T) : otherwise);

export const FEWEST_STRINGS = 4;
export const MOST_STRINGS = 8;
const isTuning = (v: unknown): v is number[] =>
  Array.isArray(v) && v.length >= FEWEST_STRINGS && v.length <= MOST_STRINGS && v.every((n) => Number.isInteger(n) && n >= 12 && n <= 96);

/** Stored text can be old or damaged, so each part is checked and falls back by itself. */
export function readSettings(text: string | null): Settings {
  let raw: Partial<Settings> = {};
  try {
    const parsed: unknown = JSON.parse(text ?? "{}");
    if (parsed && typeof parsed === "object") raw = parsed;
  } catch {
    // Damaged: start from the defaults.
  }
  const notation: Partial<Settings["notation"]> = raw.notation && typeof raw.notation === "object" ? raw.notation : {};
  const others: Record<string, unknown> = raw.otherTunings && typeof raw.otherTunings === "object" ? raw.otherTunings : {};
  return {
    instrument: pick(CHOICES.instrument, raw.instrument, DEFAULTS.instrument),
    tuning: isTuning(raw.tuning) ? raw.tuning : DEFAULTS.tuning,
    otherTunings: {
      ...(isTuning(others.guitar) && { guitar: others.guitar }),
      ...(isTuning(others.bass) && { bass: others.bass }),
    },
    notation: {
      major7: pick(CHOICES.major7, notation.major7, DEFAULTS.notation.major7),
      minor: pick(CHOICES.minor, notation.minor, DEFAULTS.notation.minor),
      halfDiminished: pick(CHOICES.halfDiminished, notation.halfDiminished, DEFAULTS.notation.halfDiminished),
    },
    detail: pick(CHOICES.detail, raw.detail, DEFAULTS.detail),
    hintsSeen: raw.hintsSeen === true,
  };
}

let current: Settings | null = null;
const listeners = new Set<() => void>();
const notify = () => listeners.forEach((l) => l());

export function getSettings(): Settings {
  if (current) return current;
  let text: string | null = null;
  try {
    text = localStorage.getItem(KEY);
  } catch {
    // Storage can be blocked; settings then last for this visit.
  }
  return (current = readSettings(text));
}

export function changeSettings(change: Partial<Settings>): void {
  current = { ...getSettings(), ...change };
  try {
    localStorage.setItem(KEY, JSON.stringify(current));
  } catch {
    // As above.
  }
  notify();
}

function subscribe(listener: () => void): () => void {
  const fromOtherTab = (e: StorageEvent) => {
    if (e.key !== KEY) return;
    current = null;
    notify();
  };
  listeners.add(listener);
  addEventListener("storage", fromOtherTab);
  return () => {
    listeners.delete(listener);
    removeEventListener("storage", fromOtherTab);
  };
}

export const useSettings = (): Settings => useSyncExternalStore(subscribe, getSettings, () => DEFAULTS);
