"""Stage 4: split the song into stems on a small GPU.

The song is read and the stems are written piece by piece, so memory use does not grow with
the length of the song. The overlap-add is the one in demucs.apply.apply_model with shifts=0:
the random shift is left out so that the same file always gives the same stems.
"""

from concurrent.futures import ThreadPoolExecutor
from dataclasses import dataclass
from pathlib import Path

import numpy as np

from fern_worker import gpu, weights
from fern_worker.audio import SAMPLE_RATE
from fern_worker.playback import to_pcm16

DEFAULT_MODEL = "htdemucs_6s"
OVERLAP = 0.25
BLOCK = SAMPLE_RATE // 2


@dataclass
class Separated:
    files: dict[str, Path]
    """Mean square of each half second, per stem and for the mix."""
    power: dict[str, np.ndarray]
    mix_power: np.ndarray


class StemWriter:
    """Encodes one stem to a FLAC file on its own thread, so the GPU does not wait for it."""

    def __init__(self, path: Path):
        import soundfile as sf

        path.parent.mkdir(parents=True, exist_ok=True)
        self.path = path
        self._file = sf.SoundFile(
            str(path), "w", samplerate=SAMPLE_RATE, channels=2, format="FLAC", subtype="PCM_16", compression_level=0.2
        )
        self._thread = ThreadPoolExecutor(1)
        self._running: list = []

    def write(self, block: np.ndarray):
        if len(self._running) >= 8:
            self._running.pop(0).result()
        self._running.append(self._thread.submit(self._file.write, to_pcm16(block)))

    def close(self):
        self._thread.shutdown()
        self._file.close()
        for job in self._running:
            job.result()


def load_model(name: str):
    from demucs.hf import load_safetensors_model

    return load_safetensors_model(weights.ensure(name)).eval()


def _mono_mean_std(mix: Path) -> tuple[float, float]:
    import soundfile as sf

    n = total = squares = 0.0
    for block in sf.blocks(str(mix), blocksize=SAMPLE_RATE * 30, dtype="float32"):
        mono = block.mean(1, dtype=np.float64)
        n += len(mono)
        total += mono.sum()
        squares += (mono**2).sum()
    mean = total / n
    return mean, max(squares / n - mean**2, 0) ** 0.5 + 1e-8


def _padded(file, offset: int, length: int, target: int, total: int) -> np.ndarray:
    """`length` samples at `offset`, widened to `target` with the audio around them, as demucs does."""
    start = offset - (target - length) // 2
    lo, hi = max(0, start), min(total, start + target)
    file.seek(lo)
    x = file.read(hi - lo, dtype="float32", always_2d=True)
    return np.pad(x, ((lo - start, start + target - hi), (0, 0)))


def separate(mix: Path, out: Path, name: str = DEFAULT_MODEL, overlap: float = OVERLAP, half: bool = False,
             segment: float | None = None, progress=lambda fraction: None, writer=None) -> Separated:
    """`writer(stem)` makes what takes a stem's audio. Left out, each stem becomes a FLAC file in `out`."""
    import soundfile as sf
    import torch

    device = gpu.device()
    model = load_model(name).to(device)
    if segment:
        # Shorter pieces save memory only when the model stops padding them to its training length.
        model.use_train_segment = False
    size = int((segment or float(model.segment)) * SAMPLE_RATE)
    stride = int((1 - overlap) * size)
    mean, std = _mono_mean_std(mix)
    ramp = torch.cat([torch.arange(1, size // 2 + 1), torch.arange(size - size // 2, 0, -1)]).float()
    ramp = (ramp / ramp.max()).to(device)

    names = list(model.sources)
    writers = [writer(s) if writer else StemWriter(out / f"{s}.flac") for s in names]
    meters = [_Power() for _ in names]
    mix_meter = _Power()
    try:
        with sf.SoundFile(str(mix)) as f, torch.inference_mode():
            total = len(f)
            held = torch.zeros(len(names), 2, size, device=device)
            weight = torch.zeros(size, device=device)
            for offset in range(0, total, stride):
                progress(offset / total)
                length = min(size, total - offset)
                x = torch.from_numpy(_padded(f, offset, length, size, total).T).to(device)
                x = (x - mean) / std
                with torch.autocast(device, dtype=torch.float16, enabled=half and device == "cuda"):
                    y = model(x[None])[0].float()
                skip = (size - length) // 2
                held[..., :length] += ramp[:length] * y[..., skip : skip + length]
                weight[:length] += ramp[:length]

                ready = min(stride, total - offset)
                done = (held[..., :ready] / weight[:ready] * std + mean).cpu().numpy()
                for i, w in enumerate(writers):
                    w.write(done[i].T)
                    meters[i].add(done[i])
                held = torch.cat([held[..., stride:], held.new_zeros(len(names), 2, stride)], -1)
                weight = torch.cat([weight[stride:], weight.new_zeros(stride)])
            f.seek(0)
            for block in f.blocks(blocksize=BLOCK * 60, dtype="float32"):
                mix_meter.add(block.T)
    finally:
        for w in writers:
            w.close()
    return Separated(
        {s: w.path for s, w in zip(names, writers)},
        {s: m.result() for s, m in zip(names, meters)},
        mix_meter.result(),
    )


class _Power:
    """Mean square per half-second block of a stream."""

    def __init__(self):
        self._rest = np.zeros(0)
        self._blocks: list[np.ndarray] = []

    def add(self, x: np.ndarray):
        p = np.concatenate([self._rest, (x.astype(np.float64) ** 2).mean(0)])
        whole = len(p) // BLOCK * BLOCK
        self._blocks.append(p[:whole].reshape(-1, BLOCK).mean(1))
        self._rest = p[whole:]

    def result(self) -> np.ndarray:
        tail = [np.array([self._rest.mean()])] if len(self._rest) else []
        return np.concatenate([*self._blocks, *tail])


def decibels(ratio: float) -> float:
    return float(10 * np.log10(max(ratio, 1e-10)))
