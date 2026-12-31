"""Run the stages in order and store what they find."""

import shutil
import tempfile
import time
from contextlib import nullcontext
from pathlib import Path

import numpy as np

from fern_worker import audio, evidence, gpu, presence
from fern_worker.cache import Cache, link, prune
from fern_worker.gpu import Stage
from fern_worker.listener import Listener
from fern_worker.playback import Playback, load_mono

# Raise a number when a stage's code changes its results, so old cached results are left alone.
VERSIONS = {"decode": 3, "rhythm": 3, "sketch": 2, "stems": 2, "notes": 4}


class Job:
    """One song. The audio is decoded only when some stage is not cached."""

    def __init__(self, source: Path, work: Path, listener: Listener):
        self.source = source
        self.work = work
        self.listener = listener
        self.decoded: audio.Decoded | None = None
        self._mono: np.ndarray | None = None

    def decode(self) -> audio.Decoded:
        if self.decoded is None:
            self.decoded = audio.decode(self.source, self.work / "mix.wav", lambda f: self.listener.stage("decode", f))
        return self.decoded

    @property
    def mix(self) -> Path:
        return self.decode().path

    @property
    def mono(self) -> np.ndarray:
        if self._mono is None:
            self._mono = audio.lifted(audio.load_mono(self.mix))
        return self._mono

    def drop_mono(self) -> None:
        self._mono = None


def analyse(source: Path, out: Path, full: bool = True, sketch_models: list[str] | None = None,
            use_cache: bool = True, playback: bool = False, listener: Listener | None = None) -> dict:
    """Write out/evidence.json after the sketch pass, and again after the full pass.

    The stems go to out/stems as whole files, or with `playback` to out/playback as chunks, together
    with the mix, playback.json and peaks.json. Playback never uses the cache: a person who removes
    a song must not leave its stems behind there."""
    source, out = source.resolve(), out.resolve()
    if not source.is_file() or source.stat().st_size > audio.MAX_BYTES:
        audio.check(source)
    out.mkdir(parents=True, exist_ok=True)
    for left in out.glob(".work-*"):
        shutil.rmtree(left, ignore_errors=True)
    work = Path(tempfile.mkdtemp(prefix=".work-", dir=out))
    try:
        with Playback(out) if playback else nullcontext() as tracks:
            return _run(source, out, work, full, sketch_models or ["btc", "lv-chordia"],
                        use_cache and not playback, tracks, listener or Listener())
    finally:
        shutil.rmtree(work, ignore_errors=True)


