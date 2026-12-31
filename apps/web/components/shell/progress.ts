import type { JobStage, JobState } from "../../../../contracts/project.ts";

/** The stages as the user sees them, in order. */
export const STAGES = ["Decoding", "Finding the beat", "Sketching chords", "Separating stems", "Reading instruments"] as const;

const STAGE_AT: Partial<Record<JobStage, number>> = { decode: 0, rhythm: 1, sketch: 2, stems: 3, notes: 4, store: 4, done: 5 };
/** Where each stage begins on the way to a finished chart, from the times of real runs. */
const BEGINS = [0, 0.06, 0.24, 0.32, 0.68, 1];

export const isActive = (job: JobState) => job.stage !== "done" && job.stage !== "failed";

/** Ended by the person, with a sketch to go on with. It rests, and nothing is wrong. */
export const isStopped = (job: JobState) => job.stage === "failed" && job.error?.code === "stopped";

/** Place of the running stage in STAGES, 5 when all are done, or null when none is running. */
export const stageIndex = (job: JobState): number | null => STAGE_AT[job.stage] ?? null;

/** 0 to 1 over the whole analysis. */
export function growth(job: JobState): number {
  if (job.stage === "failed") return job.sketchReady ? BEGINS[3]! : 0;
  const at = stageIndex(job);
  if (at === null) return 0;
  if (at === STAGES.length) return 1;
  const within = job.stage === "store" ? 1 : (job.fraction ?? 0);
  return BEGINS[at]! + (BEGINS[at + 1]! - BEGINS[at]!) * Math.min(1, Math.max(0, within));
}

export function stageText(job: JobState): string {
  if (job.stage === "queued") return "Waiting for its turn";
  if (job.stage === "failed") return "Stopped";
  if (job.stage === "done") return "Finished";
  return STAGES[stageIndex(job)!]!;
}
