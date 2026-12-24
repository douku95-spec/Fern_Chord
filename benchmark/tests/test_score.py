"""Hand-computed cases for the scorer, plus a cross-check against mir_eval itself."""
import json
import sys
from pathlib import Path

import mir_eval
import numpy as np
import pytest

HERE = Path(__file__).resolve().parent.parent
sys.path.insert(0, str(HERE))

import score  # noqa: E402
from chords import VOCAB, equal_readings, from_harte, parse_symbol, symbol, to_harte, tones, written_tones  # noqa: E402

DEV = sorted((HERE / "songs/dev").glob("*/truth.json"))


def truth(*items, lens="jazz", alternates=None):
    """items: (seconds, "Dm9")."""
    out, at = [], 0.0
    for i, (seconds, name) in enumerate(items):
        chord = parse_symbol(name)
        out.append({"start": at, "end": at + seconds, "chord": chord, "symbol": name,
                    "alternates": [parse_symbol(a) for a in (alternates or {}).get(i, [])]})
        at += seconds
    return {"id": "t", "lens": lens, "chords": out, "beats": []}


def chart(*items, confidence="solid"):
    """items: (seconds, "best", "second", ...). None as best leaves a gap."""
    out, at = [], 0.0
    for seconds, *names in items:
        if names[0] is not None:
            r = [{"chord": parse_symbol(n), "symbol": n, "score": 1.0} for n in names]
            c = r[0]["chord"]
            out.append({"start": at, "end": at + seconds, "reading": r[0], "alternates": r[1:],
                        "confidence": confidence, "bassPc": c and c["bass"], "notesHeard": {}})
        at += seconds
    return {"schemaVersion": 1, "keys": [], "lanes": {"combined": out}}


def sketch(*segments, model="btc"):
    """segments: (start, end, harte label)."""
    return {"sketches": [{"model": model, "segments": [{"start": a, "end": b, "label": x, "confidence": None}
                                                       for a, b, x in segments]}], "rhythm": {"beats": []}, "notes": None}


def result(t, c):
    return score.aggregate([score.score_song(t, c)])["systems"]["fern"]["all"]


def test_perfect_chart_scores_everything():
    r = result(truth((2, "Dm9"), (2, "G13"), (4, "Cmaj9/E")), chart((2, "Dm9"), (2, "G13"), (4, "Cmaj9/E")))
    for name in score.MEASURES:
        assert r[name] == 1.0, name


@pytest.mark.parametrize("path", DEV, ids=lambda p: p.parent.name)
def test_perfect_chart_of_a_real_dev_song(path):
    t = json.loads(path.read_text(encoding="utf-8"))

    def event(c):
        return {"start": c["start"], "end": c["end"], "reading": {"chord": c["chord"], "symbol": "", "score": 1},
                "alternates": [], "confidence": "solid", "bassPc": c["chord"] and c["chord"]["bass"], "notesHeard": {}}

    lanes = {"combined": t["chords"], "bass": t["chords"], **t["laneChords"]}
    scored = score.score_song(t, {"lanes": {k: [event(x) for x in v] for k, v in lanes.items()}})
    s = score.aggregate([scored])["systems"]["fern"]
    assert all(s["all"][m] == pytest.approx(1) for m in score.MEASURES)
    for lane in s["byLane"].values():
        assert all(v == pytest.approx(1) for k, v in lane.items() if k not in ("seconds", "seventhsCoverage") and v is not None)
    assert s["boundaries"]["hitF"] == 1 and s["boundaries"]["seg"] == pytest.approx(1)
    assert scored["lanesMissing"] == [] and scored["lanesInvented"] == []


def test_shift_by_a_semitone_scores_nothing():
    r = result(truth((2, "Dm9"), (2, "G13"), (4, "Cmaj9")), chart((2, "Ebm9"), (2, "Ab13"), (4, "C#maj9")))
    assert all(r[m] == 0 for m in score.MEASURES)


