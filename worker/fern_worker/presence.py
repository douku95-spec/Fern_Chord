"""Decide which stems hold a real instrument.

A separation model always returns every stem. When an instrument is missing, its stem holds
leftovers of the others. A stem counts as present when, somewhere in the song, it carries a fair
part of the sound for a stretch of 15 seconds, so an instrument that plays in one section only is
still found; and when its notes are not mostly copies of a louder stem.

What this cannot catch: the model sometimes puts whole passages of one instrument in the stem of
another, such as a clean guitar in "piano" or "other". That sounds exactly like an instrument.
"""

import numpy as np

from fern_worker.audio import SAMPLE_RATE
from fern_worker.stems import BLOCK, decibels

# Below this the stem is effectively silent.
SILENT_DB = -35.0
# A half second counts when the stem is this close to the mix at that moment.
AUDIBLE_DB = -10.0
# Drums are short hits between silences, and nothing else leaks into their stem as loudly.
AUDIBLE_DRUMS_DB = -20.0
STRETCH_SECONDS = 15
# Chosen on the dev songs and on mixes of their true stems with instruments left out.
STRETCH_SHARE = 0.45
# A pitched stem is bleed when more than this share of its sound copies a louder stem.
COPY_SHARE = 0.6


def level(power: np.ndarray, mix_power: np.ndarray) -> float:
    return round(decibels(float(power.mean()) / max(float(mix_power.mean()), 1e-12)), 1)


def is_active(power: np.ndarray, mix_power: np.ndarray, audible_db: float = AUDIBLE_DB) -> bool:
    if level(power, mix_power) < SILENT_DB:
        return False
    n = min(len(power), len(mix_power))
    loud = mix_power[:n] > mix_power.mean() * 1e-3
    audible = (power[:n] > mix_power[:n] * 10 ** (audible_db / 10))[loud]
    stretch = min(int(STRETCH_SECONDS * SAMPLE_RATE / BLOCK), len(audible))
    if stretch == 0:
        return False
    return bool(np.convolve(audible, np.ones(stretch) / stretch, "valid").max() >= STRETCH_SHARE)


def copied_share(notes: list[dict], louder: list[list[dict]]) -> float:
    """Share of a stem's note time, weighted by loudness, that a louder stem plays at the same pitch."""
    if not notes:
        return 1.0
    end = max(n["end"] for n in notes)
    step = 0.05
    size = int(end / step) + 2
    theirs = np.zeros((128, size), bool)
    for stem in louder:
        for n in stem:
            theirs[n["midi"], int(n["start"] / step) : int(n["end"] / step) + 1] = True
    total = copied = 0.0
    for n in notes:
        a, b = int(n["start"] / step), int(n["end"] / step) + 1
        total += (b - a) * n["velocity"]
        copied += theirs[n["midi"], a:b].sum() * n["velocity"]
    return float(copied / total)


def decide(power: dict[str, np.ndarray], mix_power: np.ndarray, notes: dict[str, list[dict]]) -> dict[str, dict]:
    levels = {s: level(p, mix_power) for s, p in power.items()}
    found = {}
    for stem, p in power.items():
        present = is_active(p, mix_power, AUDIBLE_DRUMS_DB if stem == "drums" else AUDIBLE_DB)
        if present and stem in notes and stem != "vocals":
            louder = [notes[s] for s in notes if s != stem and levels[s] > levels[stem]]
            present = bool(notes[stem]) and copied_share(notes[stem], louder) <= COPY_SHARE
        found[stem] = {"present": present, "relativeDb": levels[stem]}
    return found
