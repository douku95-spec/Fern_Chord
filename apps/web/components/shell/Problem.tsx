import Link from "next/link";
import type { ReactNode } from "react";
import c from "./controls.module.css";
import s from "./Problem.module.css";

interface Props {
  title?: string;
  /** What happened, from the server when it said so. */
  what: string;
  /** What to do about it. */
  next: string;
  onRetry?: () => void;
  children?: ReactNode;
}

/** A page that cannot show what was asked for. It renders its own <main>. */
export function Problem({ title = "This did not work", what, next, onRetry, children }: Props) {
  return (
    <main className={s.problem}>
      <h1 className={s.title}>{title}</h1>
      <p role="alert">
        {what} {next}
      </p>
      <div className={s.ways}>
        {onRetry && (
          <button type="button" className={c.primary} onClick={onRetry}>
            Try again
          </button>
        )}
        <Link className={onRetry ? c.secondary : c.primary} href="/">
          Go to Home
        </Link>
        <Link className={c.secondary} href="/library">
          Open the library
        </Link>
      </div>
      {children}
    </main>
  );
}
