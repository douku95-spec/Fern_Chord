"""The synthesised clip through every stage, with the real models."""

import json
import shutil
import subprocess
import time
from pathlib import Path

import numpy as np
import pytest

from fern_worker import audio, pipeline, stems

ROOT = Path(__file__).resolve().parents[2]


def typescript_errors(value: str, kind: str = "Evidence", contract: str = "evidence") -> str:
    """Let the TypeScript compiler compare a value with a type in contracts/."""
    file = ROOT / "worker" / "out" / "contract-check.ts"
    file.parent.mkdir(exist_ok=True)
    file.write_text(f'import type {{ {kind.removesuffix("[]")} }} from "../../contracts/{contract}.ts";\nexport const e: {kind} = {value};\n', encoding="utf-8")
    try:
        return subprocess.run(
            ["node", str(ROOT / "node_modules/typescript/bin/tsc"), "--noEmit", "--strict", "--allowImportingTsExtensions"]
            + ["--types", "", "--module", "esnext", "--moduleResolution", "bundler", str(file)],
            capture_output=True, text=True,
        ).stdout
    finally:
        file.unlink()


def test_both_passes_match_the_contract(analysed):
    _, after_sketch, full = analysed
    for e in (after_sketch, full):
        assert typescript_errors(json.dumps(e)) == ""
    broken = json.loads(json.dumps(full))
    del broken["stems"]["piano"]["present"]
    assert "present" in typescript_errors(json.dumps(broken)), "the check itself must be able to fail"


def test_the_sketch_is_usable_before_the_stems(analysed):
    _, after_sketch, full = analysed
    assert after_sketch["stems"] is None and after_sketch["notes"] is None
    assert after_sketch["sketches"] == full["sketches"] and after_sketch["rhythm"] == full["rhythm"]


def test_source_facts(analysed, clip):
    e = analysed[2]
    assert e["source"]["fileName"] == clip[0].name
    assert e["source"]["durationSec"] == pytest.approx(20.2, abs=0.05)
    assert e["source"]["tuningCents"] == pytest.approx(12, abs=4)


def test_beats(analysed):
    r = analysed[2]["rhythm"]
    assert r["tempoBpm"] == pytest.approx(100, abs=1) and r["beatsPerBar"] == 4
    down = [b["time"] for b in r["beats"] if b["beatInBar"] == 1]
    assert np.allclose(down[:8], np.arange(8) * 2.4, atol=0.07)


def test_both_sketches_name_the_chords(analysed, clip):
    for sketch in analysed[2]["sketches"]:
        for c in clip[1]:
            middle = (c["start"] + c["end"]) / 2
            got = next(s["label"] for s in sketch["segments"] if s["start"] <= middle < s["end"])
            assert got == c["label"], f"{sketch['model']} at {middle:.1f} s"


def test_stems_and_notes(analysed, clip):
    import soundfile as sf

    out, _, e = analysed
    for s in e["stems"].values():
        info = sf.info(str(out / s["file"]))
        assert info.samplerate == 44100 and abs(info.duration - e["source"]["durationSec"]) < 0.01
    assert e["stems"]["bass"]["present"] and e["stems"]["drums"]["present"]
    assert not e["stems"]["vocals"]["present"] and e["notes"]["vocals"] == []

    def heard(where, n):
        # Basic Pitch hears the start of the lowest bass notes up to 0.12 s late.
        return any(h["midi"] == n["midi"] and abs(h["start"] - n["start"]) < 0.15 for h in where)

    bass = [n for n in clip[2] if n["part"] == "bass"]
    chords = [n for n in clip[2] if n["part"] == "chords"]
    everywhere = [n for s in ("guitar", "piano", "other") for n in e["notes"][s]]
    assert np.mean([heard(e["notes"]["bass"], n) for n in bass]) >= 0.9
    assert np.mean([heard(everywhere, n) for n in chords]) >= 0.8


def test_timings(analysed):
    t = analysed[2]["timings"]
    assert [x["stage"] for x in t] == ["decode", "rhythm", "sketch", "sketch", "stems", "notes", "store"]
    assert all(x["peakVramMb"] is None for x in t if x["stage"] in ("decode", "notes", "store"))
    assert max(x["peakVramMb"] or 0 for x in t) < 3500


