import { DepthControl } from "../DepthControl.tsx";
import { Icon } from "../icons.tsx";
import c from "../shell/controls.module.css";
import { type Mode, useWide, useWs } from "./useWorkspace.ts";
import s from "./Workspace.module.css";

const MODES: { id: Mode; label: string; icon: "timeline" | "grid" }[] = [
  { id: "timeline", label: "Timeline", icon: "timeline" },
  { id: "chart", label: "Chart", icon: "grid" },
];

/** Below this width the tool bar keeps to the essentials, and the rest is in the song tools. */
export const ROOMY = "(min-width: 720px)";

export function Toolbar() {
  const ws = useWs();
  const roomy = useWide(ROOMY);
  const changed = ws.canUndo || ws.canRedo;
  return (
    <div className={s.tools} role="group" aria-label="Chart tools">
      <div data-coach="depth">
        <DepthControl level={ws.view.detail} onChange={ws.setDetail} compact />
      </div>
      <fieldset className={s.modes}>
        <legend className="vh">View</legend>
        {MODES.map((m) => (
          <label key={m.id} title={m.label}>
            <input type="radio" name="view" value={m.id} checked={ws.mode === m.id} onChange={() => ws.setMode(m.id)} />
            <Icon name={m.icon} size={20} />
            <span className={s.modeWord}>{m.label}</span>
          </label>
        ))}
      </fieldset>
      {!ws.plain && roomy && ws.mode === "timeline" && <Switch on={ws.lanesOpen} label="Instruments" onChange={ws.showLanes} />}
      <div className={s.actions}>
        {changed && (
          <>
            <button type="button" className={c.icon} aria-label="Undo" aria-keyshortcuts="Control+Z" aria-disabled={!ws.canUndo} onClick={ws.undo}>
              <Icon name="undo" />
            </button>
            <button type="button" className={c.icon} aria-label="Redo" aria-keyshortcuts="Control+Shift+Z" aria-disabled={!ws.canRedo} onClick={ws.redo}>
              <Icon name="redo" />
            </button>
          </>
        )}
        <button type="button" className={c.quiet} title="Song tools" aria-expanded={ws.toolsOpen} onClick={() => (ws.toolsOpen ? ws.backToChord() : ws.openPanel("song"))}>
          <Icon name="tools" />
          <span className={s.word}>Song tools</span>
        </button>
        <button type="button" className={c.quiet} title="Export the chart" onClick={() => ws.setExporting(true)}>
          <Icon name="download" />
          <span className={`${s.word} ${s.mainStep}`}>Export</span>
        </button>
      </div>
    </div>
  );
}

export function Switch({ on, label, onChange, describedBy }: { on: boolean; label: string; onChange: (on: boolean) => void; describedBy?: string }) {
  return (
    <button type="button" role="switch" aria-checked={on} aria-describedby={describedBy} className={s.switch} onClick={() => onChange(!on)}>
      <i aria-hidden="true" />
      {label}
    </button>
  );
}

export function ZoomButtons() {
  const { zoomIn, zoomOut, atMinZoom, atMaxZoom } = useWs();
  return (
    <div className={s.zoom} role="group" aria-label="Zoom">
      <button type="button" className={c.icon} aria-label="Zoom out" aria-keyshortcuts="-" aria-disabled={atMinZoom} onClick={zoomOut}>
        <Icon name="minus" />
      </button>
      <button type="button" className={c.icon} aria-label="Zoom in" aria-keyshortcuts="+" aria-disabled={atMaxZoom} onClick={zoomIn}>
        <Icon name="plus" />
      </button>
    </div>
  );
}
