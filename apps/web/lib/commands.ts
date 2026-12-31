import { useEffect, useRef, useSyncExternalStore } from "react";

/** One line in the command palette. */
export interface Command {
  id: string;
  /** A plain verb first: "Loop the selected bars". */
  label: string;
  group: "Go to" | "Play" | "Chart" | "Edit" | "Song" | "Settings" | "Learn";
  /** Shown beside the label, such as "L" or "Ctrl+Z". The screen itself listens for the key. */
  keys?: string;
  /** More words that find it. */
  search?: string;
  disabled?: boolean;
  run: () => void;
}

const sources = new Map<symbol, readonly Command[]>();
const listeners = new Set<() => void>();
const NONE: readonly Command[] = [];
let all: readonly Command[] = NONE;

function publish() {
  all = [...sources.values()].flat();
  listeners.forEach((l) => l());
}

const same = (a: Command, b: Command) =>
  a.id === b.id && a.label === b.label && a.group === b.group && a.keys === b.keys && a.search === b.search && a.disabled === b.disabled;

/** Puts commands in the palette while the component is mounted. A new array on each render is fine. */
export function useCommands(commands: readonly Command[]): void {
  const latest = useRef(commands);
  const key = useRef<symbol>(undefined);
  useEffect(() => {
    latest.current = commands;
    key.current ??= Symbol("commands");
    const shown = sources.get(key.current);
    if (shown && shown.length === commands.length && shown.every((c, i) => same(c, commands[i]!))) return;
    // `run` always reaches the newest render, so a changed handler needs no update.
    sources.set(key.current, commands.map((c) => ({ ...c, run: () => latest.current.find((l) => l.id === c.id)?.run() })));
    publish();
  });
  useEffect(
    () => () => {
      if (key.current) sources.delete(key.current);
      publish();
    },
    [],
  );
}

export const useAllCommands = (): readonly Command[] =>
  useSyncExternalStore(
    (listener) => {
      listeners.add(listener);
      return () => listeners.delete(listener);
    },
    () => all,
    () => NONE,
  );
