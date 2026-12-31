"use client";

import { useRouter } from "next/navigation";
import { useEffect, useMemo, useRef } from "react";
import type { Deck } from "../../lib/deck.ts";
import type { SongSession } from "../../lib/session.ts";
import { FunctionLegend } from "../FunctionMark.tsx";
import { ChartView } from "./chart/ChartView.tsx";
import { ExportDialog } from "./ExportDialog.tsx";
import { FileWarning } from "./FileWarning.tsx";
import { Header } from "./Header.tsx";
import { KeysDialog } from "./KeysDialog.tsx";
import { ChordStrip } from "./panel/ChordStrip.tsx";
import { SidePanel } from "./panel/SidePanel.tsx";
import { PlayerBar } from "./player/PlayerBar.tsx";
import { StatusStrip } from "./StatusStrip.tsx";
import { Timeline } from "./timeline/Timeline.tsx";
import { Toolbar, ZoomButtons } from "./Toolbar.tsx";
import { useKeepFocus } from "./useKeepFocus.ts";
import { useKeys } from "./useKeys.ts";
import { type LeafActions, LeafContext } from "./useLeafActions.ts";
import { useSongCommands } from "./useSongCommands.ts";
import { type Opened, WorkspaceContext, useWorkspace } from "./useWorkspace.ts";
import s from "./Workspace.module.css";

export function Workspace({ session, state, deck }: { session: SongSession; state: Opened; deck: Deck }) {
  const ws = useWorkspace(session, state, deck);
  const router = useRouter();
  const barsPerLine = useRef(4);

  /** Explore reads the saved chart, so the last change has to be saved first. */
  const openExplore = async () => {
    if (!(await session.settle())) return ws.notify("Explore starts from the saved chart, and your last change is not saved yet.");
    router.push(`/song/${encodeURIComponent(session.id)}/explore`);
  };

  useKeys(ws, () => barsPerLine.current);
  useSongCommands(ws, () => void openExplore());

  const latest = useRef(ws);
  useEffect(() => {
    latest.current = ws;
  });
  const leaves = useMemo<LeafActions>(
    () => ({
      onChoose: (event, extend) => latest.current.select(event, { extend, seek: latest.current.mode === "chart" || undefined }),
      onEdit: (event) => {
        latest.current.select(event);
        latest.current.typeChord();
      },
      onHideLane: (name) => latest.current.showLane(name, false),
    }),
    [],
  );

  const page = useRef<HTMLDivElement>(null);
  useKeepFocus(page);

  const covered = !ws.wide && ws.sheet;
  return (
    <WorkspaceContext value={ws}>
      <LeafContext value={leaves}>
        <div ref={page} className={s.workspace} data-detail={ws.view.detail}>
          <main className={s.main} inert={covered}>
            <Header openExplore={() => void openExplore()} />
            <StatusStrip />
            <FileWarning />
            <Toolbar />
            <div className={s.view} data-view>
              {ws.mode === "timeline" ? <Timeline /> : <ChartView onLines={(n) => (barsPerLine.current = n)} />}
              <div className={s.foot}>
                <FunctionLegend plain={ws.plain} />
                {ws.mode === "timeline" && <ZoomButtons />}
              </div>
            </div>
          </main>
          {ws.wide ? (
            <div className={s.side}>
              <SidePanel />
            </div>
          ) : (
            <ChordStrip />
          )}
          {covered && <SidePanel sheet />}
          <PlayerBar />
          {ws.notice && (
            <p role={ws.notice.tone === "problem" ? "alert" : "status"} className={s.notice} data-tone={ws.notice.tone}>
              {ws.notice.text}
            </p>
          )}
        </div>
        {ws.exporting && <ExportDialog />}
        {ws.helping && <KeysDialog />}
      </LeafContext>
    </WorkspaceContext>
  );
}
