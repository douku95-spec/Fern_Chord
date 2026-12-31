import { useSyncExternalStore } from "react";

let text = "";
const listeners = new Set<() => void>();

/** Says something to a screen reader, wherever the person is in the app. The shell renders the one live region. */
export function announce(message: string): void {
  // A repeated message has to differ, or it is not read again.
  text = message === text ? `${message}\u00a0` : message;
  listeners.forEach((l) => l());
}

export const useAnnouncement = (): string =>
  useSyncExternalStore(
    (listener) => {
      listeners.add(listener);
      return () => listeners.delete(listener);
    },
    () => text,
    () => "",
  );
