"use client";

import { useSyncExternalStore } from "react";
import { Fiddlehead } from "../Fiddlehead.tsx";
import s from "./AddSong.module.css";
import c from "./controls.module.css";
import { addFiles } from "./uploads.ts";

/** Kept, because a browser may clear away an input that nothing holds while its picker is open. */
const held: { picker?: HTMLInputElement } = {};

/** Opens the system's file picker. It has to follow a click or a key press, or the browser refuses. */
export function chooseFiles(): void {
  const input = document.createElement("input");
  input.type = "file";
  input.multiple = true;
  input.accept = ".mp3,.wav,audio/mpeg,audio/wav";
  input.onchange = () => addFiles(input.files ?? []);
  held.picker = input;
  input.click();
}

const carriesFiles = (e: DragEvent) => e.dataTransfer?.types.includes("Files") ?? false;
/** False only when every file says it is something else. Browsers do not always say. */
const looksRight = (e: DragEvent) => {
  const files = [...(e.dataTransfer?.items ?? [])].filter((i) => i.kind === "file");
  return files.length === 0 || files.some((i) => i.type === "" || /^audio\/(mpeg|mp3|.*wave?)$/.test(i.type));
};

type Drag = "none" | "over" | "wrong";
let drag: Drag = "none";
const listeners = new Set<() => void>();
function setDrag(next: Drag) {
  if (drag === next) return;
  drag = next;
  listeners.forEach((l) => l());
}

/** Dropping works everywhere in the app: outside a drop zone a browser would leave the page and play the file. */
function listen(listener: () => void): () => void {
  if (listeners.size === 0) {
    addEventListener("dragover", onOver);
    addEventListener("dragleave", onLeave);
    addEventListener("drop", onDrop);
  }
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
    if (listeners.size > 0) return;
    removeEventListener("dragover", onOver);
    removeEventListener("dragleave", onLeave);
    removeEventListener("drop", onDrop);
  };
}

function onOver(e: DragEvent) {
  if (!carriesFiles(e)) return;
  e.preventDefault();
  e.dataTransfer!.dropEffect = "copy";
  setDrag(looksRight(e) ? "over" : "wrong");
}

/** Without a next element the pointer has left the window. */
function onLeave(e: DragEvent) {
  if (e.relatedTarget === null) setDrag("none");
}

function onDrop(e: DragEvent) {
  if (!carriesFiles(e)) return;
  e.preventDefault();
  setDrag("none");
  // Only here does the browser say what is a folder, and only until this function ends.
  const dropped = [...e.dataTransfer!.items].filter((i) => i.kind === "file").map((i) => ({ file: i.getAsFile(), isFolder: i.webkitGetAsEntry()?.isDirectory }));
  const there = dropped.filter((d) => d.file !== null) as { file: File; isFolder?: boolean }[];
  addFiles(
    there.map((d) => d.file),
    new Set(there.filter((d) => d.isFolder).map((d) => d.file)),
  );
}

const useDrag = () => useSyncExternalStore(listen, () => drag, () => "none" as const);

/** Shown over any page while a file is held above it. */
export function DropVeil() {
  const state = useDrag();
  if (state === "none") return null;
  return (
    <div className={s.veil} aria-hidden="true">
      <p className={s.drop}>{state === "over" ? "Drop to add the song" : "Fern Chord reads MP3 and WAV files"}</p>
    </div>
  );
}

export function AddSong() {
  const state = useDrag();
  return (
    <section className={s.add} aria-labelledby="add-title">
      <Fiddlehead className={s.frond} open={state === "over" ? 0.55 : 0} />
      <h2 id="add-title" className={s.title}>
        Add a song
      </h2>
      <p className={s.drag}>Drop MP3 or WAV files anywhere on this page</p>
      <button type="button" className={c.primary} aria-describedby="add-limits" onClick={chooseFiles}>
        Choose files
      </button>
      <p id="add-limits" className={s.limits}>
        MP3 or WAV, up to 20 minutes or 350 MB
      </p>
    </section>
  );
}
