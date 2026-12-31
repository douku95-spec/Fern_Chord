import { toChordPro, toPdf, toPlainText } from "@fern/chart";
import { useState } from "react";
import type { LaneName } from "../../../../contracts/evidence.ts";
import { drawText } from "../../lib/draw-text.ts";
import { download, safeFileName } from "../../lib/download.ts";
import { LANE_NAME } from "../../lib/shown.ts";
import { Signed } from "../ChordName.tsx";
import c from "../shell/controls.module.css";
import { Dialog } from "./Dialog.tsx";
import { useWs } from "./useWorkspace.ts";
import s from "./Dialog.module.css";

type Format = "pdf" | "text" | "chordpro";

const FORMATS: { id: Format; name: string; what: string }[] = [
  { id: "pdf", name: "PDF", what: "Bars in a grid, ready to print" },
  { id: "text", name: "Plain text", what: "Opens anywhere and can be pasted into an email" },
  { id: "chordpro", name: "ChordPro", what: "For songbook apps on a phone or tablet" },
];
const DETAIL = { simple: "triads", standard: "sevenths", deep: "all extensions" };

/** Saves what the chart shows now. Nothing leaves this computer. */
export function ExportDialog() {
  const { chart, project, view, setExporting, say } = useWs();
  const [format, setFormat] = useState<Format>("pdf");
  const [names, setNames] = useState<"shapes" | "sounding">("shapes");
  const [paper, setPaper] = useState<"a4" | "letter">("a4");
  const [lane, setLane] = useState<LaneName>("combined");
  const [busy, setBusy] = useState(false);
  const [problem, setProblem] = useState<string | null>(null);
  const [incomplete, setIncomplete] = useState<{ bytes: Uint8Array<ArrayBuffer>; letters: string[] } | null>(null);

  const close = () => setExporting(false);
  const save = (content: BlobPart, extension: string, type: string) => {
    download(safeFileName(project.title, extension), content, type);
    say("The chart was downloaded");
    close();
  };
  const run = async () => {
    const options = { title: project.title, lane, names };
    setProblem(null);
    if (format === "text") return save(toPlainText(chart, options), "txt", "text/plain;charset=utf-8");
    if (format === "chordpro") return save(toChordPro(chart, options), "cho", "text/plain;charset=utf-8");
    setBusy(true);
    try {
      const { bytes, missingLetters } = await toPdf(chart, { ...options, paper, drawText });
      const file = new Uint8Array(bytes);
      if (missingLetters.length > 0) setIncomplete({ bytes: file, letters: missingLetters });
      else save(file, "pdf", "application/pdf");
    } catch {
      setProblem("The PDF could not be made. Try again, or save the chart as plain text.");
    } finally {
      setBusy(false);
    }
  };

  if (incomplete) {
    return (
      <Dialog title="Some letters cannot be printed" onClose={close}>
        <p className={s.warning}>
          The PDF has no shape for {incomplete.letters.slice(0, 12).join(" ")}
          {incomplete.letters.length > 12 && " and others"}, so boxes stand in their place. The chords are not affected. Plain text and ChordPro keep every letter.
        </p>
        <div className={s.ways}>
          <button type="button" className={c.primary} onClick={() => save(incomplete.bytes, "pdf", "application/pdf")}>
            Download anyway
          </button>
          <button type="button" className={c.secondary} onClick={() => setIncomplete(null)}>
            Choose another format
          </button>
        </div>
      </Dialog>
    );
  }

  const keys = [...new Set(chart.keys.map((k) => k.text))];
  const radio = <T extends string>(name: string, value: T, now: T, set: (value: T) => void, label: string, what?: string) => (
    <label key={value} className={s.choice}>
      <input type="radio" name={name} checked={value === now} onChange={() => set(value)} />
      <span>
        {label}
        {what && <small>{what}</small>}
      </span>
    </label>
  );

  return (
    <Dialog title="Export the chart" onClose={close}>
      <p className={s.note}>
        As it is shown now: <Signed text={keys.join(", ")} />, {DETAIL[view.detail]}
        {view.capo > 0 && `, capo ${view.capo}`}.
      </p>
      <fieldset className={s.set}>
        <legend>Format</legend>
        {FORMATS.map((f) => radio("format", f.id, format, setFormat, f.name, f.what))}
      </fieldset>
      {view.capo > 0 && (
        <fieldset className={s.set}>
          <legend>Chord names</legend>
          {radio("names", "shapes", names, setNames, `Shapes to play with the capo on fret ${view.capo}`)}
          {radio("names", "sounding", names, setNames, "Chords as they sound")}
        </fieldset>
      )}
      {chart.lanes.length > 1 && (
        <label className={s.set}>
          Part
          <select className={c.select} value={lane} onChange={(e) => setLane(e.target.value as LaneName)}>
            {chart.lanes.map((l) => (
              <option key={l.name} value={l.name}>
                {l.name === "combined" ? "Whole band" : LANE_NAME[l.name]}
              </option>
            ))}
          </select>
        </label>
      )}
      {format === "pdf" && (
        <fieldset className={s.set}>
          <legend>Paper</legend>
          {radio("paper", "a4", paper, setPaper, "A4")}
          {radio("paper", "letter", paper, setPaper, "US Letter")}
        </fieldset>
      )}
      {problem && (
        <p role="alert" className={s.warning}>
          {problem}
        </p>
      )}
      <div className={s.ways}>
        <button type="button" className={c.primary} aria-disabled={busy} onClick={() => !busy && void run()}>
          {busy ? "Making the PDF" : "Download"}
        </button>
        <button type="button" className={c.secondary} onClick={close}>
          Cancel
        </button>
      </div>
    </Dialog>
  );
}