def test_second_reading_counts_for_top_three_only():
    r = result(truth((3, "C6"), (1, "G7")), chart((3, "F", "C6"), (1, "G7")))
    assert r["top1"] == pytest.approx(0.25) and r["top3"] == 1.0
    assert r["root"] == pytest.approx(0.25)


def test_fourth_reading_is_ignored():
    assert result(truth((1, "C6")), chart((1, "F", "G", "A", "C6")))["top3"] == 0


def test_alternates_count_but_not_as_exact_or_for_mir_eval():
    r = result(truth((1, "C6"), alternates={0: ["Am7/C"]}), chart((1, "Am7/C")))
    assert (r["top1"], r["top3"], r["exact1"], r["rootAny"], r["root"]) == (1, 1, 0, 1, 0)
    assert r["bass"] == 1


def test_weighting_is_by_duration():
    r = result(truth((3, "C"), (1, "G")), chart((2, "C"), (2, "G")))
    assert r["root"] == pytest.approx(0.75) and r["top1"] == pytest.approx(0.75)


def test_no_chord_handling():
    t = truth((1, "N.C."), (1, "C"), (1, "N.C."), (1, "G"))
    r = result(t, chart((1, "N.C."), (1, "N.C."), (1, None), (1, "G")))
    # Right: N.C. named, gap over N.C., G. Wrong: N.C. over C.
    assert r["root"] == pytest.approx(0.75) and r["top1"] == pytest.approx(0.75)
    assert r["bass"] == pytest.approx(0.5)  # only the two real chords count
    r = result(t, chart((4, "G")))
    assert r["top1"] == pytest.approx(0.25)  # a chord over N.C. is wrong
    assert r["bass"] == pytest.approx(0.5)


def test_empty_chart_scores_only_silence():
    r = result(truth((1, "N.C."), (3, "C")), chart())
    assert r["root"] == pytest.approx(0.25) and r["bass"] == 0


def test_slash_and_bass():
    r = result(truth((2, "C/E"), (2, "D/C")), chart((2, "C"), (2, "D/C")))
    assert r["bass"] == pytest.approx(0.5) and r["top1"] == pytest.approx(0.5)
    assert r["root"] == 1 and r["tetrads"] == 1  # the bass has its own gate


def test_sevenths_leaves_out_other_chord_types():
    r = result(truth((1, "C6"), (1, "Dm9"), (2, "Gsus4")), chart((1, "F"), (1, "Dm7"), (2, "A")))
    assert r["sevenths"] == 1 and r["seventhsCoverage"] == pytest.approx(0.25)
    assert r["tetrads"] == pytest.approx(0.25)


def test_overlapping_events_are_refused():
    c = chart((2, "C"), (2, "G"))
    c["lanes"]["combined"][0]["end"] = 3
    with pytest.raises(score.ScoreError):
        score.score_song(truth((4, "C")), c)


def test_same_labels_score_the_same_from_either_source():
    """Fern Chord and a baseline that say the same thing get the same score."""
    t = truth((1, "Dm7"), (1, "G7/F"), (1, "Cmaj7"), (1, "F#dim7"), (1, "N.C."))
    said = ["Dm7", "G7", "C6", "F#dim7", "N.C."]
    e = sketch(*((i, i + 1, to_harte(parse_symbol(n))) for i, n in enumerate(said)))
    s = score.aggregate([score.score_song(t, chart(*((1, n) for n in said)), e)])["systems"]
    assert s["fern"]["all"] == s["btc"]["all"]
    assert s["fern"]["all"]["root"] == 1 and s["fern"]["all"]["top1"] == pytest.approx(0.6)


