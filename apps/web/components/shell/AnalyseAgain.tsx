"use client";

import type { ProjectMeta, UserError } from "../../../../contracts/project.ts";
import { announce } from "./announce.ts";
import { Confirm } from "./Dialog.tsx";
import { analyseSong, errorOf } from "./songs.ts";

interface Props {
  song: ProjectMeta;
  onClose: () => void;
  onStarted?: () => void;
  onError: (error: UserError) => void;
}

/** Says what stays before the work begins. */
export function AnalyseAgain({ song, onClose, onStarted, onError }: Props) {
  const start = async () => {
    try {
      await analyseSong(song.id);
      announce(`${song.title} is analysed again.`);
      onStarted?.();
    } catch (cause) {
      onError(errorOf(cause));
    }
  };
  return (
    <Confirm
      title={
        <>
          Analyse “<bdi>{song.title}</bdi>” again?
        </>
      }
      yes="Analyse again"
      no="Not now"
      isHarmless
      onYes={start}
      onClose={onClose}
    >
      <p>Your edits stay, and the {song.job.fullReady ? "chart" : "sketch"} you have stays until the new one is whole.</p>
    </Confirm>
  );
}
