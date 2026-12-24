"""Turns hand-written labels into Truth files.

    .venv/Scripts/python owner.py            convert and check every song in songs/owner
    .venv/Scripts/python owner.py <folder>   one song

The format is described in README.md.
"""
import json
import re
import sys
from pathlib import Path

from chords import ChordError, equal_readings, key_of, note_pc, parse_symbol, written_tones
from compose import quarters

HERE = Path(__file__).resolve().parent
OWNER_DIR = HERE / "songs" / "owner"
LENSES = ("jazz", "prog", "math", "pop")
HEADERS = ("title", "lens", "audio", "split", "key", "meter")
TIME = re.compile(r"^(?:(\d+):)?(\d+(?:\.\d+)?)\s*(?=\||end\b|$)")


class LabelError(ValueError):
    pass


def seconds(m):
    return int(m[1] or 0) * 60 + float(m[2])


def read_cell(cell, line):
    """'<Cm7:3=Eb6/C' -> (chord, symbol, beats or None, early, alternates)."""
    early = cell.startswith("<")
    names, *_ = [cell.lstrip("<")]
    beats = None
    m = re.match(r"^([^=]*?):(\d+(?:\.\d+)?)(=.*)?$", names)
    if m:
        names, beats = m[1] + (m[3] or ""), float(m[2])
    first, *others = names.split("=")
    try:
        return parse_symbol(first), first, beats, early, [parse_symbol(o) for o in others]
    except ChordError as e:
        raise LabelError(f"line {line}: {e}") from None


def read_labels(text):
    """Returns the headers and a list of bars, some of them with a known start time."""
    head, bars, key, meter, end, pending = {}, [], None, None, None, None
    for number, raw in enumerate(text.splitlines(), 1):
        line = raw.split("//")[0].strip()
        if not line or line.startswith("[") and line.endswith("]"):
            continue
        m = re.match(r"^(\w+)\s*:\s*(.+)$", line)
        if m and m[1].lower() in HEADERS:
            name, value = m[1].lower(), m[2].strip()
            if name == "key":
                parts = value.split()
                if len(parts) != 2 or parts[1] not in ("major", "minor"):
                    raise LabelError(f"line {number}: write the key as 'Bb major' or 'C# minor'")
                try:
                    key = (note_pc(parts[0]), parts[1])
                except ChordError as e:
                    raise LabelError(f"line {number}: {e}") from None
            elif name == "meter":
                if not re.match(r"^\d+/(2|4|8|16)$", value):
                    raise LabelError(f"line {number}: write the meter as 4/4 or 7/8")
                meter = value
            else:
                head[name] = value
            continue
        m = TIME.match(line)
        if m:
            pending = seconds(m)
            line = line[m.end():].strip()
        if end is not None:
            raise LabelError(f"line {number}: nothing may follow the end line")
        if line == "end":
            if pending is None:
                raise LabelError(f"line {number}: the end line needs a time, such as '3:45.2 end'")
            end = pending
            continue
        if not line.startswith("|"):
            raise LabelError(f"line {number}: expected a header, a time, or bars that start with '|'")
        if key is None or meter is None:
            raise LabelError(f"line {number}: give 'key:' and 'meter:' before the first bar")
        if not bars and pending is None:
            raise LabelError(f"line {number}: the first line of bars needs a time")
        count = int(meter.split("/")[0])
        for cells in line.strip("|").split("|"):
            cells = cells.split()
            if cells == ["%"]:
                if not bars:
                    raise LabelError(f"line {number}: '%' repeats a bar, but there is none before it")
                chords = [dict(c, early=False) for c in bars[-1]["chords"]]
                if bars[-1]["count"] != count:
                    raise LabelError(f"line {number}: '%' cannot repeat a bar in another meter")
            else:
                read = [read_cell(c, number) for c in cells]
                fixed = sum(r[2] for r in read if r[2] is not None)
                free = sum(r[2] is None for r in read)
                if not read or (free and fixed >= count) or (not free and abs(fixed - count) > 1e-6):
                    raise LabelError(f"line {number}: bar '{' '.join(cells)}' does not add up to {count} beats")
                chords = [{"chord": c, "symbol": s, "beats": b if b is not None else (count - fixed) / free, "early": e, "others": o}
                          for c, s, b, e, o in read]
            bars.append({"chords": chords, "count": count, "length": quarters(meter), "key": key, "time": pending, "line": number})
            pending = None
    if end is None:
        raise LabelError("the last line must give the time the last bar ends, such as '3:45.2 end'")
    missing = [h for h in ("title", "lens", "audio") if h not in head]
    if missing:
        raise LabelError(f"missing header: {', '.join(missing)}")
    if head["lens"] not in LENSES:
        raise LabelError(f"lens must be one of {', '.join(LENSES)}")
    if head.setdefault("split", "test") not in ("dev", "test"):
        raise LabelError("split must be dev or test")
    if not bars:
        raise LabelError("no bars")
    return head, bars, end


