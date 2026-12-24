import os
import subprocess
import sys
import time

import clips
import numpy as np
import pytest
import soundfile as sf

from fern_worker import audio


def ffmpeg(*args):
    import imageio_ffmpeg

    subprocess.run([imageio_ffmpeg.get_ffmpeg_exe(), "-v", "error", "-y", *map(str, args)], check=True)


@pytest.fixture(scope="module")
def mp3(tmp_path_factory):
    folder = tmp_path_factory.mktemp("mp3")
    wav = clips.save(clips.song(bars=12)[0], folder / "song.wav")
    ffmpeg("-i", wav, "-b:a", "128k", folder / "song.mp3")
    return folder / "song.mp3"


def random_bytes(path):
    path.write_bytes(np.random.default_rng(0).bytes(3_000_000))


def text(path):
    path.write_text("This is not a song. " * 5000)


def empty(path):
    path.write_bytes(b"")


def header_only(path):
    sf.write(str(path), np.zeros((0, 2), np.float32), 44100)


def aac(path):
    ffmpeg("-f", "lavfi", "-i", "sine=duration=3", "-c:a", "aac", "-f", "mp4", path)


def too_long(path):
    sf.write(str(path), np.zeros(8000 * 21 * 60, np.int16), 8000, subtype="PCM_U8")


@pytest.mark.parametrize(
    "name, make, says",
    [
        ("noise.mp3", random_bytes, "damaged"),
        ("noise.wav", random_bytes, "damaged"),
        ("text.mp3", text, "damaged"),
        ("text.wav", text, "damaged"),
        ("empty.mp3", empty, "empty"),
        ("header.wav", header_only, "damaged|half a second"),
        ("really-aac.mp3", aac, "M4A"),
        ("song.flac", text, "not supported"),
        ("long.wav", too_long, "limit is 20 minutes"),
        ("missing.mp3", None, "not found"),
    ],
)
def test_bad_file_is_refused_within_two_seconds(tmp_path, name, make, says):
    path = tmp_path / name
    if make:
        make(path)
    start = time.perf_counter()
    run = subprocess.run(
        [sys.executable, "-m", "fern_worker", "analyze", str(path), "--out", str(tmp_path / "out")],
        capture_output=True, text=True, encoding="utf-8",
    )
    seconds = time.perf_counter() - start
    assert run.returncode == 2
    assert any(part in run.stderr for part in says.split("|")), run.stderr
    assert run.stderr.startswith("error: ") and "Traceback" not in run.stderr
    assert not (tmp_path / "out" / "evidence.json").exists()
    assert seconds < 2, f"took {seconds:.1f} s"


def test_too_large(tmp_path, monkeypatch):
    path = tmp_path / "big.wav"
    path.write_bytes(b"x" * 100)
    monkeypatch.setattr(audio, "MAX_BYTES", 99)
    with pytest.raises(audio.InputError, match="limit is 350 MB") as e:
        audio.check(path)
    assert e.value.code == "too-large"


def test_the_name_does_not_matter_when_the_content_is_fine(tmp_path):
    path = clips.save(clips.song(bars=1)[0], tmp_path / "a.wav").rename(tmp_path / "upload.bin")
    assert audio.check(path).seconds == pytest.approx(3.4, abs=0.01)


def test_mp3_decodes_to_the_same_music(mp3, tmp_path):
    decoded = audio.decode(mp3, tmp_path / "out.wav")
    got, rate = sf.read(str(tmp_path / "out.wav"), always_2d=True)
    want = clips.song(bars=12)[0]
    assert rate == 44100 and got.shape[1] == 2 and not decoded.warnings
    n = min(len(got), len(want))
    assert abs(len(got) - len(want)) < 2500
    assert np.corrcoef(got[:n, 0], want[:n, 0])[0, 1] > 0.99


def test_scratched_mp3_still_works_with_a_warning(mp3, tmp_path):
    data = bytearray(mp3.read_bytes())
    middle = len(data) // 2
    data[middle : middle + 4000] = os.urandom(4000)
    path = tmp_path / "scratched.mp3"
    path.write_bytes(data)
    decoded = audio.decode(path, tmp_path / "out.wav")
    assert decoded.seconds > 25 and "damaged" in decoded.warnings[0]


def test_cut_short_wav_is_refused_or_flagged(tmp_path):
    whole = clips.save(clips.song(bars=8)[0], tmp_path / "whole.wav").read_bytes()
    for share, refused in ((0.3, True), (0.8, False)):
        path = tmp_path / f"cut{share}.wav"
        path.write_bytes(whole[: int(len(whole) * share)])
        try:
            decoded = audio.decode(path, tmp_path / "out.wav")
            assert decoded.warnings and not refused
        except audio.InputError as e:
            assert "cut short" in str(e) and refused


def test_mono_keeps_its_level(tmp_path):
    x = 0.5 * np.sin(np.arange(44100 * 2) * 0.05)
    sf.write(str(tmp_path / "mono.wav"), x, 44100, subtype="FLOAT")
    audio.decode(tmp_path / "mono.wav", tmp_path / "out.wav")
    got, _ = sf.read(str(tmp_path / "out.wav"))
    assert np.allclose(got[:, 0], got[:, 1]) and np.allclose(got[:, 0], x, atol=1e-3)


@pytest.mark.parametrize("cents", [-30, 0, 20])
def test_tuning(tmp_path, cents):
    path = clips.save(clips.song(bars=4, cents=cents)[0], tmp_path / "t.wav")
    assert audio.tuning_cents(audio.load_mono(path)) == pytest.approx(cents, abs=4)
