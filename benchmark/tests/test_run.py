"""The runner's bookkeeping, with a stand-in for the worker process."""
import json
import shutil
import sys
from pathlib import Path
from types import SimpleNamespace

import pytest

HERE = Path(__file__).resolve().parent.parent
sys.path.insert(0, str(HERE))

import run  # noqa: E402


@pytest.fixture
def bench(tmp_path, monkeypatch):
    """One song, and a pretend worker that counts its calls."""
    calls = []
    audio = tmp_path / "audio" / "song-1" / "mix.wav"
    audio.parent.mkdir(parents=True)
    audio.write_bytes(b"one")
    python = tmp_path / "worker" / ".venv" / "Scripts" / "python.exe"
    python.parent.mkdir(parents=True)
    python.touch()
    monkeypatch.setattr(run, "WORK", tmp_path / "work")
    monkeypatch.setattr(run, "WORKER", tmp_path / "worker")
    behaviour = SimpleNamespace(fails=False)

    def worker(cmd, **_):
        calls.append(cmd)
        if not behaviour.fails:
            out = Path(cmd[cmd.index("--out") + 1])
            if "batch" in cmd:  # like the real worker: a lone file goes by its own name
                out /= audio.stem
            out.mkdir(parents=True)
            (out / "evidence.json").write_text(json.dumps(
                {"schemaVersion": 1, "source": {"sha256": run.sha256(audio)}, "notes": {}, "sketches": []}))
        return SimpleNamespace(returncode=2 if behaviour.fails else 0, stderr="error: bad file", stdout="")

    monkeypatch.setattr(run.subprocess, "run", worker)
    song = lambda: [{"id": "song-1", "audio": audio, "sha": run.sha256(audio)}]
    return SimpleNamespace(calls=calls, song=song, audio=audio, behaviour=behaviour)


def test_evidence_is_reused_only_while_nothing_changed(bench):
    run.run_worker(bench.song(), False, "v1")
    run.run_worker(bench.song(), False, "v1")
    assert len(bench.calls) == 1
    run.run_worker(bench.song(), False, "v2")  # the worker's code changed
    assert len(bench.calls) == 2
    run.run_worker(bench.song(), True, "v2")  # forced
    assert len(bench.calls) == 3
    bench.audio.write_bytes(b"two")  # the song changed
    run.run_worker(bench.song(), False, "v2")
    assert len(bench.calls) == 4
    assert "--no-cache" in bench.calls[0]


def test_a_failed_worker_leaves_an_error_and_no_old_evidence(bench):
    run.run_worker(bench.song(), False, "v1")
    bench.behaviour.fails = True
    songs = bench.song()
    run.run_worker(songs, False, "v2")
    assert "bad file" in songs[0]["error"] and not songs[0]["evidencePath"].exists()


def test_supplied_evidence_for_other_audio_is_refused(bench):
    run.run_worker(bench.song(), False, "v1")
    path = bench.song()[0]["audio"].parents[2] / "work" / "evidence" / "song-1" / "evidence.json"
    assert run.load_evidence(path, "another hash")[1] == "evidence was made from other audio"


def test_oracle_evidence_holds_no_labels():
    truth = json.loads((HERE / "songs/dev/dev-math-1/truth.json").read_text(encoding="utf-8"))
    e = run.oracle_evidence(truth)
    text = json.dumps(e)
    assert e["sketches"] == [] and "chord" not in text and "symbol" not in text and truth["id"] not in text and truth["title"] not in text
    assert e["rhythm"]["beatsPerBar"] == 7 and e["stems"]["other"]["present"] is False


def test_source_hash_sees_every_change(tmp_path):
    (tmp_path / "a.py").write_text("x")
    first = run.source_hash(tmp_path, ["**/*.py"])
    assert run.source_hash(tmp_path, ["**/*.py"]) == first
    (tmp_path / "a.py").write_text("y")
    assert run.source_hash(tmp_path, ["**/*.py"]) != first
    shutil.rmtree(tmp_path)
    assert run.source_hash(tmp_path, ["**/*.py"]) is None
