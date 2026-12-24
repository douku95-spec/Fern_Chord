"""Scores a chart, or a chord model's raw output, against a Truth file.

    .venv/Scripts/python score.py truth.json chart.json [evidence.json]

Fern Chord and the baselines go through the same functions. Choices that affect
the numbers are written down in CHOICES and copied into every report.
"""
import json
import sys
from collections import defaultdict

import mir_eval
import numpy as np

from chords import from_harte, key_of, tier, to_harte

VERSION = 1
CHOICES = [
    "Every measure is weighted by duration and pooled over songs, so a long chord counts more than a short one.",
    "Root, sevenths and tetrads are mir_eval's own functions, unchanged, against the main label only (no alternates).",
    "The bass is removed from both labels before those three. mir_eval otherwise adds the bass to the chord's notes, "
    "which would mark a model with no slash chords wrong twice. The bass has its own gate.",
    "mir_eval's tetrads looks inside one octave, so 9ths, 11ths and 13ths reduce to the seventh chord below them: "
    "C13, C7b9 and C7 score the same. Two exceptions keep an altered fifth: 7b5 and 7alt.",
    "Sevenths ignores time where the true chord is not major, minor, maj7, 7, m7 or N.C. The share of time it covers is reported.",
    "Full label means root, chord type and bass all agree with the label or one of its alternates.",
    "Top three is the main reading plus the first two alternates. A fourth reading is never looked at.",
    "A gap in a chart counts as N.C. N.C. against N.C. is right; N.C. against a chord is wrong.",
    "Bass is the bass of the main reading. Time where the truth is N.C. is left out, since it has no bass.",
    "X (a chord the model cannot name) and any label outside the 43 chord types are never right as a full label. On root, "
    "sevenths and tetrads mir_eval decides, unchanged: X is wrong over every chord, and over N.C. it counts for root only. "
    "The same code reads Fern Chord's labels, which have no X.",
    "Instrument lanes ignore inversion: a guitar's C/E counts as C. The bass lane is right when it shows the note "
    "being played or stays on the chord's bass.",
    "Lanes where the truth has only a melody are not scored.",
    "Boundaries: repeats of the same chord are merged first, then mir_eval's segmentation scores and a hit rate within 0.25 s.",
]
GATES = [
    ("root", "Root, at or above BTC", None),
    ("sevenths", "Sevenths, at or above BTC", None),
    ("tetrads", "Tetrads, at or above BTC", None),
    ("top3", "Full label among the top three readings, 80%", 0.80),
    ("bass", "Bass note of the combined chord, 85%", 0.85),
]
MEASURES = ("root", "sevenths", "tetrads", "top1", "top3", "exact1", "exact3", "bass", "rootAny")
HARMONY_LANES = ("guitar", "piano", "other")
EDGE = 1e-6


class ScoreError(ValueError):
    pass


# --- Two sources, one shape ------------------------------------------------
# An event is {"start", "end", "readings": [identity or "?"], "label", "bass", "confidence"}.
# "label" is a Harte label without bass, for mir_eval. "?" is a name we cannot match.

def events_from_chart(lane_events):
    out = []
    for e in lane_events:
        readings = [e["reading"], *e["alternates"]][:3]
        chord = e["reading"]["chord"]
        heard = e.get("bassPc")
        out.append({"start": e["start"], "end": e["end"], "readings": [key_of(r["chord"]) for r in readings],
                    "label": to_harte(chord, with_bass=False), "bass": None if chord is None else chord["bass"],
                    "heard": heard if heard is not None else (chord or {}).get("bass"), "confidence": e["confidence"]})
    return check_events(out)


