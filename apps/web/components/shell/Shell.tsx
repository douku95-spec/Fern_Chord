"use client";

import { useRouter } from "next/navigation";
import type { ReactNode } from "react";
import { type Command, useCommands } from "../../lib/commands.ts";
import { changeSettings } from "../../lib/settings.ts";
import { setTheme, useTheme } from "../../lib/theme.ts";
import { CoachMarks } from "../CoachMarks.tsx";
import { Rail } from "../Rail.tsx";
import { chooseFiles, DropVeil } from "./AddSong.tsx";
import { announce, useAnnouncement } from "./announce.ts";
import { playHref } from "./Demo.tsx";
import { Notices } from "./Notices.tsx";
import { Palette } from "./Palette.tsx";
import s from "./Shell.module.css";
import { useSongs } from "./songs.ts";

function ShellCommands() {
  const router = useRouter();
  const other = useTheme() === "dark" ? "light" : "dark";
  const demo = useSongs().songs?.find((song) => song.kind === "demo");
  const commands: Command[] = [
    { id: "go-home", label: "Go to Home", group: "Go to", search: "start progress recent", run: () => router.push("/") },
    { id: "go-library", label: "Go to the library", group: "Go to", search: "songs all saved list search sort order delete remove rename save keep expire storage", run: () => router.push("/library") },
    { id: "go-settings", label: "Go to Settings", group: "Go to", search: "instrument guitar bass piano tuning strings notation symbols detail theme preferences options", run: () => router.push("/settings") },
    { id: "add-song", label: "Add a song", group: "Go to", search: "new upload import open file mp3 wav recording", run: chooseFiles },
    { id: "theme", label: `Use the ${other} theme`, group: "Settings", search: "colour color mode dark light", run: () => setTheme(other) },
    {
      id: "hints",
      label: "Show the hints again",
      group: "Settings",
      search: "help tour coach",
      run: () => {
        changeSettings({ hintsSeen: false });
        announce("The hints appear on the next song page.");
      },
    },
  ];
  if (demo) commands.splice(4, 0, { id: "play-demo", label: "Play the demo song", group: "Go to", search: demo.title, run: () => router.push(playHref(demo.id)) });
  useCommands(commands);
  return null;
}

function LiveRegion() {
  return (
    <div className="vh" role="status">
      {useAnnouncement()}
    </div>
  );
}

/** What stays while the pages change. Each page renders its own <main>. */
export function Shell({ children }: { children: ReactNode }) {
  return (
    <div className={s.shell}>
      <a className={s.skip} href="#content">
        Skip to the page
      </a>
      <Rail />
      {/* They float, but come before the page in the order of the Tab key. */}
      <CoachMarks />
      <div id="content" tabIndex={-1} className={s.content}>
        {children}
      </div>
      <ShellCommands />
      <Palette />
      <Notices />
      <DropVeil />
      <LiveRegion />
    </div>
  );
}
