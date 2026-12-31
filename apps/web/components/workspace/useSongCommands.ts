import { type Command, useCommands } from "../../lib/commands.ts";
import { hiddenStems, STEM_NAME } from "../../lib/shown.ts";
import type { StemName } from "../../../../contracts/evidence.ts";
import { changeSpeed } from "./useKeys.ts";
import { usePlayer, type Ws } from "./useWorkspace.ts";

/** What else people call an instrument. */
const WORDS: Record<StemName, string> = { vocals: "voice singing singer", drums: "drum beat percussion", bass: "", guitar: "guitars", piano: "keys keyboard", other: "synth strings" };

/** Everything the workspace can do, for the command palette. */
export function useSongCommands(ws: Ws, openExplore: () => void) {
  const { deck, view, event, range, lanesOpen, mode, chart } = ws;
  const player = usePlayer(deck);
  const audible = player.duration > 0;
  const none = !event;
  const wants = range ? ws.barsText(range) : "the selection";

  const hidden = hiddenStems(ws.state.evidence, ws.edits.lanes);
  const stems = player.stems.filter((stem) => !hidden.includes(stem));
  const mix = stems.flatMap((stem): Command[] => {
    const { solo, muted } = player.tracks[stem];
    const name = STEM_NAME[stem];
    const set = (change: { solo?: boolean; muted?: boolean }, said: string) => () => (deck.setTrack(stem, change), ws.notify(said));
    return [
      { id: `solo-${stem}`, group: "Play", label: solo ? `Stop the solo of ${name}` : `Solo ${name}`, search: `${WORDS[stem]} solo alone only hear isolate`, run: set({ solo: !solo }, solo ? `${name} is no longer alone` : `Only ${name} is heard`) },
      { id: `mute-${stem}`, group: "Play", label: muted ? `Unmute ${name}` : `Mute ${name}`, search: `${WORDS[stem]} mute silence off without remove`, run: set({ muted: !muted }, muted ? `${name} is back` : `${name} is muted`) },
    ];
  });

  const commands: Command[] = [
    { id: "play", group: "Play", label: player.playing ? "Pause" : "Play", keys: "Space", disabled: !audible, run: deck.toggle },
    { id: "loop", group: "Play", label: `Loop ${wants}`, keys: "L", search: "repeat practise", disabled: !audible || !range, run: ws.loopSelection },
    { id: "loop-off", group: "Play", label: "Stop looping", keys: "L", disabled: !player.loop, run: () => ws.setLoop(null) },
    { id: "slower", group: "Play", label: "Slow down by 5%", keys: "<", search: "slower speed tempo practise", disabled: !audible || player.speed <= 0.5, run: () => changeSpeed(ws, -0.05) },
    { id: "faster", group: "Play", label: "Speed up by 5%", keys: ">", search: "faster speed tempo", disabled: !audible || player.speed >= 1.5, run: () => changeSpeed(ws, 0.05) },
    { id: "full-speed", group: "Play", label: "Play at full speed", search: "100% speed normal original", disabled: !audible || player.speed === 1, run: () => deck.setSpeed(1) },
    { id: "next-chord", group: "Play", label: "Go to the next chord", keys: "→", run: () => ws.skip(1) },
    { id: "previous-chord", group: "Play", label: "Go to the previous chord", keys: "←", run: () => ws.skip(-1) },
    { id: "mixer", group: "Play", label: ws.mixer ? "Close the mixer" : "Open the mixer", search: "stems solo mute level volume", run: () => ws.setMixer(!ws.mixer) },
    ...mix,

    { id: "simple", group: "Chart", label: "Show triads (Simple)", search: "detail level", disabled: view.detail === "simple", run: () => ws.setDetail("simple") },
    { id: "standard", group: "Chart", label: "Show sevenths (Standard)", search: "detail level", disabled: view.detail === "standard", run: () => ws.setDetail("standard") },
    { id: "deep", group: "Chart", label: "Show extensions (Deep)", search: "detail level", disabled: view.detail === "deep", run: () => ws.setDetail("deep") },
    { id: "mode", group: "Chart", label: mode === "timeline" ? "Switch to the chart view" : "Switch to the timeline", search: "bars grid lanes", run: () => ws.setMode(mode === "timeline" ? "chart" : "timeline") },
    { id: "lanes", group: "Chart", label: lanesOpen ? "Hide the instrument lanes" : "Show the instrument lanes", search: "guitar piano bass stems", run: () => ws.showLanes(!lanesOpen) },
    { id: "zoom-in", group: "Chart", label: "Zoom in", keys: "+", disabled: mode === "chart" || ws.atMaxZoom, run: ws.zoomIn },
    { id: "zoom-out", group: "Chart", label: "Zoom out", keys: "-", disabled: mode === "chart" || ws.atMinZoom, run: ws.zoomOut },
    { id: "transpose-up", group: "Chart", label: "Transpose up a semitone", disabled: view.transpose >= 12, run: () => ws.setView({ transpose: view.transpose + 1 }) },
    { id: "transpose-down", group: "Chart", label: "Transpose down a semitone", disabled: view.transpose <= -12, run: () => ws.setView({ transpose: view.transpose - 1 }) },
    { id: "capo", group: "Chart", label: "Set a capo", search: "guitar shapes transpose", disabled: !ws.offersCapo, run: () => ws.openTool("names") },
    { id: "no-capo", group: "Chart", label: "Back to the original key, no capo", disabled: !view.transpose && !view.capo, run: () => ws.setView({ transpose: 0, capo: 0 }) },

    { id: "undo", group: "Edit", label: "Undo", keys: "Ctrl+Z", disabled: !ws.canUndo, run: ws.undo },
    { id: "redo", group: "Edit", label: "Redo", keys: "Shift+Ctrl+Z", disabled: !ws.canRedo, run: ws.redo },
    { id: "type", group: "Edit", label: "Type over the chosen chord", keys: "Enter", search: "retype rename edit", disabled: none, run: ws.typeChord },
    { id: "split", group: "Edit", label: "Split the chosen chord", keys: "S", disabled: none, run: () => ws.report(ws.splitChord()) },
    { id: "merge", group: "Edit", label: "Merge with the next chord", keys: "M", search: "join", disabled: none, run: () => ws.report(ws.mergeChord(1)) },
    { id: "merge-before", group: "Edit", label: "Merge with the chord before", search: "join", disabled: none, run: () => ws.report(ws.mergeChord(-1)) },
    { id: "end-later", group: "Edit", label: "End the chord a beat later", keys: "]", search: "boundary move", disabled: none, run: () => ws.report(ws.nudgeEdge("end", 1)) },
    { id: "end-earlier", group: "Edit", label: "End the chord a beat earlier", keys: "[", search: "boundary move", disabled: none, run: () => ws.report(ws.nudgeEdge("end", -1)) },
    { id: "start-later", group: "Edit", label: "Start the chord a beat later", keys: "Shift+]", search: "boundary move", disabled: none, run: () => ws.report(ws.nudgeEdge("start", 1)) },
    { id: "start-earlier", group: "Edit", label: "Start the chord a beat earlier", keys: "Shift+[", search: "boundary move", disabled: none, run: () => ws.report(ws.nudgeEdge("start", -1)) },
    { id: "revert", group: "Edit", label: "Go back to the chord Fern Chord heard", search: "revert reset", disabled: !event?.overrideId, run: () => ws.report(ws.revertChord()) },

    { id: "readings", group: "Song", label: "Show the notes heard and other readings", search: "evidence alternates confidence", disabled: none, run: () => { ws.showNotes(true); ws.openPanel("chord"); } },
    { id: "rhythm", group: "Song", label: "Fix the bars or the tempo", search: "downbeat time signature meter 7/8 tap double half bpm", run: () => ws.openTool("rhythm") },
    { id: "key", group: "Song", label: "Set the key", search: "tonality tuning", run: () => ws.openTool("keys") },
    { id: "sections", group: "Song", label: "Name the sections", search: "verse chorus bridge", run: () => ws.openTool("sections") },
    { id: "vocals", group: "Song", label: chart.includeVocals ? "Leave the vocals out of the chords" : "Count the vocals as harmony", search: "a cappella choir", disabled: chart.provisional, run: () => ws.openTool("instruments") },
    { id: "instruments", group: "Song", label: "Correct which instruments are shown", search: "hide show lane guitar piano bass other missing wrong", run: () => ws.openTool("instruments") },
    { id: "export", group: "Song", label: "Export the chart", search: "pdf text chordpro print download", run: () => ws.setExporting(true) },
    { id: "explore", group: "Song", label: "Open in Explore", search: "suggestions reharmonize", run: openExplore },
    { id: "keys-help", group: "Learn", label: "Show the keyboard shortcuts", keys: "?", run: () => ws.setHelping(true) },
  ];
  useCommands(commands);
}