def events_from_sketch(segments, unread=None):
    out = []
    for s in segments:
        chord, known = from_harte(s["label"])
        plain = s["label"].split("/")[0]
        try:
            mir_eval.chord.encode(plain)
        except mir_eval.chord.InvalidChordException:
            plain = to_harte(chord, with_bass=False) if known else "X"
        if not known and unread is not None:
            unread[s["label"]] += s["end"] - s["start"]
        out.append({"start": s["start"], "end": s["end"], "readings": [key_of(chord) if known else "?"],
                    "label": plain, "bass": chord["bass"] if known and chord else sketch_bass(s["label"]),
                    "heard": None, "confidence": None})
    return check_events(out)


def sketch_bass(label):
    """The root still tells the bass when only the chord type is unknown."""
    try:
        root, _, degree = mir_eval.chord.encode(label)
        return int(root + degree) % 12 if root >= 0 else None
    except mir_eval.chord.InvalidChordException:
        return None


def check_events(events):
    """Overlaps would let a chart give two answers for the same moment."""
    events = sorted(events, key=lambda e: e["start"])
    for e in events:
        if not (np.isfinite(e["start"]) and np.isfinite(e["end"])):
            raise ScoreError("event with a time that is not a number")
    events = [e for e in events if e["end"] - e["start"] > EDGE]
    for a, b in zip(events, events[1:]):
        if a["end"] > b["start"] + 0.01:
            raise ScoreError(f"events overlap at {b['start']:.2f} s")
    return events


GAP = {"readings": [None], "label": "N", "bass": None, "heard": None, "confidence": None, "gap": True}


# --- Chord scores ----------------------------------------------------------

def cells(truth_chords, events):
    """Cuts the timeline at every boundary of either side."""
    lo, hi = truth_chords[0]["start"], truth_chords[-1]["end"]
    cuts = {lo, hi}
    for x in (*truth_chords, *events):
        cuts.update(t for t in (x["start"], x["end"]) if lo < t < hi)
    cuts = sorted(cuts)
    i = j = 0
    for a, b in zip(cuts, cuts[1:]):
        if b - a <= EDGE:
            continue
        mid = (a + b) / 2
        while i < len(truth_chords) and truth_chords[i]["end"] <= mid:
            i += 1
        while j < len(events) and events[j]["end"] <= mid:
            j += 1
        if i == len(truth_chords) or truth_chords[i]["start"] > mid:
            continue  # the truth says nothing here
        event = events[j] if j < len(events) and events[j]["start"] <= mid else GAP
        yield b - a, truth_chords[i], event


def score_lane(truth_chords, events, lane="combined"):
    """One row per cell: seconds, tier, confidence and each measure (None = not counted)."""
    rows = []
    ref, est, alternates = [], [], []
    strip = (lambda k: k if k is None or k == "?" else k[:2]) if lane != "combined" else (lambda k: k)
    for seconds, t, e in cells(truth_chords, events):
        own = strip(key_of(t["chord"]))
        accepted = {own} | {strip(key_of(a)) for a in t["alternates"]}
        said = [strip(r) for r in e["readings"]]
        rows.append({
            "seconds": seconds, "tier": tier(t["chord"]), "lane": lane, "confidence": e["confidence"],
            "top1": float(said[0] in accepted), "top3": float(any(r in accepted for r in said)),
            "exact1": float(said[0] == own), "exact3": float(own in said),
            "bass": None if t["chord"] is None or lane != "combined" else float(e["bass"] == t["chord"]["bass"]),
        })
        ref.append(to_harte(t["chord"], with_bass=False))
        est.append(e["label"])
        alternates.append({"N" if a is None else a["root"] for a in (t["chord"], *t["alternates"])})
    if rows:
        for name in ("root", "sevenths", "tetrads"):
            for row, value in zip(rows, getattr(mir_eval.chord, name)(ref, est)):
                row[name] = None if value < 0 else float(value)
        roots = mir_eval.chord.encode_many(est)[0]
        for row, root, label, fair in zip(rows, roots, est, alternates):
            row["rootAny"] = float(("N" if label == "N" else int(root)) in fair)
    return rows


