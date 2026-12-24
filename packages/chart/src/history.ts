import type { ChartEdits } from "./contract.ts";

/** Undo and redo. `present` is what the chart is built from and what gets saved. */
export interface History {
  past: readonly ChartEdits[];
  present: ChartEdits;
  future: readonly ChartEdits[];
}

const STEPS = 200;

export function createHistory(edits: ChartEdits): History {
  return { past: [], present: edits, future: [] };
}

/** Adds a step. The same edits again, from an edit that changed nothing, add none. */
export function record(history: History, edits: ChartEdits): History {
  if (edits === history.present) return history;
  return { past: [...history.past, history.present].slice(-STEPS), present: edits, future: [] };
}

export function undo(history: History): History {
  const previous = history.past.at(-1);
  if (!previous) return history;
  return { past: history.past.slice(0, -1), present: atRevision(previous, history), future: [history.present, ...history.future] };
}

export function redo(history: History): History {
  const [next, ...future] = history.future;
  if (!next) return history;
  return { past: [...history.past, history.present], present: atRevision(next, history), future };
}

/** The revision names the last save, not a step, so it stays the same when stepping back. */
function atRevision(edits: ChartEdits, { present }: History): ChartEdits {
  return edits.revision === present.revision ? edits : { ...edits, revision: present.revision };
}

/** Call with the revision the server returned after a save. Undo steps stay as they are. */
export function saved(history: History, revision: number): History {
  return { ...history, present: { ...history.present, revision } };
}
