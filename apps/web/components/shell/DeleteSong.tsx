"use client";

import type { ProjectMeta, UserError } from "../../../../contracts/project.ts";
import { announce } from "./announce.ts";
import { Confirm } from "./Dialog.tsx";
import { isActive } from "./progress.ts";
import { errorOf, removeSong } from "./songs.ts";

interface Props {
  song: ProjectMeta;
  onClose: () => void;
  onDeleted?: () => void;
  onError: (error: UserError) => void;
}

/** Says what is lost before anything is. */
export function DeleteSong({ song, onClose, onDeleted, onError }: Props) {
  const running = isActive(song.job);
  const title = <bdi>{song.title}</bdi>;
  const remove = async () => {
    try {
      await removeSong(song.id);
      announce(`${song.title} was deleted.`);
      onDeleted?.();
    } catch (cause) {
      onError(errorOf(cause));
    }
  };
  return (
    <Confirm
      title={running ? <>Stop and delete “{title}”?</> : <>Delete “{title}”?</>}
      yes={running ? "Stop and delete" : "Delete song"}
      no="Keep song"
      onYes={remove}
      onClose={onClose}
    >
      <p>
        {song.kind === "demo"
          ? "The demo song, its chart and any changes you made to it are deleted, and it does not come back."
          : `Fern Chord deletes ${song.audioAvailable ? "its copy of the recording, " : ""}the chart and any changes you made to it. You cannot undo this.`}
      </p>
      {song.kind === "audio" && song.audioAvailable && <p>The file you added stays where it is.</p>}
    </Confirm>
  );
}
