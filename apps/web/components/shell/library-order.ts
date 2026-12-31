import type { ProjectMeta } from "../../../../contracts/project.ts";
import { plain } from "./palette-search.ts";

export const ORDERS = { newest: "Newest first", changed: "Last changed first", title: "Title, A to Z" } as const;
export type Order = keyof typeof ORDERS;

const names = new Intl.Collator("en", { numeric: true, sensitivity: "base" });

/** The songs whose title has every typed word, in the chosen order. */
export function arrange(songs: readonly ProjectMeta[], query: string, order: Order): ProjectMeta[] {
  const words = plain(query).split(/\s+/).filter(Boolean);
  const found = songs.filter((song) => words.every((word) => plain(song.title).includes(word)));
  if (order === "title") return found.sort((a, b) => names.compare(a.title, b.title) || b.createdAt.localeCompare(a.createdAt));
  const field = order === "newest" ? "createdAt" : "updatedAt";
  return found.sort((a, b) => b[field].localeCompare(a[field]));
}
