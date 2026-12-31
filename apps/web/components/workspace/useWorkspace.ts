"use client";

import { buildChart, type ChartEvent, type ChartInstrument, type EditResult, showLane as showLaneEdit } from "@fern/chart";
import { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState, useSyncExternalStore } from "react";
import type { DetailLevel, Evidence } from "../../../../contracts/evidence.ts";
import type { ProjectMeta, ViewSettings } from "../../../../contracts/project.ts";
import { ChartIndex, clock } from "../../lib/chart-index.ts";
import type { Deck } from "../../lib/deck.ts";
import { chosen, covered, extend, firstChord, isSame, pick, pickBar, type Selection, type Stretch } from "../../lib/selection.ts";
import type { SessionState, SongSession } from "../../lib/session.ts";
import { LANE_NAME } from "../../lib/shown.ts";
import { useSettings } from "../../lib/settings.ts";
import { zoomBy, zoomFor } from "../../lib/zoom.ts";
import { announce } from "../shell/announce.ts";
import { chordEdits } from "./chord-edits.ts";

export type Mode = "timeline" | "chart";
export type Panel = "chord" | "song";
/** The parts of the song tools that a button elsewhere can open. */
export type Tool = "names" | "rhythm" | "keys" | "sections" | "instruments";

export interface Notice {
  text: string;
  tone: "plain" | "problem";
}

/** Asks the chart to bring something into view, and to focus it when a key press moved there. */
export interface Reveal {
  stretch: Stretch;
  /** Id of the chord to focus, or null. */
  focus: string | null;
}

export type Opened = SessionState & { project: ProjectMeta; evidence: Evidence };

