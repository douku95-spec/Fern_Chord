import os
import sys
import tempfile
from pathlib import Path

# Tests keep their own cache, so they never read or fill the real one.
os.environ["FERN_CACHE_DIR"] = tempfile.mkdtemp(prefix="fern-test-cache-")
sys.path.insert(0, str(Path(__file__).parent))

import clips
import pytest


@pytest.fixture(scope="session")
def clip(tmp_path_factory):
    """20 seconds of known chords, bass and drums, tuned 12 cents sharp."""
    audio, chords, notes = clips.song(bars=8, cents=12)
    path = clips.save(audio, tmp_path_factory.mktemp("clip") / "Ünicode näme 1.wav")
    return path, chords, notes


@pytest.fixture(scope="session")
def analysed(clip, tmp_path_factory):
    """The clip through every stage, plus what evidence.json held after the sketch pass."""
    import json

    from fern_worker import pipeline
    from fern_worker.listener import Listener

    out = tmp_path_factory.mktemp("out")
    after_sketch = {}

    class AtTheSketch(Listener):
        def passed(self, name):
            if name == "sketch":
                after_sketch.update(json.loads((out / "evidence.json").read_text(encoding="utf-8")))

    pipeline.analyse(clip[0], out, listener=AtTheSketch())
    return out, after_sketch, json.loads((out / "evidence.json").read_text(encoding="utf-8"))
