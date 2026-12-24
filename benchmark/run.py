"""Runs the benchmark: audio -> worker -> theory engine -> scores.

    .venv/Scripts/python run.py --split dev                      reuse finished evidence, make the rest
    .venv/Scripts/python run.py --split dev --evidence ../worker/out   use evidence made elsewhere, never start the worker
    .venv/Scripts/python run.py --split dev --oracle             true notes and beats in, no audio
    .venv/Scripts/python run.py --split test                     the held-out songs; every run is logged
    .venv/Scripts/python run.py --split timing                   the 4-minute song, for the speed budget
    Options: --force  --origin owner  --songs id id  --source notes  --keep-stems

Writes results/<time>-<name>.json and .md.
"""
import argparse
import hashlib
import json
import shutil
import subprocess
import sys
import time
from collections import Counter, defaultdict
from datetime import datetime
from pathlib import Path

import numpy as np
import soundfile as sf

import score
from make_songs import MANIFEST, sha256
from report import write_report

HERE = Path(__file__).resolve().parent
ROOT = HERE.parent
WORKER, THEORY = ROOT / "worker", ROOT / "packages" / "theory"
WORK, RESULTS = HERE / "work", HERE / "results"


def source_hash(folder, patterns):
    """Changes whenever the source does. Reads file bytes only to hash them."""
    h, count = hashlib.sha256(), 0
    for p in sorted({p for pattern in patterns for p in folder.glob(pattern)}):
        if p.is_file() and not {"node_modules", "__pycache__", ".venv"} & set(p.parts):
            h.update(p.relative_to(folder).as_posix().encode())
            h.update(p.read_bytes())
            count += 1
    return h.hexdigest()[:16] if count else None


def versions():
    return {
        "worker": source_hash(WORKER, ["fern_worker/**/*.py", "pyproject.toml", "uv.lock"]),
        "theory": source_hash(THEORY, ["src/**/*.ts", "src/**/*.json", "package.json"]),
        "contracts": source_hash(ROOT / "contracts", ["*"]),
        "scorer": source_hash(HERE, ["score.py", "chords.py", "run.py"]),
        "songs": sha256(MANIFEST)[:16],
    }


# --- Songs -----------------------------------------------------------------

def find_songs(split, origin, only):
    songs = []
    if origin == "synthetic":
        known = json.loads(MANIFEST.read_text(encoding="utf-8"))["songs"]
        for sid, entry in sorted(known.items()):
            if entry["split"] == split:
                path = HERE / "songs" / split / sid / "truth.json"
                if sha256(path) != entry["truth"]:
                    sys.exit(f"{path} differs from the manifest. Rebuild with make_songs.py; do not edit truth by hand.")
                songs.append((sid, path, entry))
    else:
        from owner import build_all
        for path, labels_split in build_all():
            if labels_split == split:
                songs.append((path.parent.name, path, None))
    if only:
        songs = [s for s in songs if s[0] in only]
    if not songs:
        sys.exit(f"no {origin} songs in {split}")
    out = []
    for sid, path, entry in songs:
        truth = json.loads(path.read_text(encoding="utf-8"))
        out.append({"id": sid, "truth": truth, "audio": (path.parent / truth["audio"]).resolve(), "entry": entry})
    return out


def check_audio_files(songs):
    for s in songs:
        if not s["audio"].exists():
            sys.exit(f"{s['audio']} is missing. Run make_songs.py first.")
        s["sha"] = sha256(s["audio"])
        if s["entry"] and s["sha"] != s["entry"]["audio"]["mix.wav"]:
            sys.exit(f"{s['audio']} differs from the manifest. Rebuild with make_songs.py.")


# --- Evidence --------------------------------------------------------------

def load_evidence(path, sha):
    """Evidence that belongs to this audio, or the reason it cannot be used."""
    if not path.exists():
        return None, "no evidence file"
    try:
        e = json.loads(path.read_text(encoding="utf-8"))
    except ValueError as err:
        return None, f"unreadable evidence: {err}"
    if e.get("schemaVersion") != 1:
        return None, "evidence has another schema version"
    if e["source"]["sha256"] != sha:
        return None, "evidence was made from other audio"
    if e["notes"] is None:
        return None, "evidence stops after the sketch"
    return e, None


