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


@pytest.mark.parametrize("kind", ["wav", "mp3"])
def test_a_file_that_is_cut_short_is_analysed_as_far_as_it_goes(tmp_path, mp3, kind):
    whole = mp3.read_bytes() if kind == "mp3" else clips.save(clips.song(bars=12)[0], tmp_path / "w.wav").read_bytes()
    path = tmp_path / f"cut.{kind}"
    path.write_bytes(whole[: len(whole) // 5 | 1])
    decoded = audio.decode(path, tmp_path / "out.wav")
    assert decoded.seconds > 4 and "cut short" in decoded.warnings[0]
    path.write_bytes(whole[: len(whole) // 100])
    with pytest.raises(audio.InputError, match="half a second|damaged") as e:
        audio.decode(path, tmp_path / "out.wav")
    assert e.value.code == "corrupt"


def with_data_size(path, size):
    data = bytearray(path.read_bytes())
    at = data.index(b"data") + 4
    data[at : at + 4] = size.to_bytes(4, "little")
    path.write_bytes(data)
    return path


@pytest.mark.parametrize("size", [0, 0x7FFF0000, 0x7FFFFFFF, 0x80000000, 0xFFFFFFFF])
def test_a_wav_of_unknown_length_goes_by_its_data(tmp_path, size):
    path = with_data_size(clips.save(clips.song(bars=2)[0], tmp_path / "a.wav"), size)
    decoded = audio.decode(path, tmp_path / "out.wav")
    assert decoded.seconds == pytest.approx(clips.song(bars=2)[0].shape[0] / 44100, abs=0.01) and not decoded.warnings
    too_long(path)
    with pytest.raises(audio.InputError, match="21 minutes") as e:
        audio.check(with_data_size(path, size))
    assert e.value.code == "too-long"


def test_a_header_that_promises_too_much_is_not_a_long_song(tmp_path):
    path = with_data_size(clips.save(clips.song(bars=2)[0], tmp_path / "a.wav"), 0x7FFEFFFF)
    assert "cut short" in audio.decode(path, tmp_path / "out.wav").warnings[0]


def test_mono_keeps_its_level(tmp_path):
    x = 0.5 * np.sin(np.arange(44100 * 2) * 0.05)
    sf.write(str(tmp_path / "mono.wav"), x, 44100, subtype="FLOAT")
    audio.decode(tmp_path / "mono.wav", tmp_path / "out.wav")
    got, _ = sf.read(str(tmp_path / "out.wav"))
    assert np.allclose(got[:, 0], got[:, 1]) and np.allclose(got[:, 0], x, atol=1e-3)


@pytest.mark.parametrize("value", [np.nan, np.inf, -np.inf, 1e200, 1e6])
@pytest.mark.parametrize("rate", [44100, 48000])
def test_samples_that_are_not_sound_are_refused(tmp_path, value, rate):
    x = clips.song(bars=1)[0].astype(np.float64)
    x[-5000, 1] = value
    sf.write(str(tmp_path / "bad.wav"), x, rate, subtype="DOUBLE")
    with pytest.raises(audio.InputError, match="not valid sound") as e:
        audio.check(tmp_path / "bad.wav")
    assert e.value.code == "corrupt"


@pytest.mark.parametrize(
    "rate, channels, kind",
    [(8000, 1, "PCM_U8"), (192000, 2, "PCM_24"), (44100, 6, "PCM_16"), (48000, 2, "DOUBLE"), (22050, 3, "FLOAT"), (44100, 2, "ULAW")],
)
def test_other_kinds_of_wav_decode_to_the_same_music(tmp_path, rate, channels, kind):
    t = np.arange(2 * rate) / rate
    x = 0.4 * np.sin(2 * np.pi * 220 * t)
    sf.write(str(tmp_path / "odd.wav"), np.repeat(x[:, None], channels, 1), rate, subtype=kind)
    decoded = audio.decode(tmp_path / "odd.wav", tmp_path / "out.wav")
    got, got_rate = sf.read(str(tmp_path / "out.wav"), always_2d=True)
    assert got_rate == 44100 and got.shape[1] == 2 and decoded.seconds == pytest.approx(2, abs=0.01) and not decoded.warnings
    want = np.sin(2 * np.pi * 220 * np.arange(len(got)) / 44100)
    assert np.corrcoef(got[2000:-2000, 0], want[2000:-2000])[0, 1] > 0.99


def test_silence_is_said_and_quiet_songs_are_lifted(tmp_path):
    song = clips.song(bars=1)[0].astype(np.float32)
    said = audio.decode(clips.save(song * 0, tmp_path / "silent.wav"), tmp_path / "out.wav").warnings
    assert "silent" in said[0]
    y = song[:, 0]
    assert audio.lifted(y) is y
    assert np.abs(audio.lifted(y * 0.01)).max() == pytest.approx(audio.LIFTED_PEAK)
    assert not audio.lifted(y * 0).any(), "silence must not become noise"


@pytest.mark.parametrize("cents", [-30, 0, 20])
def test_tuning(tmp_path, cents):
    path = clips.save(clips.song(bars=4, cents=cents)[0], tmp_path / "t.wav")
    assert audio.tuning_cents(audio.load_mono(path)) == pytest.approx(cents, abs=4)
