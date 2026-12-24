"""Build, check and store evidence.json. The shape is contracts/evidence.ts."""

import math
from pathlib import Path

from fern_worker import files

STEMS = ["vocals", "drums", "bass", "guitar", "piano", "other"]
PITCHED = [s for s in STEMS if s != "drums"]


def write(evidence: dict, path: Path) -> None:
    problems = check(evidence)
    if problems:
        raise RuntimeError("Refusing to write bad evidence: " + "; ".join(problems[:5]))
    files.write_json(evidence, path)


def check(e: dict) -> list[str]:
    """What the TypeScript types cannot say: order, ranges and whole coverage."""
    bad = []
    seconds = e["source"]["durationSec"]
    late = seconds + 0.05

    times = [b["time"] for b in e["rhythm"]["beats"]]
    if times != sorted(times) or any(not 0 <= t <= late for t in times):
        bad.append("beats out of order or outside the song")
    if any(b["beatInBar"] < 1 for b in e["rhythm"]["beats"]):
        bad.append("beatInBar below 1")

    for sketch in e["sketches"]:
        parts = sketch["segments"]
        if not parts or parts[0]["start"] != 0 or abs(parts[-1]["end"] - seconds) > 0.05:
            bad.append(f"{sketch['model']} does not cover the song")
        if any(abs(a["end"] - b["start"]) > 0.002 for a, b in zip(parts, parts[1:])):
            bad.append(f"{sketch['model']} has gaps or overlaps")
        if any(s["confidence"] is not None and not 0 <= s["confidence"] <= 1 for s in parts):
            bad.append(f"{sketch['model']} has a confidence outside 0 to 1")

    if (e["stems"] is None) != (e["notes"] is None):
        bad.append("stems and notes must arrive together")
    if e["stems"] is not None:
        if sorted(e["stems"]) != sorted(STEMS) or sorted(e["notes"]) != sorted(PITCHED):
            bad.append("missing or extra stems")
        for stem, notes in e["notes"].items():
            if any(not 0 <= n["start"] < n["end"] <= late for n in notes):
                bad.append(f"{stem} has a note outside the song")
            if any(not (0 <= n["midi"] <= 127 and 0 <= n["velocity"] <= 1) for n in notes):
                bad.append(f"{stem} has a pitch or velocity out of range")
        if any(not math.isfinite(s["relativeDb"]) for s in e["stems"].values()):
            bad.append("a stem level is not a number")
    return bad
