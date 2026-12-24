"""Stage 5: notes of each pitched stem, with Basic Pitch's ONNX model on the CPU."""

import logging
from pathlib import Path

import numpy as np

MODEL = "basic-pitch 0.4.0 onnx"
BATCH = 16

# Hz. Basic Pitch hears nothing below A0 (27.5 Hz), so a low B on a five-string bass just fits.
RANGES = {
    "bass": (27.5, 400.0),
    "guitar": (60.0, 1400.0),
    "piano": (None, None),
    "other": (None, None),
    "vocals": (65.0, 1400.0),
}


def session():
    import onnxruntime as ort

    # basic-pitch warns about every other runtime it could have used.
    logging.disable(logging.WARNING)
    try:
        from basic_pitch import ICASSP_2022_MODEL_PATH
    finally:
        logging.disable(logging.NOTSET)

    path = Path(ICASSP_2022_MODEL_PATH)
    return ort.InferenceSession(str(path.with_name("nmp.onnx")), providers=["CPUExecutionProvider"])


def transcribe(run, y: np.ndarray, stem: str, progress=lambda fraction: None) -> list[dict]:
    """Basic Pitch's own steps and default thresholds, on audio already at 22.05 kHz mono."""
    from basic_pitch.constants import AUDIO_N_SAMPLES, AUDIO_SAMPLE_RATE, FFT_HOP
    from basic_pitch.inference import unwrap_output, window_audio_file
    from basic_pitch.note_creation import model_frames_to_time

    from fern_worker.vendor.basic_pitch_notes import pick_notes

    overlap = 30
    hop = AUDIO_N_SAMPLES - overlap * FFT_HOP
    padded = np.concatenate([np.zeros(overlap * FFT_HOP // 2, np.float32), y.astype(np.float32)])
    windows = np.stack([w for w, _ in window_audio_file(padded, hop)])
    names = ["StatefulPartitionedCall:1", "StatefulPartitionedCall:2"]
    parts = []
    for i in range(0, len(windows), BATCH):
        progress(i / len(windows))
        parts.append(run.run(names, {"serving_default_input_2:0": windows[i : i + BATCH]}))
    progress(1.0)
    note, onset = (unwrap_output(np.concatenate(p), len(y), overlap) for p in zip(*parts))
    low, high = RANGES[stem]
    shortest = int(np.round(127.70 / 1000 * (AUDIO_SAMPLE_RATE / FFT_HOP)))
    events = pick_notes(note, onset, 0.5, 0.3, shortest, high, low)
    times = model_frames_to_time(len(note))
    seconds = len(y) / AUDIO_SAMPLE_RATE
    found = [
        {
            "start": round(max(0.0, float(times[a])), 3),
            "end": round(min(seconds, float(times[b])), 3),
            "midi": int(pitch),
            "velocity": round(min(1.0, float(amplitude)), 3),
        }
        for a, b, pitch, amplitude in events
    ]
    return sorted((n for n in found if n["end"] > n["start"]), key=lambda n: (n["start"], n["midi"]))


def transcribe_all(load, power: dict[str, np.ndarray], mix_power: np.ndarray, progress=lambda fraction: None) -> dict:
    """Notes for every pitched stem that is not silent, also the doubtful ones:
    `present` decides what is shown, and the combined chords may still use a quiet stem.
    `load(stem)` gives a stem as 22.05 kHz mono."""
    from fern_worker import presence

    run = session()
    sounding = [s for s in RANGES if presence.level(power[s], mix_power) >= presence.SILENT_DB]
    found: dict[str, list[dict]] = {s: [] for s in RANGES}
    for i, stem in enumerate(sounding):
        # The model takes most of a stem's time; turning its output into notes takes the rest.
        heard = transcribe(run, load(stem), stem, lambda share: progress((i + 0.8 * share) / len(sounding)))
        found[stem] = without_leftovers(without_harmonics(heard), power[stem], mix_power)
    return found


# Distance in semitones from a note to its 2nd, 3rd, 4th, 5th, 6th, 7th and 8th partial.
PARTIALS = (12, 19, 24, 28, 31, 34, 36)
# Chosen on the four dev songs: bass precision rose from 0.57 to 0.80 with no loss of recall.
WEAKER = 0.7
# A note is a leftover when its stem is this far below the mix for as long as the note lasts.
LEFTOVER_DB = -30.0
# The same against the whole song's level, for the reverb after the last chord.
FADED_DB = -40.0


def without_harmonics(notes: list[dict]) -> list[dict]:
    """Drop notes that are a partial of a clearly louder note sounding for at least half as long."""
    by_pitch: dict[int, list[dict]] = {}
    for n in notes:
        by_pitch.setdefault(n["midi"], []).append(n)

    def is_partial(n: dict) -> bool:
        half = (n["end"] - n["start"]) / 2
        return any(
            n["velocity"] < WEAKER * low["velocity"]
            and min(n["end"], low["end"]) - max(n["start"], low["start"]) >= half
            for step in PARTIALS
            for low in by_pitch.get(n["midi"] - step, ())
        )

    return [n for n in notes if not is_partial(n)]


def without_leftovers(notes: list[dict], power: np.ndarray, mix_power: np.ndarray) -> list[dict]:
    """Drop notes heard where the stem is next to silent. Basic Pitch levels its input, so it hears
    "notes" in the faintest remains of the other instruments."""
    from fern_worker.stems import BLOCK, SAMPLE_RATE

    per_second = SAMPLE_RATE / BLOCK
    clear = (power >= mix_power * 10 ** (LEFTOVER_DB / 10)) & (power >= mix_power.mean() * 10 ** (FADED_DB / 10))

    def is_heard(n: dict) -> bool:
        first = min(int(n["start"] * per_second), len(clear) - 1)
        return bool(clear[first : int(n["end"] * per_second) + 1].any())

    return [n for n in notes if is_heard(n)]
