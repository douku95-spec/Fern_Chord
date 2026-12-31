"""The worker as the web server runs it: a child process that reads commands and writes events."""

import hashlib
import json
import queue
import subprocess
import sys
import threading
import time
from pathlib import Path

import clips
import numpy as np
import pytest
import soundfile as sf
from test_pipeline import typescript_errors

WORKER = Path(__file__).resolve().parents[1]


class Serve:
    def __init__(self):
        self.process = subprocess.Popen(
            [sys.executable, "-m", "fern_worker", "serve"], cwd=WORKER,
            stdin=subprocess.PIPE, stdout=subprocess.PIPE, stderr=subprocess.PIPE,
        )
        self.lines, self.log = queue.Queue(), []
        threading.Thread(target=lambda: [self.lines.put(line) for line in self.process.stdout], daemon=True).start()
        threading.Thread(target=lambda: [self.log.append(line) for line in self.process.stderr], daemon=True).start()

    def send(self, **command):
        self.process.stdin.write(json.dumps(command, ensure_ascii=False).encode() + b"\n")
        self.process.stdin.flush()

    def until(self, found, seconds=90):
        """All events up to the first one that `found` accepts."""
        events, end = [], time.monotonic() + seconds
        while time.monotonic() < end:
            try:
                events.append(json.loads(self.lines.get(timeout=0.5)))
            except queue.Empty:
                assert self.process.poll() is None, b"".join(self.log).decode(errors="replace")
                continue
            if found(events[-1]):
                return events
        raise AssertionError(f"nothing came; events: {events[-5:]}, log: {b''.join(self.log[-20:]).decode(errors='replace')}")

    def close(self):
        self.process.stdin.close()
        return self.process.wait(10)


def ends(job):
    return lambda e: e.get("job") == job and e["type"] in ("done", "failed", "cancelled")


@pytest.fixture(scope="module")
def serve():
    s = Serve()
    yield s
    assert s.close() == 0


@pytest.fixture(scope="module")
def served(serve, clip, tmp_path_factory):
    """The clip analysed by the running worker, with what the files held at each pass."""
    out = tmp_path_factory.mktemp("projects") / "Ünï 1" / "result"
    serve.send(type="analyze", job="eins", audio=str(clip[0]), out=str(out))
    seen, events = {}, []
    while not events or events[-1]["type"] not in ("done", "failed"):
        events += serve.until(lambda e: e["type"] in ("pass", "done", "failed"))
        if events[-1]["type"] == "pass":
            seen[events[-1]["pass"]] = {
                name: json.loads((out / f"{name}.json").read_text(encoding="utf-8")) for name in ("evidence", "playback", "peaks")
            }
    return out, events, seen


def contract_errors(name: str, value) -> str:
    return typescript_errors(json.dumps(value), name, "project")


def test_events(served):
    _, events, _ = served
    assert contract_errors("WorkerEvent[]", events) == ""
    assert events[-1] == {"type": "done", "job": "eins"}
    stages = [e["stage"] for e in events if e["type"] == "stage"]
    assert list(dict.fromkeys(stages)) == ["decode", "rhythm", "sketch", "stems", "notes", "store"]
    for stage in ("stems", "notes"):
        shares = [e["fraction"] for e in events if e.get("stage") == stage]
        assert len(shares) >= 3 and shares == sorted(shares) and 0 <= shares[0] < shares[-1] <= 1, (stage, shares)
    kinds = [e.get("pass") or e.get("stage") for e in events]
    assert kinds.index("sketch") < kinds.index("stems") < kinds.index("full")


def test_each_pass_is_complete_when_it_is_announced(served, clip):
    out, _, seen = served
    for name, files in seen.items():
        assert contract_errors("PlaybackManifest", files["playback"]) == "" and contract_errors("Peaks", files["peaks"]) == ""
        assert typescript_errors(json.dumps(files["evidence"])) == ""
        assert (files["evidence"]["stems"] is None) == (name == "sketch")
        tracks = ["mix"] if name == "sketch" else ["mix", "drums", "bass", "other", "vocals", "guitar", "piano"]
        assert files["playback"]["tracks"] == tracks == list(files["peaks"]["tracks"])
    assert len(seen["full"]["evidence"]["sketches"]) == 1
    assert sorted(p.name for p in out.iterdir()) == ["evidence.json", "peaks.json", "playback", "playback.json"]


def test_joined_chunks_are_the_song(served, clip):
    out, _, seen = served
    manifest = seen["full"]["playback"]
    want = sf.read(str(clip[0]), dtype="int16", always_2d=True)[0]
    assert manifest["totalFrames"] == len(want)
    for track in manifest["tracks"]:
        chunks = [out / "playback" / track / f"{i:04d}.flac" for i in range(manifest["chunkCount"])]
        assert sorted((out / "playback" / track).iterdir()) == chunks
        parts = [sf.read(str(c), dtype="int16", always_2d=True)[0] for c in chunks]
        assert {len(p) for p in parts[:-1]} == {manifest["chunkFrames"]} and sum(map(len, parts)) == len(want)
        assert sf.info(str(chunks[0])).subtype == "PCM_16" and parts[0].shape[1] == 2
        joined = np.concatenate(parts)
        if track == "mix":
            assert np.array_equal(joined, want), "a 16-bit 44.1 kHz song must come back unchanged"
        peaks = seen["full"]["peaks"]
        step = 44100 // peaks["perSecond"]
        loudest = [np.abs(joined[i : i + step].astype(int)).max() * 255 / 32768 for i in range(0, len(joined), step)]
        assert np.allclose(peaks["tracks"][track], loudest, atol=0.51)


