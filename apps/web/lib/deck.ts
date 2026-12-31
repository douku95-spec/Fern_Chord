import type { StemName } from "../../../contracts/evidence.ts";
import type { PlaybackManifest } from "../../../contracts/project.ts";
import { takeAudioFocus } from "./audio-focus.ts";
import { SongPlayer, type PlayerState, type TrackName, type TrackSetting } from "./audio/song-player.ts";
import type { Stretch } from "./selection.ts";

/** Frames that go on after the last movement: the sound still in the speakers when pause is pressed. */
const SETTLE_FRAMES = 20;

/**
 * The player as the screens see it: always there, with or without a song to
 * play, and with a clock they can follow frame by frame. Without audio it still
 * holds a place in the song.
 */
export class Deck {
  #player: SongPlayer | null = null;
  #silent: PlayerState = new SongPlayer().state;
  #place = 0;
  /** How the song was set up when it was closed, for when it is opened with other sound. */
  #before: PlayerState | null = null;
  #frames = new Set<() => void>();
  #states = new Set<() => void>();
  #frame = 0;
  #still = 0;
  #seen = -1;
  #release: (() => void) | null = null;

  /** Opens a song. Returns the way to close it again. */
  open(playback: PlaybackManifest, hidden: readonly StemName[], urlFor: (track: TrackName, index: number) => string): () => void {
    const player = new SongPlayer();
    this.#player = player;
    player.subscribe(() => this.#changed());
    player.load(playback, urlFor);
    player.setHiddenStems(hidden);
    if (this.#before) {
      const { speed, volume, loop, tracks } = this.#before;
      player.setSpeed(speed);
      player.setVolume(volume);
      for (const stem of Object.keys(tracks) as StemName[]) player.setTrack(stem, tracks[stem]);
      player.setLoop(loop);
    }
    if (this.#place) player.seek(this.#place);
    // Someone who is practising to the song goes on hearing it.
    if (this.#before?.playing) this.play();
    this.#changed();
    return () => {
      if (this.#player !== player) return;
      this.#place = player.position();
      this.#before = player.state;
      this.#player = null;
      player.dispose();
      this.#changed();
    };
  }

  state = (): PlayerState => this.#player?.state ?? this.#silent;

  /** Seconds. */
  time = (): number => this.#player?.position() ?? this.#place;

  playing = (): boolean => this.state().playing;

  /** Calls back on every frame while the playhead moves, and once after a jump. */
  onFrame = (listener: () => void): (() => void) => {
    this.#frames.add(listener);
    this.#run();
    return () => this.#frames.delete(listener);
  };

  onState = (listener: () => void): (() => void) => {
    this.#states.add(listener);
    return () => this.#states.delete(listener);
  };

  #changed() {
    if (!this.state().playing) {
      this.#release?.();
      this.#release = null;
    }
    this.#states.forEach((l) => l());
    this.#run();
  }

  #run() {
    this.#still = 0;
    if (this.#frame || this.#frames.size === 0) return;
    const step = () => {
      this.#frame = 0;
      const now = this.time();
      if (now !== this.#seen) this.#still = 0;
      else if (!this.playing()) this.#still++;
      this.#seen = now;
      this.#frames.forEach((l) => l());
      if (this.#still < SETTLE_FRAMES && this.#frames.size > 0) this.#frame = requestAnimationFrame(step);
    };
    this.#frame = requestAnimationFrame(step);
  }

  /** Call it straight from a click or key press. */
  play = (): void => {
    const player = this.#player;
    if (!player || player.state.playing) return;
    this.#release?.();
    this.#release = takeAudioFocus(() => player.pause());
    player.play();
  };

  toggle = (): void => {
    if (this.playing()) this.#player?.pause();
    else this.play();
  };

  seek = (seconds: number): void => {
    this.#place = Math.max(0, seconds);
    this.#player?.seek(seconds);
    this.#run();
  };

  setLoop = (range: Stretch | null): void => {
    this.#player?.setLoop(range);
    this.#run();
  };

  setSpeed = (rate: number): void => this.#player?.setSpeed(rate);
  setVolume = (volume: number): void => this.#player?.setVolume(volume);
  setTrack = (stem: StemName, change: Partial<TrackSetting>): void => this.#player?.setTrack(stem, change);

  /** The second pass brought stems. Playback goes on. */
  update(playback: PlaybackManifest, hidden: readonly StemName[]): void {
    this.#player?.update(playback);
    this.#player?.setHiddenStems(hidden);
  }
}