def bass_timeline(truth):
    """Each chord, cut at every bass note: {start, end, chord, played pitch class}."""
    notes = sorted(truth["notes"]["bass"], key=lambda n: n["start"])
    out = []
    for c in truth["chords"]:
        if c["chord"] is None:
            continue
        # A note a few milliseconds early still belongs to the chord it opens.
        inside = [n for n in notes if c["start"] - 0.05 <= n["start"] < c["end"] - 0.05]
        edges = [c["start"], *(n["start"] for n in inside[1:]), c["end"]]
        for n, a, b in zip(inside, edges, edges[1:]):
            out.append({"start": a, "end": b, "chord": c["chord"], "played": n["midi"] % 12})
    return out


def score_bass_lane(truth, events):
    """Right when the lane shows the note being played, or stays on the chord's bass."""
    return [{"seconds": s, "tier": tier(t["chord"]), "lane": "bass", "confidence": e["confidence"],
             "bassNote": float(e["heard"] in (t["played"], t["chord"]["bass"]))}
            for s, t, e in cells(bass_timeline(truth), events)]


def merged(items, name):
    out = []
    for x in items:
        if out and out[-1][2] == name(x) and x["start"] - out[-1][1] < 0.01:
            out[-1][1] = x["end"]
        else:
            out.append([x["start"], x["end"], name(x)])
    return out


def score_boundaries(truth_chords, events):
    ref = merged(truth_chords, lambda c: key_of(c["chord"]))
    est = merged(events, lambda e: e["readings"][0] if e["readings"][0] != "?" else e["label"])
    lo, hi = ref[0][0], ref[-1][1]
    est = [[max(a, lo), min(b, hi), n] for a, b, n in est if min(b, hi) - max(a, lo) > EDGE]
    filled, at = [], lo
    for a, b, n in est:
        if a - at > EDGE:
            filled.append([at, a, None])
        filled.append([a, b, n])
        at = b
    if hi - at > EDGE:
        filled.append([at, hi, None])
    # Tiny overlaps allowed by check_events would break mir_eval's own checks.
    for x, y in zip(filled, filled[1:]):
        x[1] = y[0]
    r = np.array([x[:2] for x in ref], float)
    e = np.array([x[:2] for x in filled], float)
    inner = lambda iv: iv[1:, 0]
    if len(r) > 1 and len(e) > 1:
        hits = len(mir_eval.util.match_events(inner(r), inner(e), 0.25))
        p, q = hits / (len(e) - 1), hits / (len(r) - 1)
        f = 2 * p * q / (p + q) if hits else 0.0
    else:
        p = q = f = float(len(r) == len(e))
    return {"seconds": hi - lo, "seg": mir_eval.chord.seg(r, e), "overseg": mir_eval.chord.overseg(r, e),
            "underseg": mir_eval.chord.underseg(r, e), "hitF": f, "hitPrecision": p, "hitRecall": q,
            "trueChords": len(r), "namedChords": len(e)}


# --- Notes, beats and stems ------------------------------------------------

def _notes(notes):
    notes = [n for n in notes if n["end"] - n["start"] > 0.001]
    iv = np.array([[n["start"], n["end"]] for n in notes], float).reshape(-1, 2)
    return iv, np.array([440 * 2 ** ((n["midi"] - 69) / 12) for n in notes], float)


def score_notes(true_notes, heard_notes):
    """Matched note counts: start within 50 ms, the same with the end too, and start within 150 ms."""
    ri, rp = _notes(true_notes)
    ei, ep = _notes(heard_notes)
    match = mir_eval.transcription.match_notes
    both = len(rp) and len(ep)
    return {"true": len(rp), "heard": len(ep), "matched": len(match(ri, rp, ei, ep, offset_ratio=None)) if both else 0,
            "matchedWithEnd": len(match(ri, rp, ei, ep)) if both else 0,
            "matchedLoosely": len(match(ri, rp, ei, ep, onset_tolerance=0.15, offset_ratio=None)) if both else 0}


