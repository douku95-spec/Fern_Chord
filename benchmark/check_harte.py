"""Checks every Harte string of the contract against mir_eval. Exit code 1 on a problem."""
import sys

import mir_eval
import numpy as np

from chords import VOCAB, from_harte


def check():
    problems = []
    for q in VOCAB:
        label = f"C:{q['harte']}"
        try:
            mir_eval.chord.validate_chord_label(label)
            root, full, _ = mir_eval.chord.encode(label, reduce_extended_chords=True)
            _, octave, _ = mir_eval.chord.encode(label)
        except mir_eval.chord.InvalidChordException as e:
            problems.append((q["id"], label, f"rejected: {e}"))
            continue
        want, got = sorted(q["intervals"]), np.flatnonzero(full).tolist()
        if root != 0 or got != want:
            problems.append((q["id"], label, f"reads as {got}, contract says {want}"))
        back, known = from_harte(label)
        if not known or back["quality"] != q["id"]:
            problems.append((q["id"], label, "does not convert back to the same quality"))
        print(f"{q['id']:8} {label:24} full {got}  scored by tetrads as {np.flatnonzero(octave).tolist()}")
    return problems


if __name__ == "__main__":
    found = check()
    print(f"\n{len(VOCAB)} qualities, {len(found)} problems")
    for p in found:
        print("PROBLEM", *p)
    sys.exit(1 if found else 0)
