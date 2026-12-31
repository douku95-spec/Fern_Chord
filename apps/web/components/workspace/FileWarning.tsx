import { useState } from "react";
import { Icon } from "../icons.tsx";
import c from "../shell/controls.module.css";
import { useWs } from "./useWorkspace.ts";
import s from "./Workspace.module.css";

const STORED = "fern-warnings-read";

function readBefore(): string[] {
  try {
    const list: unknown = JSON.parse(localStorage.getItem(STORED) ?? "[]");
    return Array.isArray(list) ? list.filter((id) => typeof id === "string") : [];
  } catch {
    return [];
  }
}

/** Something about the file itself, such as a recording that is cut short. Once closed, it does not come back for this song. */
export function FileWarning() {
  const { project } = useWs();
  const [closed, setClosed] = useState(() => readBefore().includes(project.id));
  const { warning } = project;
  if (!warning || closed) return null;
  const close = () => {
    setClosed(true);
    try {
      localStorage.setItem(STORED, JSON.stringify([...readBefore().slice(-99), project.id]));
    } catch {
      // Storage can be blocked. The note then comes back with the next visit.
    }
  };
  return (
    <div className={s.strip} role="note">
      <p>
        <b>{warning.what}</b> {warning.next}
      </p>
      <button type="button" className={c.icon} aria-label="Close this note" onClick={close}>
        <Icon name="close" />
      </button>
    </div>
  );
}
