"""Listens back to the rendered audio and compares it with the truth files.

Independent of compose.py and render.py: it only reads what is on disk.
"""
import json
import sys
from pathlib import Path

import numpy as np
import soundfile as sf

from chords import tones

HERE = Path(__file__).resolve().parent


def spectrum_pitch(x, rate, lo, hi):
    """Strongest harmonic pitch (MIDI, fractional) by summed harmonics."""
    n = 1 << 17
    mag = np.abs(np.fft.rfft(x * np.hanning(len(x)), n))
    midi = np.arange(lo, hi, 0.05)
    hz = 440 * 2 ** ((midi - 69) / 12)
    score = sum(mag[np.clip(np.round(hz * k * n / rate).astype(int), 0, len(mag) - 1)] / k for k in (1, 2, 3, 4))
    return midi[int(np.argmax(score))]


def onset_lag(x, rate, starts):
    """Median delay from a written note start to the energy rise that follows."""
    hop = rate // 1000
    env = np.sqrt(np.convolve((x ** 2)[: len(x) // hop * hop].reshape(-1, hop).mean(axis=1), np.ones(5) / 5, "same"))
    rise = np.maximum(0, np.diff(env))
    lags = []
    for s in starts:
        i = int(s * 1000)
        window = rise[max(0, i - 30):i + 60]
        if len(window) == 90 and window.max() > rise.max() * 0.05:
            lags.append(int(np.argmax(window)) - 30)
    return float(np.median(lags)) if lags else float("nan")


def check(truth_path):
    truth = json.loads(truth_path.read_text(encoding="utf-8"))
    audio = (truth_path.parent / truth["audio"]).resolve()
    mix, rate = sf.read(audio, dtype="float32")
    stems = {p.stem: sf.read(p, dtype="float32")[0] for p in sorted((audio.parent / "stems").glob("*.flac"))}
    total = sum(stems.values())
    residual = 10 * np.log10(np.mean((mix - total) ** 2) / np.mean(mix ** 2))
    bass = stems["bass"].mean(axis=1)
    right = n = 0
    cents = []
    for note in truth["notes"]["bass"]:
        a, b = int((note["start"] + 0.04) * rate), int(min(note["end"], note["start"] + 0.45) * rate)
        if b - a < rate * 0.12:
            continue
        heard = spectrum_pitch(bass[a:b], rate, 26, 56)
        right += round(heard) % 12 == note["midi"] % 12
        n += 1
        if abs(heard - note["midi"]) < 0.5:
            cents.append(100 * (heard - note["midi"]))
    # Share of the harmony's energy that falls on the label's own notes.
    harmony = sum(stems[s].mean(axis=1) for s in stems if s not in ("drums", "vocals"))
    shares, wins = [], []
    size = 1 << 17
    freqs = np.fft.rfftfreq(size, 1 / rate)
    band = (freqs > 60) & (freqs < 1000)
    pcs = np.round(69 + 12 * np.log2(freqs[band] / 440)).astype(int) % 12
    for c in truth["chords"]:
        if not c["chord"]:
            continue
        a, b = int(c["start"] * rate), int(c["end"] * rate)
        mag = np.abs(np.fft.rfft(harmony[a:b][:size] * np.hanning(min(size, b - a)), size))[band] ** 2
        chroma = np.bincount(pcs, mag, 12)
        label = list(tones(c["chord"]) | {c["chord"]["bass"]})
        share = [chroma[[(t + k) % 12 for t in label]].sum() / chroma.sum() for k in range(12)]
        shares.append(share[0])
        # The label should explain the sound better than itself moved to any other key.
        wins.append(share[0] >= max(share[1:]) - 1e-6)
    lag = onset_lag(bass, rate, [x["start"] for x in truth["notes"]["bass"]])
    result = {"id": truth["id"], "stemsVsMixDb": round(float(residual), 1), "bassNotesHeard": f"{right}/{n}",
              "bassCents": round(float(np.median(cents)), 1), "bassLagMs": lag,
              "energyOnLabelTones": round(float(np.mean(shares)), 3), "labelBeatsTranspositions": round(float(np.mean(wins)), 3),
              "peak": round(float(np.abs(mix).max()), 3), "mixRmsDb": round(float(10 * np.log10(np.mean(mix ** 2))), 1),
              "stems": {k: round(float(10 * np.log10(np.mean(v ** 2) / np.mean(mix ** 2))), 1) for k, v in stems.items()}}
    ok = residual < -45 and right / n > 0.9 and np.mean(wins) > 0.85
    return ok, result


if __name__ == "__main__":
    paths = sorted(p for split in ("dev", "test") for p in (HERE / "songs" / split).glob("*/truth.json"))
    if len(sys.argv) > 1:
        paths = [p for p in paths if sys.argv[1] in str(p)]
    results = [check(p) for p in paths]
    for ok, r in results:
        print("ok  " if ok else "FAIL", json.dumps(r))
    sys.exit(0 if all(ok for ok, _ in results) else 1)
