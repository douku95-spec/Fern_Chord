"use client";

import { usePathname, useRouter } from "next/navigation";
import { useEffect, useId, useMemo, useRef, useState, useSyncExternalStore } from "react";
import type { ProjectMeta } from "../../../../contracts/project.ts";
import { useAllCommands } from "../../lib/commands.ts";
import { GLOSSARY, type TermId } from "../../lib/glossary.ts";
import { Icon } from "../icons.tsx";
import { canAnalyseAgain, canSave, canStop } from "./abilities.ts";
import { AnalyseAgain } from "./AnalyseAgain.tsx";
import { DeleteSong } from "./DeleteSong.tsx";
import { Dialog } from "./Dialog.tsx";
import { notify } from "./Notices.tsx";
import { find, jobsIn, type Entry, type SongJob, termLines } from "./palette-search.ts";
import s from "./Palette.module.css";
import { Rename } from "./Rename.tsx";
import { changeSong, errorOf, stopSong, useSongs } from "./songs.ts";
import { TermCard } from "./TermCard.tsx";

/** Songs shown before anything is typed, and after. */
const SONGS_AT_REST = 5;
const SONGS_FOUND = 20;
/** What the open screen can do comes first. */
const ORDER = ["Play", "Chart", "Edit", "Song", "Go to", "Songs", "Settings", "Learn"];

let open = false;
const listeners = new Set<() => void>();
export function showPalette(next = true): void {
  open = next;
  listeners.forEach((l) => l());
}
const usePaletteOpen = () =>
  useSyncExternalStore(
    (l) => {
      listeners.add(l);
      return () => listeners.delete(l);
    },
    () => open,
    () => false,
  );

const isApple = () => /mac|iphone|ipad/i.test(navigator.platform);
export const usePaletteKeys = () => useSyncExternalStore(() => () => {}, () => (isApple() ? "⌘K" : "Ctrl K"), () => "Ctrl K");

export function Palette() {
  const isOpen = usePaletteOpen();
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key.toLowerCase() !== "k" || !(e.ctrlKey || e.metaKey) || e.altKey || e.shiftKey) return;
      // Always, or the browser moves the focus to its address bar.
      e.preventDefault();
      if (open) showPalette(false);
      // A question that is being asked has to be answered first.
      else if (!document.querySelector("dialog:modal")) showPalette();
    };
    addEventListener("keydown", onKey, true);
    return () => removeEventListener("keydown", onKey, true);
  }, []);
  const [term, setTerm] = useState<TermId | null>(null);
  const [job, setJob] = useState<{ kind: SongJob; song: ProjectMeta } | null>(null);
  const path = usePathname();
  const router = useRouter();
  const renaming = useRef<HTMLDivElement>(null);
  return (
    <>
      {isOpen && <PaletteDialog onTerm={setTerm} onJob={(kind, song) => (kind === "save" ? void toggleSaved(song) : kind === "stop" ? void stop(song) : setJob({ kind, song }))} />}
      {job?.kind === "delete" && (
        <DeleteSong
          song={job.song}
          onClose={() => setJob(null)}
          // Its page would only say that it is gone.
          onDeleted={() => isPageOf(path, job.song) && router.push("/library")}
          onError={(error) => tellTrouble(job.song, error)}
        />
      )}
      {job?.kind === "analyse" && (
        <AnalyseAgain
          song={job.song}
          onClose={() => setJob(null)}
          onStarted={() =>
            notify({ about: job.song.id, title: job.song.title, text: "Being analysed again. Your edits stay.", link: { href: "/", label: "See how it is going" }, trouble: false, everywhere: true })
          }
          onError={(error) => tellTrouble(job.song, error)}
        />
      )}
      {job?.kind === "rename" && (
        <Dialog title={<>Rename “<bdi>{job.song.title}</bdi>”</>} onClose={() => setJob(null)}>
          <div ref={renaming}>
            <Rename song={job.song} onDone={() => renaming.current!.closest("dialog")!.close()} />
          </div>
        </Dialog>
      )}
      {term && (
        <Dialog title={GLOSSARY[term].name} onClose={() => setTerm(null)}>
          <TermCard id={term} />
        </Dialog>
      )}
    </>
  );
}

