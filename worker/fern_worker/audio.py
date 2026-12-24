"""Stage 1: check the file and decode it to 44.1 kHz stereo.

Nothing here imports PyTorch, so a bad file is refused within a second.
"""

import hashlib
import re
import subprocess
import time
from dataclasses import dataclass, field
from pathlib import Path

SAMPLE_RATE = 44100
ANALYSIS_RATE = 22050
MAX_SECONDS = 20 * 60
MAX_BYTES = 350 * 1000 * 1000
MIN_SECONDS = 0.5
# An MP3 frame is about 26 ms, so 38 a second.
MP3_FRAMES_PER_SECOND = 44100 / 1152


DAMAGED = "The file is damaged and cannot be read. Export it again or try another copy."


class InputError(Exception):
    """The user's file cannot be analysed. People see the message as it is, so it says what happened
    and what to do next. The codes are those of a "failed" WorkerEvent in contracts/project.ts."""

    def __init__(self, message: str, code: str = "corrupt"):
        super().__init__(message)
        self.code = code


@dataclass
class Decoded:
    path: Path
    seconds: float
    warnings: list[str] = field(default_factory=list)


def sha256_of(path: Path) -> str:
    with open(path, "rb") as f:
        return hashlib.file_digest(f, "sha256").hexdigest()


def _ffmpeg(args: list[str], tick=lambda: None, limit: float = 180) -> subprocess.CompletedProcess:
    """Run FFmpeg. `tick` is called several times a second and may raise to stop it."""
    import imageio_ffmpeg

    command = [imageio_ffmpeg.get_ffmpeg_exe(), "-hide_banner", "-nostdin", *args]
    run = subprocess.Popen(
        command, stdin=subprocess.DEVNULL, stdout=subprocess.DEVNULL, stderr=subprocess.PIPE,
        text=True, encoding="utf-8", errors="replace",
    )
    end = time.monotonic() + limit
    try:
        while True:
            try:
                errors = run.communicate(timeout=0.2)[1]
                return subprocess.CompletedProcess(command, run.returncode, None, errors)
            except subprocess.TimeoutExpired:
                tick()
                if time.monotonic() > end:
                    raise InputError(DAMAGED) from None
    except BaseException:
        run.kill()
        run.communicate()
        raise


def _input_args(path: Path) -> list[str]:
    # The whitelists stop a renamed playlist or video from being opened.
    return ["-protocol_whitelist", "file", "-format_whitelist", "mp3,wav", "-i", str(path)]


@dataclass
class Facts:
    """What the file says about itself. `seconds` is None when it is only an estimate."""

    seconds: float | None
    mono: bool


def _wav_seconds(path: Path) -> float | None:
    """The length a WAV header promises. FFmpeg gives the length that is there."""
    with open(path, "rb") as f:
        if f.read(4) != b"RIFF":
            return None
        f.seek(12)
        rate = 0
        while len(head := f.read(8)) == 8:
            size = int.from_bytes(head[4:], "little")
            if head[:4] == b"data":
                # Programs that stream a WAV leave the size at zero or at its highest value.
                return size / rate if rate and 0 < size < 0xFFFFFF00 else None
            if head[:4] == b"fmt ":
                rate = int.from_bytes(f.read(size)[8:12], "little")
                size = 0
            f.seek(size + size % 2, 1)
    return None


def _refuse_other_formats(path: Path) -> None:
    """The first bytes decide. The name only counts when they say nothing."""
    with open(path, "rb") as f:
        head = f.read(12)
    known = {b"fLaC": "a FLAC", b"OggS": "an OGG", b"FORM": "an AIFF", b"\x30\x26\xb2\x75": "a WMA", b"MThd": "a MIDI"}
    other = "an M4A or MP4" if head[4:8] == b"ftyp" else known.get(head[:4])
    if other:
        raise InputError(f"This is {other} file. Use an MP3 or WAV file.", "unsupported")
    familiar = head[:4] in (b"RIFF", b"RF64") or head[:3] == b"ID3" or (head[:1] == b"\xff" and head[1:2] >= b"\xe0")
    if not familiar and path.suffix.lower() not in (".mp3", ".wav"):
        raise InputError(f"{path.suffix or 'This file type'} is not supported. Use an MP3 or WAV file.", "unsupported")


def _too_long(seconds: float) -> InputError:
    return InputError(
        f"The song is {seconds / 60:.0f} minutes long, and the limit is 20 minutes. Cut it shorter and try again.", "too-long"
    )