def run_worker(songs, force, version):
    """Makes evidence for songs that have none from this worker version."""
    todo = []
    for s in songs:
        folder = WORK / "evidence" / s["id"]
        meta = folder / "made-by.json"
        s["evidencePath"] = folder / "evidence.json"
        fresh = meta.exists() and json.loads(meta.read_text())["worker"] == version
        if force or not fresh or load_evidence(s["evidencePath"], s["sha"])[1]:
            todo.append(s)
    if not todo:
        return
    python = WORKER / ".venv" / "Scripts" / "python.exe"
    if not python.exists():
        sys.exit("worker/.venv is missing. Install the worker, or pass --evidence or --oracle.")
    print(f"worker: {len(todo)} songs ({', '.join(s['id'] for s in todo)})", flush=True)
    for s in todo:
        shutil.rmtree(s["evidencePath"].parent, ignore_errors=True)
    base = [str(python), "-m", "fern_worker"]
    # The worker's own cache is off: a benchmark must time and test the code as it is now.
    tail = ["--pass", "full", "--sketch-models", "btc,lv-chordia", "--no-cache"]
    mixes = [s for s in todo if s["audio"].name == "mix.wav"]
    # batch names a lone mix.wav "mix", not after its folder, so one song goes through analyze.
    if len(mixes) == 1:
        jobs = [(["analyze", str(mixes[0]["audio"])], WORK / "evidence" / mixes[0]["id"], mixes)]
    else:
        jobs = [(["batch", *(str(s["audio"]) for s in mixes)], WORK / "evidence", mixes)] if mixes else []
    jobs += [(["analyze", str(s["audio"])], s["evidencePath"].parent, [s]) for s in todo if s not in mixes]
    for args, out, group in jobs:
        done = subprocess.run([*base, *args, "--out", str(out), *tail], cwd=WORKER, capture_output=True, text=True, encoding="utf-8", errors="replace")
        for s in group:
            if not s["evidencePath"].exists():
                s["error"] = f"worker: {(done.stderr or 'no evidence written').strip()[-400:]}"
            else:
                (s["evidencePath"].parent / "made-by.json").write_text(json.dumps({"worker": version, "audio": s["sha"]}))


def oracle_evidence(truth):
    """What a perfect listener would hand over: true notes and beats, and no labels at all."""
    beats = truth["beats"]
    bars = Counter()
    for a, b in zip(beats, beats[1:] + [{"beatInBar": 1}]):
        if b["beatInBar"] == 1:
            bars[a["beatInBar"]] += 1
    gaps = np.diff([b["time"] for b in beats])
    playing = lambda s: s == "drums" or bool(truth["notes"].get(s))
    return {
        "schemaVersion": 1,
        "source": {"fileName": "oracle.wav", "sha256": "0" * 64, "durationSec": truth["chords"][-1]["end"] + 1.6, "tuningCents": 0},
        "rhythm": {"beats": beats, "tempoBpm": float(60 / np.median(gaps)), "beatsPerBar": bars.most_common(1)[0][0]},
        "sketches": [],
        "stems": {s: {"present": playing(s), "relativeDb": -8 if playing(s) else -80, "file": None}
                  for s in ("vocals", "drums", "bass", "guitar", "piano", "other")},
        "notes": {s: truth["notes"].get(s, []) for s in ("vocals", "bass", "guitar", "piano", "other")},
        "timings": [], "warnings": ["oracle: true notes and beats, no audio"],
    }


def separation(song, evidence, folder):
    """Compares separated stems with the true ones, one pair in memory at a time."""
    saved = folder / "separation.json"
    if saved.exists() and saved.parent.is_relative_to(WORK):
        return json.loads(saved.read_text())
    true_dir = song["audio"].parent / "stems"
    if not true_dir.exists() or not evidence["stems"]:
        return None
    read = lambda p: sf.read(p, dtype="float32", always_2d=True)
    mix, rate = read(song["audio"])
    out = {}
    for name, info in evidence["stems"].items():
        path = folder / info["file"] if info["file"] else None
        if path is None or not path.exists():
            continue
        est, est_rate = read(path)
        if est_rate != rate:
            from scipy.signal import resample_poly
            est = resample_poly(est, rate, est_rate, axis=0)
        if est.shape[1] == 1:
            est = np.repeat(est, 2, axis=1)
        n = min(len(est), len(mix))
        true_file = true_dir / f"{name}.flac"
        truth = {name: read(true_file)[0][:n]} if true_file.exists() else {}
        out.update(score.score_separation(truth, {name: est[:n]}, mix[:n]))
        out[name]["present"] = info["present"]
    if folder.is_relative_to(WORK):
        saved.write_text(json.dumps(out))
    return out


# --- Chart -----------------------------------------------------------------

def derive(evidence_path, source):
    cmd = ["node", str(THEORY / "src" / "cli.ts"), "derive", str(evidence_path), *(["--source", source] if source else [])]
    done = subprocess.run(cmd, capture_output=True, text=True, encoding="utf-8", cwd=ROOT)
    if done.returncode:
        raise RuntimeError(f"theory: {done.stderr.strip()[-400:]}")
    return json.loads(done.stdout)


# --- Main ------------------------------------------------------------------

