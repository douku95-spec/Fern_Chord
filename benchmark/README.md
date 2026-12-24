# Benchmark

Decides whether Fern Chord names chords well enough. It runs songs with known chords through the worker and the theory engine and compares the result with BTC and lv-chordia on the same songs.

## Run it

From this folder:

```
.venv/Scripts/python make_songs.py            build the synthetic songs (about 4 minutes)
.venv/Scripts/python run.py --split dev       score the dev songs
.venv/Scripts/python run.py --split test      score the held-out songs; every run is logged
.venv/Scripts/python run.py --split timing    speed, on the 4-minute song
.venv/Scripts/python run.py --split dev --oracle   naming only: true notes in, no audio
.venv/Scripts/python -m pytest tests          check the benchmark itself
```

Reports go to `results/`. Tune on dev only. Each look at test makes it a little less held out.

The dev songs are written in `songs.py`. The held-out songs are in `songs_heldout.py`: do not open it while working on the worker or the theory engine.

**Exposure log.** The gate run of 25 December 2026 (`results/20261225-023230-test.md`) came before any exposure. Later that day the worker agent saw the chord sheet of `test-jazz-1` by accident, and changed nothing because of it. Report later test results both with and without that song.

First time only: `uv venv --python 3.11 .venv`, `uv pip install -r requirements.txt`, then put [FluidSynth 2.6.4](https://github.com/FluidSynth/fluidsynth/releases/tag/v2.6.4) (`win10-x64-cpp11`) in `assets/fluidsynth/` and [MuseScore_General.sf3](https://ftp.osuosl.org/pub/musescore/soundfont/MuseScore_General/) (MIT licence) in `assets/soundfont/`.

## Add your own songs

The PRD asks for 20 songs, 5 per genre: jazz, prog, math and pop. Mark one per genre as `split: dev` and leave the rest on test.

1. Make a folder: `songs/owner/<short-name>/`.
2. Put the MP3 or WAV in it. Audio is ignored by git.
3. Copy `songs/owner/EXAMPLE-labels.txt` into it as `labels.txt` and edit it.
4. Run `.venv/Scripts/python owner.py`. It reports mistakes by line and warns when a time looks wrong.
5. Score with `run.py --split test --origin owner`.

### The label file

```
title: Example Tune
lens: jazz
audio: song.mp3
key: C minor
meter: 4/4

0:12.40 | Cm9 | F13 | Bbmaj9 | % |
0:20.05 | Ebmaj9 | Am7b5 D7alt=D7b9b13 | Gm9 | <Gm6 |
0:27.80 end
```

- **Time.** A line may start with the time of its first beat. The first line needs one. Four bars per line with a time on each is a good habit; bars in between are spaced evenly, so add times where the tempo moves.
- **Bars.** `|` separates bars. Chords in a bar share it equally; `Cm7:3 F7:1` gives them beats. `%` repeats the bar before.
- **Alternates.** `C6=Am7/C` accepts both. Names with exactly the same notes and bass are added for you, so list only readings you would argue for.
- **Early chords.** `<Gm6` starts half a beat before its place.
- **No chord.** `N.C.`
- **Changes.** Put a new `key:` or `meter:` line before the bars it applies to. `meter: 7/8` counts seven beats to the bar.
- **The end.** The last line gives the time the last bar ends.
- `//` starts a comment, and `[Verse]` lines are ignored.

Write what the band plays without the singer, with full extensions, over the bass note you hear. Common spellings work: `Cmaj7`, `CM7`, `CΔ7`, `C-7`, `Cø`.
