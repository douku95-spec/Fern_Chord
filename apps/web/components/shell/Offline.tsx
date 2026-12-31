import type { UserError } from "../../../../contracts/project.ts";
import c from "./controls.module.css";
import s from "./Offline.module.css";
import { refreshSongs } from "./songs.ts";

/** The list could not be read. The app keeps trying, and what was known before stays on the screen. */
export function Offline({ error }: { error: UserError }) {
  return (
    <div className={s.offline} role="alert">
      <p>
        <strong>{error.what}</strong> {error.next}
      </p>
      <button type="button" className={c.secondary} onClick={() => void refreshSongs()}>
        Try again
      </button>
    </div>
  );
}