@pytest.mark.parametrize("path", DEV, ids=lambda p: p.parent.name)
def test_agrees_with_mir_eval_end_to_end(path):
    """Random wrong chords and boundaries, scored here and by mir_eval.chord.evaluate."""
    t = json.loads(path.read_text(encoding="utf-8"))
    rng = np.random.default_rng(5)
    end = t["chords"][-1]["end"]
    times = np.unique(np.concatenate([[0, end], rng.uniform(0, end, 60)]))
    pool = [to_harte(c["chord"], False) for c in t["chords"]] + ["N", "X", "C:maj", "D:min7"]
    said = [pool[rng.integers(len(pool))] for _ in times[1:]]
    mine = score.aggregate([score.score_song(t, None, sketch(*zip(times, times[1:], said)))])["systems"]["btc"]
    ref = np.array([[c["start"], c["end"]] for c in t["chords"]])
    theirs = mir_eval.chord.evaluate(ref, [to_harte(c["chord"], False) for c in t["chords"]],
                                     np.stack([times[:-1], times[1:]], 1), said)
    for name in ("root", "sevenths", "tetrads"):
        assert mine["all"][name] == pytest.approx(theirs[name], abs=1e-6)
    assert mine["boundaries"]["seg"] == pytest.approx(theirs["seg"], abs=0.02)


def test_model_labels_we_cannot_name():
    t = truth((1, "Cmaj7"), (1, "G7"), (1, "Am"), (1, "N.C."))
    s = score.score_song(t, None, sketch((0, 1, "X"), (1, 2, "G:7(b9,#11)"), (2, 3, "nonsense"), (3, 4, "X"), model="m"))
    a = score.aggregate([s])["systems"]["m"]["all"]
    assert a["top3"] == 0
    # G is right for root and tetrads; X over N.C. is right for root only, as in mir_eval.
    assert a["root"] == pytest.approx(0.5) and a["tetrads"] == pytest.approx(0.25)
    assert a["bass"] == pytest.approx(1 / 3)
    assert set(s["unread"]["m"]) == {"X", "G:7(b9,#11)", "nonsense"}


def test_confidence_levels():
    c = chart((1, "C"), (1, "G"), (2, "F"))
    for event, level in zip(c["lanes"]["combined"], ("solid", "likely", "unsure")):
        event["confidence"] = level
    r = score.aggregate([score.score_song(truth((1, "C"), (1, "G"), (2, "D")), c)])["confidence"]
    assert (r["solid"]["share"], r["likely"]["share"], r["unsure"]["share"]) == (0.25, 0.25, 0.5)
    assert (r["solid"]["top1"], r["unsure"]["top1"]) == (1, 0)


def test_boundaries():
    t = truth((2, "C"), (2, "G"), (2, "C"))
    bounds = lambda *items: score.score_boundaries(t["chords"], score.events_from_chart(chart(*items)["lanes"]["combined"]))
    assert bounds((2.1, "C"), (1.9, "G"), (2, "C"))["hitF"] == 1
    assert bounds((2.6, "C"), (1.4, "G"), (2, "C"))["hitF"] == pytest.approx(0.5)
    chopped = bounds((1, "C"), (1, "C"), (2, "G"), (2, "C"))
    assert chopped["namedChords"] == 3 and chopped["hitF"] == 1  # repeats are not changes


def test_gates():
    songs = []
    for lens, bass in (("jazz", "C"), ("pop", "C/E")):
        s = score.score_song(truth((4, "C"), lens=lens), chart((4, bass)), sketch((0, 4, "C:maj")))
        songs.append({**s, "id": lens})
    gates = {g["measure"]: g for g in score.judge(score.aggregate(songs))}
    assert gates["root"]["verdict"] == "PASS"  # equal to the baseline is enough
    assert gates["bass"]["verdict"] == "FAIL" and gates["bass"]["byLens"]["jazz"]["pass"] is True
    assert gates["bass"]["all"]["fern"] == 0.5
    assert gates["accepted"]["verdict"] == "NOT MEASURED"
    late = {g["measure"]: g["verdict"] for g in score.judge(score.aggregate(songs), complete=False)}
    assert late["root"] == "NOT DECIDED" and late["bass"] == "FAIL"


