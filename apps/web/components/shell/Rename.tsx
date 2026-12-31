"use client";

import { type FormEvent, useEffect, useRef, useState } from "react";
import type { ProjectMeta, UserError } from "../../../../contracts/project.ts";
import { announce } from "./announce.ts";
import c from "./controls.module.css";
import s from "./Rename.module.css";
import { changeSong, errorOf } from "./songs.ts";

export function Rename({ song, onDone }: { song: ProjectMeta; onDone: () => void }) {
  const [title, setTitle] = useState(song.title);
  const [error, setError] = useState<UserError | null>(null);
  const input = useRef<HTMLInputElement>(null);
  useEffect(() => input.current!.select(), []);

  const submit = async (e: FormEvent) => {
    e.preventDefault();
    if (title.trim() === song.title) return onDone();
    try {
      await changeSong(song.id, { title });
      announce(`Renamed to ${title.trim()}.`);
      onDone();
    } catch (cause) {
      setError(errorOf(cause));
      input.current?.focus();
    }
  };
  return (
    <form className={s.rename} onSubmit={submit} onKeyDown={(e) => e.key === "Escape" && onDone()}>
      <input
        ref={input}
        className={c.field}
        aria-label={`New title for ${song.title}`}
        aria-describedby={error ? `rename-${song.id}` : undefined}
        aria-invalid={error !== null}
        maxLength={200}
        dir="auto"
        autoFocus
        value={title}
        onChange={(e) => setTitle(e.target.value)}
      />
      <button type="submit" className={c.primary} disabled={!title.trim()}>
        Rename
      </button>
      <button type="button" className={c.quiet} onClick={onDone}>
        Cancel
      </button>
      {error && (
        <p id={`rename-${song.id}`} role="alert" className={s.wrong}>
          {error.what} {error.next}
        </p>
      )}
    </form>
  );
}
