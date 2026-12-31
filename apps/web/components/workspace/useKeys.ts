import { useEffect, useEffectEvent, useSyncExternalStore } from "react";
import { TypingGuard } from "../../lib/typing-guard.ts";
import { isUsable, TYPING } from "./useKeepFocus.ts";
import type { Ws } from "./useWorkspace.ts";

const STORED = "fern-letter-keys";
const listeners = new Set<() => void>();

/** Single letters can get in the way of speech input, so they can be switched off (WCAG 2.1.4). */
export function letterKeys(): boolean {
  try {
    return localStorage.getItem(STORED) !== "off";
  } catch {
    return true;
  }
}

export function setLetterKeys(on: boolean): void {
  try {
    localStorage.setItem(STORED, on ? "on" : "off");
  } catch {
    // Storage can be blocked; the keys then stay on.
  }
  listeners.forEach((l) => l());
}

export const useLetterKeys = (): boolean =>
  useSyncExternalStore(
    (listener) => {
      listeners.add(listener);
      return () => listeners.delete(listener);
    },
    letterKeys,
    () => true,
  );

export const SPEEDS = [0.5, 0.55, 0.6, 0.65, 0.7, 0.75, 0.8, 0.85, 0.9, 0.95, 1, 1.05, 1.1, 1.15, 1.2, 1.25, 1.3, 1.35, 1.4, 1.45, 1.5];

export function changeSpeed({ deck, say }: Ws, by: number): void {
  const next = Math.min(1.5, Math.max(0.5, Math.round((deck.state().speed + by) * 20) / 20));
  deck.setSpeed(next);
  say(`Speed ${Math.round(next * 100)} percent`);
}

/** The keys of the workspace. They stay out of the way of anything that uses the same key itself. */
export function useKeys(ws: Ws, barsPerLine: () => number) {
  const onKeyDown = useEffectEvent((e: KeyboardEvent) => {
    if (e.defaultPrevented || e.altKey || e.isComposing) return;
    const target = e.target as HTMLElement;
    if (target.closest("dialog, [role=menu]")) return;
    const typing = target.closest(TYPING) !== null;
    const key = e.key.length === 1 ? e.key.toLowerCase() : e.key;

    if (e.ctrlKey || e.metaKey) {
      // In a text field these keys undo the typing.
      if (typing) return;
      if (key === "z") (e.shiftKey ? ws.redo : ws.undo)();
      else if (key === "y" && !e.shiftKey) ws.redo();
      else return;
      return e.preventDefault();
    }
    if (key === "Escape") {
      if (ws.sheet) ws.closeSheet();
      else if (ws.mixer) ws.setMixer(false);
      else if (ws.selection.range && ws.event) ws.select(ws.event, { seek: false });
      else return;
      return e.preventDefault();
    }
    if (typing) return;

    const onChord = target.closest("[data-chord]") !== null;
    const control = onChord ? null : target.closest<HTMLElement>("button, a, input, summary, [role=slider]");
    if (key === " ") {
      // Space does nothing by itself on a slider or a chosen radio, so there it can play too.
      const free = !control || (control instanceof HTMLInputElement && (control.type === "range" || (control.type === "radio" && control.checked))) || control.role === "slider";
      if (!free) return;
      e.preventDefault();
      if (!e.repeat) ws.deck.toggle();
      return;
    }

    const inChart = !control;
    if (inChart && key.startsWith("Arrow")) {
      const line = ws.mode === "chart" ? barsPerLine() : 0;
      if (key === "ArrowRight") ws.step(1, { extend: e.shiftKey });
      else if (key === "ArrowLeft") ws.step(-1, { extend: e.shiftKey });
      else if (!onChord) return;
      else if (line) moveLine(ws, key === "ArrowDown" ? line : -line);
      else if (!ws.changeLane(key === "ArrowDown" ? 1 : -1)) return;
      return e.preventDefault();
    }
    if (onChord && (key === "Home" || key === "End")) {
      ws.step(key === "Home" ? -Infinity : Infinity, { extend: e.shiftKey });
      return e.preventDefault();
    }
    if (onChord && (key === "Enter" || key === "F2")) {
      // The first Enter chooses a chord, the second one types over it.
      if (key === "Enter" && target.getAttribute("aria-current") !== "true") return;
      if (!e.repeat) ws.typeChord();
      return e.preventDefault();
    }

    if (e.repeat && !["+", "=", "-", "[", "]", "{", "}"].includes(key)) return;
    if (!letterKeys()) return;
    const actions: Record<string, () => void> = {
      l: ws.loopKey,
      "+": ws.zoomIn,
      "=": ws.zoomIn,
      "-": ws.zoomOut,
      "<": () => changeSpeed(ws, -0.05),
      ">": () => changeSpeed(ws, 0.05),
      "[": () => ws.report(ws.nudgeEdge(e.shiftKey ? "start" : "end", -1)),
      "]": () => ws.report(ws.nudgeEdge(e.shiftKey ? "start" : "end", 1)),
      "{": () => ws.report(ws.nudgeEdge("start", -1)),
      "}": () => ws.report(ws.nudgeEdge("start", 1)),
      s: () => ws.report(ws.splitChord()),
      m: () => ws.report(ws.mergeChord(1)),
      "?": () => ws.setHelping(true),
    };
    const action = actions[key];
    if (!action) return;
    e.preventDefault();
    action();
  });

  // Firefox clicks a button when Space is released, even if the press was handled.
  const onKeyUp = useEffectEvent((e: KeyboardEvent) => {
    if (e.key === " " && (e.target as HTMLElement).closest?.("[data-chord]")) e.preventDefault();
  });

  const onStray = useEffectEvent(() => ws.notify("The field you were typing in has closed, so the rest was left out."));

  useEffect(() => {
    const guard = new TypingGuard<Element>(isUsable);
    let held = "";
    // Before anything else sees the key, a button that has the focus included.
    const first = (e: KeyboardEvent) => {
      held = "";
      if ((e.ctrlKey || e.metaKey) && !/^[zy]$/i.test(e.key)) return;
      if (!guard.isStray(e.key, (e.target as Element).closest?.(TYPING) ?? null)) return;
      e.preventDefault();
      e.stopImmediatePropagation();
      held = e.key;
      if (!e.repeat) onStray();
    };
    const down = (e: KeyboardEvent) => onKeyDown(e);
    const up = (e: KeyboardEvent) => (held === e.key ? e.preventDefault() : onKeyUp(e));
    const press = () => guard.leave();
    const focus = (e: FocusEvent) => {
      if ((e.target as Element).matches?.(TYPING)) guard.enter(e.target as Element);
    };
    addEventListener("keydown", first, true);
    addEventListener("keydown", down);
    addEventListener("keyup", up);
    addEventListener("pointerdown", press, true);
    addEventListener("focusin", focus);
    return () => {
      removeEventListener("keydown", first, true);
      removeEventListener("keydown", down);
      removeEventListener("keyup", up);
      removeEventListener("pointerdown", press, true);
      removeEventListener("focusin", focus);
    };
  }, []);
}

/** Up and down in the chart view: the same place in the line above or below. */
function moveLine(ws: Ws, bars: number) {
  const { index, event } = ws;
  if (!event) return;
  const from = index.barIndex(Math.max(event.start, ws.selection.time));
  const bar = index.chart.bars[Math.min(index.chart.bars.length - 1, Math.max(0, from + bars))];
  const to = bar && index.event("combined", bar.start);
  if (to) ws.select(to, { focus: true });
}
