"""Stage 2: beats, downbeats, tempo and beats per bar, with Beat This!."""

from collections import Counter
from itertools import count

import numpy as np

from fern_worker import gpu, weights
from fern_worker.audio import ANALYSIS_RATE

MODEL = "beat-this 1.1.0 final0"


def analyse(y: np.ndarray, progress=lambda fraction: None) -> dict:
    from beat_this.inference import Audio2Beats

    tracker = Audio2Beats(checkpoint_path=str(weights.ensure("beat-this-final0")), device=gpu.device())
    # Beat This! takes 50 frames a second, 1488 new ones at a time.
    pieces = max(1, int(np.ceil(len(y) / ANALYSIS_RATE * 50 / 1488)))
    started = count()
    tracker.model.register_forward_pre_hook(lambda *_: progress(min(1.0, next(started) / pieces)))
    beats, downbeats = tracker(y, ANALYSIS_RATE)
    return beat_map(np.asarray(beats, float), np.asarray(downbeats, float))


def beat_map(beats: np.ndarray, downbeats: np.ndarray) -> dict:
    """Number the beats. Bars that are a whole multiple of the usual length had a missed downbeat.

    In fast odd meters the model can call every beat a downbeat. That says nothing about bars,
    so four beats are assumed and `clearBars` is false."""
    first = [int(np.argmin(np.abs(beats - d))) for d in downbeats] if len(beats) else []
    first = sorted(set(first))
    lengths = [b - a for a, b in zip(first, first[1:])]
    per_bar = Counter(lengths).most_common(1)[0][0] if lengths else 4
    clear = bool(first) and per_bar > 1
    if not clear:
        first, per_bar = first[:1], 4

    numbers = []
    for i in range(len(beats)):
        starts = [f for f in first if f <= i]
        if not starts:
            # Pickup beats count back from the first downbeat.
            to_go = (first[0] - i) if first else -i
            numbers.append((-to_go) % per_bar + 1)
            continue
        start = starts[-1]
        later = [f for f in first if f > i]
        length = later[0] - start if later else per_bar
        wrap = per_bar if length % per_bar == 0 else length
        numbers.append((i - start) % wrap + 1)

    return {
        "beats": [{"time": round(float(t), 3), "beatInBar": n} for t, n in zip(beats, numbers)],
        "tempoBpm": tempo(beats),
        "beatsPerBar": per_bar,
        "clearBars": clear,
    }


def tempo(beats: np.ndarray) -> float:
    """Mean beat length among typical beats: beats sit on a 20 ms grid, so a median alone is coarse."""
    if len(beats) < 2:
        return 0.0
    gaps = np.diff(beats)
    middle = np.median(gaps)
    typical = gaps[np.abs(gaps - middle) < 0.15 * middle]
    # Between a few uneven beats, none need be close to the middle.
    return round(60 / float(typical.mean() if len(typical) else middle), 2)
