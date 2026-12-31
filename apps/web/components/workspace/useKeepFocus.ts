import { type RefObject, useEffect, useLayoutEffect, useState } from "react";

const FOCUSABLE = "button, a[href], input, select, textarea, summary, [tabindex]";
/** Fields that take letters. */
export const TYPING = "input:not([type=range]):not([type=radio]):not([type=checkbox]), textarea, select, [contenteditable]";
/** Still in the page and able to have the focus. */
export const isUsable = (el: Element | null | undefined): el is HTMLElement =>
  el instanceof HTMLElement && el.isConnected && !el.matches(":disabled") && el.closest("[inert]") === null && el.getClientRects().length > 0;
const within = (box: Element) => [...box.querySelectorAll<HTMLElement>(FOCUSABLE)].filter((el) => el.tabIndex >= 0 && isUsable(el));

/** The chord that is chosen, for when there is nowhere better to go. */
export const chosenChord = () => document.querySelector<HTMLElement>("[data-chord][aria-current=true]");

/** Puts the focus back on something that had it, or on the chosen chord when that has gone. */
export function giveBack(before: Element | null): void {
  (isUsable(before) ? before : chosenChord())?.focus({ preventScroll: true });
}

/** For a part that opens and closes. When it goes away with the focus in it, the focus goes back to where it was before. */
export function useReturnFocus(box: RefObject<HTMLElement | null>, active = true) {
  // Read before the part is in the page, because something in it can take the focus at once.
  const [before] = useState(() => (typeof document === "undefined" ? null : document.activeElement));
  useLayoutEffect(() => {
    if (!active) return;
    const inside = box.current!;
    return () => {
      if (!inside.contains(document.activeElement)) return;
      if (isUsable(before)) before.focus({ preventScroll: true });
      // What is behind a sheet can be used again only once the page has changed.
      else queueMicrotask(() => giveBack(before));
    };
  }, [box, active, before]);
}

/**
 * A control that is pressed can disappear or be switched off by what it does:
 * a row that is removed, "Undo" after the last step. The browser then drops the
 * focus and the next Tab starts at the top of the page. This gives it to the
 * control that has come in its place. It never takes the focus from anything.
 */
export function useKeepFocus(root: RefObject<HTMLElement | null>) {
  useEffect(() => {
    const area = root.current!;
    let last: Element | null = null;
    /** Everything around it, from the inside out, with its place among the controls there. */
    let around: { box: Element; place: number }[] = [];

    const remember = (e: FocusEvent) => {
      last = e.target as Element;
      around = [];
      for (let box = last.parentElement; box && area.contains(box); box = box.parentElement) around.push({ box, place: within(box).indexOf(last as HTMLElement) });
    };
    // A click on empty space gives the focus up on purpose. Then there is nothing to keep.
    // A control that is being taken away loses the focus just before it goes, so look a moment later.
    const forget = () =>
      queueMicrotask(() => {
        if (last && last !== document.activeElement && isUsable(last)) last = null;
      });
    const check = () => {
      if (!last || (last.isConnected && !last.matches(":disabled"))) return;
      const now = document.activeElement;
      if (now && now !== document.body && now !== last) return;
      const chord = last.matches("[data-chord]") ? chosenChord() : null;
      // The person can still be typing, and the rest of the word must not go into another field.
      const wasField = last.matches(TYPING);
      last = null;
      const successor = ({ box, place }: (typeof around)[number]) => {
        const controls = (box.isConnected ? within(box) : []).filter((el) => !wasField || !el.matches(TYPING));
        return controls[Math.min(Math.max(place, 0), controls.length - 1)];
      };
      (chord ?? around.map(successor).find(Boolean) ?? chosenChord())?.focus({ preventScroll: true });
    };

    const watch = new MutationObserver(check);
    watch.observe(area, { childList: true, subtree: true, attributes: true, attributeFilter: ["disabled", "hidden"] });
    area.addEventListener("focusin", remember);
    area.addEventListener("focusout", forget);
    return () => {
      watch.disconnect();
      area.removeEventListener("focusin", remember);
      area.removeEventListener("focusout", forget);
    };
  }, [root]);
}