def place_bars(bars, end):
    """Bars between two known times share the time in proportion to their length."""
    marks = [i for i, b in enumerate(bars) if b["time"] is not None] + [len(bars)]
    times = [bars[i]["time"] for i in marks[:-1]] + [end]
    starts = []
    for i, j, a, b in zip(marks, marks[1:], times, times[1:]):
        if b <= a:
            raise LabelError(f"line {bars[i]['line']}: the time after this line is not later ({a:.2f} then {b:.2f})")
        total, at = sum(x["length"] for x in bars[i:j]), 0.0
        for x in bars[i:j]:
            starts.append(a + (b - a) * at / total)
            at += x["length"]
    return [*starts, end]


def tempo_warnings(bars, starts):
    """A slip of the keyboard in a time shows up as a sudden change of speed."""
    speed = [60 * b["length"] / (z - a) for b, a, z in zip(bars, starts, starts[1:])]
    return [f"line {bars[i]['line']}: the tempo jumps from {speed[i - 1]:.0f} to {speed[i]:.0f}; check the times"
            for i in range(1, len(bars)) if not 0.75 < speed[i] / speed[i - 1] < 1.34]


def to_truth(text, song_id):
    head, bars, end = read_labels(text)
    starts = place_bars(bars, end)
    r = lambda x: round(x, 4)
    chords, beats, keys = [], [], []
    for bar, a, z in zip(bars, starts, starts[1:]):
        beat = (z - a) / bar["count"]
        beats += [{"time": r(a + i * beat), "beatInBar": i + 1} for i in range(bar["count"])]
        if keys and keys[-1]["at"] == bar["key"]:
            keys[-1]["end"] = r(z)
        else:
            keys.append({"at": bar["key"], "start": r(a), "end": r(z)})
        at = a
        for c in bar["chords"]:
            # An early chord starts half a beat before its written place.
            start = at - (beat / 2 if c["early"] else 0)
            if chords:
                chords[-1]["end"] = r(start)
            listed = equal_readings(c["chord"], written_tones(c["chord"])) if c["chord"] else []
            seen, alternates = {key_of(c["chord"])}, []
            for other in [*c["others"], *listed]:
                if key_of(other) not in seen:
                    seen.add(key_of(other))
                    alternates.append(other)
            chords.append({"start": r(start), "end": r(at + c["beats"] * beat), "chord": c["chord"], "symbol": c["symbol"], "alternates": alternates})
            at += c["beats"] * beat
    if chords[0]["start"] > 0.05:
        chords.insert(0, {"start": 0.0, "end": chords[0]["start"], "chord": None, "symbol": "N.C.", "alternates": []})
    truth = {"schemaVersion": 1, "id": song_id, "title": head["title"], "lens": head["lens"], "origin": "owner", "audio": head["audio"],
             "keys": [{"start": k["start"], "end": k["end"], "tonic": k["at"][0], "mode": k["at"][1]} for k in keys],
             "beats": beats, "chords": chords}
    return truth, head["split"], tempo_warnings(bars, starts)


def build(folder):
    labels = folder / "labels.txt"
    truth, split, warnings = to_truth(labels.read_text(encoding="utf-8-sig"), folder.name)
    audio = folder / truth["audio"]
    if not audio.exists():
        raise LabelError(f"audio file {truth['audio']} is not in the folder")
    import soundfile as sf
    length = sf.info(str(audio)).duration
    if truth["chords"][-1]["end"] > length + 0.5:
        raise LabelError(f"labels end at {truth['chords'][-1]['end']:.1f} s but the audio is {length:.1f} s long")
    path = folder / "truth.json"
    path.write_text(json.dumps(truth, indent=1), encoding="utf-8", newline="\n")
    return path, split, warnings


def build_all():
    out = []
    for labels in sorted(OWNER_DIR.glob("*/labels.txt")):
        try:
            path, split, _ = build(labels.parent)
        except LabelError as e:
            sys.exit(f"{labels.parent.name}: {e}")
        out.append((path, split))
    return out


if __name__ == "__main__":
    sys.stdout.reconfigure(encoding="utf-8")
    folders = [Path(sys.argv[1])] if len(sys.argv) > 1 else [p.parent for p in sorted(OWNER_DIR.glob("*/labels.txt"))]
    bad, count = 0, {}
    for f in folders:
        try:
            path, split, warnings = build(f)
            t = json.loads(path.read_text(encoding="utf-8"))
            count[(split, t["lens"])] = count.get((split, t["lens"]), 0) + 1
            print(f"ok    {f.name}: {len(t['chords'])} chords, {len(t['beats'])} beats, {split}")
            for w in warnings:
                print(f"      check {w}")
        except LabelError as e:
            bad += 1
            print(f"ERROR {f.name}: {e}")
    print(f"{sum(count.values())} of 20 songs ready: " + (", ".join(f"{s} {x} {n}" for (s, x), n in sorted(count.items())) or "none yet"))
    sys.exit(1 if bad else 0)
