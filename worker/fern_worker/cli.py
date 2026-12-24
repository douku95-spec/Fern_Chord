import argparse
import json
import sys
import time
import warnings
from pathlib import Path

from fern_worker.audio import InputError
from fern_worker.listener import Listener


def _models(text: str) -> list[str]:
    from fern_worker.sketch import MODELS

    names = [m.strip() for m in text.split(",") if m.strip()]
    if not names or any(n not in MODELS for n in names):
        raise argparse.ArgumentTypeError(f"choose from {', '.join(MODELS)}, separated by commas")
    return names


def parser() -> argparse.ArgumentParser:
    p = argparse.ArgumentParser(prog="fern_worker", description="Turn an MP3 or WAV into evidence.json.")
    sub = p.add_subparsers(dest="command", required=True)

    def shared(c):
        c.add_argument("--pass", dest="passes", choices=["sketch", "full"], default="full")
        c.add_argument("--sketch-models", type=_models, default="btc,lv-chordia", help="btc, lv-chordia, lv-chordia-full; the first is the quick sketch")
        c.add_argument("--no-cache", action="store_true", help="run every stage again")

    a = sub.add_parser("analyze", help="analyse one song")
    a.add_argument("audio", type=Path)
    a.add_argument("--out", type=Path, required=True)
    a.add_argument("--playback", action="store_true",
                   help="write the chunks and peaks the player needs instead of whole stems; never uses the cache")
    shared(a)

    b = sub.add_parser("batch", help="analyse several songs in one process, which saves the start-up time")
    b.add_argument("audio", type=Path, nargs="+")
    b.add_argument("--out", type=Path, required=True, help="each song goes to <out>/<its name>/")
    shared(b)

    s = sub.add_parser("separate", help="only split a song into stems")
    s.add_argument("audio", type=Path)
    s.add_argument("--out", type=Path, required=True)
    s.add_argument("--model", default="htdemucs_6s")
    s.add_argument("--overlap", type=float, default=None)
    s.add_argument("--segment", type=float, default=None, help="seconds; leave out for the length the model was trained on")

    sub.add_parser("serve", help="take jobs on stdin and report on stdout, as contracts/project.ts says")
    sub.add_parser("fetch-models", help="download the model weights and check them")
    return p


def main(argv: list[str] | None = None) -> int:
    for stream in (sys.stdout, sys.stderr):
        stream.reconfigure(encoding="utf-8", errors="replace")
    # Harmless here: lv-chordia never uses pydub's FFmpeg, and the last piece of a song may be short.
    warnings.filterwarnings("ignore", message="Couldn't find ffmpeg or avconv")
    warnings.filterwarnings("ignore", message="pkg_resources is deprecated")
    warnings.filterwarnings("ignore", message="n_fft=.* is too large for input signal")
    args = parser().parse_args(argv)
    commands = {"analyze": _analyze, "batch": _batch, "separate": _separate, "serve": _serve, "fetch-models": _fetch}
    try:
        return commands[args.command](args)
    except InputError as e:
        print(f"error: {e}", file=sys.stderr)
        return 2


def _say(text: str) -> None:
    print(text, file=sys.stderr, flush=True)


class _Console(Listener):
    def say(self, text: str) -> None:
        _say(text)


def _one(audio: Path, out: Path, args) -> None:
    from fern_worker import pipeline

    start = time.perf_counter()
    pipeline.analyse(audio, out, args.passes == "full", args.sketch_models, not args.no_cache,
                     getattr(args, "playback", False), _Console())
    _say(f"done in {time.perf_counter() - start:.1f} s")
    print(out / "evidence.json")


def _analyze(args) -> int:
    _one(args.audio, args.out, args)
    return 0


def _batch(args) -> int:
    stems = [a.stem for a in args.audio]
    # Songs that share a file name, such as mix.wav, go by the name of their folder.
    names = stems if len(set(stems)) == len(stems) else [a.resolve().parent.name for a in args.audio]
    failed = 0
    for audio, name in zip(args.audio, names):
        _say(f"== {name}")
        try:
            _one(audio, args.out / name, args)
        except InputError as e:
            failed += 1
            print(f"error: {name}: {e}", file=sys.stderr)
    return 2 if failed else 0


def _separate(args) -> int:
    from fern_worker import separators

    report = separators.run(args.audio, args.out, args.model, args.overlap, args.segment)
    print(json.dumps(report, indent=2))
    return 0


def _serve(args) -> int:
    from fern_worker import serve

    return serve.main()


def _fetch(args) -> int:
    from fern_worker import weights

    for name in weights.WEIGHTS:
        print(name, weights.ensure(name))
    bad = weights.verify()
    if bad:
        print("error: these files do not match their checksum: " + ", ".join(bad), file=sys.stderr)
    return 1 if bad else 0
