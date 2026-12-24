"""The `separate` command: one separation model on one song, for comparing models."""

import json
import tempfile
from pathlib import Path

from fern_worker import audio, stems
from fern_worker.gpu import Stage


def run(source: Path, out: Path, model: str, overlap: float | None, segment: float | None) -> dict:
    out.mkdir(parents=True, exist_ok=True)
    with tempfile.TemporaryDirectory(dir=out) as work:
        decoded = audio.decode(source, Path(work) / "mix.wav")
        overlap = stems.OVERLAP if overlap is None else overlap
        with Stage("stems", model) as stage:
            found = stems.separate(decoded.path, out, model, overlap, segment=segment)
    report = {
        "model": model,
        "overlap": overlap,
        "segment": segment,
        "songSeconds": round(decoded.seconds, 1),
        "seconds": round(stage.seconds, 1),
        "peakVramMb": stage.peak,
        "stems": {s: str(f.relative_to(out)) for s, f in found.files.items()},
    }
    (out / "separate.json").write_text(json.dumps(report, indent=2))
    return report
