import type { ChartEvent, ChordLabel } from "@fern/chart";
import type { LaneName } from "../../../contracts/evidence.ts";
import type { ChartIndex } from "./chart-index.ts";

/** A sentence in pieces, so that a screen can draw the chord names in it. */
export type Phrase = (string | ChordLabel)[];

/** One thing an instrument plays while the chord sounds. */
interface Piece {
  label: ChordLabel;
  /** 0 to 11, as shown. More than one for a chord. */
  pcs: readonly number[];
  /** Root and quality, to tell a chord from its inversions. */
  chord: string | null;
  /** Share of the chord it lasts. */
  share: number;
}

interface Part {
  name: string;
  isBass: boolean;
  plural: boolean;
  pieces: Piece[];
  /** Each of the pieces once, with its whole share, in the order in which they are first heard. */
  all: Piece[];
}

const capital = ([first, ...rest]: Phrase): Phrase => [`${(first as string)[0]!.toUpperCase()}${(first as string).slice(1)}`, ...rest];
const list = (items: readonly Phrase[]): Phrase => items.flatMap((item, i) => (i === 0 ? item : [i === items.length - 1 ? " and " : ", ", ...item]));
const chordId = (event: ChartEvent) => event.chord && `${event.chord.root},${event.chord.quality}`;
const same = (a: Piece, b: Piece) => a.label.text === b.label.text && a.pcs.length === b.pcs.length;

const spoken = (note: string) => note.replace("♭♭", " double flat").replace("♯♯", " double sharp").replace("♭", " flat").replace("♯", " sharp");

/** A note inside a chord takes the spelling it has there: the G♯ of G♯dim7 is not called A♭. */
function noteLabel(pc: number, event: ChartEvent, label: ChordLabel): ChordLabel {
  const heard = Object.values(event.notesHeard).flat().find((n) => n.midi % 12 === pc);
  const text = event.tones.find((t) => t.pc === pc)?.name ?? heard?.name.replace(/-?\d+$/, "") ?? label.text;
  return { ...label, text, root: text, spoken: spoken(text) };
}

/** What each instrument plays during a chord, bass first. A tail of the chord before or a pick-up to the next is left out. */
function partsDuring(event: ChartEvent, index: ChartIndex): Part[] {
  const { lanes, view } = index.chart;
  const parts = lanes.flatMap(({ name: lane }): Part[] => {
    if (lane === "combined") return [];
    const pieces: Piece[] = [];
    for (const e of index.events(lane).slice(...index.slice(lane, event.start, event.end))) {
      const share = (Math.min(e.end, event.end) - Math.max(e.start, event.start)) / (event.end - event.start);
      if (e.kind === "none" || (share < 0.12 && share * event.beats < 0.75)) continue;
      const pc = e.kind === "note" ? (e.note! + view.transpose + 12) % 12 : null;
      const piece: Piece = pc === null ? { label: e.label, pcs: e.tones.map((t) => t.pc), chord: chordId(e), share } : { label: noteLabel(pc, event, e.label), pcs: [pc], chord: null, share };
      const last = pieces.at(-1);
      if (last && same(last, piece)) last.share += share;
      else pieces.push(piece);
    }
    if (pieces.length === 0) return [];
    const all = pieces.filter((p, i) => pieces.findIndex((q) => same(q, p)) === i).map((p) => ({ ...p, share: pieces.reduce((sum, q) => sum + (same(q, p) ? q.share : 0), 0) }));
    return [{ name: lane === "other" ? "the other lane" : `the ${lane}`, isBass: lane === "bass", plural: lane === "vocals", pieces, all }];
  });
  return parts.sort((a, b) => Number(b.isBass) - Number(a.isBass));
}

/** The note in the bass that the chord is named from: the first one, or the one that lasts longest. */
function leadOf({ all }: Part, bassPc: number): Piece | null {
  const lead = all.find((p) => p.pcs[0] === bassPc);
  return lead && (lead === all[0] || all.every((p) => p === lead || p.share < lead.share - 0.05)) ? lead : null;
}

/** "holds C", "moves from B♭ to A♭", "starts on F and moves through E and E♭" */
function doing({ pieces, all }: Part, plural: boolean, lead: Piece | null): Phrase {
  const verb = (word: string) => (plural ? word : `${word}s`);
  const mixed = all.some((p) => p.pcs.length === 1) && all.some((p) => p.pcs.length > 1);
  const name = (p: Piece): Phrase => (mixed && p.pcs.length === 1 ? ["the note ", p.label] : [p.label]);
  const [first, second] = [name(all[0]!), all[1] && name(all[1])];
  if (!second) return [`${verb(all[0]!.pcs.length === 1 ? "hold" : "play")} `, ...first];
  if (lead && lead !== all[0]) return [`${verb("stay")} longest on `, lead.label, ` and also ${verb("play")} `, ...list(all.filter((p) => p !== lead).map(name))];
  if (all.length > 2) return [`${verb("start")} on `, ...first, ` and ${verb("move")} through `, ...list(all.slice(1).map(name))];
  if (pieces.length > 3) return [`${verb("move")} between `, ...first, " and ", ...second];
  return [`${verb("move")} from `, ...first, " to ", ...second, pieces.length === 3 ? " and back" : ""];
}

