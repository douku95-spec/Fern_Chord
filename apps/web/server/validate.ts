import catalog from "../../../contracts/chord-qualities.json" with { type: "json" };
import type { Chord, DetailLevel, KeyRegion, LaneName, PitchedStem } from "../../../contracts/evidence.ts";
import type { ChartEdits, ChordOverride, JobStage, MeterRegion, Section, ViewSettings } from "../../../contracts/project.ts";
import { badRequest } from "./errors.ts";
import type { ProjectRecord } from "./store.ts";

const LANES: readonly LaneName[] = ["combined", "guitar", "piano", "bass", "other", "vocals"];
const INSTRUMENTS: readonly PitchedStem[] = ["vocals", "bass", "guitar", "piano", "other"];
const ORIGINS: readonly ChordOverride["origin"][] = ["typed", "alternate", "split", "merge", "drag"];
const DETAILS: readonly DetailLevel[] = ["simple", "standard", "deep"];
const STAGES: readonly JobStage[] = ["queued", "decode", "rhythm", "sketch", "stems", "notes", "store", "done", "failed"];
const QUALITIES = new Set(catalog.qualities.map((q) => q.id));
const MAX_ITEMS = 50_000;

type Fields = Record<string, unknown>;

const isObject = (v: unknown): v is Fields => typeof v === "object" && v !== null && !Array.isArray(v);
const isInt = (v: unknown, min: number, max: number): v is number => Number.isInteger(v) && (v as number) >= min && (v as number) <= max;
const isTime = (v: unknown): v is number => typeof v === "number" && Number.isFinite(v) && v >= 0;
const isText = (v: unknown, max: number): v is string => typeof v === "string" && v.length <= max;
const isOneOf = <T>(v: unknown, list: readonly T[]): v is T => list.includes(v as T);
const isDate = (v: unknown): v is string => typeof v === "string" && !Number.isNaN(Date.parse(v));

function need(ok: boolean, what: string): asserts ok {
  if (!ok) throw badRequest(what);
}

function span(v: Fields, what: string): { start: number; end: number } {
  const { start, end } = v;
  need(isTime(start) && isTime(end) && start < end, `${what} must start before it ends.`);
  return { start, end };
}

function list<T>(v: unknown, name: string, item: (fields: Fields) => T): T[] {
  need(Array.isArray(v) && v.length <= MAX_ITEMS, `The ${name} could not be read.`);
  return v.map((entry) => {
    need(isObject(entry), `The ${name} could not be read.`);
    return item(entry);
  });
}

function chordOf(v: unknown): Chord | null {
  if (v === null) return null;
  need(isObject(v) && isInt(v.root, 0, 11) && isInt(v.bass, 0, 11), "A chord could not be read.");
  need(typeof v.quality === "string" && QUALITIES.has(v.quality), "A chord has a type Fern Chord does not know.");
  return { root: v.root, quality: v.quality, bass: v.bass };
}

/** Returns a clean copy with only the fields of the contract, or throws a bad request. */
export function checkEdits(v: unknown): ChartEdits {
  need(isObject(v) && v.schemaVersion === 1, "These edits could not be read.");
  need(isInt(v.revision, 0, Number.MAX_SAFE_INTEGER - 1), "These edits do not say which version they replace.");
  need(typeof v.includeVocals === "boolean", "The vocals switch must be on or off.");

  const overrides = list(v.overrides, "chord edits", (o): ChordOverride => {
    need(isText(o.id, 100) && isOneOf(o.lane, LANES) && isOneOf(o.origin, ORIGINS), "A chord edit could not be read.");
    return { id: o.id, lane: o.lane, ...span(o, "A chord edit"), chord: chordOf(o.chord), origin: o.origin };
  });
  const byLane = overrides.toSorted((a, b) => a.lane.localeCompare(b.lane) || a.start - b.start);
  for (const [i, o] of byLane.entries()) {
    const before = byLane[i - 1];
    need(before?.lane !== o.lane || before.end <= o.start + 0.001, "Two chord edits in one lane overlap.");
  }

  const meters = list(v.meters, "time signatures", (m): MeterRegion => {
    need(isTime(m.start) && isInt(m.beatsPerBar, 1, 64) && isOneOf(m.beatUnit, [2, 4, 8, 16] as const), "A time signature could not be read.");
    return { start: m.start, beatsPerBar: m.beatsPerBar, beatUnit: m.beatUnit };
  });
  const beats = v.beats;
  need(
    beats === null ||
      (Array.isArray(beats) && beats.length <= MAX_ITEMS && beats.every((b, i) => isTime(b) && (i === 0 || b > beats[i - 1]))),
    "The beats must be times in rising order.",
  );
  const keys =
    v.keys === null
      ? null
      : list(v.keys, "keys", (k): KeyRegion => {
          need(isInt(k.tonic, 0, 11) && isOneOf(k.mode, ["major", "minor"] as const), "A key could not be read.");
          need(k.spelling === undefined || isOneOf(k.spelling, ["sharp", "flat"] as const), "A key could not be read.");
          return { ...span(k, "A key"), tonic: k.tonic, mode: k.mode, ...(k.spelling && { spelling: k.spelling }) };
        });
  const sections = list(v.sections, "sections", (s): Section => {
    need(isText(s.id, 100) && isText(s.label, 200), "A section could not be read.");
    return { id: s.id, ...span(s, "A section"), label: s.label };
  });
  const { lanes } = v;
  need(
    lanes === undefined || (isObject(lanes) && Object.entries(lanes).every(([name, on]) => isOneOf(name, INSTRUMENTS) && typeof on === "boolean")),
    "The choice of instruments could not be read.",
  );
  return { schemaVersion: 1, revision: v.revision, includeVocals: v.includeVocals, overrides, meters, beats, keys, sections, ...(lanes && { lanes }) };
}

