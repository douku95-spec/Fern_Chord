"""Results of slow stages, kept by the hash of the audio file and the settings used."""

import hashlib
import json
import os
import shutil
from pathlib import Path

from fern_worker.paths import CACHE_DIR

LIMIT_BYTES = 2_000_000_000


class Cache:
    def __init__(self, sha256: str, enabled: bool = True):
        self.dir = CACHE_DIR / sha256
        self.enabled = enabled

    def path(self, stage: str, settings: str) -> Path:
        return self.dir / f"{stage}-{hashlib.sha256(settings.encode()).hexdigest()[:12]}"

    def get(self, stage: str, settings: str) -> dict | None:
        path = self.path(stage, settings).with_suffix(".json")
        if not self.enabled or not path.exists():
            return None
        os.utime(self.dir)
        return json.loads(path.read_text(encoding="utf-8"))

    def put(self, stage: str, settings: str, value: dict) -> None:
        self.dir.mkdir(parents=True, exist_ok=True)
        path = self.path(stage, settings).with_suffix(".json")
        part = path.with_suffix(".part")
        part.write_text(json.dumps(value, allow_nan=False), encoding="utf-8")
        os.replace(part, path)


def link(source: Path, target: Path) -> None:
    """Put a cached file in the output folder without a second copy on disk where possible."""
    target.unlink(missing_ok=True)
    try:
        os.link(source, target)
    except OSError:
        shutil.copyfile(source, target)


def prune(limit: int = LIMIT_BYTES) -> None:
    """Drop the songs used longest ago until the cache fits the limit."""
    if not CACHE_DIR.exists():
        return
    songs = sorted((d for d in CACHE_DIR.iterdir() if d.is_dir()), key=lambda d: d.stat().st_mtime, reverse=True)
    used = 0
    for i, song in enumerate(songs):
        used += sum(f.stat().st_size for f in song.rglob("*") if f.is_file())
        if used > limit and i > 0:
            shutil.rmtree(song, ignore_errors=True)