const isPageOf = (path: string, song: ProjectMeta) => path === `/song/${song.id}` || path.startsWith(`/song/${song.id}/`);
const tellTrouble = (song: ProjectMeta, { what, next }: { what: string; next: string }) =>
  notify({ about: song.id, title: song.title, text: `${what} ${next}`, link: null, trouble: true, everywhere: true });

async function toggleSaved(song: ProjectMeta): Promise<void> {
  try {
    await changeSong(song.id, { saved: !song.saved });
    notify({ about: song.id, title: song.title, text: song.saved ? "No longer saved. Its audio is removed after 30 days." : "Saved. Its audio stays.", link: null, trouble: false, everywhere: true });
  } catch (cause) {
    tellTrouble(song, errorOf(cause));
  }
}

async function stop(song: ProjectMeta): Promise<void> {
  const tell = (text: string) => notify({ about: song.id, title: song.title, text, link: null, trouble: false, everywhere: true });
  tell("The analysis is being stopped.");
  try {
    tell((await stopSong(song.id)) ? "The analysis was stopped. What you have, with your edits, is still there." : "The analysis had just finished. Every instrument has been read.");
  } catch (cause) {
    tellTrouble(song, errorOf(cause));
  }
}

const always = () => true;
const JOB_FITS: Record<SongJob, (song: ProjectMeta) => boolean> = { delete: always, rename: always, save: canSave, analyse: canAnalyseAgain, stop: canStop };
const JOB_LABEL: Record<SongJob, (song: ProjectMeta) => string> = {
  delete: ({ title }) => `Delete “${title}”`,
  rename: ({ title }) => `Rename “${title}”`,
  save: ({ title, saved }) => (saved ? `Stop saving “${title}”` : `Save “${title}”`),
  analyse: ({ title }) => `Analyse “${title}” again`,
  stop: ({ title }) => `Stop the analysis of “${title}”`,
};
const JOB_SEARCH: Record<SongJob, string> = { delete: "remove erase song", rename: "title name song", save: "keep unsave audio song", analyse: "analyze analysis reanalyse reanalyze redo retry song", stop: "cancel abort song" };

