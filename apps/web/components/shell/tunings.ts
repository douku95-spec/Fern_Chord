import type { Settings } from "../../lib/settings.ts";

export type Strung = "guitar" | "bass";
export interface Tuning {
  name: string;
  /** Low to high, as MIDI numbers. */
  strings: readonly number[];
}

/** The first of each is where an instrument starts. */
export const TUNINGS: Record<Strung, readonly Tuning[]> = {
  guitar: [
    { name: "Standard", strings: [40, 45, 50, 55, 59, 64] },
    { name: "Half a step down", strings: [39, 44, 49, 54, 58, 63] },
    { name: "Drop D", strings: [38, 45, 50, 55, 59, 64] },
    { name: "Drop C", strings: [36, 43, 48, 53, 57, 62] },
    { name: "DADGAD", strings: [38, 45, 50, 55, 57, 62] },
    { name: "Open D", strings: [38, 45, 50, 54, 57, 62] },
    { name: "Open G", strings: [38, 43, 50, 55, 59, 62] },
    { name: "FACGCE", strings: [41, 45, 48, 55, 60, 64] },
    { name: "Seven strings", strings: [35, 40, 45, 50, 55, 59, 64] },
  ],
  bass: [
    { name: "Standard", strings: [28, 33, 38, 43] },
    { name: "Half a step down", strings: [27, 32, 37, 42] },
    { name: "Drop D", strings: [26, 33, 38, 43] },
    { name: "Five strings", strings: [23, 28, 33, 38, 43] },
    { name: "Six strings", strings: [23, 28, 33, 38, 43, 48] },
  ],
};

export const isStrung = (instrument: Settings["instrument"]): instrument is Strung => instrument in TUNINGS;

/** The settings that change with the instrument. Its own last tuning comes back. */
export function withInstrument(now: Settings, instrument: Settings["instrument"]): Partial<Settings> {
  if (instrument === now.instrument) return {};
  const otherTunings = isStrung(now.instrument) ? { ...now.otherTunings, [now.instrument]: now.tuning } : now.otherTunings;
  return { instrument, otherTunings, ...(isStrung(instrument) && { tuning: otherTunings[instrument] ?? TUNINGS[instrument][0]!.strings }) };
}

export function presetOf(instrument: Strung, tuning: readonly number[]): Tuning | null {
  return TUNINGS[instrument].find(({ strings }) => strings.length === tuning.length && strings.every((n, i) => n === tuning[i])) ?? null;
}

const NAMES = ["C", "C♯", "D", "E♭", "E", "F", "F♯", "G", "A♭", "A", "B♭", "B"];
/** "E♭2". Middle C is C4. */
export const pitchName = (midi: number) => `${NAMES[midi % 12]}${Math.floor(midi / 12) - 1}`;
export const pitchSpoken = (midi: number) => pitchName(midi).replace("♭", " flat ").replace("♯", " sharp ");