def score_beats(true_beats, heard_beats):
    f = lambda a, b: float(mir_eval.beat.f_measure(np.array(sorted(a)), np.array(sorted(b)))) if a and b else 0.0
    down = lambda beats: [b["time"] for b in beats if b["beatInBar"] == 1]
    return {"beatF": f([b["time"] for b in true_beats], [b["time"] for b in heard_beats]),
            "downbeatF": f(down(true_beats), down(heard_beats))}


def sdr(ref, est):
    return float(10 * np.log10((np.sum(ref ** 2) + 1e-9) / (np.sum((ref - est) ** 2) + 1e-9)))


def si_sdr(ref, est):
    scale = np.sum(ref * est) / (np.sum(ref ** 2) + 1e-9)
    return sdr(scale * ref, est)


def score_separation(true_stems, heard_stems, mix):
    """true_stems and heard_stems: name -> (samples, 2) arrays at one rate.

    sdr and siSdr are in dB over the whole song; mixSdr is what the untouched
    mix would score, so sdr - mixSdr is what separation gained. A stem that
    should be silent gets leakDb: its level against the mix.
    """
    out = {}
    for name, est in heard_stems.items():
        n = min(len(est), len(mix))
        if name in true_stems:
            ref = true_stems[name][:n]
            out[name] = {"sdr": sdr(ref, est[:n]), "siSdr": si_sdr(ref, est[:n]), "mixSdr": sdr(ref, mix[:n])}
        else:
            out[name] = {"leakDb": float(10 * np.log10((np.mean(est[:n] ** 2) + 1e-12) / np.mean(mix[:n] ** 2)))}
    return out


# --- A whole song ----------------------------------------------------------

def short_name(model):
    """'btc-large-voca (170 labels)' -> 'btc'."""
    return next((n for n in ("btc", "lv-chordia-full", "lv-chordia") if model.lower().startswith(n)), model)


def score_song(truth, chart=None, evidence=None):
    """Returns rows per system plus song-level figures. No averaging happens here."""
    song = {"id": truth["id"], "lens": truth["lens"], "rows": {}, "boundaries": {}, "unread": {}}
    if chart is not None:
        lanes = chart["lanes"]
        events = events_from_chart(lanes["combined"])
        song["rows"]["fern"] = score_lane(truth["chords"], events)
        song["boundaries"]["fern"] = score_boundaries(truth["chords"], events)
        for lane in HARMONY_LANES:
            if truth.get("laneChords", {}).get(lane):
                song["rows"]["fern"] += score_lane(truth["laneChords"][lane], events_from_chart(lanes.get(lane, [])), lane)
        if truth.get("notes", {}).get("bass"):
            song["rows"]["fern"] += score_bass_lane(truth, events_from_chart(lanes.get("bass", [])))
        if truth.get("notes"):
            sounds = lambda e: e["reading"]["chord"] is not None or e.get("bassPc") is not None
            shown = {k for k, v in lanes.items() if k not in ("combined", "vocals") and any(map(sounds, v))}
            playing = set(truth.get("laneChords", {})) | ({"bass"} & set(truth["notes"]))
            song["lanesMissing"] = sorted(playing - shown)
            song["lanesInvented"] = sorted(shown - set(truth["notes"]))
    if evidence is not None:
        for sketch in evidence["sketches"]:
            unread, name = defaultdict(float), short_name(sketch["model"])
            events = events_from_sketch(sketch["segments"], unread)
            song["rows"][name] = score_lane(truth["chords"], events)
            song["boundaries"][name] = score_boundaries(truth["chords"], events)
            song["unread"][name] = dict(unread)
        if truth.get("notes") and evidence.get("notes"):
            song["notes"] = {stem: score_notes(truth["notes"].get(stem, []), evidence["notes"].get(stem, []))
                             for stem in ("bass", "guitar", "piano", "other", "vocals")}
        song["beats"] = score_beats(truth["beats"], evidence["rhythm"]["beats"])
    return song


