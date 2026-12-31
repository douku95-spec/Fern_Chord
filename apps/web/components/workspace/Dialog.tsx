import { type ReactNode, useLayoutEffect, useRef } from "react";
import { Icon } from "../icons.tsx";
import c from "../shell/controls.module.css";
import { giveBack, useKeepFocus } from "./useKeepFocus.ts";
import s from "./Dialog.module.css";

/** A modal dialog. The browser keeps the focus inside and closes it on Escape. */
export function Dialog({ title, onClose, children }: { title: string; onClose: () => void; children: ReactNode }) {
  const ref = useRef<HTMLDialogElement>(null);
  // A layout effect ends while the dialog is still in the page. Closed any later, it cannot give the focus back.
  useLayoutEffect(() => {
    const dialog = ref.current!;
    const before = document.activeElement;
    dialog.showModal();
    return () => {
      dialog.close();
      giveBack(before);
    };
  }, []);
  useKeepFocus(ref);
  return (
    <dialog ref={ref} className={s.dialog} aria-labelledby="dialog-title" onCancel={(e) => (e.preventDefault(), onClose())} onClick={(e) => e.target === ref.current && onClose()}>
      <div className={s.inside}>
        <div className={s.head}>
          <h2 id="dialog-title">{title}</h2>
          <button type="button" className={c.icon} aria-label="Close" onClick={onClose}>
            <Icon name="close" />
          </button>
        </div>
        {children}
      </div>
    </dialog>
  );
}
