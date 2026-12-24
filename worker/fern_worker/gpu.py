"""Timing and GPU memory per stage."""

import gc
import sys
import time
from contextlib import contextmanager


_leave_alone = False


def device() -> str:
    import torch

    return "cuda" if torch.cuda.is_available() and not _leave_alone else "cpu"


@contextmanager
def left_alone():
    """Within this block the models run on the processor."""
    global _leave_alone
    _leave_alone = True
    try:
        yield
    finally:
        _leave_alone = False


def is_full(e: BaseException) -> bool:
    """Whether an error means the graphics card has no memory left, for example because of a game."""
    return isinstance(e, RuntimeError) and "out of memory" in str(e)


def free() -> None:
    gc.collect()
    torch = sys.modules.get("torch")
    if torch and torch.cuda.is_initialized():
        torch.cuda.empty_cache()


def held() -> int:
    """MB that PyTorch keeps from the graphics card right now."""
    torch = sys.modules.get("torch")
    return round(torch.cuda.memory_reserved() / 2**20) if torch and torch.cuda.is_initialized() else 0


class Stage:
    """Times a block and records the most GPU memory PyTorch held during it."""

    def __init__(self, stage: str, model: str | None = None, on_gpu: bool = True):
        self.stage = stage
        self.model = model
        self.on_gpu = on_gpu
        self.peak: int | None = None
        self.seconds = 0.0

    def __enter__(self):
        free()
        torch = sys.modules.get("torch")
        if torch and torch.cuda.is_initialized():
            torch.cuda.reset_peak_memory_stats()
        self._start = time.perf_counter()
        return self

    def __exit__(self, *exc):
        torch = sys.modules.get("torch")
        if self.on_gpu and torch and torch.cuda.is_initialized():
            torch.cuda.synchronize()
            peak = torch.cuda.max_memory_reserved()
            self.peak = round(peak / 2**20) or None
        free()
        self.seconds = time.perf_counter() - self._start

    def timing(self) -> dict:
        return {
            "stage": self.stage,
            "seconds": round(self.seconds, 3),
            "peakVramMb": self.peak,
            "model": self.model,
        }
