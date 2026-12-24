"""Time and GPU memory per stage for one song: `python measure.py song.wav [--benchmark]`.

Cold is a new process: imports, GPU start-up and model loading included. Warm is the same song
again in that process. Nothing comes from the cache. PyTorch MB is what the evidence file reports;
device MB is what the driver counts for the whole GPU, which includes about 100-300 MB of overhead.
"""

import subprocess
import sys
import tempfile
import threading
import time
from pathlib import Path


def device_mb() -> int:
    out = subprocess.run(
        ["nvidia-smi", "--query-gpu=memory.used", "--format=csv,noheader,nounits"], capture_output=True, text=True
    ).stdout
    return int(out.split()[0])


def main(song: Path, how: dict) -> None:
    began = time.perf_counter()
    before = device_mb()
    from fern_worker import pipeline
    from fern_worker.listener import Listener

    highest: dict[str, int] = {}
    now = ["start"]

    def watch():
        while now[0] != "end":
            used = device_mb()
            highest[now[0]] = max(highest.get(now[0], 0), used)
            time.sleep(0.05)

    watcher = threading.Thread(target=watch, daemon=True)
    watcher.start()
    print(f"GPU memory in use before: {before} MB")
    for run in ("cold", "warm"):
        start = began if run == "cold" else time.perf_counter()
        marks = {}

        class Marks(Listener):
            def passed(self, name: str):
                marks[name] = time.perf_counter() - start

        with tempfile.TemporaryDirectory(ignore_cleanup_errors=True) as out:
            now[0] = run
            result = pipeline.analyse(song, Path(out), use_cache=False, listener=Marks(), **how)
        print(f"\n{run}: song {result['source']['durationSec']:.0f} s")
        for t in result["timings"]:
            print(f"  {t['stage']:8} {t['seconds']:6.1f} s  {t['peakVramMb'] or '-':>5} MB  {t['model'] or ''}")
        print(f"  sketch pass written after {marks['sketch']:.1f} s, full pass after {marks['full']:.1f} s")
        print(f"  highest device memory {highest.get(run, 0)} MB")
    now[0] = "end"
    watcher.join()


if __name__ == "__main__":
    import warnings

    warnings.filterwarnings("ignore")
    # As the web app runs it; the benchmark runs both chord models and keeps whole stems.
    app = {"sketch_models": ["btc"], "playback": True}
    main(Path(sys.argv[1]), {} if "--benchmark" in sys.argv else app)