function PaletteDialog({ onTerm, onJob }: { onTerm: (id: TermId) => void; onJob: (kind: SongJob, song: ProjectMeta) => void }) {
  const router = useRouter();
  const path = usePathname();
  const dialog = useRef<HTMLDialogElement>(null);
  const [query, setQuery] = useState("");
  const [active, setActive] = useState(0);
  const { songs } = useSongs();
  const commands = useAllCommands();
  const id = useId();

  const groups = useMemo(() => {
    const limit = query.trim() ? SONGS_FOUND : SONGS_AT_REST;
    const titles: Entry[] = (songs ?? [])
      .filter((song) => song.job.sketchReady)
      .map((song) => ({ id: `song-${song.id}`, label: song.title, group: "Songs", search: song.kind === "demo" ? "demo" : "", run: () => router.push(`/song/${song.id}`) }));
    // The open song comes first: "delete" on its page most likely means that one.
    const own = (songs ?? []).toSorted((a, b) => Number(isPageOf(path, b)) - Number(isPageOf(path, a)));
    const jobs = jobsIn(query).flatMap((kind) =>
      own.filter(JOB_FITS[kind]).map((song): Entry => ({ id: `${kind}-${song.id}`, label: JOB_LABEL[kind](song), group: "Songs", search: JOB_SEARCH[kind], run: () => onJob(kind, song) })),
    );
    // There are too many words to list before anyone asks for one.
    const terms = query.trim() ? termLines(GLOSSARY, (term) => onTerm(term as TermId)) : [];
    const all = [...commands, ...titles, ...jobs, ...terms].sort((a, b) => ORDER.indexOf(a.group) - ORDER.indexOf(b.group));
    return find(all, query).map((g) => (g.name === "Songs" ? { ...g, entries: g.entries.slice(0, limit) } : g));
  }, [commands, songs, query, router, path, onTerm, onJob]);
  const flat = groups.flatMap((g) => g.entries);
  const current = flat[Math.min(active, flat.length - 1)];
  const optionId = (entry: Entry) => `${id}-${entry.id}`;

  useEffect(() => {
    const el = dialog.current!;
    if (!el.open) el.showModal();
  }, []);
  useEffect(() => {
    if (current) document.getElementById(optionId(current))?.scrollIntoView({ block: "nearest" });
  });

  const run = (entry: Entry) => {
    if (entry.disabled) return;
    // Closed first: this gives the focus back, and the command may move it on.
    dialog.current!.close();
    entry.run();
  };
  const move = (to: number) => setActive((to + flat.length) % Math.max(1, flat.length));
  const at = current ? flat.indexOf(current) : 0;

  const onKeyDown = (e: React.KeyboardEvent) => {
    // Letters typed here are not shortcuts for the page below.
    e.stopPropagation();
    if (e.nativeEvent.isComposing) return;
    if (e.key === "ArrowDown") move(at + 1);
    else if (e.key === "ArrowUp") move(at - 1);
    else if (e.key === "PageDown") setActive(Math.min(at + 8, flat.length - 1));
    else if (e.key === "PageUp") setActive(Math.max(at - 8, 0));
    else if (e.key === "Enter") current && run(current);
    else return;
    e.preventDefault();
  };

  return (
    <dialog
      ref={dialog}
      className={s.palette}
      aria-label="Find a command or a song"
      onClose={() => showPalette(false)}
      onClick={(e) => e.target === dialog.current && dialog.current.close()}
      onKeyDown={onKeyDown}
    >
      <div className={s.box}>
        <div className={s.search}>
          <Icon name="search" size={20} />
          <input
            className={s.input}
            type="text"
            role="combobox"
            aria-expanded="true"
            aria-controls={`${id}-list`}
            aria-activedescendant={current && optionId(current)}
            aria-autocomplete="list"
            aria-label="Command or song"
            placeholder="Find a command or a song"
            autoComplete="off"
            spellCheck={false}
            enterKeyHint="go"
            autoFocus
            value={query}
            onChange={(e) => {
              setQuery(e.target.value);
              setActive(0);
            }}
          />
          <button type="button" className={s.close} aria-label="Close" onClick={() => dialog.current!.close()}>
            <Icon name="close" size={20} />
          </button>
        </div>
        <div className={s.list} id={`${id}-list`} role="listbox" aria-label="Results">
          {groups.map((group, g) => (
            <div key={group.name} role="group" aria-labelledby={`${id}-group-${g}`}>
              <div className={s.group} id={`${id}-group-${g}`} role="presentation">
                {group.name}
              </div>
              {group.entries.map((entry) => (
                <div
                  key={entry.id}
                  id={optionId(entry)}
                  className={s.option}
                  role="option"
                  aria-selected={entry === current}
                  aria-disabled={entry.disabled || undefined}
                  aria-keyshortcuts={entry.keys}
                  onPointerMove={() => entry !== current && setActive(flat.indexOf(entry))}
                  onClick={() => run(entry)}
                >
                  <bdi className={s.label}>{entry.label}</bdi>
                  {entry.keys && <kbd>{entry.keys}</kbd>}
                </div>
              ))}
            </div>
          ))}
        </div>
        <p className={s.none} role="status">
          {flat.length === 0 ? `Nothing fits “${query.trim()}”. Try another word.` : <span className="vh">{`${flat.length} result${flat.length === 1 ? "" : "s"}`}</span>}
        </p>
      </div>
    </dialog>
  );
}
