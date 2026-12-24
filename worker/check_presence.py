"""How often `present` is right, on the benchmark's dev songs and on mixes of their true stems with
instruments left out: `python check_presence.py [--again]`. Dev songs only; the rest are held out.

What the models heard is kept in out/dev/presence, so changed thresholds are checked in a second.
--again separates everything anew."""

import json
import sys
import tempfile
from collections import Counter
from pathlib import Path

import numpy as np
import soundfile as sf

from fern_worker import audio, evidence, notes, presence, stems

HERE = Path(__file__).resolve().parent
SONGS = HERE.parent / "benchmark" / "audio"
KEPT = HERE / "out" / "dev" / "presence"
# "-x" leaves one instrument out of the full mix; the others name what plays.
SPARSE = {
    "dev-jazz-1": ["guitar", "piano", "piano+bass", "guitar+bass+drums", "piano+bass+drums"],
    "dev-prog-1": ["guitar", "other", "bass+drums", "guitar+bass+drums"],
    "dev-math-1": ["guitar", "piano", "guitar+drums", "piano+bass+drums"],
    "dev-pop-1": ["guitar", "piano", "vocals", "vocals+guitar", "vocals+piano", "guitar+bass+drums"],
}


def cases():
    for song, sparse in SPARSE.items():
        there = sorted(f.stem for f in (SONGS / song / "stems").glob("*.flac"))
        yield song, "all", there
        for name in ["-" + s for s in there] + sparse:
            yield song, name, [s for s in there if s != name[1:]] if name[0] == "-" else name.split("+")


def hear(song: str, playing: list[str]) -> dict:
    x = sum(sf.read(SONGS / song / "stems" / f"{s}.flac", dtype="float32")[0] for s in playing)
    with tempfile.TemporaryDirectory(ignore_cleanup_errors=True) as work:
        mix = Path(work) / "mix.wav"
        sf.write(mix, x / np.abs(x).max() * 0.9, audio.SAMPLE_RATE, subtype="FLOAT")
        found = stems.separate(mix, Path(work) / "stems")
        heard = notes.transcribe_all(lambda s: audio.load_mono(found.files[s]), found.power, found.mix_power)
    return {"power": {s: p.tolist() for s, p in found.power.items()}, "mix": found.mix_power.tolist(), "notes": heard}


def main() -> None:
    KEPT.mkdir(parents=True, exist_ok=True)
    counts = Counter()
    for song, name, playing in cases():
        file = KEPT / f"{song}_{name}.json"
        if "--again" in sys.argv or not file.exists():
            file.write_text(json.dumps(hear(song, playing)))
        kept = json.loads(file.read_text())
        decided = presence.decide({s: np.array(p) for s, p in kept["power"].items()}, np.array(kept["mix"]), kept["notes"])
        wrong = []
        for stem, info in decided.items():
            verdict = {(1, 1): "right", (0, 0): "right", (1, 0): "missed", (0, 1): "false"}[stem in playing, info["present"]]
            counts[stem, verdict] += 1
            if verdict != "right":
                wrong.append(f"{stem} {verdict} ({info['relativeDb']} dB)")
        print(f"{song[4:]:7} {name:18} {', '.join(wrong) or 'right'}", flush=True)
    for stem in [*evidence.STEMS, None]:
        c = Counter()
        for (s, verdict), n in counts.items():
            if stem in (s, None):
                c[verdict] += n
        print(f"{stem or 'all':8} right {c['right']:3} of {sum(c.values()):3}, missed {c['missed']}, false {c['false']}")


if __name__ == "__main__":
    main()
