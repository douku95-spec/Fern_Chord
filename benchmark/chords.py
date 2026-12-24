"""Chord vocabulary: symbols, Harte labels and the one rule for equal readings.

A chord here has the contract's shape: {"root": 0-11, "quality": id, "bass": 0-11}.
None means "no chord" (N.C.).
"""
import json
import re
from functools import lru_cache
from pathlib import Path

HERE = Path(__file__).resolve().parent
VOCAB_FILE = HERE.parent / "contracts" / "chord-qualities.json"
VOCAB = json.loads(VOCAB_FILE.read_text(encoding="utf-8"))["qualities"]
QUALITY = {q["id"]: q for q in VOCAB}

LETTER = {"C": 0, "D": 2, "E": 4, "F": 5, "G": 7, "A": 9, "B": 11}
SHARP_NAMES = ["C", "C#", "D", "D#", "E", "F", "F#", "G", "G#", "A", "A#", "B"]
FLAT_NAMES = ["C", "Db", "D", "Eb", "E", "F", "Gb", "G", "Ab", "A", "Bb", "B"]
DEGREES = ["1", "b2", "2", "b3", "3", "4", "b5", "5", "b6", "6", "b7", "7"]

# Other common ways to write each quality. Everything is compared after
# removing brackets, commas and spaces.
ALIASES = {
    "maj": ["", "maj", "M", "major"],
    "min": ["m", "min", "-", "minor"],
    "dim": ["dim", "o", "°"],
    "aug": ["aug", "+"],
    "sus2": ["sus2"],
    "sus4": ["sus4", "sus"],
    "5": ["5"],
    "6": ["6", "maj6", "M6", "add6"],
    "m6": ["m6", "min6", "-6"],
    "maj7": ["maj7", "M7", "Δ7", "Δ", "^7", "^", "ma7"],
    "7": ["7", "dom7"],
    "m7": ["m7", "min7", "-7"],
    "mMaj7": ["mmaj7", "mM7", "minmaj7", "-maj7", "-M7", "-Δ7", "mΔ7"],
    "m7b5": ["m7b5", "min7b5", "-7b5", "ø", "ø7", "hdim7", "hdim"],
    "dim7": ["dim7", "o7", "°7"],
    "7sus4": ["7sus4", "7sus"],
    "maj7#5": ["maj7#5", "M7#5", "Δ7#5", "+maj7", "augmaj7"],
    "7#5": ["7#5", "+7", "aug7", "7+", "7+5"],
    "add9": ["add9", "add2", "majadd9"],
    "mAdd9": ["madd9", "madd2", "minadd9", "-add9"],
    "6/9": ["6/9", "69", "6add9", "maj6/9"],
    "m6/9": ["m6/9", "m69", "-6/9", "min6/9"],
    "maj9": ["maj9", "M9", "Δ9", "^9"],
    "9": ["9"],
    "m9": ["m9", "min9", "-9"],
    "9sus4": ["9sus4", "9sus"],
    "11": ["11"],
    "m11": ["m11", "min11", "-11"],
    "maj7#11": ["maj7#11", "M7#11", "Δ7#11", "^7#11", "maj9#11"],
    "maj13": ["maj13", "M13", "Δ13", "^13"],
    "13": ["13"],
    "m13": ["m13", "min13", "-13"],
    "13sus4": ["13sus4", "13sus"],
    "7b9": ["7b9"],
    "7#9": ["7#9"],
    "7#11": ["7#11", "9#11"],
    "7b13": ["7b13", "9b13"],
    "7b5": ["7b5"],
    "13b9": ["13b9", "7b913"],
    "13#11": ["13#11"],
    "7b9b13": ["7b9b13", "7b13b9"],
    "7#9b13": ["7#9b13", "7b13#9"],
    "7alt": ["7alt", "alt"],
}
_BY_ALIAS = {alias: qid for qid, names in ALIASES.items() for alias in names}
assert set(ALIASES) == set(QUALITY), "aliases and contract disagree"

