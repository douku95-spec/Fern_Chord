"""Writing files that another program may be reading."""

import json
import os
import time
from pathlib import Path

PATIENCE = 2.0


def replace(part: Path, target: Path) -> None:
    """Put a finished file in its place in one step, so a reader never sees half of it.

    Windows refuses while the target is open elsewhere, such as a chunk a browser is still loading."""
    end = time.monotonic() + PATIENCE
    while True:
        try:
            return os.replace(part, target)
        except PermissionError:
            if time.monotonic() > end:
                raise
            time.sleep(0.05)


def write_json(value: dict, path: Path) -> None:
    part = path.with_name(path.name + ".part")
    part.write_text(json.dumps(value, ensure_ascii=False, allow_nan=False, separators=(",", ":")), encoding="utf-8")
    replace(part, path)
