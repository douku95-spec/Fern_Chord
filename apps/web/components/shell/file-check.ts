import type { UserError } from "../../../../contracts/project.ts";

/** The server's limit, server/config.ts. */
export const MAX_BYTES = 350_000_000;

/**
 * A first look, so that nobody waits for an answer that is clear already. The
 * server judges by the bytes, so a file whose name says nothing still goes there.
 */
export function checkFile({ name, size, type }: Pick<File, "name" | "size" | "type">): UserError | null {
  const ending = /\.(?=[^.]*[a-z])([^.\s]{1,10})$/i.exec(name)?.[1]?.toLowerCase();
  const isAudio = ending === undefined || ["mp3", "wav", "wave"].includes(ending) || /^audio\/(mpeg|mp3|(x-|vnd\.)?wave?)$/.test(type);
  if (!isAudio) return { code: "unsupported", what: `This is a .${ending} file. Fern Chord reads MP3 and WAV files.`, next: "Add an MP3 or WAV file." };
  if (size > MAX_BYTES) {
    return { code: "too-large", what: "This file is larger than 350 MB, which is the limit.", next: "Add a file of 350 MB or less. An MP3 is much smaller than a WAV." };
  }
  if (size === 0) return { code: "corrupt", what: "This file is empty.", next: "Play the file in a music player to check it, then add a good copy." };
  return null;
}

/** A browser hands over a dropped folder as an empty file. */
export const isFolder = (): UserError => ({
  code: "unsupported",
  what: "This is a folder, not a song.",
  next: "Open the folder, select the songs in it, and drop those here.",
});

export const unreadable = (): UserError => ({
  code: "corrupt",
  what: "This file could not be opened.",
  next: "Check that it is still in the same place, then choose it again.",
});