def mean(rows, name):
    """Duration-weighted mean of one measure, and the seconds it covers."""
    used = [(r["seconds"], r[name]) for r in rows if r.get(name) is not None]
    total = sum(s for s, _ in used)
    return (sum(s * v for s, v in used) / total if total else None), total


def summary(rows, names=MEASURES):
    out = {"seconds": sum(r["seconds"] for r in rows)}
    for n in names:
        value, covered = mean(rows, n)
        out[n] = value
        if n == "sevenths":
            out["seventhsCoverage"] = covered / out["seconds"] if out["seconds"] else None
    return out


def compare(songs, system, baseline, name, rounds=2000):
    """Difference in one measure, with a 95% range from resampling whole songs."""
    per_song = []
    for s in songs:
        pair = []
        for who in (system, baseline):
            rows = [r for r in s["rows"][who] if r["lane"] == "combined" and r.get(name) is not None]
            pair.append((sum(r["seconds"] * r[name] for r in rows), sum(r["seconds"] for r in rows)))
        per_song.append(pair)
    x = np.array(per_song)  # song, system, (hits, seconds)
    if not len(x) or not x[:, :, 1].sum(axis=0).all():
        return None
    ratio = lambda v: v[..., 0].sum(axis=-1) / np.maximum(v[..., 1].sum(axis=-1), EDGE)
    pick = np.random.default_rng(7).integers(0, len(x), (rounds, len(x)))
    spread = ratio(x[pick, 0]) - ratio(x[pick, 1])
    return {"difference": float(ratio(x[:, 0]) - ratio(x[:, 1])),
            "low": float(np.percentile(spread, 2.5)), "high": float(np.percentile(spread, 97.5)),
            "songsAhead": int(sum(a[0] / max(a[1], EDGE) >= b[0] / max(b[1], EDGE) for a, b in x)), "songs": len(x)}


