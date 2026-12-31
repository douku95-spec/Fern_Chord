import type { ProjectMeta } from "../../../../contracts/project.ts";
import { isActive } from "./progress.ts";

type Song = Pick<ProjectMeta, "kind" | "audioAvailable" | "job">;

export const canSave = (song: Song): boolean => song.kind === "audio" && song.audioAvailable;

export const canAnalyseAgain = (song: Song): boolean => canSave(song) && song.job.sketchReady && !isActive(song.job);

/** There is a chart to go back to. It may hold edits from the sketch on, so ending the analysis must not delete the song. */
export const canStop = (song: Song): boolean => song.job.sketchReady && isActive(song.job);
