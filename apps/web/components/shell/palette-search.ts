import type { Command } from "../../lib/commands.ts";

export type Entry = Pick<Command, "id" | "label" | "keys" | "search" | "disabled" | "run"> & { group: string };

export const plain = (text: string) => text.normalize("NFD").replace(/\p{M}/gu, "").toLowerCase();

/** How well a line fits what was typed: 0 is not at all. Every typed word has to be found. */
export function score(entry: Pick<Entry, "label" | "search" | "group">, query: string): number {
  const words = plain(query).split(/\s+/).filter(Boolean);
  const label = plain(entry.label);
  const more = plain(`${entry.search ?? ""} ${entry.group}`);
  let total = 1;
  for (const word of words) {
    const at = label.indexOf(word);
    if (at === 0) total += 4;
    else if (at > 0) total += /[\p{L}\p{N}]/u.test(label[at - 1]!) ? 1 : 3;
    else if (more.split(/\s+/).some((w) => w.startsWith(word))) total += 1;
    else return 0;
  }
  return total;
}

export type SongJob = "delete" | "rename" | "save" | "analyse" | "stop";
const JOB_WORDS: Record<SongJob, string[]> = {
  delete: ["delete", "remove", "erase"],
  rename: ["rename", "title"],
  save: ["save", "keep", "unsave"],
  analyse: ["analyse", "analyze", "analysis", "again", "redo", "reanalyse", "reanalyze", "retry"],
  stop: ["stop", "cancel", "abort"],
};

/** What someone wants to do with a song. Listed only when asked for, because every song has these lines. */
export function jobsIn(query: string): SongJob[] {
  const words = plain(query).split(/\s+/).filter((w) => w.length > 2);
  return (Object.keys(JOB_WORDS) as SongJob[]).filter((job) => JOB_WORDS[job].some((name) => words.some((w) => name.startsWith(w))));
}

/** The words of the glossary, by their names and by what else people call them. */
export const termLines = (glossary: Record<string, { name: string; also: string }>, onTerm: (id: string) => void): Entry[] =>
  Object.entries(glossary).map(([id, { name, also }]) => ({ id: `term-${id}`, label: `${name}: what it means`, group: "Learn", search: also, run: () => onTerm(id) }));

export interface Group {
  name: string;
  entries: Entry[];
}

/** Groups keep their given order while nothing is typed; after that the group with the best line comes first. */
export function find(entries: readonly Entry[], query: string): Group[] {
  const typed = query.trim() !== "";
  const groups = new Map<string, { entry: Entry; score: number }[]>();
  for (const entry of entries) {
    // Someone who types "capo" more likely wants to set it than to read about it.
    const fit = score(entry, query) * (typed && entry.group === "Learn" ? 0.5 : 1);
    if (fit === 0 || (entry.disabled && !typed)) continue;
    groups.set(entry.group, [...(groups.get(entry.group) ?? []), { entry, score: entry.disabled ? fit / 100 : fit }]);
  }
  const found = [...groups].map(([name, lines]) => ({
    name,
    best: Math.max(...lines.map((l) => l.score)),
    entries: (typed ? lines.sort((a, b) => b.score - a.score) : lines).map((l) => l.entry),
  }));
  if (typed) found.sort((a, b) => b.best - a.best);
  return found;
}
