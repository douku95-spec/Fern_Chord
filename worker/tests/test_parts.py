"""The small decisions between the models."""

import numpy as np
import pytest
from basic_pitch.note_creation import output_to_notes_polyphonic
from scipy.ndimage import gaussian_filter

from fern_worker import evidence, notes, presence, rhythm
from fern_worker.vendor.basic_pitch_notes import pick_notes


def numbers(beats, downbeats):
    m = rhythm.beat_map(np.array(beats, float), np.array(downbeats, float))
    return [b["beatInBar"] for b in m["beats"]], m


def test_pickup_beats_count_back_from_the_first_downbeat():
    n, m = numbers(np.arange(0, 6, 0.5), [1.0, 3.0, 5.0])
    assert n == [3, 4, 1, 2, 3, 4, 1, 2, 3, 4, 1, 2]
    assert m["beatsPerBar"] == 4 and m["tempoBpm"] == 120


def test_a_missed_downbeat_does_not_make_an_eight_beat_bar():
    n, _ = numbers(np.arange(20), [0, 4, 12, 16])
    assert n == [1, 2, 3, 4] * 5


def test_seven_and_mixed_bars_are_kept():
    n, m = numbers(np.arange(26), [0, 7, 14, 19])
    assert n == [1, 2, 3, 4, 5, 6, 7] * 2 + [1, 2, 3, 4, 5] + [1, 2, 3, 4, 5, 6, 7]
    assert m["beatsPerBar"] == 7


def test_every_beat_a_downbeat_means_no_bar_information():
    n, m = numbers(np.arange(9), np.arange(9))
    assert n == [1, 2, 3, 4, 1, 2, 3, 4, 1] and m["beatsPerBar"] == 4 and not m["clearBars"]


def test_no_beats_at_all():
    _, m = numbers([], [])
    assert m["beats"] == [] and m["tempoBpm"] == 0


def test_a_few_uneven_beats_still_have_a_tempo():
    assert rhythm.tempo(np.array([1.0, 1.4, 3.0])) == 60


def test_tempo_is_finer_than_the_20_ms_grid():
    beats = np.round(np.arange(100) * 60 / 131 * 50) / 50
    assert rhythm.tempo(beats) == pytest.approx(131, abs=0.3)


def note(start, end, midi, velocity=0.6):
    return {"start": start, "end": end, "midi": midi, "velocity": velocity}


def test_weak_partials_go_and_real_octaves_stay():
    low, ghost, octave, later = note(0, 2, 36, 0.8), note(0, 1, 48, 0.3), note(0, 2, 60, 0.7), note(3, 4, 48, 0.3)
    assert notes.without_harmonics([low, ghost, octave, later]) == [low, octave, later]


def test_notes_from_a_silent_stretch_go():
    power = np.array([1e-9] * 10 + [1e-2] * 10)
    mix = np.full(20, 1e-1)
    assert notes.without_leftovers([note(1, 2, 60), note(6, 7, 60)], power, mix) == [note(6, 7, 60)]


def test_notes_in_the_fading_reverb_go():
    power = np.array([1e-2] * 10 + [1e-8] * 10)
    assert notes.without_leftovers([note(1, 2, 60), note(6, 7, 60)], power, power) == [note(1, 2, 60)]


@pytest.mark.parametrize("seed", range(6))
def test_the_fast_note_picker_gives_the_same_notes_as_basic_pitch(seed):
    # Smooth noise over all 88 keys, so notes also touch the lowest and highest key and both ends.
    noise = np.random.default_rng(seed).random((2, 1500, 88))
    frames, onsets = (gaussian_filter(noise, (0, 5, 0.6)) - 0.4) * 4
    limits = (0.5, 0.3, 8)
    theirs = output_to_notes_polyphonic(frames.copy(), onsets.copy(), *limits, True, None, None)
    ours = pick_notes(frames.copy(), onsets.copy(), *limits, None, None)
    assert {21, 108} <= {n[2] for n in theirs}
    assert [n[:3] for n in ours] == [tuple(n[:3]) for n in theirs]
    assert np.allclose([n[3] for n in ours], [n[3] for n in theirs])


def test_presence():
    mix = np.full(200, 1.0)
    solo = np.full(200, 1e-4)
    solo[100:140] = 0.5
    power = {"guitar": np.full(200, 0.5), "piano": np.full(200, 1e-3), "other": solo, "bass": np.full(200, 0.4)}
    played = [note(i, i + 0.5, 60) for i in range(50)]
    heard = {"guitar": played, "piano": [], "other": [note(55, 60, 64)], "bass": played}
    found = presence.decide(power, mix, heard)
    assert found["guitar"]["present"]
    assert not found["piano"]["present"], "too quiet"
    assert found["other"]["present"], "a 20-second solo counts"
    assert not found["bass"]["present"], "it only copies the louder guitar stem"


def test_bad_evidence_is_never_written(tmp_path):
    bad = {
        "source": {"durationSec": 10}, "rhythm": {"beats": [{"time": 5, "beatInBar": 1}, {"time": 4, "beatInBar": 2}]},
        "sketches": [], "stems": None, "notes": None,
    }
    with pytest.raises(RuntimeError, match="beats out of order"):
        evidence.write(bad, tmp_path / "evidence.json")
    assert not list(tmp_path.iterdir())


def test_every_model_label_is_valid_harte():
    import importlib.resources

    import mir_eval
    from lv_chordia.extractors.xhmm_ismir import XHMMDecoder

    from fern_worker.vendor.btc import CHORDS, label

    folder = importlib.resources.files("lv_chordia.data")
    lv = [name for d in ("submission", "full") for _, name in XHMMDecoder(template_file=str(folder / f"{d}_chord_list.txt")).known_chord_array]
    for name in [label(i) for i in range(CHORDS)] + lv:
        mir_eval.chord.encode(name)