def main():
    ap = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    ap.add_argument("--split", choices=["dev", "test", "timing"], required=True)
    ap.add_argument("--origin", choices=["synthetic", "owner"], default="synthetic")
    ap.add_argument("--oracle", action="store_true")
    ap.add_argument("--evidence", type=Path, help="folder with <song id>/evidence.json; the worker is not started")
    ap.add_argument("--force", action="store_true", help="make all evidence again")
    ap.add_argument("--songs", nargs="+", metavar="ID")
    ap.add_argument("--source", choices=["auto", "notes", "sketch"])
    ap.add_argument("--keep-stems", action="store_true")
    a = ap.parse_args()

    started, before = time.time(), versions()
    songs = find_songs(a.split, a.origin, a.songs)
    mode = "oracle" if a.oracle else "supplied evidence" if a.evidence else "full"
    if a.oracle:
        for s in songs:
            if not s["truth"].get("notes"):
                sys.exit("oracle needs true notes, which only synthetic songs have")
            s["evidencePath"] = WORK / "oracle" / s["id"] / "evidence.json"
            s["evidencePath"].parent.mkdir(parents=True, exist_ok=True)
            s["evidencePath"].write_text(json.dumps(oracle_evidence(s["truth"])), encoding="utf-8")
    else:
        check_audio_files(songs)
        if a.evidence:
            for s in songs:
                s["evidencePath"] = a.evidence.resolve() / s["id"] / "evidence.json"
        else:
            run_worker(songs, a.force, before["worker"])

    scored, timings, models, warnings, heard = [], {}, {}, defaultdict(list), {}
    for s in songs:
        try:
            if "error" in s:
                raise RuntimeError(s["error"])
            if a.oracle:
                evidence = json.loads(s["evidencePath"].read_text(encoding="utf-8"))
            else:
                evidence, why = load_evidence(s["evidencePath"], s["sha"])
                if evidence is None:
                    raise RuntimeError(why)
            chart = derive(s["evidencePath"], a.source)
            one = score.score_song(s["truth"], chart, None if a.oracle else evidence)
            if not a.oracle:
                folder = s["evidencePath"].parent
                one["separation"] = separation(s, evidence, folder)
                if not a.keep_stems and folder.is_relative_to(WORK):
                    shutil.rmtree(folder / "stems", ignore_errors=True)
                timings[s["id"]] = {"duration": evidence["source"]["durationSec"], "stages": evidence["timings"]}
                models.update({score.short_name(k["model"]): k["model"] for k in evidence["sketches"]})
                warnings.update({s["id"]: evidence["warnings"]} if evidence["warnings"] else {})
                heard[s["id"]] = datetime.fromtimestamp(s["evidencePath"].stat().st_mtime).isoformat(timespec="seconds")
            scored.append(one)
            keep = WORK / ("charts-oracle" if a.oracle else "charts")
            keep.mkdir(parents=True, exist_ok=True)
            (keep / f"{s['id']}.json").write_text(json.dumps(chart), encoding="utf-8")
        except (RuntimeError, score.ScoreError, KeyError, ValueError) as err:
            s["error"] = f"{type(err).__name__}: {err}" if not isinstance(err, RuntimeError) else str(err)
            print(f"FAILED {s['id']}: {s['error']}")
    if not scored:
        sys.exit("nothing could be scored")

    after = versions()
    notes = []
    failed = {s["id"]: s["error"] for s in songs if "error" in s}
    changed = [k for k in before if before[k] != after[k]]
    if failed:
        notes.append(f"{len(failed)} of {len(songs)} songs have no result, so no gate can pass.")
    if changed:
        notes.append(f"Source changed while this ran ({', '.join(changed)}). Run it again before trusting it.")
    if a.evidence:
        notes.append(f"Evidence was supplied from {a.evidence} and was not made by this run, so the worker version that made it is unknown.")
    if a.songs:
        notes.append("Only some songs of the split were run.")
    if a.source:
        notes.append(f"The theory engine was told to use only: {a.source}.")

    aggregate = score.aggregate(scored)
    gates = score.judge(aggregate, complete=not (failed or changed or a.songs))
    if a.oracle:
        for g in gates:
            g["verdict"] = "NOT A GATE"
        notes.append("Oracle: the engine was handed the true notes and beats. This shows naming mistakes only and decides no gate.")
    elif a.split != "test":
        notes.append(f"{a.split} is not the held-out set. The gate is decided on test.")
    result = {
        "schemaVersion": 1, "time": datetime.now().isoformat(timespec="seconds"), "split": a.split, "origin": a.origin,
        "mode": mode, "versions": after, "models": models, "notes": notes, "failed": failed, "gates": gates,
        **aggregate, "timings": timings, "evidenceMade": heard, "workerWarnings": dict(warnings),
        "choices": score.CHOICES, "secondsTaken": round(time.time() - started, 1),
    }
    RESULTS.mkdir(exist_ok=True)
    name = "-".join([datetime.now().strftime("%Y%m%d-%H%M%S"), a.split, *(["owner"] if a.origin == "owner" else []),
                     *(["oracle"] if a.oracle else [])])
    (RESULTS / f"{name}.json").write_text(json.dumps(result, indent=1), encoding="utf-8")
    if a.split == "test":
        with open(RESULTS / "test-runs.log", "a", encoding="utf-8") as log:
            log.write(f"{result['time']} {name} mode={mode} worker={after['worker']} theory={after['theory']}\n")
        result["testRuns"] = sum(1 for _ in open(RESULTS / "test-runs.log", encoding="utf-8"))
    text = write_report(result)
    (RESULTS / f"{name}.md").write_text(text, encoding="utf-8")
    print(text.split("\n## Scores")[0])
    print(f"\nresults/{name}.md   ({result['secondsTaken']} s)")


if __name__ == "__main__":
    sys.stdout.reconfigure(encoding="utf-8")
    main()
