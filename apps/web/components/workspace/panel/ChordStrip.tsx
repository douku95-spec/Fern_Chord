import { placeText } from "../../../lib/chart-index.ts";
import { functionOf, shownLabel } from "../../../lib/shown.ts";
import { ChordName } from "../../ChordName.tsx";
import { FUNCTIONS, FunctionMark } from "../../FunctionMark.tsx";
import { Icon } from "../../icons.tsx";
import { useWs } from "../useWorkspace.ts";
import s from "./Panel.module.css";

/** On narrow screens: the chosen chord in one line, which opens the sheet with everything about it. */
export function ChordStrip() {
  const { event, index, openPanel, sheet, plain } = useWs();
  if (!event) return null;
  const fn = functionOf(event, index);
  return (
    <button type="button" className={s.strip} aria-expanded={sheet} onClick={() => openPanel("chord")}>
      <span className={s.stripName}>
        <ChordName label={shownLabel(event)} speak />
      </span>
      <span className={s.stripWhere}>
        {placeText(event.position)}
        {fn && (
          <span>
            <FunctionMark fn={fn} /> {plain ? FUNCTIONS[fn].plain : FUNCTIONS[fn].label}
          </span>
        )}
      </span>
      <span className={s.stripMore}>
        Details <Icon name="up" size={20} />
      </span>
    </button>
  );
}
