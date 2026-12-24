"""Builds the synthetic set: truth files, audio, true stems and a manifest.

    .venv/Scripts/python make_songs.py            everything
    .venv/Scripts/python make_songs.py --only dev one split (dev, test, timing) or song id
    .venv/Scripts/python make_songs.py --truth    truth files only, no audio
    .venv/Scripts/python make_songs.py --table    print what the set contains
"""
import argparse
import hashlib
import json
import tempfile
import time
from collections import Counter, defaultdict
from pathlib import Path

from chords import VOCAB, tier
from compose import Builder
from songs import all_songs

HERE = Path(__file__).resolve().parent
SONGS_DIR, AUDIO_DIR = HERE / "songs", HERE / "audio"
MANIFEST = SONGS_DIR / "manifest.json"


def sha256(path):
    h = hashlib.sha256()
    with open(path, "rb") as f:
        while block := f.read(1 << 20):
            h.update(block)
    return h.hexdigest()


def truth_path(song):
    return SONGS_DIR / song.split / song.id / "truth.json"


def build(only, with_audio):
    from render import FLUIDSYNTH, SOUNDFONT, render
    manifest = json.loads(MANIFEST.read_text(encoding="utf-8")) if MANIFEST.exists() else {"songs": {}}
    if with_audio:
        manifest["soundfont"] = {"file": SOUNDFONT.name, "sha256": sha256(SOUNDFONT), "licence": "MIT"}
        manifest["synth"] = {"name": "FluidSynth 2.6.4", "sha256": sha256(FLUIDSYNTH)}
    for song in all_songs():
        if only and only not in (song.split, song.id):
            continue
        t0 = time.time()
        builder = Builder(song).play()
        path = truth_path(song)
        path.parent.mkdir(parents=True, exist_ok=True)
        truth = builder.truth(f"../../../audio/{song.id}/mix.wav")
        path.write_text(json.dumps(truth, indent=1), encoding="utf-8", newline="\n")
        entry = manifest["songs"].setdefault(song.id, {})
        entry.update(split=song.split, lens=song.lens, seed=song.seed, truth=sha256(path),
                     seconds=round(truth["chords"][-1]["end"], 1))
        if with_audio:
            with tempfile.TemporaryDirectory(dir=HERE) as tmp:
                files = render(builder, AUDIO_DIR / song.id, Path(tmp), stems=song.split != "timing")
            entry["audio"] = {f.relative_to(AUDIO_DIR / song.id).as_posix(): sha256(f) for f in files}
        print(f"{song.id:12} {entry['seconds']:6.1f} s of music, built in {time.time() - t0:.1f} s")
    MANIFEST.write_text(json.dumps(manifest, indent=1, sort_keys=True), encoding="utf-8", newline="\n")


def composition():
    """Counts per split, lens, tier and chord type, read from the truth files."""
    rows = defaultdict(lambda: {"songs": 0, "seconds": 0.0, "chords": 0, "slash": 0, "tiers": Counter(), "tierSeconds": Counter()})
    kinds = defaultdict(Counter)
    for path in sorted(SONGS_DIR.glob("*/*/truth.json")):
        truth = json.loads(path.read_text(encoding="utf-8"))
        if truth["origin"] != "synthetic":
            continue
        split = path.parent.parent.name
        for key in ((split, truth["lens"]), (split, "all")):
            row = rows[key]
            row["songs"] += 1
            for c in truth["chords"]:
                length = c["end"] - c["start"]
                row["seconds"] += length
                if c["chord"]:
                    row["chords"] += 1
                    row["slash"] += c["chord"]["bass"] != c["chord"]["root"]
                    row["tiers"][tier(c["chord"])] += 1
                    row["tierSeconds"][tier(c["chord"])] += length
        for c in truth["chords"]:
            if c["chord"]:
                kinds[split][c["chord"]["quality"]] += 1
    return rows, kinds


def print_table():
    rows, kinds = composition()
    print("| Split | Lens | Songs | Seconds | Chords | Tier 1 | Tier 2 | Tier 3 | Tier 4 | Slash |")
    print("| --- | --- | --- | --- | --- | --- | --- | --- | --- | --- |")
    for (split, lens), r in rows.items():
        tiers = " | ".join(f"{r['tiers'][t]} ({r['tierSeconds'][t]:.0f} s)" for t in (1, 2, 3, 4))
        print(f"| {split} | {lens} | {r['songs']} | {r['seconds']:.0f} | {r['chords']} | {tiers} | {r['slash']} |")
    for split in ("dev", "test"):
        print(f"\n{split}: " + ", ".join(f"{q['id']} {kinds[split][q['id']]}" for q in VOCAB))


if __name__ == "__main__":
    ap = argparse.ArgumentParser()
    ap.add_argument("--only")
    ap.add_argument("--truth", action="store_true")
    ap.add_argument("--table", action="store_true")
    a = ap.parse_args()
    if a.table:
        print_table()
    else:
        build(a.only, not a.truth)
