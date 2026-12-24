"""Songs made with numpy: plucked chords, a bass line and drums, with every note known."""

from pathlib import Path

import numpy as np

RATE = 44100
# (Harte label, bass MIDI note, chord MIDI notes)
CHORDS = [
    ("C:maj", 36, [60, 64, 67, 72]),
    ("A:min", 33, [57, 60, 64, 69]),
    ("F:maj", 41, [53, 57, 60, 65]),
    ("G:7", 43, [55, 59, 62, 65]),
]


def tone(midi: float, seconds: float, decay: float, partials: int, seed: int = 0) -> np.ndarray:
    t = np.arange(int(seconds * RATE)) / RATE
    f = 440 * 2 ** ((midi - 69) / 12)
    phases = np.random.default_rng(seed).uniform(0, 2 * np.pi, partials + 1)
    x = sum(
        np.sin(2 * np.pi * f * k * t + phases[k]) * np.exp(-decay * k**0.5 * t) / k**1.2
        for k in range(1, partials + 1)
        if f * k < RATE / 2
    )
    fade = np.minimum(1, np.minimum(t / 0.004, (seconds - t) / 0.02))
    return x * fade


def song(bars: int, bpm: float = 100, cents: float = 0, drums: bool = True) -> tuple[np.ndarray, list[dict], list[dict]]:
    """Returns stereo audio, the chords, and the chord and bass notes. One chord a bar, 4/4."""
    beat = 60 / bpm
    out = np.zeros((int((bars * 4 * beat + 1) * RATE), 2))
    rng = np.random.default_rng(1)
    chords, notes = [], []

    def add(x, at, gain, pan=0.5):
        i = int(at * RATE)
        x = x[: len(out) - i] * gain
        out[i : i + len(x), 0] += x * (1 - pan)
        out[i : i + len(x), 1] += x * pan

    kick_t = np.arange(int(0.25 * RATE)) / RATE
    kick = np.sin(2 * np.pi * (50 * kick_t + 20 * (1 - np.exp(-kick_t * 30)) / 3)) * np.exp(-kick_t * 14)
    snare = rng.normal(size=int(0.18 * RATE)) * np.exp(-np.arange(int(0.18 * RATE)) / RATE * 25)
    hat = np.diff(rng.normal(size=int(0.05 * RATE) + 1)) * np.exp(-np.arange(int(0.05 * RATE)) / RATE * 90)
    for bar in range(bars):
        label, bass, voicing = CHORDS[bar % len(CHORDS)]
        start = bar * 4 * beat
        chords.append({"start": start, "end": start + 4 * beat, "label": label})
        for half in (0, 2):
            at = start + half * beat
            for i, midi in enumerate(voicing):
                add(tone(midi + cents / 100, 2 * beat * 0.98, 1.2, 12, midi), at + 0.008 * i, 0.12, 0.3)
                notes.append({"start": at, "end": at + 2 * beat, "midi": midi, "part": "chords"})
            add(tone(bass + cents / 100, 2 * beat * 0.95, 0.9, 6, bass), at, 0.3)
            notes.append({"start": at, "end": at + 2 * beat, "midi": bass, "part": "bass"})
        if drums:
            for b in range(4):
                at = start + b * beat
                add(kick if b % 2 == 0 else snare, at, 0.5 if b == 0 else 0.35 if b == 2 else 0.18)
                add(hat, at, 0.08, 0.7)
                add(hat, at + beat / 2, 0.05, 0.7)
    return (out / np.abs(out).max() * 0.8).astype(np.float32), chords, notes


def save(audio: np.ndarray, path: Path) -> Path:
    import soundfile as sf

    sf.write(str(path), audio, RATE)
    return path


if __name__ == "__main__":
    import sys

    save(song(int(sys.argv[2]))[0], Path(sys.argv[1]))
