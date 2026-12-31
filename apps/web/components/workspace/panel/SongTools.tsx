import { type ReactNode, useEffect, useRef, useState } from "react";
import { Icon } from "../../icons.tsx";
import { ROOMY } from "../Toolbar.tsx";
import { type Tool, useWide, useWs } from "../useWorkspace.ts";
import { InstrumentTools } from "./InstrumentTools.tsx";
import { KeyTools } from "./KeyTools.tsx";
import { NameTools } from "./NameTools.tsx";
import { RhythmTools } from "./RhythmTools.tsx";
import { SectionTools } from "./SectionTools.tsx";
import s from "./Panel.module.css";

/** What concerns the whole song. Everything but the first group is folded away until it is needed. */
export function SongTools() {
  const ws = useWs();
  const roomy = useWide(ROOMY);
  return (
    <div className={s.tools}>
      <h2 id="tools-title">Song tools</h2>
      <Group tool="names" title={ws.offersCapo ? "Transpose and capo" : "Transpose"} open>
        <NameTools />
      </Group>
      {roomy ? (
        <>
          <Group tool="rhythm" title="Bars and tempo">
            <RhythmTools />
          </Group>
          <Group tool="keys" title="Key and tuning">
            <KeyTools />
          </Group>
          <Group tool="sections" title="Sections">
            <SectionTools />
          </Group>
        </>
      ) : (
        <p className={s.note}>Bars, tempo, keys and sections can be corrected on a wider screen.</p>
      )}
      <Group tool="instruments" title="Instruments and vocals">
        <InstrumentTools />
      </Group>
    </div>
  );
}

function Group({ tool, title, open: first = false, children }: { tool: Tool; title: string; open?: boolean; children: ReactNode }) {
  const ws = useWs();
  const box = useRef<HTMLDetailsElement>(null);
  const [open, setOpen] = useState(first || ws.tool === tool);
  // Asked for from the palette or the chart.
  const wanted = ws.tool === tool ? ws.toolAsked : 0;
  useEffect(() => {
    if (!wanted) return;
    setOpen(true);
    box.current!.querySelector("summary")!.focus({ preventScroll: true });
    box.current!.scrollIntoView({ block: "nearest" });
  }, [wanted]);
  return (
    <details ref={box} className={s.group} open={open} onToggle={(e) => setOpen(e.currentTarget.open)}>
      <summary>
        <h3>{title}</h3>
        <Icon name="down" size={20} />
      </summary>
      {open && <div className={s.groupBody}>{children}</div>}
    </details>
  );
}

