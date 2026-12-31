import type { ProjectMeta } from "../../../../contracts/project.ts";

const DAY = 24 * 60 * 60 * 1000;
/** From here on the screens point out that audio is about to go. */
export const SOON_DAYS = 7;

export function lengthText(seconds: number | null): string {
  if (seconds === null) return "";
  const all = Math.round(seconds);
  return `${Math.floor(all / 60)}:${String(all % 60).padStart(2, "0")}`;
}

/** The same for a screen reader, which reads "1:23" as a time of day. */
export function lengthSpoken(seconds: number | null): string {
  if (seconds === null) return "length not known";
  const all = Math.round(seconds);
  const [m, s] = [Math.floor(all / 60), all % 60];
  const some = (n: number, unit: string) => `${n} ${unit}${n === 1 ? "" : "s"}`;
  return [m ? some(m, "minute") : "", s || !m ? some(s, "second") : ""].filter(Boolean).join(" ");
}

const midnight = (date: Date) => new Date(date.getFullYear(), date.getMonth(), date.getDate()).getTime();
/** Calendar days between two moments, which is what people mean by "tomorrow". Rounded, because some days have 23 hours. */
const daysBetween = (from: Date, to: Date) => Math.round((midnight(to) - midnight(from)) / DAY);

export function dateText(date: Date, now: Date): string {
  const year = date.getFullYear() === now.getFullYear() ? undefined : "numeric";
  return new Intl.DateTimeFormat("en-GB", { day: "numeric", month: "short", year }).format(date);
}

export function dayText(iso: string, now: Date): string {
  const date = new Date(iso);
  const days = daysBetween(date, now);
  if (days === 0) return "Today";
  if (days === 1) return "Yesterday";
  return dateText(date, now);
}

/** Days until the audio may go: 0 is today or overdue, because the server clears up now and then. Null when it stays or is gone. */
export function audioDays(song: Pick<ProjectMeta, "audioUntil">, now: Date): number | null {
  return song.audioUntil === null ? null : Math.max(0, daysBetween(now, new Date(song.audioUntil)));
}

export function endsSoon(song: Pick<ProjectMeta, "audioUntil">, now: Date): boolean {
  const days = audioDays(song, now);
  return days !== null && days <= SOON_DAYS;
}

/** "Kept until" is exact in one direction: the audio can stay a little longer, never shorter. */
export function audioText(song: Pick<ProjectMeta, "audioUntil">, now: Date): string | null {
  const days = audioDays(song, now);
  if (days === null) return null;
  if (days === 0) return "Audio kept until today";
  if (days === 1) return "Audio kept until tomorrow";
  return days <= SOON_DAYS ? `Audio kept for ${days} more days` : `Audio kept until ${dateText(new Date(song.audioUntil!), now)}`;
}

/** For a title inside a sentence; the whole one is somewhere near. */
export function shorten(title: string, most = 40): string {
  const letters = [...title];
  return letters.length > most ? `${letters.slice(0, most - 1).join("").trimEnd()}…` : title;
}