NOTE_RE = re.compile(r"^([A-G])([#b]{0,2})$")


class ChordError(ValueError):
    pass


def note_pc(name):
    m = NOTE_RE.match(name)
    if not m:
        raise ChordError(f"not a note name: {name!r}")
    return (LETTER[m[1]] + m[2].count("#") - m[2].count("b")) % 12


def parse_symbol(text):
    """'Cmaj9/E' -> chord dict; 'N.C.' -> None."""
    s = text.strip().replace("♭", "b").replace("♯", "#")
    if s.upper() in ("N.C.", "NC", "N.C", "N"):
        return None
    m = re.match(r"^([A-G][#b]{0,2})(.*)$", s)
    if not m:
        raise ChordError(f"cannot read chord {text!r}")
    root, rest, bass = note_pc(m[1]), m[2], None
    head, slash, tail = rest.rpartition("/")
    if slash and NOTE_RE.match(tail):
        rest, bass = head, note_pc(tail)
    key = re.sub(r"[(),\s]", "", rest)
    if key not in _BY_ALIAS:
        raise ChordError(f"unknown chord type {rest!r} in {text!r}")
    return {"root": root, "quality": _BY_ALIAS[key], "bass": root if bass is None else bass}


def symbol(chord, flats=True):
    if chord is None:
        return "N.C."
    names = FLAT_NAMES if flats else SHARP_NAMES
    out = names[chord["root"]] + QUALITY[chord["quality"]]["symbol"]
    return out if chord["bass"] == chord["root"] else f"{out}/{names[chord['bass']]}"


def key_of(chord):
    """Hashable identity: (root, quality, bass), or None for N.C."""
    return None if chord is None else (chord["root"], chord["quality"], chord["bass"])


def tones(chord):
    return frozenset((chord["root"] + i) % 12 for i in QUALITY[chord["quality"]]["intervals"])


def tier(chord):
    """Tier 1-4 of the catalog, or 0 for N.C."""
    return 0 if chord is None else QUALITY[chord["quality"]]["tier"]


# --- Equal readings --------------------------------------------------------

def silent_tones(chord, sounding):
    """Counts chord tones that do not sound. None when the reading does not fit.

    A reading fits when its root sounds, every sounding pitch class is one of
    its tones or its bass, and every silent tone is on the contract's omit
    list. A bass from outside the chord needs the whole chord above it, so
    F-A over C# is not "F/C#".
    """
    full = tones(chord)
    if chord["root"] not in sounding or not sounding <= full | {chord["bass"]}:
        return None
    omit = {(chord["root"] + i) % 12 for i in QUALITY[chord["quality"]]["omit"]}
    silent = full - sounding
    if not silent <= omit or (silent and chord["bass"] not in full):
        return None
    return len(silent)


def equal_readings(chord, sounding):
    """THE ALTERNATES RULE, applied to every chord of every song.

    Another name counts as equally right when it has the same bass note, fits
    the sounding pitch classes (see silent_tones) and leaves no more than two
    of its own tones silent, or no more than the label itself does. Power
    chords are never offered: they leave a sounding third unnamed.
    """
    if chord is None:
        return []
    own = silent_tones(chord, sounding)
    if own is None:
        raise ChordError(f"{symbol(chord)} does not fit pitch classes {sorted(sounding)}")
    limit = max(2, own)
    found = []
    for root in range(12):
        for q in VOCAB:
            if q["id"] == "5":
                continue
            other = {"root": root, "quality": q["id"], "bass": chord["bass"]}
            n = silent_tones(other, sounding)
            if n is not None and n <= limit and key_of(other) != key_of(chord):
                found.append((n, q["tier"], (root - chord["root"]) % 12, other))
    return [c for *_, c in sorted(found, key=lambda f: f[:3])]


def written_tones(chord):
    """Pitch classes of a label when the notes played are not known."""
    return tones(chord) | {chord["bass"]}


# --- Harte labels ----------------------------------------------------------

