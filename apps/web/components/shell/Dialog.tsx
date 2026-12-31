"use client";

import { useEffect, useId, useRef, type ReactNode } from "react";
import c from "./controls.module.css";
import s from "./Dialog.module.css";

interface Props {
  title: ReactNode;
  children: ReactNode;
  /** After it closed, by any way. Focus is back where it was by then. */
  onClose: () => void;
}

/** A question that has to be answered first. Escape and a click beside it close it. */
export function Dialog({ title, children, onClose }: Props) {
  const ref = useRef<HTMLDialogElement>(null);
  const id = useId();
  useEffect(() => {
    const dialog = ref.current!;
    if (!dialog.open) dialog.showModal();
  }, []);
  return (
    <dialog
      ref={ref}
      className={s.dialog}
      aria-labelledby={id}
      onClose={onClose}
      onClick={(e) => e.target === ref.current && ref.current.close()}
      // Keys pressed here are not shortcuts for the page below.
      onKeyDown={(e) => e.stopPropagation()}
    >
      <div className={s.box}>
        <h2 id={id} className={s.title}>
          {title}
        </h2>
        {children}
      </div>
    </dialog>
  );
}

interface ConfirmProps {
  title: ReactNode;
  children: ReactNode;
  yes: string;
  no: string;
  /** Nothing is lost by saying yes. */
  isHarmless?: boolean;
  onYes: () => void;
  onClose: () => void;
}

export function Confirm({ title, children, yes, no, isHarmless = false, onYes, onClose }: ConfirmProps) {
  const close = (e: React.MouseEvent<HTMLButtonElement>) => e.currentTarget.closest("dialog")!.close();
  return (
    <Dialog title={title} onClose={onClose}>
      <div className={s.text}>{children}</div>
      <div className={s.buttons}>
        <button type="button" className={c.secondary} onClick={close} autoFocus={!isHarmless}>
          {no}
        </button>
        <button
          type="button"
          className={isHarmless ? c.primary : c.danger}
          autoFocus={isHarmless}
          onClick={(e) => {
            close(e);
            onYes();
          }}
        >
          {yes}
        </button>
      </div>
    </Dialog>
  );
}
