"""Builds worker/demo/, the song a new visitor sees first, in the layout of a finished project.

    .venv/Scripts/python make_demo.py

demo_song.py composes and renders it with the benchmark's tools. The result is packed as MP3 and
goes through the same analysis as any upload, so the demo shows what the app really hears.
"""

import json
import shutil
import subprocess
from pathlib import Path

import imageio_ffmpeg

from fern_worker import pipeline

HERE = Path(__file__).resolve().parent
WORK = HERE / "out" / "dev" / "demo"
DEMO = HERE / "demo"
LIMIT_BYTES = 15_000_000


def main() -> None:
    subprocess.run([str(HERE.parent / "benchmark/.venv/Scripts/python.exe"), "-B", str(HERE / "demo_song.py"), str(WORK)], check=True)
    shutil.rmtree(DEMO, ignore_errors=True)
    DEMO.mkdir()
    mp3 = ["-codec:a", "libmp3lame", "-b:a", "192k", "-map_metadata", "-1", str(DEMO / "source.mp3")]
    subprocess.run([imageio_ffmpeg.get_ffmpeg_exe(), "-v", "error", "-y", "-i", str(WORK / "mix.wav"), *mp3], check=True)
    pipeline.analyse(DEMO / "source.mp3", DEMO, sketch_models=["btc"], playback=True)
    title = json.loads((WORK / "truth.json").read_text(encoding="utf-8"))["title"]
    credit = "Written for Fern Chord. Rendered with FluidSynth and the MuseScore General soundfont (MIT licence)."
    (DEMO / "demo.json").write_text(json.dumps({"title": title, "credit": credit}, indent=1), encoding="utf-8")
    size = sum(f.stat().st_size for f in DEMO.rglob("*") if f.is_file())
    print(f"{title}: {size / 1e6:.1f} MB in {DEMO}")
    if size > LIMIT_BYTES:
        raise SystemExit("The demo is larger than 15 MB.")


if __name__ == "__main__":
    main()