/** Everything the parts of the workspace share: the chart, what is chosen, and what can be done with it. */
export function useWorkspace(session: SongSession, state: Opened, deck: Deck) {
  const { project, evidence, history } = state;
  const { view } = project;
  const { notation, instrument } = useSettings();
  const edits = history.present;
  const { overrides, meters, beats, keys, sections, includeVocals, lanes } = edits;
  const { detail, transpose, capo } = view;

  // A save only changes the revision, which is no reason to build the chart again.
  const chart = useMemo(
    () => buildChart(evidence, { schemaVersion: 1, revision: 0, overrides, meters, beats, keys, sections, includeVocals, lanes }, { detail, transpose, capo }, notation),
    [evidence, overrides, meters, beats, keys, sections, includeVocals, lanes, detail, transpose, capo, notation],
  );
  const index = useMemo(() => new ChartIndex(chart), [chart]);

  const [mode, setMode] = useState<Mode>("timeline");
  const [selection, setSelection] = useState<Selection>(() => firstChord(index));
  const [reveal, setReveal] = useState<Reveal | null>(null);
  const [panel, setPanel] = useState<Panel>("chord");
  const [tool, setTool] = useState<Tool | null>(null);
  /** Rises each time a tool is asked for, also the same one again. */
  const [toolAsked, setToolAsked] = useState(0);
  /** The panel stands beside the chart. On narrow screens it is a sheet that is closed at first. */
  const wide = useWide("(min-width: 60rem)");
  const [sheet, setSheet] = useState(false);
  const [mixer, setMixer] = useState(false);
  const [exporting, setExporting] = useState(false);
  const [helping, setHelping] = useState(false);
  const [notice, setNotice] = useState<Notice | null>(null);
  /** The chord editor in the panel is open. */
  const [editing, setEditing] = useState(false);
  /** Rises when the name field should take the focus, which it does once. */
  const [typing, setTyping] = useState(0);
  const typingWanted = useRef(false);

  // Each detail level opens some parts by itself. Either can be changed until the level changes.
  const [lanesChosen, chooseLanes] = useState<boolean | null>(null);
  const [notesChosen, chooseNotes] = useState<boolean | null>(null);
  const lanesOpen = lanesChosen ?? detail === "deep";
  const notesOpen = notesChosen ?? detail !== "simple";

  const zoom = useMemo(() => zoomFor(index), [index]);
  const [scale, setScale] = useState(zoom.first);
  const pps = Math.min(zoom.max, Math.max(zoom.min, scale));

  const event = chosen(index, selection);
  const range = covered(index, selection);
  /** The selection when the loop was set, so that L again switches it off. */
  const looped = useRef<Selection | null>(null);

  const say = announce;
  const notify = useCallback((text: string, tone: Notice["tone"] = "plain") => setNotice({ text, tone }), []);
  useEffect(() => {
    if (!notice) return;
    const timer = setTimeout(() => setNotice(null), notice.tone === "problem" ? 9000 : 4500);
    return () => clearTimeout(timer);
  }, [notice]);

  /** "bars 5 to 8", "bar 5", or the times where there are no bars. */
  const barsText = ({ start, end }: Stretch): string => {
    const [first, last] = [index.bar(start), index.bar(end - 0.01)];
    if (!first || !last) return `${clock(start, true)} to ${clock(end, true)}`;
    return first === last ? `bar ${first.number}` : `bars ${first.number} to ${last.number}`;
  };

  // --- Choosing --------------------------------------------------------------

  /** While paused the playhead goes to the chosen chord. During playback it is left alone. */
  const select = (to: ChartEvent, how: { extend?: boolean; focus?: boolean; seek?: boolean } = {}) => {
    const next = how.extend ? extend(selection, to, to) : pick(to);
    setSelection(next);
    if (how.seek ?? !deck.playing()) deck.seek(to.start);
    if (how.focus) setReveal({ stretch: to, focus: to.id });
    if (how.extend) say(`Selected ${barsText(next.range!)}`);
  };

  const selectBar = (bar: Stretch, how: { extend?: boolean } = {}) => {
    const first = index.event("combined", bar.start);
    if (!first) return;
    const next = how.extend ? extend(selection, bar, first) : pickBar(bar, first);
    setSelection(next);
    if (!how.extend) deck.seek(bar.start);
    say(`Selected ${barsText(next.range!)}`);
  };

  // The lane of the person's own instrument comes right under the whole band. "Other" is a stem, not an instrument.
  const shownLanes = useMemo(() => {
    if (!lanesOpen) return chart.lanes.slice(0, 1);
    const rank = (name: string) => (name === "combined" ? 0 : name === instrument && name !== "other" ? 1 : 2);
    return chart.lanes.toSorted((a, b) => rank(a.name) - rank(b.name));
  }, [chart, lanesOpen, instrument]);
  const offersCapo = capo > 0 || instrument === "guitar" || instrument === "other";

  /** Moves through the chords of the lane that is chosen. */
  const step = (by: number, how: { extend?: boolean } = {}) => {
    if (!event) return;
    const events = index.events(event.lane);
    const to = events[Math.min(events.length - 1, Math.max(0, index.eventIndex(event.lane, event.start) + by))]!;
    select(to, { ...how, focus: true });
  };

  const changeLane = (by: -1 | 1): boolean => {
    const next = event && shownLanes[shownLanes.findIndex((l) => l.name === event.lane) + by];
    if (!next) return false;
    const from = Math.min(Math.max(deck.time(), event.start), event.end - 0.01);
    select(index.event(next.name, from)!, { focus: true });
    return true;
  };

  /** The previous and next buttons of the player: from chord to chord, wherever the playhead is. */
  const skip = (by: -1 | 1) => {
    const events = index.events("combined");
    const here = index.eventIndex("combined", deck.time());
    // Shortly after a chord began, "previous" means the one before it, as on other players.
    const late = by < 0 && deck.time() - (events[here]?.start ?? 0) > 1;
    const to = events[Math.min(events.length - 1, Math.max(0, here + (late ? 0 : by)))];
    if (!to) return;
    select(to, { seek: true });
    setReveal({ stretch: to, focus: null });
  };

  // --- Playing ---------------------------------------------------------------

  const setLoop = (to: Stretch | null) => {
    deck.setLoop(to);
    looped.current = to && selection;
    say(to ? `Looping ${barsText(to)}` : "Loop off");
  };
  const loopSelection = () => {
    if (range) setLoop(range);
  };
  /** The L key: loops what is chosen, and stops when that is what loops already. */
  const loopKey = () => {
    const now = deck.state().loop;
    if (now && (looped.current === selection || (range && isSame(now, range)))) setLoop(null);
    else loopSelection();
  };

  // --- Editing ---------------------------------------------------------------

  /** Takes the result of an edit function. Returns the reason when it was refused, for showing beside the control. */
  const apply = (result: EditResult, said?: string): string | null => {
    if (!result.ok) return result.message;
    if (result.edits !== edits) {
      session.edit(result.edits);
      if (said) say(said);
    }
    return null;
  };

  /** For keys and menus, where there is no control to show the reason beside. */
  const report = (refused: string | null) => {
    if (refused) notify(refused, "problem");
  };

  // An edit can take away the chord that has the focus. The chosen one gets it then.
  const refocus = useRef(false);
  const keepFocus = () => (refocus.current = document.activeElement?.closest("[data-chord]") != null);
  useEffect(() => {
    if (!refocus.current) return;
    refocus.current = false;
    document.querySelector<HTMLElement>("[data-chord][aria-current=true]")?.focus({ preventScroll: true });
  }, [chart, selection]);

  const choose = (next: Selection) => {
    keepFocus();
    setSelection(next);
  };
  const chords = chordEdits({ edits, chart, index, event, playhead: deck.time, apply, choose });

  const undo = () => {
    if (history.past.length === 0) return;
    keepFocus();
    session.undo();
    say("Undone");
  };
  const redo = () => {
    if (history.future.length === 0) return;
    keepFocus();
    session.redo();
    say("Done again");
  };

  // --- Looking ---------------------------------------------------------------

  const setView = (change: Partial<ViewSettings>) => session.setView(change);

  const setDetail = (next: DetailLevel) => {
    chooseLanes(null);
    chooseNotes(null);
    if (next !== "deep" && event && event.lane !== "combined") setSelection(pick(index.event("combined", event.start)!));
    setView({ detail: next });
  };

  const showLanes = (open: boolean) => {
    chooseLanes(open);
    if (!open && event && event.lane !== "combined") setSelection(pick(index.event("combined", event.start)!));
  };

  /** Corrects which instruments were found. What is hidden comes back with all its edits. */
  const showLane = (name: ChartInstrument["name"], on: boolean) => {
    const refused = apply(showLaneEdit(edits, chart, name, on));
    if (refused) return report(refused);
    if (on && !lanesOpen) showLanes(true);
    if (!on && event?.lane === name) setSelection(pick(index.event("combined", event.start)!));
    notify(on ? `The ${LANE_NAME[name]} lane is shown.` : `The ${LANE_NAME[name]} lane is hidden. Undo brings it back, and so does Song tools.`);
  };

  /** The chart view shows the whole band, so there a chord of one instrument gives way. */
  const changeMode = (next: Mode) => {
    if (next === "chart" && event && event.lane !== "combined") setSelection(pick(index.event("combined", event.start)!));
    setMode(next);
  };

  const openPanel = (next: Panel) => {
    setTool(null);
    setPanel(next);
    setSheet(!wide);
  };
  const backToChord = () => setPanel("chord");
  const closeSheet = () => {
    setSheet(false);
    backToChord();
  };

  const openTool = (next: Tool) => {
    openPanel("song");
    setTool(next);
    setToolAsked((n) => n + 1);
  };

  /** Opens the panel with the cursor in the name field. */
  const typeChord = () => {
    openPanel("chord");
    setEditing(true);
    setTyping((n) => n + 1);
    typingWanted.current = true;
  };
  const takeTyping = (): boolean => {
    const wanted = typingWanted.current;
    typingWanted.current = false;
    return wanted;
  };

  return {
    session, state, deck, project, edits, view, chart, index,
    mode, setMode: changeMode, pps, zoomIn: () => setScale(zoomBy(pps, 1, zoom)), zoomOut: () => setScale(zoomBy(pps, -1, zoom)), atMaxZoom: pps >= zoom.max, atMinZoom: pps <= zoom.min,
    selection, setSelection, event, range, reveal, select, selectBar, step, changeLane, skip, barsText,
    setLoop, loopSelection, loopKey,
    ...chords, apply, report, undo, redo, canUndo: history.past.length > 0, canRedo: history.future.length > 0,
    setView, setDetail, offersCapo, shownLanes, lanesOpen, showLanes, showLane, notesOpen, showNotes: chooseNotes as (open: boolean) => void,
    panel, tool, toolAsked, sheet, openPanel, openTool, wide, toolsOpen: panel === "song" && (wide || sheet), closeSheet, backToChord, editing, setEditing, typing, takeTyping, typeChord,
    mixer, setMixer, exporting, setExporting, helping, setHelping,
    notice, notify, say, dismiss: () => setNotice(null),
    plain: detail === "simple",
  };
}

export type Ws = ReturnType<typeof useWorkspace>;

export const WorkspaceContext = createContext<Ws | null>(null);

export function useWs(): Ws {
  const ws = useContext(WorkspaceContext);
  if (!ws) throw new Error("This part belongs inside the workspace.");
  return ws;
}

export const usePlayer = (deck: Deck) => useSyncExternalStore(deck.onState, deck.state, deck.state);

/** A value that follows the playhead. `read` has to return a string, number, boolean or an object that stays the same. */
export const useAtPlayhead = <T>(deck: Deck, read: (time: number) => T): T => {
  const get = () => read(deck.time());
  return useSyncExternalStore(deck.onFrame, get, get);
};

export function useWide(query: string): boolean {
  const list = useMemo(() => (typeof matchMedia === "undefined" ? null : matchMedia(query)), [query]);
  return useSyncExternalStore(
    (listener) => {
      list?.addEventListener("change", listener);
      return () => list?.removeEventListener("change", listener);
    },
    () => list?.matches ?? true,
    () => true,
  );
}

