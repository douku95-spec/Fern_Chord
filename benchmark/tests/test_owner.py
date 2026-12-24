"""The hand-written label format and its converter."""
import sys
from pathlib import Path

import pytest

HERE = Path(__file__).resolve().parent.parent
sys.path.insert(0, str(HERE))

from chords import parse_symbol, symbol  # noqa: E402
from owner import LabelError, to_truth  # noqa: E402

HEAD = "title: T\nlens: pop\naudio: a.mp3\nkey: C major\nmeter: 4/4\n"


def test_example_file():
    truth, split, warnings = to_truth((HERE / "songs/owner/EXAMPLE-labels.txt").read_text(encoding="utf-8"), "example")
    assert split == "test" and truth["origin"] == "owner" and warnings == []
    names = [c["symbol"] for c in truth["chords"]]
    assert names[:5] == ["N.C.", "Cm9", "F13", "Bbmaj9", "Bbmaj9"]
    assert truth["chords"][0]["end"] == 12.4 and truth["chords"][-1]["end"] == 39.6
    assert all(a["end"] == b["start"] for a, b in zip(truth["chords"], truth["chords"][1:]))
    d7 = next(c for c in truth["chords"] if c["symbol"] == "D7alt")
    assert parse_symbol("D7b9b13") in d7["alternates"]
    assert [k["mode"] for k in truth["keys"]] == ["minor", "minor"] and [k["tonic"] for k in truth["keys"]] == [0, 7]
    assert sum(b["beatInBar"] == 1 for b in truth["beats"]) == 14 and truth["beats"][-1]["beatInBar"] == 7


def test_times_and_beats():
    truth, _, _ = to_truth(HEAD + "0:10 | C | F:3 G:1 |\n| C |\n0:16 end", "t")
    assert [(c["symbol"], c["start"], c["end"]) for c in truth["chords"]] == [
        ("N.C.", 0.0, 10.0), ("C", 10.0, 12.0), ("F", 12.0, 13.5), ("G", 13.5, 14.0), ("C", 14.0, 16.0)]
    assert [b["time"] for b in truth["beats"][:5]] == [10.0, 10.5, 11.0, 11.5, 12.0]


def test_early_chord_and_alternates_rule():
    truth, _, _ = to_truth(HEAD + "0 | C6 | <Fm |\n4 end", "t")
    assert truth["chords"][1]["start"] == pytest.approx(1.75) and truth["chords"][0]["end"] == pytest.approx(1.75)
    assert "Am7/C" in {symbol(a) for a in truth["chords"][0]["alternates"]}


@pytest.mark.parametrize("body, message", [
    ("0 | C | Hm7 |\n4 end", "Hm7"), ("0 | C:3 F:3 |\n4 end", "add up"), ("| C |\n4 end", "needs a time"),
    ("0 | C |", "last line"), ("4 | C |\n2 end", "not later"), ("0 C F\n4 end", "expected"), ("0 | C |\n4 end\n| C |", "follow")])
def test_mistakes_are_explained(body, message):
    with pytest.raises(LabelError, match=message):
        to_truth(HEAD + body, "t")


def test_a_typing_slip_in_a_time_is_noticed():
    _, _, warnings = to_truth(HEAD + "0 | C | F |\n4 | G | C |\n16 | C | C |\n20 end", "t")
    assert len(warnings) == 2 and "tempo jumps" in warnings[0]


def test_a_folder_becomes_a_song_the_runner_can_find(tmp_path, monkeypatch):
    import numpy as np
    import soundfile as sf
    import owner
    import run
    folder = tmp_path / "my-tune"
    folder.mkdir()
    sf.write(folder / "a.wav", np.zeros((44100 * 5, 2)), 44100)
    (folder / "labels.txt").write_text((HEAD + "0.5 | C | F |\n4.5 end").replace("a.mp3", "a.wav"), encoding="utf-8")
    monkeypatch.setattr(owner, "OWNER_DIR", tmp_path)
    songs = run.find_songs("test", "owner", None)
    run.check_audio_files(songs)
    assert songs[0]["id"] == "my-tune" and songs[0]["truth"]["origin"] == "owner"
    (folder / "labels.txt").write_text((HEAD + "0.5 | C | F |\n9 end").replace("a.mp3", "a.wav"), encoding="utf-8")
    with pytest.raises(SystemExit, match="5.0 s long"):
        run.find_songs("test", "owner", None)