def test_served_results_equal_the_benchmarked_ones(served, analysed):
    ours, theirs = served[2]["full"]["evidence"], analysed[2]
    for key in ("source", "rhythm", "notes"):
        assert ours[key] == theirs[key]
    assert ours["sketches"][0] == theirs["sketches"][0]
    for name, stem in ours["stems"].items():
        assert stem == {**theirs["stems"][name], "file": None}


def test_a_bad_file_fails_fast_and_the_next_song_works(serve, clip, tmp_path):
    (tmp_path / "bad.mp3").write_bytes(np.random.default_rng(0).bytes(1_000_000))
    (tmp_path / "x.flac").write_bytes(b"fLaC" + bytes(5000))
    out = tmp_path / "good"
    serve.send(type="analyze", job="good", audio=str(clip[0]), out=str(out))
    start = time.monotonic()
    serve.send(type="analyze", job="bad", audio=str(tmp_path / "bad.mp3"), out=str(tmp_path / "bad"))
    failed = serve.until(ends("bad"))[-1]
    assert failed["type"] == "failed" and failed["code"] == "corrupt" and "try another copy" in failed["message"]
    assert time.monotonic() - start < 2, "a bad file must not wait for the song before it"
    serve.send(type="analyze", job="flac", audio=str(tmp_path / "x.flac"), out=str(tmp_path / "flac"))
    assert serve.until(ends("flac"))[-1]["code"] == "unsupported"
    x = np.zeros((44100 * 60, 2), np.float32)
    x[-1, 1] = np.nan
    sf.write(str(tmp_path / "nan.wav"), x, 44100, subtype="FLOAT")
    serve.send(type="analyze", job="nan", audio=str(tmp_path / "nan.wav"), out=str(tmp_path / "nan"))
    assert serve.until(ends("nan"))[-1]["code"] == "corrupt"
    assert time.monotonic() - start < 4, "none of the bad files may wait"
    assert serve.until(ends("good"))[-1]["type"] == "done"


def test_nonsense_is_ignored(serve):
    serve.process.stdin.write(b'not json\n[]\n{"type":"dance"}\n{"type":"analyze"}\n{"type":"cancel","job":"unknown"}\n')
    serve.send(type="analyze", job="gone", audio="C:/no/such/file.mp3", out="C:/no/such")
    event = serve.until(lambda e: True)[-1]
    assert event["job"] == "gone" and event["code"] == "worker"


@pytest.mark.parametrize("stage", ["rhythm", "stems", "notes"])
def test_cancel(serve, clip, tmp_path, stage):
    out = tmp_path / "out"
    serve.send(type="analyze", job="a", audio=str(clip[0]), out=str(out))
    serve.send(type="analyze", job="b", audio=str(clip[0]), out=str(tmp_path / "b"))
    serve.until(lambda e: e.get("stage") == stage)
    serve.send(type="cancel", job="b")
    serve.send(type="cancel", job="a")
    start = time.monotonic()
    events = serve.until(ends("b")) + serve.until(ends("a"))
    assert time.monotonic() - start < 3
    assert {e["job"] for e in events if e["type"] == "cancelled"} == {"a", "b"} and not (tmp_path / "b").exists()
    listed = json.loads((out / "playback.json").read_text())["tracks"] if stage != "rhythm" else []
    kept = [p.name for p in (out / "playback").iterdir()] if (out / "playback").exists() else []
    assert kept == listed and not list(out.glob(".work-*"))


def test_an_interrupted_folder_can_be_used_again(serve, clip, served, tmp_path):
    """Leftovers of a killed run, and a chunk that a browser holds open for a second."""
    out = tmp_path / "again"
    (out / "playback" / "mix").mkdir(parents=True)
    (out / ".work-old").mkdir()
    (out / ".work-old" / "mix.wav").write_bytes(b"x")
    held = out / "playback" / "mix" / "0000.flac"
    held.write_bytes(b"half a chunk")
    (out / "playback" / "mix" / "0099.flac").write_bytes(b"from a longer song")
    with open(held, "rb"):
        serve.send(type="analyze", job="again", audio=str(clip[0]), out=str(out))
        serve.until(lambda e: e.get("stage") == "rhythm")
        time.sleep(1)
    assert serve.until(ends("again"))[-1]["type"] == "done"

    def digest(folder):
        return {p.relative_to(folder).as_posix(): hashlib.sha256(p.read_bytes()).hexdigest() for p in folder.rglob("*.flac")}

    assert digest(out) == digest(served[0]) and not (out / ".work-old").exists()


def test_gpu_is_free_between_jobs(serve, served):
    import torch

    if not torch.cuda.is_available():
        pytest.skip("no GPU")
    import re

    text = b"".join(serve.log).decode(errors="replace")
    kept = [int(m) for m in re.findall(r"GPU memory kept: (\d+) MB", text)]
    assert kept and max(kept) < 100


def test_end_of_stdin_stops_a_running_job(clip, tmp_path):
    s = Serve()
    s.send(type="analyze", job="a", audio=str(clip[0]), out=str(tmp_path / "out"))
    s.until(lambda e: e.get("stage") == "rhythm")
    start = time.monotonic()
    assert s.close() == 0 and time.monotonic() - start < 5
    assert not list((tmp_path / "out").glob(".work-*"))