function viewOf(v: unknown, current: ViewSettings): ViewSettings {
  need(isObject(v), "The view settings could not be read.");
  const view = { ...current, ...v };
  need(isOneOf(view.detail, DETAILS), "The detail level must be simple, standard or deep.");
  need(isInt(view.transpose, -12, 12), "A song can be transposed by up to 12 semitones either way.");
  need(isInt(view.capo, 0, 11), "The capo can be on frets 0 to 11.");
  return { detail: view.detail, transpose: view.transpose, capo: view.capo };
}

const MAX_TITLE = 200;
/** Control characters, and marks that make text run in another direction. */
const INVISIBLE = /[\p{Cc}\u200e\u200f\u202a-\u202e\u2066-\u2069]/gu;
const tidy = (text: string) => [...text.toWellFormed().replace(INVISIBLE, " ").replace(/\s+/g, " ").trim()].slice(0, MAX_TITLE).join("").trim();

export interface ProjectPatch {
  title?: string;
  saved?: boolean;
  /** Fields left out keep their value. */
  view?: unknown;
}

export function checkPatch(v: unknown): ProjectPatch {
  need(isObject(v) && ["title", "saved", "view"].some((k) => k in v), "There is nothing to change in this request.");
  const patch: ProjectPatch = {};
  if ("title" in v) {
    need(typeof v.title === "string", "The title must be text.");
    patch.title = tidy(v.title);
    if (!patch.title) throw badRequest("The title is empty.", "Type a title, then save again.");
  }
  if ("saved" in v) {
    need(typeof v.saved === "boolean", "A song is either saved or not saved.");
    patch.saved = v.saved;
  }
  if ("view" in v) patch.view = v.view;
  return patch;
}

export function applyPatch(record: ProjectRecord, patch: ProjectPatch, now: string): ProjectRecord {
  const { meta } = record;
  const saved = patch.saved ?? meta.saved;
  return {
    ...record,
    unsavedSince: meta.saved && !saved ? now : record.unsavedSince,
    meta: {
      ...meta,
      title: patch.title ?? meta.title,
      saved,
      view: "view" in patch ? viewOf(patch.view, meta.view) : meta.view,
      updatedAt: now,
    },
  };
}

/** The name of the uploaded file is only ever used as a title. */
export function titleFrom(header: string | null): string {
  let name = "";
  try {
    name = decodeURIComponent(header ?? "");
  } catch {
    // A name that cannot be read is no reason to refuse the song.
  }
  const base = name.split(/[\\/]/).at(-1) ?? "";
  return tidy(base.replace(/\.[a-z0-9]{1,5}$/i, "")) || "Untitled song";
}

/** Throws when a stored project is not whole. */
export function checkRecord(v: unknown, id: string): ProjectRecord {
  const whole = (ok: boolean) => {
    if (!ok) throw new Error("project.json is not complete");
  };
  whole(isObject(v) && isObject(v.meta));
  const record = v as unknown as ProjectRecord;
  const { meta, source } = record;
  whole(meta.schemaVersion === 1 && meta.id === id && typeof meta.title === "string" && ["audio", "demo"].includes(meta.kind));
  whole(isDate(meta.createdAt) && isDate(meta.updatedAt) && isDate(record.unsavedSince));
  whole(meta.durationSec === null || isTime(meta.durationSec));
  whole(typeof meta.saved === "boolean" && typeof meta.audioAvailable === "boolean" && typeof record.deleted === "boolean");
  whole(isObject(meta.job) && isOneOf(meta.job.stage, STAGES) && isObject(meta.view) && isOneOf(meta.view.detail, DETAILS));
  whole(typeof meta.job.sketchReady === "boolean" && typeof meta.job.fullReady === "boolean");
  whole(meta.warning == null || (typeof meta.warning.what === "string" && typeof meta.warning.next === "string"));
  whole(source === null || (isObject(source) && isOneOf(source.file, ["source.mp3", "source.wav"] as const)));
  whole(record.sha256 === null || typeof record.sha256 === "string");
  whole(Number.isInteger(record.interruptions));
  return record;
}

/** Looser than checkEdits, so that a later change to the chord vocabulary never costs anyone their edits. */
export function checkStoredEdits(v: unknown): ChartEdits {
  const whole =
    isObject(v) && isInt(v.revision, 0, Number.MAX_SAFE_INTEGER) && [v.overrides, v.meters, v.sections].every((part) => Array.isArray(part));
  if (!whole) throw new Error("edits.json is not complete");
  return v as unknown as ChartEdits;
}