def test_missing_baseline_never_passes():
    s = score.aggregate([score.score_song(truth((1, "C")), chart((1, "C")))])
    assert {g["measure"]: g["verdict"] for g in score.judge(s)}["root"] == "NOT MEASURED"


def test_bass_lane_follows_the_played_note_or_the_chord():
    t = truth((2, "C"), (2, "F"))
    t["notes"] = {"bass": [{"start": s, "end": s + 0.9, "midi": m, "velocity": 1} for s, m in ((-0.01, 36), (1, 43), (1.98, 41), (3, 40))]}
    c = chart((4, "C"))
    note = lambda start, pc: {"start": start, "end": start + 1, "reading": {"chord": None, "symbol": "", "score": 1}, "alternates": [],
                              "confidence": "solid", "bassPc": pc, "notesHeard": {}}
    c["lanes"]["bass"] = [note(0, 0), note(1, 7), note(2, 5), note(3, 5)]  # last: stays on F while E is played
    lane = lambda: score.aggregate([score.score_song(t, c)])["systems"]["fern"]["byLane"]["bass"]["bassNote"]
    assert lane() == pytest.approx(1)
    c["lanes"]["bass"][1]["bassPc"] = 9
    assert lane() == pytest.approx(0.75, abs=0.01)


def test_notes_and_stems():
    n = lambda start, midi: {"start": start, "end": start + 0.5, "midi": midi, "velocity": 0.8}
    r = score.score_notes([n(0, 60), n(1, 64), n(2, 67)], [n(0.03, 60), n(1.2, 64), n(2, 68)])
    assert r == {"true": 3, "heard": 3, "matched": 1, "matchedWithEnd": 1, "matchedLoosely": 1}
    a, b = np.random.default_rng(0).normal(0, 0.1, (2, 44100, 2))
    out = score.score_separation({"piano": a}, {"piano": a + 0.1 * b, "guitar": b}, a + b)
    assert out["piano"]["sdr"] == pytest.approx(20, abs=0.3) and out["piano"]["mixSdr"] == pytest.approx(0, abs=0.3)
    assert "leakDb" in out["guitar"]


# --- Names and the alternates rule ---

def all_names(text):
    c = parse_symbol(text)
    return {symbol(a) for a in equal_readings(c, written_tones(c))}


def test_alternates_rule_on_the_catalog_pairs():
    assert "Am7/C" in all_names("C6") and "C6/A" in all_names("Am7")
    assert "Fm6/D" in all_names("Dm7b5")
    assert "Em7/C" in all_names("Cmaj9")
    assert "G9sus4" in all_names("Dm7/G")
    assert all_names("C7") & {"C9", "C13", "C7alt", "C5"} == set()
    assert len(all_names("Cdim7") & {"Ebdim7/C", "Gbdim7/C", "Adim7/C"}) == 3
    assert "F/Db" not in all_names("Faug/C#")


def test_alternates_keep_the_same_notes_and_bass():
    for text in ("C6", "Dm7b5", "G9sus4", "Faug", "Bdim7", "D/C", "Cmaj13", "G7alt"):
        c = parse_symbol(text)
        for a in equal_readings(c, written_tones(c)):
            assert a["bass"] == c["bass"] and written_tones(c) <= tones(a) | {a["bass"]}


def test_symbols_and_harte_round_trip():
    for q in VOCAB:
        c = parse_symbol("Eb" + q["symbol"])
        assert c["quality"] == q["id"] and from_harte(to_harte(c)) == (c, True)
        slash = parse_symbol("Eb" + q["symbol"] + "/F")
        assert slash["bass"] == 5 and from_harte(to_harte(slash)) == (slash, True)
    assert parse_symbol("C6/9")["quality"] == "6/9" and parse_symbol("C-7") == parse_symbol("Cm7")
    assert from_harte("N") == (None, True) and from_harte("X") == (None, False)


def test_contract_harte_strings_agree_with_mir_eval():
    from check_harte import check
    assert check() == []
