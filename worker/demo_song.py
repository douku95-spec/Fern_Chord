"""The demo song, written for Fern Chord. Run it through make_demo.py.

It shows the idea of the app in the first ten seconds: the guitar keeps playing the same Em7 while the
bass holds C and then E, so the band sounds Cmaj9 and then Em7. The benchmark's composer and
renderer turn it into audio; this file needs benchmark/.venv.
"""

import json
import sys
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parent.parent / "benchmark"))
import numpy as np  # noqa: E402
import soundfile as sf  # noqa: E402
from scipy.signal import cheby2, sosfiltfilt  # noqa: E402
from compose import Builder, Part, Section, Song  # noqa: E402
from render import render  # noqa: E402

TITLE = "Unfurling"

GUITAR = {
    "Em7": [52, 59, 62, 67],
    "Am7": [57, 60, 64, 67],
    "Gmaj7": [55, 59, 62, 66],
    "B7": [59, 66, 69, 75],
    "D": [62, 66, 69, 74],
    "Bm7": [59, 62, 66, 69],
}
# The band's chord: what the guitar plays, the bass note, and the piano's triad, which stays
# above the guitar so that both can be told apart.
BAND = {
    "Cmaj9": ("Em7", 36, [72, 76, 79]),
    "Em7": ("Em7", 40, [76, 79, 83]),
    "Am7": ("Am7", 33, [69, 72, 76]),
    "D9sus4": ("Am7", 38, [72, 76, 79]),
    "Gmaj7": ("Gmaj7", 43, [67, 71, 74]),
    "B7": ("B7", 35, [71, 75, 78]),
    "D": ("D", 38, [74, 78, 81]),
    "Bm7": ("Bm7", 35, [74, 78, 81]),
}
PICKING = [0, 2, 1, 3, 2, 1, 3, 2]

# (beat in the bar, length, note) for each bar; an empty bar rests.
VERSE = [
    [(1, .5, 67), (1.5, .5, 69), (2, 2, 71)],
    [(1, 1, 74), (2, 1, 71), (3, 1, 67)],
    [(1, .5, 69), (1.5, .5, 71), (2, 1.5, 72), (3.5, .5, 71)],
    [(0, 1.5, 69), (1.5, .5, 67), (2, 2, 64)],
    [(1, .5, 62), (1.5, .5, 64), (2, 1, 66), (3, 1, 67)],
    [(0, 2, 66), (2, 1, 69), (3, 1, 71)],
]
CHORUS = [
    [(0, 1.5, 76), (1.5, .5, 74), (2, 1, 71), (3, 1, 74)],
    [(0, 2, 69), (2, 1, 66), (3, 1, 69)],
    [(0, 1.5, 71), (1.5, .5, 69), (2, 2, 66)],
    [(0, 3, 67)],
    [(0, 1, 72), (1, 1, 71), (2, 2, 69)],
    [(0, 1.5, 67), (1.5, 2.5, 69)],
]
MELODY = [[]] * 4 + VERSE + CHORUS + [[(0, 5, 71)], []]

SOFT = {"lanes": {"hat": "xoxoxoxo", "kick": ["X....x..", "X...x..."], "rim": "..x...x."}, "vel": .72, "crash": False}
FULL = {"lanes": {"hat": "xoxoxoxo", "kick": ["X..x.x..", "X...x..x"], "snare": "..x...x.", "shaker": "o.o.o.o."}, "vel": .8, "fill": 6}


def song() -> Song:
    return Song(
        "demo", TITLE, "pop", "demo", 25,
        [Part("guitar", "guitar", 25, "comp", 1, -.18, .3, loose=.005, strum=.012), Part("piano", "piano", 0, "comp", 4, .2, .3),
         Part("bass", "bass", 33, "bass", 0, 0, .06), Part("voice", "vocals", 53, "lead", -1, .05, .5, late=.01),
         Part("kit", "drums", 0, "drums", -8, 0, .25)],
        [Section("intro", "4/4", 96, "G major", "Cmaj9 | % | Em7 | %"),
         Section("verse", "4/4", 96, "G major", "Cmaj9 | Em7 | Am7 | D9sus4 | Gmaj7 | B7", {"kit": SOFT}),
         Section("chorus", "4/4", 96, "G major", "Cmaj9 | D | Bm7 | Em7 | Am7 | D9sus4", {"kit": FULL}),
         Section("end", "4/4", (96, 84), "G major", "Cmaj9 | %")],
        drift=.004, hiss_db=-120,
    )


def play(builder: Builder) -> None:
    rng = builder.rng("demo")
    last = len(builder.bars) - 2
    for i, ((q, _, _, section), tune) in enumerate(zip(builder.bars, MELODY)):
        shape, bass, triad = BAND[builder.span_at(q).symbol]
        shape = GUITAR[shape]
        chorus = section == 2
        if i == last:
            for k, midi in enumerate(shape):
                builder.add(q + k * .12, 7.5, midi, .6, "guitar", "chord", k)
            for k, midi in enumerate(triad):
                builder.add(q, 7.5, midi, .55, "piano", "chord", k)
            builder.add(q, 7.5, bass, .7, "bass", "chord")
        elif i < last:
            if chorus:
                # The piano takes over the movement, and the guitar strums under it.
                for at in (0, 2):
                    for k, midi in enumerate(shape):
                        builder.add(q + at, 1.95, midi, .5 + rng.normal(0, .02), "guitar", "chord", k)
                for at, level in ((0, .6), (1, .48), (2, .56), (3, .48)):
                    for k, midi in enumerate(triad):
                        builder.add(q + at, .95, midi, level + rng.normal(0, .02), "piano", "chord", k)
            else:
                for k, voice in enumerate(PICKING):
                    accent = .1 if k in (0, 4) else 0
                    builder.add(q + k / 2, 4 - k / 2, shape[voice], .56 + accent + rng.normal(0, .03), "guitar", "chord")
            line = ((0, 3.9),) if section == 0 else ((0, 1.45), (1.5, .45), (2, 1.45), (3.5, .45)) if chorus else ((0, 2.4), (2.5, 1.4))
            for at, length in line:
                builder.add(q + at, length, bass, (.8 if at == 0 else .66) + rng.normal(0, .02), "bass", "chord")
        for at, length, midi in tune:
            builder.add(q + at, length * .95, midi, .62 + rng.normal(0, .03), "voice", "lead")


def finish(path: Path) -> None:
    """Fade out the last chord. Take away what lies above 14 kHz, and a little of the level:
    both make the player's files smaller."""
    x, rate = sf.read(path)
    x = sosfiltfilt(cheby2(8, 60, 14000, fs=rate, output="sos"), x[: -rate // 2], axis=0)
    fade = 3 * rate
    x[-fade:] *= np.cos(np.linspace(0, np.pi / 2, fade))[:, None] ** 2
    sf.write(path, x / np.abs(x).max() * .64, rate, subtype="PCM_16")


if __name__ == "__main__":
    out = Path(sys.argv[1])
    builder = Builder(song())
    play(builder)
    builder.play()
    truth = builder.truth("mix.wav")
    render(builder, out, out / "work")
    finish(out / "mix.wav")
    (out / "truth.json").write_text(json.dumps(truth), encoding="utf-8")