/** "The bass holds C and the guitar plays Em7." Instruments that do the same share a sentence. */
function whoPlaysWhat(parts: readonly Part[], lead: Piece | null): Phrase {
  const groups = new Map<string, Part[]>();
  for (const part of parts) {
    const key = part.isBass ? "bass" : phraseText(doing(part, true, null));
    groups.set(key, [...(groups.get(key) ?? []), part]);
  }
  const clauses = [...groups.values()].map((group): Phrase => {
    const [part] = group as [Part];
    return [...list(group.map((p) => [p.name])), group.length > 1 ? " both " : " ", ...doing(part, group.length > 1 || part.plural, part.isBass ? lead : null)];
  });
  // Short clauses go together. One that lists several names gets its own sentence.
  const sentences = parts.length === 2 && parts.every((p) => p.all.length === 1) ? [list(clauses)] : parts.some((p) => !p.isBass && p.all.length > 2) ? clauses : parts[0]!.isBass ? [clauses[0]!, list(clauses.slice(1))] : [list(clauses)];
  return sentences.flatMap((sentence, i) => [i > 0 ? " " : "", ...capital(sentence), "."]);
}

/** What the parts add up to, or null where they do not hold the notes of the chord. */
function sumOf(event: ChartEvent, parts: readonly Part[], lead: Piece | null): Phrase | null {
  const tones = new Set(event.tones.map((t) => t.pc));
  // A chord keeps its name without its fifth.
  const needed = event.tones.filter((t) => t.degree !== "5").map((t) => t.pc);
  const missing = (from: readonly Piece[]) => needed.filter((pc) => !from.some((p) => p.pcs.includes(pc)));
  const fits = (p: Piece) => p.pcs.every((pc) => tones.has(pc));

  const all = parts.flatMap((p) => p.all);
  const bass = parts[0]!.isBass ? parts[0]! : null;
  if (all.every(fits) && missing(all).length === 0 && (lead || !bass)) return ["Together that is ", event.label];

  const owned = parts.flatMap((part) => (part.isBass ? [] : part.all.filter(fits).map((piece) => ({ part, piece }))));
  const under: Phrase = lead ? ["with ", lead.label, " in the bass"] : [];
  const whole = owned.find(({ piece }) => piece.chord === chordId(event));
  if (whole && (lead || event.chord!.bass === event.chord!.root)) return [`That is ${whole.part.name}’s `, whole.piece.label, ...(lead ? [", ", ...under] : [])];

  if (!lead) return null;

  // The fewest parts that hold all of its notes.
  const chosen: typeof owned = [];
  for (;;) {
    const gaps = missing([lead, ...chosen.map((o) => o.piece)]);
    if (gaps.length === 0) break;
    const adds = (p: Piece) => gaps.filter((pc) => p.pcs.includes(pc)).length;
    const best = owned.reduce<(typeof owned)[number] | null>((a, b) => (a && adds(a.piece) >= adds(b.piece) ? a : b), null);
    if (!best || adds(best.piece) === 0) return null;
    chosen.push(best);
  }
  if (chosen.length === 0) return null;
  const owners = [...new Set(chosen.map((o) => o.part))];
  const holders = owners.map((part): Phrase => [`${part.name}’s `, ...list(chosen.filter((o) => o.part === part).map((o) => [o.piece.label]))]);
  return [...capital(under), ", ", ...list(holders), chosen.length > 1 ? " make " : " makes ", event.label];
}

/**
 * Why the whole band sounds like this chord: what each instrument plays, bass
 * first, and what that adds up to. Expects a chart at Deep, since the lower
 * levels leave out notes that are there. Null with fewer than two instruments.
 */
export function explain(event: ChartEvent, index: ChartIndex): Phrase | null {
  const parts = partsDuring(event, index);
  if (!event.chord || parts.length < 2) return null;
  const { transpose, capo } = index.chart.view;
  const lead = parts[0]!.isBass ? leadOf(parts[0]!, (event.chord.bass + transpose + 12) % 12) : null;
  const sum = sumOf(event, parts, lead) ?? ["Of all the names, ", event.label, " fits these notes best"];
  return [...whoPlaysWhat(parts, lead), " ", ...sum, capo > 0 ? ", as it sounds." : "."];
}

export const phraseText = (phrase: Phrase): string => phrase.map((p) => (typeof p === "string" ? p : p.text)).join("");
