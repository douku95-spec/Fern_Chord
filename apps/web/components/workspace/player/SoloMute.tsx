import type { StemName } from "../../../../../contracts/evidence.ts";
import type { Deck } from "../../../lib/deck.ts";
import { STEM_NAME } from "../../../lib/shown.ts";
import { usePlayer } from "../useWorkspace.ts";
import s from "./PlayerBar.module.css";

/** Two small toggles, in the lane of an instrument and in the mixer. */
export function SoloMute({ deck, stem }: { deck: Deck; stem: StemName }) {
  const { tracks, stems } = usePlayer(deck);
  if (!stems.includes(stem)) return null;
  const { solo, muted } = tracks[stem];
  const name = STEM_NAME[stem];
  return (
    <span className={s.soloMute}>
      <button type="button" aria-pressed={solo} aria-label={`Solo ${name}`} title={`Solo ${name}`} data-kind="solo" onClick={() => deck.setTrack(stem, { solo: !solo })}>
        S
      </button>
      <button type="button" aria-pressed={muted} aria-label={`Mute ${name}`} title={`Mute ${name}`} data-kind="mute" onClick={() => deck.setTrack(stem, { muted: !muted })}>
        M
      </button>
    </span>
  );
}
