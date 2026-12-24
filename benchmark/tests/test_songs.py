"""Guards the synthetic set: honest labels, repeatable files, enough of everything."""
import hashlib
import json
import sys
from collections import Counter
from pathlib import Path

import pytest

HERE = Path(__file__).resolve().parent.parent
sys.path.insert(0, str(HERE))

from chords import VOCAB, ChordError  # noqa: E402
from compose import Builder  # noqa: E402
from songs import all_songs  # noqa: E402

MANIFEST = json.loads((HERE / "songs/manifest.json").read_text(encoding="utf-8"))["songs"]
SONGS = {s.id: s for s in all_songs()}


@pytest.fixture(scope="module")
def built():
    return {sid: Builder(s).play() for sid, s in SONGS.items()}


def test_shape_of_the_set():
    count = Counter((s.split, s.lens) for s in SONGS.values())
    assert all(count[("dev", x)] == 1 and count[("test", x)] == 2 for x in ("jazz", "prog", "math", "pop"))
    assert all(60 <= MANIFEST[s.id]["seconds"] <= 90 for s in SONGS.values() if s.split != "timing")
    assert 238 <= MANIFEST["timing-1"]["seconds"] <= 242


def test_rebuilding_gives_the_files_on_disk(built):
    for sid, b in built.items():
        text = json.dumps(b.truth(f"../../../audio/{sid}/mix.wav"), indent=1)
        assert hashlib.sha256(text.encode()).hexdigest() == MANIFEST[sid]["truth"], sid


def test_every_tier_and_type_is_in_the_test_set(built):
    kinds = Counter(s.chord["quality"] for sid, b in built.items() if SONGS[sid].split == "test" for s in b.spans if s.chord)
    tiers = Counter()
    for q in VOCAB:
        tiers[q["tier"]] += kinds[q["id"]]
    assert all(kinds[q["id"]] for q in VOCAB)
    assert all(tiers[t] >= 30 for t in (1, 2, 3, 4)), tiers


def test_a_wrong_label_stops_the_build():
    b = Builder(SONGS["dev-jazz-1"]).play()
    b.spans[0].chord = {**b.spans[0].chord, "quality": "m9"}
    with pytest.raises(ChordError, match="Fmaj9"):
        b.truth("x")


def test_a_wrong_bass_stops_the_build():
    b = Builder(SONGS["dev-pop-1"]).play()
    span = next(s for s in b.spans if s.symbol == "G")
    span.chord = {**span.chord, "bass": (span.chord["root"] + 7) % 12}
    with pytest.raises(ChordError, match="bass"):
        b.truth("x")


def test_dev_and_test_do_not_share_progressions(built):
    """No run of seven chords appears in both, in any key."""
    def runs(b, n=7):
        c = [s.chord for s in b.spans if s.chord]
        return {tuple(((y["root"] - w[0]["root"]) % 12, y["quality"], (y["bass"] - w[0]["root"]) % 12) for y in w)
                for w in (c[i:i + n] for i in range(len(c) - n + 1))}
    dev = set().union(*(runs(b) for sid, b in built.items() if SONGS[sid].split == "dev"))
    test = set().union(*(runs(b) for sid, b in built.items() if SONGS[sid].split == "test"))
    assert dev and test and not dev & test