def aggregate(songs):
    """Everything a report needs, from the rows of each song."""
    out = {"systems": {}, "songs": {}, "confidence": {}, "heardNotes": {}, "comparison": {}}
    systems = sorted({k for s in songs for k in s["rows"]}, key=lambda k: (k != "fern", k))
    lenses = [x for x in ("jazz", "prog", "math", "pop") if any(s["lens"] == x for s in songs)]
    for system in systems:
        mine = [s for s in songs if system in s["rows"]]
        rows = [{**r, "lens": s["lens"]} for s in mine for r in s["rows"][system]]
        combined = [r for r in rows if r["lane"] == "combined"]
        lanes = sorted({r["lane"] for r in rows} - {"combined"})
        entry = {"all": summary(combined), "songCount": len(mine),
                 "byLens": {x: summary([r for r in combined if r["lens"] == x]) for x in lenses},
                 "byTier": {str(t): summary([r for r in combined if r["tier"] == t]) for t in range(5)},
                 "byLane": {x: summary([r for r in rows if r["lane"] == x], ("bassNote",) if x == "bass" else
                                       ("root", "sevenths", "tetrads", "top1", "top3")) for x in lanes}}
        bounds = [(s["lens"], s["boundaries"][system]) for s in mine]
        total = sum(b["seconds"] for _, b in bounds)
        entry["boundaries"] = {k: sum(b["seconds"] * b[k] for _, b in bounds) / total
                               for k in ("seg", "overseg", "underseg", "hitF", "hitPrecision", "hitRecall")} if total else {}
        entry["boundaries"].update({k: sum(b[k] for _, b in bounds) for k in ("trueChords", "namedChords")})
        out["systems"][system] = entry
        unread = defaultdict(float)
        for s in mine:
            for label, sec in s["unread"].get(system, {}).items():
                unread[label] += sec
        entry["labelsOutsideVocabulary"] = dict(sorted(unread.items(), key=lambda x: -x[1]))
    fern = [r for s in songs for r in s["rows"].get("fern", []) if r["lane"] == "combined"]
    whole = sum(r["seconds"] for r in fern)
    for level in ("solid", "likely", "unsure"):
        rows = [r for r in fern if r["confidence"] == level]
        out["confidence"][level] = {"share": sum(r["seconds"] for r in rows) / whole if whole else None,
                                    **{n: mean(rows, n)[0] for n in ("root", "top1", "top3")}}
    for stem in ("bass", "guitar", "piano", "other", "vocals"):
        counts = [s["notes"][stem] for s in songs if "notes" in s]
        if counts:
            c = {k: sum(x[k] for x in counts) for k in counts[0]}
            f = lambda m: 2 * m / (c["true"] + c["heard"]) if c["true"] + c["heard"] else None
            out["heardNotes"][stem] = {**c, "precision": c["matched"] / c["heard"] if c["heard"] else None,
                                  "recall": c["matched"] / c["true"] if c["true"] else None,
                                  "f1": f(c["matched"]), "f1WithEnd": f(c["matchedWithEnd"]), "f1Loose": f(c["matchedLoosely"])}
    if "fern" in systems:
        for other in systems[1:]:
            both = [s for s in songs if "fern" in s["rows"] and other in s["rows"]]
            out["comparison"][other] = {n: compare(both, "fern", other, n) for n in ("root", "sevenths", "tetrads")}
    for s in songs:
        out["songs"][s["id"]] = {
            "lens": s["lens"], "lanesMissing": s.get("lanesMissing"), "lanesInvented": s.get("lanesInvented"),
            "beats": s.get("beats"), "separation": s.get("separation"), "notes": s.get("notes"),
            "scores": {k: summary([r for r in v if r["lane"] == "combined"]) for k, v in s["rows"].items()}}
    return out


def judge(result, baseline="btc", complete=True):
    """The PRD's gates. Each needs the whole split and every genre in it to pass."""
    fern = result["systems"].get("fern")
    base = result["systems"].get(baseline)
    out = []
    for name, title, bar in GATES:
        gate = {"measure": name, "title": title}
        if fern is None or (bar is None and base is None):
            out.append({**gate, "verdict": "NOT MEASURED", "why": "no chart" if fern is None else f"no {baseline} result"})
            continue
        def one(pick):
            mine, need = pick(fern)[name], bar if bar is not None else pick(base)[name]
            if mine is None or need is None:
                return {"fern": mine, "needed": need, "pass": None}
            return {"fern": mine, "needed": need, "pass": mine >= need - 1e-9}
        gate["all"] = one(lambda s: s["all"])
        gate["byLens"] = {x: one(lambda s, x=x: s["byLens"][x]) for x in fern["byLens"]}
        verdicts = [gate["all"]["pass"], *(g["pass"] for g in gate["byLens"].values())]
        gate["verdict"] = "FAIL" if False in verdicts else "NOT MEASURED" if gate["all"]["pass"] is None else "PASS"
        same_songs = bar is not None or fern["songCount"] == base["songCount"]
        if gate["verdict"] == "PASS" and not (complete and same_songs):
            gate.update(verdict="NOT DECIDED", why="some songs have no result")
        out.append(gate)
    out.append({"measure": "accepted", "title": "Labels a reviewing musician accepts at Deep detail, 75%",
                "verdict": "NOT MEASURED", "why": "needs a person to review the labels"})
    return out


if __name__ == "__main__":
    if len(sys.argv) < 3:
        sys.exit(__doc__)
    loaded = [json.load(open(p, encoding="utf-8")) for p in sys.argv[1:4]]
    one = aggregate([score_song(*loaded)])
    print(json.dumps({"scores": one, "gates": judge(one)}, indent=1))