def check(path: Path) -> Facts:
    """Refuse files that cannot be analysed."""
    if not path.is_file():
        raise InputError(f"File not found: {path}", "worker")
    size = path.stat().st_size
    if size == 0:
        raise InputError("The file is empty. Export it again or try another copy.")
    if size > MAX_BYTES:
        raise InputError(f"The file is {size / 1e6:.0f} MB, and the limit is 350 MB. An MP3 of the song is far smaller.", "too-large")
    _refuse_other_formats(path)

    info = _ffmpeg(_input_args(path)).stderr
    if "Audio:" not in info:
        raise InputError("The file is damaged, or it is not an MP3 or WAV file. Export it again or try another copy.")

    stated = None
    m = re.search(r"Duration: (\d+):(\d+):([\d.]+)", info)
    if m and "Estimating duration" not in info:
        stated = int(m[1]) * 3600 + int(m[2]) * 60 + float(m[3])
        if stated > MAX_SECONDS + 1:
            raise _too_long(stated)
    stated = _wav_seconds(path) or stated

    # A short trial decode catches random bytes that happen to look like MP3 frames.
    trial = _ffmpeg(["-v", "repeat+error", "-t", "10", *_input_args(path), "-map", "0:a:0", "-f", "null", "-"])
    seconds = min(10.0, stated or 10.0)
    if trial.returncode != 0 or _error_count(trial.stderr) > 0.2 * seconds * MP3_FRAMES_PER_SECOND:
        raise InputError(DAMAGED)
    return Facts(stated, bool(re.search(r"Audio:.* Hz, (mono|1 channels)", info)))


def _error_count(stderr: str) -> int:
    return sum(1 for line in stderr.splitlines() if line.strip())


def decode(path: Path, out: Path, progress=lambda fraction: None) -> Decoded:
    """Write `path` to `out` as a 32-bit float WAV at 44.1 kHz stereo."""
    import soundfile as sf

    def tick():
        done = out.stat().st_size / (8 * SAMPLE_RATE) if out.exists() else 0.0
        progress(min(1.0, done / stated) if stated else None)

    facts = check(path)
    stated = facts.seconds
    # Left alone, FFmpeg spreads a mono file over two channels 3 dB quieter.
    channels = ["-af", "pan=stereo|c0=c0|c1=c0"] if facts.mono else ["-ac", "2"]
    run = _ffmpeg(
        ["-v", "repeat+error", "-y", *_input_args(path), "-map", "0:a:0", "-t", str(MAX_SECONDS + 1)]
        + [*channels, "-ar", str(SAMPLE_RATE), "-c:a", "pcm_f32le", "-f", "wav", str(out)],
        tick,
    )
    if run.returncode != 0 or not out.exists():
        raise InputError(DAMAGED)
    seconds = sf.info(str(out)).duration
    if seconds > MAX_SECONDS + 0.5:
        raise InputError("The song is longer than the limit of 20 minutes. Cut it shorter and try again.", "too-long")
    if seconds < MIN_SECONDS:
        raise InputError("The file holds less than half a second of sound. Export it again or try another copy.")

    warnings = []
    errors = _error_count(run.stderr)
    if errors > 0.2 * seconds * MP3_FRAMES_PER_SECOND:
        raise InputError(DAMAGED)
    cut = f"The file is cut short: it holds {seconds:.0f} of {stated:.0f} seconds." if stated else ""
    if stated and seconds < 0.5 * stated:
        raise InputError(cut + " Export it again or try another copy.")
    if stated and seconds < 0.98 * stated - 0.1:
        warnings.append(cut)
    elif errors:
        warnings.append(f"The file is damaged in {errors} places; those spots may be silent.")
    return Decoded(out, seconds, warnings)


def load_mono(path: Path):
    """The mono 22.05 kHz signal every analysis model takes, made the way librosa.load makes it."""
    import librosa

    y, _ = librosa.load(str(path), sr=ANALYSIS_RATE, mono=True)
    return y


def tuning_cents(y) -> float:
    """Offset from A440 in cents, from up to 60 seconds taken across the song."""
    import librosa
    import numpy as np

    block = 10 * ANALYSIS_RATE
    if len(y) > 6 * block:
        starts = np.linspace(0, len(y) - block, 6).astype(int)
        y = np.concatenate([y[s : s + block] for s in starts])
    if not np.any(y):
        return 0.0
    return round(100 * float(librosa.estimate_tuning(y=y, sr=ANALYSIS_RATE)), 1)
