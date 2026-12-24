"""What the player needs: short FLAC chunks of every track, and peaks for the waveforms.

The shapes are PlaybackManifest and Peaks in contracts/project.ts. A track is listed in
playback.json only when all its chunks are there.
"""

import shutil
import threading
from concurrent.futures import Future, ThreadPoolExecutor
from pathlib import Path

import numpy as np

from fern_worker import files
from fern_worker.audio import ANALYSIS_RATE, SAMPLE_RATE

CHUNK_FRAMES = 5 * SAMPLE_RATE
PEAKS_PER_SECOND = 50
STEP = SAMPLE_RATE // PEAKS_PER_SECOND
# Measured on the 4-minute song: 0.2 is 7% larger, 0.8 saves nothing.
COMPRESSION = 0.5


def to_pcm16(x: np.ndarray) -> np.ndarray:
    """The inverse of how FFmpeg turns 16-bit samples into floats, so a 16-bit song comes back unchanged."""
    return np.clip(np.rint(x * 32768.0), -32768, 32767).astype(np.int16)


class ChunkWriter:
    """Takes a track piece by piece. Each chunk is encoded on its own in the thread pool."""

    def __init__(self, folder: Path, pool: ThreadPoolExecutor):
        self.path = folder
        self.peaks: list[int] = []
        self.frames = 0
        self._pool = pool
        self._held: list[np.ndarray] = []
        self._held_frames = 0
        self._count = 0
        self._running: list[Future] = []
        folder.mkdir(parents=True, exist_ok=True)

    def write(self, block: np.ndarray) -> None:
        self._held.append(to_pcm16(block))
        self._held_frames += len(block)
        self.frames += len(block)
        if self._held_frames >= CHUNK_FRAMES:
            x = np.concatenate(self._held)
            whole = len(x) // CHUNK_FRAMES * CHUNK_FRAMES
            for start in range(0, whole, CHUNK_FRAMES):
                self._finish(x[start : start + CHUNK_FRAMES])
            self._held, self._held_frames = [x[whole:]], len(x) - whole

    def close(self) -> None:
        if self._held_frames:
            self._finish(np.concatenate(self._held))
        self._held, self._held_frames = [], 0
        for job in self._running:
            job.result()
        self._running = []
        # An earlier, longer song may have left more chunks here.
        for old in self.path.glob("*.flac"):
            if int(old.stem) >= self._count:
                old.unlink()

    def _finish(self, chunk: np.ndarray) -> None:
        # A chunk holds a whole number of steps, so no step straddles two chunks.
        edges = np.arange(0, len(chunk), STEP)
        high = np.maximum.reduceat(chunk.max(1), edges).astype(int)
        low = np.minimum.reduceat(chunk.min(1), edges).astype(int)
        self.peaks += np.rint(np.maximum(high, -low) * (255 / 32768)).astype(int).tolist()
        if len(self._running) >= 8:
            self._running.pop(0).result()
        self._running.append(self._pool.submit(self._encode, chunk, self.path / f"{self._count:04d}.flac"))
        self._count += 1

    @staticmethod
    def _encode(chunk: np.ndarray, path: Path) -> None:
        import soundfile as sf

        part = path.with_suffix(".part")
        sf.write(str(part), chunk, SAMPLE_RATE, format="FLAC", subtype="PCM_16", compression_level=COMPRESSION)
        files.replace(part, path)


class Playback:
    """The playback files of one song. As a context manager it stops its threads at the end and,
    after a failure, removes the chunks of tracks that were never published."""

    def __init__(self, out: Path):
        self.out = out
        self.dir = out / "playback"
        self._pool = ThreadPoolExecutor(4, thread_name_prefix="encode")
        self._writers: dict[str, ChunkWriter] = {}
        self._published: list[str] = []
        self._mix: threading.Thread | None = None
        self._mix_error: BaseException | None = None
        self._stop = threading.Event()

    def __enter__(self):
        return self

    def __exit__(self, kind, *rest):
        self._stop.set()
        if self._mix:
            self._mix.join()
        self._pool.shutdown(cancel_futures=True)
        if kind:
            for track in self._writers:
                if track not in self._published:
                    shutil.rmtree(self.dir / track, ignore_errors=True)

    def writer(self, track: str) -> ChunkWriter:
        self._writers[track] = ChunkWriter(self.dir / track, self._pool)
        return self._writers[track]

    def start_mix(self, path: Path) -> None:
        """Cut up the decoded song in the background, while the first models run."""

        def run():
            import soundfile as sf

            try:
                writer = self.writer("mix")
                for block in sf.blocks(str(path), blocksize=CHUNK_FRAMES, dtype="float32", always_2d=True):
                    if self._stop.is_set():
                        return
                    writer.write(block)
                writer.close()
            except BaseException as e:
                self._mix_error = e

        self._mix = threading.Thread(target=run, name="mix chunks")
        self._mix.start()

    def publish(self) -> None:
        """List every finished track. Peaks go first, so whoever reads the manifest can count on them."""
        self._mix.join()
        if self._mix_error:
            raise self._mix_error
        frames = self._writers["mix"].frames
        if any(w.frames != frames for w in self._writers.values()):
            raise RuntimeError("The tracks differ in length.")
        tracks = {t: w.peaks for t, w in self._writers.items()}
        files.write_json({"schemaVersion": 1, "perSecond": PEAKS_PER_SECOND, "tracks": tracks}, self.out / "peaks.json")
        manifest = {
            "schemaVersion": 1,
            "sampleRate": SAMPLE_RATE,
            "totalFrames": frames,
            "chunkFrames": CHUNK_FRAMES,
            "chunkCount": -(-frames // CHUNK_FRAMES),
            "tracks": list(tracks),
        }
        files.write_json(manifest, self.out / "playback.json")
        self._published = list(tracks)


def read_track(folder: Path) -> np.ndarray:
    """The chunks of a track, joined."""
    import soundfile as sf

    return np.concatenate([sf.read(str(p), dtype="float32", always_2d=True)[0] for p in sorted(folder.glob("*.flac"))])


def load_mono(folder: Path) -> np.ndarray:
    """A chunked track as audio.load_mono gives it for a whole file."""
    import librosa

    return librosa.resample(read_track(folder).mean(1), orig_sr=SAMPLE_RATE, target_sr=ANALYSIS_RATE)