def test_second_run_comes_from_the_cache(analysed, clip, tmp_path):
    start = time.perf_counter()
    again = pipeline.analyse(clip[0], tmp_path)
    assert time.perf_counter() - start < 2
    first = analysed[2]
    for key in ("source", "rhythm", "sketches", "stems", "notes"):
        assert again[key] == first[key]
    assert "cache" in again["warnings"][-1] and (tmp_path / "stems" / "bass.flac").exists()


def test_new_stems_mean_new_notes(clip, tmp_path, monkeypatch):
    monkeypatch.setitem(pipeline.VERSIONS, "stems", 999)
    again = pipeline.analyse(clip[0], tmp_path, sketch_models=["btc"])
    assert again["warnings"] == ["Taken from the cache, with the times of the first run: rhythm, sketch."]


def test_a_cache_folder_that_vanished_is_made_again(clip, tmp_path):
    from fern_worker.cache import Cache

    pipeline.analyse(clip[0], tmp_path, sketch_models=["btc"])
    cache = Cache(audio.sha256_of(clip[0]))
    for folder in cache.dir.iterdir():
        if folder.is_dir():
            shutil.rmtree(folder)
    pipeline.analyse(clip[0], tmp_path / "2", sketch_models=["btc"])
    assert (tmp_path / "2" / "stems" / "bass.flac").exists()
    shutil.rmtree(cache.dir)
    pipeline.analyse(clip[0], tmp_path / "3", sketch_models=["btc"])
    assert (tmp_path / "3" / "stems" / "bass.flac").exists()


def test_a_full_graphics_card_falls_back_to_the_processor(clip, tmp_path, monkeypatch):
    import torch

    from fern_worker import gpu, rhythm

    seen, real = [], rhythm.analyse

    def crowded(y, progress):
        seen.append(gpu.device())
        if len(seen) == 1:
            raise torch.OutOfMemoryError("CUDA out of memory.")
        return real(y, progress)

    monkeypatch.setattr(rhythm, "analyse", crowded)
    e = pipeline.analyse(clip[0], tmp_path, full=False, sketch_models=["btc"], use_cache=False)
    assert seen[-1] == "cpu" and len(e["rhythm"]["beats"]) > 20 and "too full" in e["warnings"][0]


def test_lv_chordia_matches_its_own_package(clip, tmp_path):
    from lv_chordia.chord_recognition import chord_recognition

    from fern_worker import sketch

    plain = shutil.copy(clip[0], tmp_path / "clip.wav")
    theirs = [(s["chord"], s["start_time"]) for s in chord_recognition(str(plain))]
    ours = [(label, float(f"{a:.2f}")) for a, _, label, _ in sketch.lv_chordia(audio.load_mono(plain), "submission")]
    assert ours == theirs


def test_streamed_stems_match_demucs(clip, tmp_path):
    import soundfile as sf
    import torch
    from demucs.apply import apply_model

    mix = audio.decode(clip[0], tmp_path / "mix.wav").path
    ours = stems.separate(mix, tmp_path / "stems")
    x = torch.from_numpy(sf.read(str(mix), dtype="float32")[0].T)
    mean, std = x.mean(0).mean(), x.mean(0).std() + 1e-8
    model = stems.load_model(stems.DEFAULT_MODEL)
    device = "cuda" if torch.cuda.is_available() else "cpu"
    want = apply_model(model, ((x - mean) / std)[None], shifts=0, overlap=stems.OVERLAP, device=device)[0] * std + mean
    for name, theirs in zip(model.sources, want):
        got = torch.from_numpy(sf.read(str(ours.files[name]), dtype="float32")[0].T)
        assert (got - theirs.clip(-1, 1)).abs().max() < 2e-3, name


@pytest.mark.parametrize("kind", ["one second", "silence", "a single note"])
def test_odd_songs_survive(tmp_path, kind):
    import clips

    if kind == "one second":
        x = clips.song(bars=1)[0][:44100]
    elif kind == "silence":
        x = np.zeros((44100 * 12, 2), np.float32)
    else:
        x = np.repeat(clips.tone(64, 11, 0.3, 5)[:, None], 2, 1).astype(np.float32) * 0.3
    e = pipeline.analyse(clips.save(x, tmp_path / "odd.wav"), tmp_path / "out")
    assert typescript_errors(json.dumps(e)) == ""
