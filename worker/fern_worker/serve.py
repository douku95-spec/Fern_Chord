"""`python -m fern_worker serve`: one command per line on stdin, one event per line on stdout.

The shapes are WorkerCommand and WorkerEvent in contracts/project.ts. Files are checked the moment
their command arrives, so a bad one is refused at once, also while another song is being analysed.
"""

import ctypes
import json
import os
import sys
import threading
import time
import traceback
from collections import deque
from pathlib import Path

from fern_worker import audio, gpu
from fern_worker.listener import Cancelled, Listener


class Job(Listener):
    def __init__(self, name: str, source: Path, out: Path, emit):
        self.name = name
        self.source = source
        self.out = out
        self.cancelled = threading.Event()
        self._emit = emit
        self._last: tuple[str, float | None, float] | None = None

    def tell(self, kind: str, **more) -> None:
        self._emit({"type": kind, "job": self.name, **more})

    def stage(self, name: str, fraction: float | None) -> None:
        if self.cancelled.is_set():
            raise Cancelled
        now = time.monotonic()
        if self._last and self._last[0] == name:
            _, before, at = self._last
            if fraction == before or now - at < 0.2 or (fraction or 0) < (before or 0):
                return
        self._last = (name, fraction, now)
        self.tell("stage", stage=name, fraction=None if fraction is None else round(fraction, 3))

    def passed(self, name: str) -> None:
        self.tell("pass", **{"pass": name})

    def say(self, text: str) -> None:
        log(f"{self.name}: {text}")


def log(text: str) -> None:
    print(text, file=sys.stderr, flush=True)


class Server:
    def __init__(self, commands, events):
        self._commands = commands
        self._events = events
        self._writing = threading.Lock()
        self._changed = threading.Condition()
        self._jobs: deque[Job] = deque()  # the first one is running
        self._closed = False

    def emit(self, event: dict) -> None:
        try:
            with self._writing:
                self._events.write(json.dumps(event, ensure_ascii=False).encode() + b"\n")
                self._events.flush()
        except (OSError, ValueError):
            self._close()

    def run(self) -> None:
        threading.Thread(target=self._listen, name="commands", daemon=True).start()
        self.emit({"type": "ready"})
        _warm_up()
        while True:
            with self._changed:
                self._changed.wait_for(lambda: self._jobs or self._closed)
                if self._closed:
                    return
                job = self._jobs[0]
            last = self._analyse(job)
            gpu.free()
            log(f"GPU memory kept: {gpu.held()} MB")
            with self._changed:
                self._jobs.popleft()
            job.tell(**last)

    @staticmethod
    def _analyse(job: Job) -> dict:
        """Returns the job's last event."""
        from fern_worker import pipeline

        try:
            pipeline.analyse(job.source, job.out, sketch_models=["btc"], playback=True, listener=job)
            return {"kind": "done"}
        except Cancelled:
            return {"kind": "cancelled"}
        except audio.InputError as e:
            return {"kind": "failed", "code": e.code, "message": str(e)}
        except Exception as e:
            log(traceback.format_exc())
            return {"kind": "failed", "code": "worker", "message": _explain(e)}

    def _listen(self) -> None:
        for line in self._commands:
            try:
                command = json.loads(line.removeprefix(b"\xef\xbb\xbf"))
                {"analyze": self._accept, "cancel": self._cancel}[command["type"]](command)
            except Exception as e:
                log(f"ignored a command ({type(e).__name__}: {e})")
        self._close()

    def _accept(self, command: dict) -> None:
        job = Job(str(command["job"]), Path(command["audio"]), Path(command["out"]), self.emit)
        with self._changed:
            if any(j.name == job.name and not j.cancelled.is_set() for j in self._jobs):
                return log(f"{job.name} is already in the queue")
        try:
            audio.check(job.source)
        except audio.InputError as e:
            return job.tell("failed", code=e.code, message=str(e))
        except Exception as e:
            log(traceback.format_exc())
            return job.tell("failed", code="worker", message=_explain(e))
        with self._changed:
            self._jobs.append(job)
            self._changed.notify()

    def _cancel(self, command: dict) -> None:
        name, dropped = str(command["job"]), []
        with self._changed:
            for i, job in enumerate(list(self._jobs)):
                if job.name == name:
                    job.cancelled.set()
                    if i > 0:
                        self._jobs.remove(job)
                        dropped.append(job)
        for job in dropped:
            job.tell("cancelled")

    def _close(self) -> None:
        with self._changed:
            self._closed = True
            for job in self._jobs:
                job.cancelled.set()
            self._changed.notify()


def _explain(e: Exception) -> str:
    if isinstance(e, MemoryError) or gpu.is_full(e):
        return "There was not enough free memory to analyse the song. Close other programs and try again."
    if isinstance(e, OSError) and (e.errno == 28 or getattr(e, "winerror", None) == 112):
        return "The disk is full. Free some space and try again."
    return f"The analysis stopped because of a fault in the program ({type(e).__name__}). Try again."


def _warm_up() -> None:
    """Load the libraries now, so the first song does not wait for them."""
    start = time.perf_counter()
    import beat_this.inference  # noqa: F401
    import demucs.hf  # noqa: F401
    import librosa
    import numpy as np
    import soundfile  # noqa: F401

    from fern_worker import notes, pipeline, rhythm, sketch, stems  # noqa: F401
    from fern_worker.vendor import btc  # noqa: F401

    notes.session()
    import basic_pitch.inference  # noqa: F401

    # librosa compiles some of its code on first use.
    audio.tuning_cents(np.sin(np.arange(audio.ANALYSIS_RATE) * 0.1, dtype=np.float32))
    librosa.resample(np.zeros(4410, np.float32), orig_sr=audio.SAMPLE_RATE, target_sr=audio.ANALYSIS_RATE)
    log(f"libraries loaded in {time.perf_counter() - start:.1f} s")


def main() -> int:
    # Libraries print, and child processes inherit what they find. Both get stderr and an empty
    # stdin, and only this module holds the pipes with the commands and the events.
    commands = os.fdopen(os.dup(0), "rb")
    events = os.fdopen(os.dup(1), "wb")
    empty = os.open(os.devnull, os.O_RDONLY)
    os.dup2(empty, 0)
    os.dup2(2, 1)
    sys.stdout = sys.stderr
    if sys.platform == "win32":
        # Below normal priority: the first pass is already playing while the second one computes.
        kernel = ctypes.windll.kernel32
        kernel.GetCurrentProcess.restype = ctypes.c_void_p
        kernel.SetPriorityClass(ctypes.c_void_p(kernel.GetCurrentProcess()), 0x4000)
    Server(commands, events).run()
    sys.stderr.flush()
    # The reading thread may still hold stdin, which would keep a normal exit waiting.
    os._exit(0)
