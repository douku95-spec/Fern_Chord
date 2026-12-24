"""Basic Pitch's step from model output to notes, fast enough for long songs.

After output_to_notes_polyphonic in basic-pitch 0.4.0 by Spotify (Apache-2.0). The original looks
through the whole song again for every note it finds, so its time grows with the square of the
length. This version remembers the loudest value of each frame and gives the same notes.
"""

import numpy as np
import scipy.signal
from basic_pitch.note_creation import MIDI_OFFSET, constrain_frequency, get_infered_onsets

ENERGY_TOL = 11


def pick_notes(frames: np.ndarray, onsets: np.ndarray, onset_thresh: float, frame_thresh: float, min_note_len: int,
               max_freq: float | None, min_freq: float | None) -> list[tuple[int, int, int, float]]:
    """(first frame, last frame, MIDI pitch, amplitude) for each note."""
    n_frames = len(frames)
    onsets, frames = constrain_frequency(onsets, frames, max_freq, min_freq)
    onsets = get_infered_onsets(onsets, frames)
    peaks = np.zeros(onsets.shape)
    at = scipy.signal.argrelmax(onsets, axis=0)
    peaks[at] = onsets[at]

    energy = np.array(frames, dtype=np.float64)
    found = []

    for start, freq in zip(*(index[::-1].tolist() for index in np.where(peaks >= onset_thresh))):
        if start >= n_frames - 1:
            continue
        i, quiet = start + 1, 0
        while i < n_frames - 1 and quiet < ENERGY_TOL:
            quiet = quiet + 1 if energy[i, freq] < frame_thresh else 0
            i += 1
        i -= quiet
        if i - start <= min_note_len:
            continue
        energy[start:i, max(freq - 1, 0) : freq + 2] = 0
        found.append((start, i, freq + MIDI_OFFSET, np.mean(frames[start:i, freq])))

    # What is left over still holds notes without a clear onset. Start from the loudest each time.
    loudest = energy.max(1)
    while True:
        middle = int(loudest.argmax())
        if not loudest[middle] > frame_thresh:
            return found
        freq = int(energy[middle].argmax())
        energy[middle, freq] = 0
        near = slice(max(freq - 1, 0), freq + 2)

        i, quiet = middle + 1, 0
        while i < n_frames - 1 and quiet < ENERGY_TOL:
            quiet = quiet + 1 if energy[i, freq] < frame_thresh else 0
            i += 1
        energy[middle + 1 : i, near] = 0
        after, end = i, i - 1 - quiet

        i, quiet = middle - 1, 0
        while i > 0 and quiet < ENERGY_TOL:
            quiet = quiet + 1 if energy[i, freq] < frame_thresh else 0
            i -= 1
        energy[i + 1 : middle, near] = 0
        before, start = i + 1, i + 1 + quiet

        touched = slice(before, after)
        loudest[touched] = energy[touched].max(1)
        if end - start > min_note_len:
            found.append((start, end, freq + MIDI_OFFSET, np.mean(frames[start:end, freq])))