def to_harte(chord, with_bass=True):
    if chord is None:
        return "N"
    out = f"{SHARP_NAMES[chord['root']]}:{QUALITY[chord['quality']]['harte']}"
    step = (chord["bass"] - chord["root"]) % 12
    return f"{out}/{DEGREES[step]}" if with_bass and step else out


# Shorthands that chord models use and the contract does not list.
_SHORTHAND = {q["harte"]: q["id"] for q in VOCAB} | {
    "": "maj", "min11": "m11", "maj13": "maj13", "13": "13", "min13": "m13",
    "aug7": "7#5", "maj6(9)": "6/9", "maj7(13)": "maj13", "7(13)": "13",
    "min7(11)": "m11", "7(11)": "11", "min7(13)": "m13",
}
_SHAPE = {
    "": [0], "1": [0], "5": [0, 7], "maj": [0, 4, 7], "min": [0, 3, 7], "dim": [0, 3, 6],
    "aug": [0, 4, 8], "sus2": [0, 2, 7], "sus4": [0, 5, 7], "maj6": [0, 4, 7, 9],
    "min6": [0, 3, 7, 9], "7": [0, 4, 7, 10], "maj7": [0, 4, 7, 11], "min7": [0, 3, 7, 10],
    "minmaj7": [0, 3, 7, 11], "dim7": [0, 3, 6, 9], "hdim7": [0, 3, 6, 10],
    "aug7": [0, 4, 8, 10], "9": [0, 2, 4, 7, 10], "maj9": [0, 2, 4, 7, 11],
    "min9": [0, 2, 3, 7, 10], "11": [0, 2, 4, 5, 7, 10], "min11": [0, 2, 3, 5, 7, 10],
    "maj11": [0, 2, 4, 5, 7, 11], "13": [0, 2, 4, 7, 9, 10], "maj13": [0, 2, 4, 7, 9, 11],
    "min13": [0, 2, 3, 5, 7, 9, 10],
}


def degree_semitones(text):
    acc = text.count("#") - text.count("b")
    n = int(text.strip("#b"))
    return ([0, 2, 4, 5, 7, 9, 11][(n - 1) % 7] + acc) % 12


@lru_cache(maxsize=None)
def _quality_from_harte(shorthand, degrees):
    """Contract quality id for a Harte quality, or None when there is no match."""
    joined = shorthand + (f"({','.join(degrees)})" if degrees else "")
    if joined in _SHORTHAND:
        return _SHORTHAND[joined]
    if shorthand not in _SHAPE:
        return None
    pcs = set(_SHAPE[shorthand])
    for d in degrees:
        if d.startswith("*"):
            pcs.discard(degree_semitones(d[1:]))
        else:
            pcs.add(degree_semitones(d))
    fits = []
    for q in VOCAB:
        silent = set(q["intervals"]) - pcs
        if pcs <= set(q["intervals"]) and silent <= set(q["omit"]):
            fits.append((len(silent), q["tier"], q["id"]))
    return min(fits)[2] if fits else None


HARTE_RE = re.compile(r"^([A-G][#b]*)(?::([a-z0-9]*)(?:\(([^)]*)\))?)?(?:/([#b]*\d+))?$")


def from_harte(label):
    """Harte label -> (chord or None, known).

    known is False for "X", for text that is not Harte, and for shapes outside
    the contract vocabulary. Those can never match a true label.
    """
    if label == "N":
        return None, True
    m = HARTE_RE.match(label)
    if not m:
        return None, False
    root = note_pc(m[1]) if len(m[1]) <= 3 else None
    if root is None:
        return None, False
    degrees = tuple(d.strip() for d in m[3].split(",")) if m[3] else ()
    shorthand = m[2] if m[2] is not None else "maj"
    qid = _quality_from_harte(shorthand, degrees)
    if qid is None:
        return None, False
    bass = (root + degree_semitones(m[4])) % 12 if m[4] else root
    return {"root": root, "quality": qid, "bass": bass}, True
