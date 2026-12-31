import { useEffect, useLayoutEffect, useRef } from "react";
import { Icon } from "../../icons.tsx";
import c from "../../shell/controls.module.css";
import { giveBack, useReturnFocus } from "../useKeepFocus.ts";
import { useWs } from "../useWorkspace.ts";
import { ChordPanel } from "./ChordPanel.tsx";
import { SongTools } from "./SongTools.tsx";
import s from "./Panel.module.css";

/** Beside the chart on wide screens, and a sheet over it on narrow ones. */
export function SidePanel({ sheet = false }: { sheet?: boolean }) {
  const ws = useWs();
  const song = ws.panel === "song";
  const box = useRef<HTMLElement>(null);

  // The sheet covers the chart, so the focus moves into it and back to where it came from.
  useReturnFocus(box, sheet);
  useEffect(() => {
    if (sheet && !box.current!.contains(document.activeElement)) box.current!.focus();
  }, [sheet]);

  // Beside the chart the panel stays, and only the song tools in it come and go.
  const opener = useRef<Element | null>(null);
  useLayoutEffect(() => {
    if (song) opener.current = document.activeElement;
  }, [song]);

  const close = sheet ? ws.closeSheet : song ? () => (giveBack(opener.current), ws.backToChord()) : null;
  return (
    <aside ref={box} className={sheet ? s.sheet : s.panel} aria-labelledby={song ? "tools-title" : "chord-title"} tabIndex={sheet ? -1 : undefined}>
      {close && (
        <button type="button" className={`${c.icon} ${s.close}`} aria-label={sheet ? "Close" : "Close the song tools"} onClick={close}>
          <Icon name={sheet ? "down" : "close"} />
        </button>
      )}
      {song ? <SongTools /> : <ChordPanel />}
    </aside>
  );
}