def _run(source: Path, out: Path, work: Path, full: bool, sketch_models: list[str], use_cache: bool,
         tracks: Playback | None, listener: Listener) -> dict:
    job = Job(source, work, listener)
    timings: list[dict] = []
    reused: list[str] = []
    warnings: list[str] = []

    listener.stage("decode", None)
    with Stage("decode", "ffmpeg", on_gpu=False) as stage:
        sha256 = audio.sha256_of(source)
        cache = Cache(sha256, use_cache)
        facts = cache.get("decode", str(VERSIONS["decode"]))
        if facts is None:
            decoded = job.decode()
            if tracks:
                tracks.start_mix(job.mix)
            facts = {
                "durationSec": round(decoded.seconds, 3),
                "tuningCents": audio.tuning_cents(job.mono),
                "warnings": decoded.warnings,
            }
            cache.put("decode", str(VERSIONS["decode"]), facts)
    warnings += facts["warnings"]
    timings.append(stage.timing())
    listener.say(f"decode   {stage.seconds:6.1f} s  {facts['durationSec']:.1f} s of audio")

    def step(name: str, model: str, settings: str, work, whole=lambda result: True) -> dict:
        """Take a stage from the cache, or run it and keep its result and its timing.
        `work(progress)` does the stage; `whole` says whether a kept result still has its files."""
        progress = lambda fraction: listener.stage(name, fraction)
        progress(0.0)
        settings = f"{VERSIONS[name]} {model} {settings}"
        kept = cache.get(name, settings)
        if kept is None or not whole(kept["result"]):
            with Stage(name, model, on_gpu=name != "notes") as s:
                try:
                    result = work(progress)
                except RuntimeError as e:
                    if not gpu.is_full(e):
                        raise
                    result = None
                if result is None:
                    gpu.free()
                    warnings.append(f"The graphics card was too full for the {name} stage, so the processor did it, which is slower.")
                    with gpu.left_alone():
                        result = work(progress)
            kept = {"result": result, "timing": s.timing()}
            cache.put(name, settings, kept)
        else:
            reused.append(name)
            model += ", from the cache"
        timings.append(kept["timing"])
        t = kept["timing"]
        listener.say(f"{name:8} {t['seconds']:6.1f} s  {t['peakVramMb'] or '-':>5} MB  {model}")
        return kept["result"]

    from fern_worker import rhythm, sketch

    result = {
        "schemaVersion": 1,
        "source": {
            "fileName": source.name,
            "sha256": sha256,
            "durationSec": facts["durationSec"],
            "tuningCents": facts["tuningCents"],
        },
        "rhythm": step("rhythm", rhythm.MODEL, "", lambda progress: rhythm.analyse(job.mono, progress)),
        "sketches": [
            {
                "model": sketch.MODELS[m],
                "segments": step("sketch", sketch.MODELS[m], "", lambda progress: sketch.analyse(m, job.mono, progress)),
            }
            for m in sketch_models
        ],
        "stems": None,
        "notes": None,
        "timings": timings,
        "warnings": warnings,
    }
    clear_bars = result["rhythm"].pop("clearBars")
    if not result["rhythm"]["beats"]:
        warnings.append("No beats were found.")
    elif not clear_bars:
        warnings.append("The bar lines are unclear; bars of four beats are a guess.")
    if tracks:
        tracks.publish()
    _store(result, out, reused)
    listener.passed("sketch")
    listener.say("sketch pass written")
    job.drop_mono()
    if not full:
        return result

    from fern_worker import notes, stems

    settings = f"overlap {stems.OVERLAP}"
    folder = cache.path("stems", settings + str(VERSIONS["stems"]))

    def separate(progress) -> dict:
        found = stems.separate(job.mix, work / "stems", progress=progress, writer=tracks.writer if tracks else None)
        if not tracks:
            folder.mkdir(parents=True, exist_ok=True)
            for file in found.files.values():
                file.replace(folder / file.name)
        return {
            "files": {s: f.name for s, f in found.files.items()},
            "power": {s: [float(f"{v:.4g}") for v in p] for s, p in found.power.items()},
            "mixPower": [float(f"{v:.4g}") for v in found.mix_power],
        }

    def load(stem: str) -> np.ndarray:
        return load_mono(tracks.dir / stem) if tracks else audio.load_mono(folder / split["files"][stem])

    split = step("stems", stems.DEFAULT_MODEL, settings, separate,
                 whole=lambda kept: all((folder / f).exists() for f in kept["files"].values()))
    power = {s: np.array(p) for s, p in split["power"].items()}
    mix_power = np.array(split["mixPower"])
    heard = step("notes", notes.MODEL, f"on {stems.DEFAULT_MODEL} {settings} {VERSIONS['stems']}",
                 lambda progress: notes.transcribe_all(load, power, mix_power, progress))

    listener.stage("store", None)
    start = time.perf_counter()
    found = presence.decide(power, mix_power, heard)
    for name, file in split["files"].items():
        found[name]["file"] = None
        if not tracks:
            (out / "stems").mkdir(exist_ok=True)
            link(folder / file, out / "stems" / file)
            found[name]["file"] = f"stems/{file}"
    result["stems"] = {s: found[s] for s in evidence.STEMS}
    result["notes"] = {s: heard[s] for s in evidence.PITCHED}
    if tracks:
        tracks.publish()
    _store(result, out, reused, start)
    listener.passed("full")
    if not tracks:
        prune()
    listener.say("full pass written")
    return result


def _store(result: dict, out: Path, reused: list[str], start: float | None = None) -> None:
    start = start or time.perf_counter()
    note = "Taken from the cache, with the times of the first run: "
    result["warnings"][:] = [w for w in result["warnings"] if not w.startswith(note)]
    if reused:
        result["warnings"].append(note + ", ".join(dict.fromkeys(reused)) + ".")
    result["timings"][:] = [t for t in result["timings"] if t["stage"] != "store"]
    evidence.write(result, out / "evidence.json")
    result["timings"].append(
        {"stage": "store", "seconds": round(time.perf_counter() - start, 3), "peakVramMb": None, "model": None}
    )
    evidence.write(result, out / "evidence.json")
