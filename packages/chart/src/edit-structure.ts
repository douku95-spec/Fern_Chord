import { hasTwoNames, mod12, type Key } from "@fern/theory";
import type { ChartEdits, KeyRegion, Section } from "./contract.ts";
import { done, nextId, refuse, type EditResult } from "./edit-chords.ts";
import { EPS } from "./rhythm.ts";
import { type Chart } from "./view.ts";

function barLine(chart: Chart, time: number): number {
  const lines = [...chart.bars.map((bar) => bar.start), chart.durationSec];
  return lines.reduce((best, t) => (Math.abs(t - time) < Math.abs(best - time) ? t : best));
}

type Range = { start: number; end: number };

/** What is left of a list of ranges after one stretch is cleared. */
function clear<T extends Range>(items: readonly T[], { start, end }: Range): T[] {
  return items.flatMap((item) =>
    [{ ...item, end: Math.min(item.end, start) }, { ...item, start: Math.max(item.start, end) }].filter((part) => part.end - part.start > EPS),
  );
}

// --- Keys --------------------------------------------------------------------

/**
 * Sets the key of a stretch, from bar line to bar line. The key is given as the
 * chart shows it, so transposed. `spelling` chooses between F♯ and G♭ major, and
 * between D♯ and E♭ minor; without it the name follows the song. The estimated
 * keys stay in force elsewhere. A key from bar 1 on holds for the pickup too.
 */
export function setKey(edits: ChartEdits, chart: Chart, range: Range, key: Pick<Key, "tonic" | "mode" | "spelling">): EditResult {
  const whole = range.start <= (chart.bars.find((bar) => bar.number === 1)?.start ?? 0) + EPS;
  const start = whole ? 0 : barLine(chart, range.start);
  const end = barLine(chart, range.end);
  if (end <= start + EPS) return refuse("Choose at least one bar for this key.");
  // Stored even where the key itself has one name: transposed, it is a key with two that was chosen.
  const spelling = key.spelling && hasTwoNames(key) ? { spelling: key.spelling } : {};
  const region: KeyRegion = { start, end, tonic: mod12(key.tonic - chart.view.transpose), mode: key.mode, ...spelling };
  const keys = [...clear(edits.keys ?? [], region), region].sort((a, b) => a.start - b.start);
  return done({ ...edits, keys });
}

/** Back to the estimated keys. */
export function resetKeys(edits: ChartEdits): EditResult {
  return done(edits.keys ? { ...edits, keys: null } : edits);
}

// --- Sections ----------------------------------------------------------------

const MAX_LABEL = 60;

function cleanLabel(label: string): string {
  return label.replace(/\s+/g, " ").trim().slice(0, MAX_LABEL);
}

const sorted = (sections: Section[]) => sections.sort((a, b) => a.start - b.start);

/** Adds a section from bar line to bar line. A section already there makes room. */
export function addSection(edits: ChartEdits, chart: Chart, range: Range, label: string): EditResult {
  const name = cleanLabel(label);
  if (!name) return refuse("Give the section a name, such as Verse.");
  const start = barLine(chart, range.start);
  const end = barLine(chart, range.end);
  if (end <= start + EPS) return refuse("Choose at least one bar for this section.");
  const section: Section = { id: nextId("s", edits.sections), start, end, label: name };
  return done({ ...edits, sections: makeRoom(edits.sections, section) });
}

/** Clears a stretch for one section. The second half of a section cut in two gets its own id. */
function makeRoom(others: readonly Section[], section: Section): Section[] {
  const kept: Section[] = [];
  for (const part of clear(others, section)) {
    const taken = kept.some((s) => s.id === part.id);
    kept.push(taken ? { ...part, id: nextId("s", [...others, ...kept, section]) } : part);
  }
  return sorted([...kept, section]);
}

export function renameSection(edits: ChartEdits, id: string, label: string): EditResult {
  const name = cleanLabel(label);
  if (!name) return refuse("Give the section a name, such as Verse.");
  if (edits.sections.find((s) => s.id === id)?.label === name) return done(edits);
  return done({ ...edits, sections: edits.sections.map((s) => (s.id === id ? { ...s, label: name } : s)) });
}

/** Moves one or both edges of a section to the closest bar lines. Neighbours give way. */
export function moveSection(edits: ChartEdits, chart: Chart, id: string, to: Partial<Range>): EditResult {
  const section = edits.sections.find((s) => s.id === id);
  if (!section) return refuse("This section is no longer there.");
  const start = barLine(chart, to.start ?? section.start);
  const end = barLine(chart, to.end ?? section.end);
  if (end <= start + EPS) return refuse("A section needs at least one bar.");
  if (start === section.start && end === section.end) return done(edits);
  const others = edits.sections.filter((s) => s.id !== id);
  return done({ ...edits, sections: makeRoom(others, { ...section, start, end }) });
}

export function removeSection(edits: ChartEdits, id: string): EditResult {
  const sections = edits.sections.filter((s) => s.id !== id);
  return done(sections.length === edits.sections.length ? edits : { ...edits, sections });
}
