import { Fragment } from "react";
import { Switch } from "./Toolbar.tsx";
import { Dialog } from "./Dialog.tsx";
import { setLetterKeys, useLetterKeys } from "./useKeys.ts";
import { useWs } from "./useWorkspace.ts";
import s from "./Dialog.module.css";

const KEYS: [what: string, keys: string[]][] = [
  ["Play or pause", ["Space"]],
  ["Loop the chosen chord or bars", ["L"]],
  ["Slower, faster", ["<", ">"]],
  ["Step from chord to chord", ["←", "→"]],
  ["Change lane, or line in the chart", ["↑", "↓"]],
  ["Choose several chords", ["Shift + ←", "Shift + →"]],
  ["Zoom", ["+", "-"]],
  ["Type over the chosen chord", ["Enter"]],
  ["Split, merge with the next", ["S", "M"]],
  ["End a beat earlier, later", ["[", "]"]],
  ["Start a beat earlier, later", ["Shift + [", "Shift + ]"]],
  ["Undo, redo", ["Ctrl + Z", "Shift + Ctrl + Z"]],
  ["Find any action", ["Ctrl + K"]],
];

export function KeysDialog() {
  const { setHelping } = useWs();
  const on = useLetterKeys();
  return (
    <Dialog title="Keyboard shortcuts" onClose={() => setHelping(false)}>
      <table className={s.keys}>
        <tbody>
          {KEYS.map(([what, keys]) => (
            <tr key={what}>
              <th scope="row">{what}</th>
              <td>
                {keys.map((key, i) => (
                  <Fragment key={key}>
                    {i > 0 && " "}
                    <kbd>{key}</kbd>
                  </Fragment>
                ))}
              </td>
            </tr>
          ))}
        </tbody>
      </table>
      <Switch on={on} label="Single-key shortcuts" describedBy="letters-help" onChange={setLetterKeys} />
      <p id="letters-help" className={s.note}>
        Switch these off if you use speech input. Space, the arrows, Enter and the Ctrl keys keep working. On a Mac, Cmd works like Ctrl.
      </p>
    </Dialog>
  );
}
