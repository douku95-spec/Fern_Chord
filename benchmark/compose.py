"""Turns a written song (sections, chord bars, parts) into exact notes and a Truth file.

Positions are quarter notes from the start of the song. The label of a chord is
written by hand in songs.py; build() refuses to finish if the notes the parts
play do not support that label.
"""
import re
import zlib
from bisect import bisect_right
from dataclasses import dataclass, field

import numpy as np

from chords import (ChordError, QUALITY, equal_readings, key_of, note_pc, parse_symbol,
                    silent_tones, symbol, tones)

PITCHED = ("vocals", "bass", "guitar", "piano", "other")
EPS = 1e-6


@dataclass
class Part:
    """One instrument. role: comp (chords), bass, lead (melody) or drums."""
    name: str
    stem: str
    program: int
    role: str
    gain: float = 0.0            # dB against the other parts
    pan: float = 0.0             # -1 left, 1 right
    reverb: float = 0.2          # 0 to 1
    fx: tuple = ()               # see render.py
    loose: float = 0.008         # timing spread, seconds
    late: float = 0.0            # constant offset, seconds
    strum: float = 0.0           # seconds between strings


@dataclass
class Section:
    name: str
    meter: str                   # "4/4", "7/8"
    bpm: object                  # quarter-note tempo, or (from, to) for a ramp
    key: str                     # "Eb major"
    bars: str                    # "Dm9 | G13 C7:1 | % |"
    play: dict = field(default_factory=dict)   # part name -> play spec


@dataclass
class Song:
    id: str
    title: str
    lens: str
    split: str
    seed: int
    parts: list
    sections: list
    swing: float = 0.5           # where the off-beat eighth falls; 0.5 is straight
    drift: float = 0.0           # slow tempo wander, as a share of the tempo
    tuning_cents: float = 0.0
    lead_in: float = 0.4         # seconds before the first beat
    hiss_db: float = -78.0


@dataclass
class Note:
    q: float
    dur: float
    midi: int
    vel: float
    part: str
    kind: str                    # chord, passing or lead
    order: int = 0               # place in a strum
    start: float = 0.0
    end: float = 0.0


@dataclass
class Span:
    q: float
    end: float
    chord: object
    symbol: str
    section: int


# --- Written bars ----------------------------------------------------------

def quarters(meter):
    top, bottom = (int(x) for x in meter.split("/"))
    return top * 4 / bottom


def read_bars(text, meter):
    """Yields one list of (symbol, length in beats, early) per bar."""
    beats = int(meter.split("/")[0])
    out = []
    for raw in text.strip().strip("|").split("|"):
        cells = raw.split()
        if cells == ["%"]:
            out.append(list(out[-1]))
            continue
        bar = []
        fixed = [float(c.rpartition(":")[2]) if ":" in c else None for c in cells]
        rest = beats - sum(f for f in fixed if f)
        free = sum(f is None for f in fixed)
        for cell, f in zip(cells, fixed):
            early = cell.startswith("<")
            name = cell.lstrip("<").rpartition(":")[0] if ":" in cell else cell.lstrip("<")
            bar.append((name, f if f else rest / free, early))
        if abs(sum(b[1] for b in bar) - beats) > EPS or not bar:
            raise ChordError(f"bar {raw!r} does not add up to {beats} beats")
        out.append(bar)
    return out


# --- Voicings --------------------------------------------------------------

def spelled(quality):
    """Splits a chord type into third (or sus), fifth, seventh (or sixth) and colours."""
    iv = QUALITY[quality]["intervals"]
    pick = lambda options: next((i for i in options if i in iv), None)
    has_third = 3 in iv or 4 in iv
    third = 4 if 4 in iv else 3 if 3 in iv else pick((5, 2))
    seventh = pick((10, 11)) if (10 in iv or 11 in iv) else pick((9,))
    fifth = 7 if 7 in iv else pick((6, 8))
    used = {0, third, fifth, seventh}
    return {"root": 0, "third": third, "fifth": fifth, "seventh": seventh,
            "colour": [i for i in iv if i not in used], "all": iv, "has_third": has_third}


def pick_tones(quality, style):
    s = spelled(quality)
    core = [i for i in (s["third"], s["seventh"]) if i is not None]
    fifth = [] if s["fifth"] is None else [s["fifth"]]
    plain_fifth = s["fifth"] == 7 and len(s["all"]) > 5
    if quality == "7alt":
        colour = [3, 8] if style != "bright" else [1, 6]
        table = {"shell": core, "triad": [0, 4, 8], "power": [0], "full": [0, 4, 10, 3, 8]}
        return table.get(style, core + colour)
    if style == "full":
        return [i for i in s["all"] if not (i == 7 and plain_fifth)]
    if style in ("rootless", "bright"):
        out = core + s["colour"] + ([] if plain_fifth else fifth)
        return out if len(set(out)) >= 3 else [0] + out
    if style == "upper":
        out = core + fifth + s["colour"]
        return out if len(set(out)) >= 3 else [0] + out
    if style == "shell":
        return core if len(core) > 1 else core + fifth + [0]
    if style == "shellroot":
        return [0] + core + ([] if len(core) > 1 else fifth)
    if style == "triad":
        return [0, s["third"]] + fifth if s["third"] is not None else [0] + fifth
    if style == "power":
        return [0] + (fifth if s["fifth"] == 7 else [])
    if style == "colour":
        out = s["colour"] + core[-1:]
        return out if len(set(out)) >= 2 else core + fifth
    raise ValueError(style)


# A colour tone sounds clear above its neighbour and muddy below it.
ABOVE = {3: 4, 1: 0, 9: 10, 8: 7, 5: 4, 2: 3}


def voice(intervals, root, lo, hi, shape, prev, rng):
    """Places tones in a register with small movement from the previous voicing."""
    pcs = sorted({(root + i) % 12 for i in intervals})
    has = set(i % 12 for i in intervals)
    best, best_cost = None, 1e9
    middle = (lo + hi) / 2
    for turn in range(len(pcs)):
        order = pcs[turn:] + pcs[:turn]
        for base in range(lo, hi + 1):
            if base % 12 != order[0]:
                continue
            notes = [base]
            for pc in order[1:]:
                notes.append(notes[-1] + ((pc - notes[-1]) % 12 or 12))
            if shape == "drop2" and len(notes) >= 4:
                notes[-2] -= 12
            elif shape == "open" and len(notes) >= 3:
                notes = [n + 12 * (i % 2) for i, n in enumerate(notes)]
            elif shape == "power":
                notes = notes + [notes[0] + 12]
            notes = sorted(notes)
            if notes[0] < lo - 2 or notes[-1] > hi + 2:
                continue
            cost = 0.25 * abs(np.mean(notes) - middle)
            if prev:
                cost += sum(min(abs(n - p) for p in prev) for n in notes)
                cost += 0.5 * abs(notes[-1] - prev[-1])
            for i, a in enumerate(notes):
                for b in notes[i + 1:]:
                    if b - a == 13 and (a - root) % 12 != 0:
                        cost += 6
                    if b - a <= 2 and a < 52:
                        cost += 5
            for top, under in ABOVE.items():
                if top in has and under in has and not (top == 5 and 4 not in has):
                    tops = [n for n in notes if (n - root) % 12 == top]
                    unders = [n for n in notes if (n - root) % 12 == under]
                    if tops and unders and max(tops) < min(unders):
                        cost += 4
            cost += rng.random() * 0.3
            if cost < best_cost:
                best, best_cost = notes, cost
    if best is None:
        raise ValueError(f"no room for {intervals} on {root} between {lo} and {hi}")
    return best


# --- The builder -----------------------------------------------------------

class Builder:
    def __init__(self, song):
        self.song = song
        self.notes = []
        self.drums = []
        self.bars = []           # (q, length, beats, section index)
        self.spans = []
        self.parts = {p.name: p for p in song.parts}
        self.lay_out()

    def rng(self, *names):
        """An independent, repeatable random stream per use."""
        tag = "/".join(str(n) for n in (self.song.id, *names))
        return np.random.default_rng([self.song.seed, zlib.crc32(tag.encode())])

    def lay_out(self):
        q = 0.0
        self.section_q = []
        for si, sec in enumerate(self.song.sections):
            length = quarters(sec.meter)
            beats = int(sec.meter.split("/")[0])
            start = q
            for bar in read_bars(sec.bars, sec.meter):
                at = q
                for name, n, early in bar:
                    chord = parse_symbol(name)
                    begin = at - (0.5 if early else 0.0)
                    if self.spans:
                        self.spans[-1].end = begin
                    self.spans.append(Span(begin, at + n * length / beats, chord, name, si))
                    at += n * length / beats
                self.bars.append((q, length, beats, si))
                q += length
            self.section_q.append((start, q))
        self.total = q
        merged = []
        for s in self.spans:
            if merged and key_of(merged[-1].chord) == key_of(s.chord) and merged[-1].section == s.section:
                merged[-1].end = s.end
            else:
                merged.append(s)
        self.spans = merged
        self.starts = [s.q for s in self.spans]
        self.build_clock()

    def build_clock(self):
        """Seconds for every position: written tempo, ramps, and slow human drift."""
        step = 1 / 48
        grid = np.arange(0, self.total + step / 2, step)
        bpm = np.empty_like(grid)
        for (a, b), sec in zip(self.section_q, self.song.sections):
            inside = (grid >= a - EPS) & (grid <= b + EPS)
            lo, hi = sec.bpm if isinstance(sec.bpm, tuple) else (sec.bpm, sec.bpm)
            bpm[inside] = np.interp(grid[inside], [a, b], [lo, hi])
        if self.song.drift:
            rng = self.rng("drift")
            knots = np.arange(0, self.total + 16, 8)
            wander = np.convolve(rng.normal(0, 1, len(knots) + 2), [0.25, 0.5, 0.25], "valid")
            bpm *= 1 + self.song.drift * np.interp(grid, knots, wander)
        seconds = np.concatenate([[0], np.cumsum(60 / ((bpm[1:] + bpm[:-1]) / 2) * step)])
        self.grid, self.seconds = grid, seconds + self.song.lead_in

    def at(self, q):
        if q > self.total:
            return float(self.seconds[-1] + (q - self.total) * 0.5)
        return float(np.interp(q, self.grid, self.seconds))

    def span_at(self, q):
        return self.spans[max(0, bisect_right(self.starts, q + EPS) - 1)]

    def swung(self, q):
        beat, frac = divmod(q + EPS, 1)
        s = self.song.swing
        if s == 0.5:
            return q
        frac = frac / 0.5 * s if frac < 0.5 else s + (frac - 0.5) / 0.5 * (1 - s)
        return beat + frac

    # --- rhythm ---

    def hits(self, si, patterns, shuffle, rng):
        """Yields (q, next q, mark, span) for each sounded step in a section.

        Marks: x/X strike all, 1-9 one voice, b lowest, t all but the lowest,
        - hold, . silence. A held step that crosses into a new chord strikes again.
        """
        events = []
        rows = [b for b in self.bars if b[3] == si]
        if isinstance(patterns, str):
            patterns = [patterns]
        for i, (q0, length, _, _) in enumerate(rows):
            row = patterns[rng.integers(len(patterns))] if shuffle else patterns[i % len(patterns)]
            row = row.replace(" ", "")
            step = length / len(row)
            for k, mark in enumerate(row):
                events.append((q0 + k * step, mark, step))
        end = self.section_q[si][1]
        out, open_hit = [], None
        for q, mark, step in events:
            span = self.span_at(q)
            changed = open_hit is not None and span is not open_hit[2]
            if mark == "-" and not changed:
                continue
            if open_hit:
                out.append((open_hit[0], min(q, open_hit[2].end), open_hit[1], open_hit[2]))
                open_hit = None
            if mark == ".":
                continue
            if mark == "-":
                mark = "x"
            if span.chord is None:
                continue
            open_hit = (q, mark, span)
        if open_hit:
            out.append((open_hit[0], min(end, open_hit[2].end), open_hit[1], open_hit[2]))
        # Every chord gets played at least once, even when the pattern rests on it.
        struck = {id(h[3]) for h in out}
        for span in self.spans:
            if span.section == si and span.chord and id(span) not in struck:
                out.append((span.q, min(span.end, span.q + 1.5), "x", span))
        return sorted(out, key=lambda h: h[0])

    def add(self, q, dur, midi, vel, part, kind, order=0):
        self.notes.append(Note(q, dur, int(midi), float(np.clip(vel, 0.08, 1)), part, kind, order))

    # --- chord parts ---

    def comp(self, si, part, spec, anchor_need):
        rng = self.rng("comp", si, part.name)
        lo, hi = spec["range"]
        shape, style = spec.get("shape", "close"), spec["style"]
        gate, ring = spec.get("gate", 0.95), spec.get("ring", False)
        level = spec.get("vel", 0.62)
        voicings, prev = {}, None
        hits = self.hits(si, spec["rhythm"], spec.get("shuffle", False), rng)
        for i, (q, nxt, mark, span) in enumerate(hits):
            sid = id(span)
            if sid not in voicings:
                iv = list(pick_tones(span.chord["quality"], style))
                iv += [x for x in anchor_need.get((sid, part.name), []) if x not in iv]
                # Players often leave the fifth out; so do these parts, now and then.
                if (7 in iv and len(iv) >= 4 and 7 in QUALITY[span.chord["quality"]]["omit"]
                        and span.chord["bass"] in tones(span.chord) and rng.random() < 0.25):
                    iv.remove(7)
                prev = voice(iv, span.chord["root"], lo, hi, shape, prev, rng)
                voicings[sid] = prev
            v = voicings[sid]
            if mark in "xX":
                chosen = v
            elif mark == "b":
                chosen = v[:1]
            elif mark == "t":
                chosen = v[1:] or v
            else:
                n = int(mark) - 1
                chosen = [v[n % len(v)] + 12 * (n // len(v))]
            accent = 0.12 if mark == "X" else 0.0
            # An arpeggio needs every voice of the chord to have had its turn.
            dur = (span.end - q) if ring else (nxt - q) * gate
            inner = spec.get("inner") and mark in "xX" and nxt - q >= 3 - EPS and len(chosen) >= 3
            moving = int(rng.integers(1, len(chosen))) if inner else -1
            for k, m in enumerate(chosen):
                vel = level + accent + rng.normal(0, 0.05) + (0.04 if k == len(chosen) - 1 else 0)
                if k == moving:
                    self.inner_line(q, nxt, m, vel, part, span, rng, chosen)
                else:
                    self.add(q, dur, m, vel, part.name, "chord", k)

    def inner_line(self, q, nxt, midi, vel, part, span, rng, chosen):
        """One voice steps to a neighbour and back while the others hold."""
        total = nxt - q
        step = self.neighbour(midi, span, 1 if rng.random() < 0.5 else -1)
        if step in chosen:
            step = midi
        first = total / 2
        length = min(1.0, total / 4)
        self.add(q, first, midi, vel, part.name, "chord", 1)
        kind = "chord" if step % 12 in tones(span.chord) else "passing"
        self.add(q + first, length, step, vel * 0.9, part.name, kind, 1)
        self.add(q + first + length, total - first - length, midi, vel * 0.9, part.name, "chord", 1)

    def scale(self, span):
        """The key's notes, bent to agree with the chord of the moment."""
        tonic, mode = self.song.sections[span.section].key.split()
        steps = [0, 2, 4, 5, 7, 9, 11] if mode == "major" else [0, 2, 3, 5, 7, 8, 10]
        pcs = {(note_pc(tonic) + s) % 12 for s in steps}
        for t in tones(span.chord):
            if t not in pcs:
                pcs -= {(t + 1) % 12, (t - 1) % 12} - tones(span.chord)
                pcs.add(t)
        return pcs

    def neighbour(self, midi, span, direction):
        pcs = self.scale(span)
        m = midi + direction
        while m % 12 not in pcs:
            m += direction
        return m

    # --- bass ---

    def bass(self, si, part, spec):
        rng = self.rng("bass", si, part.name)
        lo, hi = spec.get("range", (28, 45))
        level, gate = spec.get("vel", 0.78), spec.get("gate", 0.94)
        near = lambda pc, ref: min((m for m in range(lo, hi + 1) if m % 12 == pc),
                                   key=lambda m: (abs(m - ref), m))
        prev = (lo + hi) // 2 - 2
        if spec.get("walk"):
            for span in [s for s in self.spans if s.section == si and s.chord]:
                n = max(1, round(span.end - span.q))
                following = self.spans[self.spans.index(span) + 1:][:1]
                target = following[0].chord["bass"] if following and following[0].chord else None
                iv = QUALITY[span.chord["quality"]]["intervals"]
                chord_tones = [(span.chord["root"] + i) % 12 for i in iv if i in (0, 3, 4, 6, 7, 8, 10, 11)]
                line = [near(span.chord["bass"], prev)]
                for k in range(1, n):
                    options = [m for m in range(lo, hi + 1) if m % 12 in chord_tones and m != line[-1]]
                    options.sort(key=lambda m: abs(m - line[-1]) + rng.random() * 5)
                    line.append(options[0])
                kinds = ["chord"] * n
                if n >= 4 and target is not None and rng.random() < 0.75:
                    goal = near(target, line[-1])
                    step = goal + (1 if rng.random() < 0.5 else -1)
                    if lo - 1 <= step <= hi + 1:
                        line[-1] = step
                        if step % 12 not in tones(span.chord):
                            kinds[-1] = "passing"
                for k, (m, kind) in enumerate(zip(line, kinds)):
                    q = span.q + k
                    self.add(q, min(1.0, span.end - q) * gate, m, level + rng.normal(0, 0.05), part.name, kind)
                prev = line[-1]
            return
        seen = set()
        for q, nxt, mark, span in self.hits(si, spec["rhythm"], spec.get("shuffle", False), rng):
            first = id(span) not in seen
            seen.add(id(span))
            c = span.chord
            low = near(c["bass"], prev)
            m = low
            if not first and mark in "58" or not first and mark == "3":
                iv = QUALITY[c["quality"]]["intervals"]
                fifth = next((f for f in (7, 6, 8) if f in iv), 0)
                third = next((t for t in (4, 3) if t in iv), 0)
                step = {"5": fifth, "8": 12, "3": third}[mark]
                m = low + 12 if c["bass"] != c["root"] else low + step
                if m > hi + 5:
                    m -= 12
            self.add(q, (nxt - q) * gate, m, level + rng.normal(0, 0.05), part.name, "chord")
            prev = low

    # --- melody ---

    def lead(self, si, part, spec):
        """A melody from short rhythmic cells: chord tones on strong places,
        steps and approach notes between them."""
        rng = self.rng("lead", si, part.name)
        lo, hi = spec["range"]
        level = spec.get("vel", 0.74)
        colour = spec.get("colour", 0.65)
        a, b = self.section_q[si]
        cells = spec["cells"]
        motif = [cells[rng.integers(len(cells))] for _ in range(4)]
        q, k = a + spec.get("wait", 0.0), 0
        pitch = (lo + hi) // 2
        goal = pitch
        while q < b - EPS:
            cell = motif[k % 4] if rng.random() < 0.7 else cells[rng.integers(len(cells))]
            k += 1
            goal = int(np.clip(pitch + rng.integers(-7, 8), lo + 2, hi - 2))
            for j, length in enumerate(cell):
                if q >= b - EPS:
                    break
                if length < 0:
                    q += -length
                    continue
                span = self.span_at(q)
                if span.chord is None:
                    q += length
                    continue
                room = min(length, span.end - q, b - q)
                size = span.end - span.q
                weak = abs(q - round(q)) > 0.1 or j % 2 == 1
                chord_pcs = tones(span.chord)
                if weak and room <= min(1.0, size / 4) + EPS and rng.random() < colour:
                    direction = 1 if goal >= pitch else -1
                    m = self.neighbour(pitch, span, direction)
                    if rng.random() < 0.2:
                        m = pitch - 1
                else:
                    around = [m for m in range(lo, hi + 1) if m % 12 in chord_pcs]
                    toward = pitch + np.sign(goal - pitch) * 2
                    m = min(around, key=lambda x: abs(x - toward) + 1.5 * (x == pitch) + rng.random())
                m = int(np.clip(m, lo, hi))
                if m % 12 not in chord_pcs and room > min(1.0, size / 4) + EPS:
                    m = min((x for x in range(lo, hi + 1) if x % 12 in chord_pcs), key=lambda x: abs(x - m))
                vel = level + rng.normal(0, 0.06)
                # Now and then the melody leans on a note outside the chord, then resolves.
                if not weak and room >= 1 - EPS and size >= 2 - EPS and rng.random() < spec.get("lean", 0.22):
                    self.add(q, 0.5, self.neighbour(m, span, 1 if rng.random() < 0.7 else -1), vel, part.name, "lead")
                    self.add(q + 0.5, (room - 0.5) * spec.get("gate", 0.92), m, vel * 0.9, part.name, "lead")
                else:
                    self.add(q, room * spec.get("gate", 0.92), m, vel, part.name, "lead")
                pitch = m
                q += length

    # --- drums ---

    def drum(self, si, part, spec):
        rng = self.rng("drums", si, part.name)
        rows = [b for b in self.bars if b[3] == si]
        fill_every = spec.get("fill", 0)
        for i, (q0, length, beats, _) in enumerate(rows):
            lanes = spec["lanes"]
            for key, row in lanes.items():
                rowtext = row[i % len(row)] if isinstance(row, list) else row
                rowtext = rowtext.replace(" ", "")
                step = length / len(rowtext)
                for k, mark in enumerate(rowtext):
                    if mark == ".":
                        continue
                    vel = {"X": 0.88, "x": 0.66, "o": 0.42, "g": 0.26}[mark] * spec.get("vel", 1.0)
                    self.drums.append((q0 + k * step, DRUM[key], vel + rng.normal(0, 0.04)))
            if fill_every and (i + 1) % fill_every == 0:
                n = 4 if length >= 3 else 2
                for k in range(n):
                    tom = ("tomh", "tomh", "toml", "snare")[k % 4]
                    self.drums.append((q0 + length - 1 + k / n, DRUM[tom], 0.5 + 0.1 * k))
            if i == 0 and spec.get("crash", True):
                self.drums.append((q0, DRUM["crash"], 0.62))

    # --- everything together ---

    def anchor_needs(self, si):
        """Tones the label needs that no part in the section would play.

        They go to the section's first chord part, so nobody has to check by eye.
        """
        sec = self.song.sections[si]
        comps = [p for p in self.song.parts if p.role == "comp" and p.name in sec.play]
        needs = {}
        if not comps:
            return needs
        for span in self.spans:
            if span.section != si or span.chord is None:
                continue
            q = QUALITY[span.chord["quality"]]
            planned = {(span.chord["bass"] - span.chord["root"]) % 12}
            for p in comps:
                planned |= set(pick_tones(q["id"], sec.play[p.name]["style"]))
            missing = [i for i in q["intervals"] if i not in q["omit"] and i not in planned]
            needs[(id(span), comps[0].name)] = missing
        return needs

    def play(self):
        for si, sec in enumerate(self.song.sections):
            needs = self.anchor_needs(si)
            for name, spec in sec.play.items():
                part = self.parts[name]
                if part.role == "comp":
                    self.comp(si, part, spec, needs)
                elif part.role == "bass":
                    self.bass(si, part, spec)
                elif part.role == "lead":
                    self.lead(si, part, spec)
                else:
                    self.drum(si, part, spec)
        self.perform()
        return self

    def perform(self):
        """Exact positions become played times: swing, strums, human spread."""
        for p in self.song.parts:
            rng = self.rng("feel", p.name)
            mine = sorted((n for n in self.notes if n.part == p.name), key=lambda n: (n.q, n.order, n.midi))
            down = True
            last_q = None
            for n in mine:
                if n.q != last_q:
                    push, down, last_q = rng.normal(0, p.loose), not down, n.q
                order = n.order if down else 5 - min(n.order, 5)
                n.start = max(0.0, self.at(self.swung(n.q)) + p.late + push + order * p.strum
                              + rng.normal(0, p.loose / 3))
                n.end = max(n.start + 0.05, self.at(self.swung(n.q + n.dur)) + p.late)
            # A key cannot sound twice at once: a repeat ends the earlier note.
            by_key = {}
            for n in sorted(mine, key=lambda n: n.start):
                before = by_key.get(n.midi)
                if before and before.end > n.start - 0.005:
                    before.end = max(before.start + 0.03, n.start - 0.005)
                by_key[n.midi] = n
        rng = self.rng("feel", "drums")
        self.drum_hits = [(max(0.0, self.at(self.swung(q)) + rng.normal(0, 0.005)), key, float(np.clip(v, 0.05, 1)))
                          for q, key, v in self.drums]

    # --- truth ---

    def sounding(self, span, stem=None):
        """Chord tones heard during a chord: no passing notes, no melody."""
        out = [n for n in self.notes if n.kind == "chord" and n.q < span.end - EPS
               and n.q + n.dur > span.q + EPS and self.span_at(n.q) is span]
        return [n for n in out if stem is None or self.parts[n.part].stem == stem]

    def lane_chord(self, span, stem):
        """What one instrument plays on its own, and the other fair names for it."""
        notes = self.sounding(span, stem)
        if not notes or span.chord is None:
            return None, []
        pcs = frozenset(n.midi % 12 for n in notes)
        low = min(n.midi for n in notes) % 12
        alone = []
        for root in range(12):
            for qid, q in QUALITY.items():
                c = {"root": root, "quality": qid, "bass": low}
                silent = silent_tones(c, pcs)
                # Only a tone of the chord can be the lowest note of a single instrument's chord.
                if silent is not None and silent <= 2 and low in tones(c):
                    alone.append(((silent, root != low, root != span.chord["root"], q["tier"], root), c))
        ranked = [c for _, c in sorted(alone, key=lambda a: a[0])]
        # With a root supplied by another instrument, the band's chord names the lane too.
        band = {**span.chord, "bass": low}
        q = QUALITY[span.chord["quality"]]
        need = {(span.chord["root"] + i) % 12 for i in q["intervals"] if i not in q["omit"] and i != 0}
        if len(pcs) >= 2 and pcs <= tones(span.chord) and need <= pcs and key_of(band) not in map(key_of, ranked):
            ranked.append(band)
        return (ranked[0], ranked[1:]) if ranked else ("unnamed", [])

    def check(self):
        """Stops the build when a label is not what the instruments play."""
        problems = []
        for span in self.spans:
            if span.chord is None:
                loud = [n for n in self.notes if n.q < span.end - EPS and n.q + n.dur > span.q + 0.05]
                if loud:
                    problems.append(f"{span.symbol} at q{span.q}: {len(loud)} notes sound during no chord")
                continue
            notes = self.sounding(span)
            pcs = frozenset(n.midi % 12 for n in notes)
            if silent_tones(span.chord, pcs) is None:
                have = sorted((p - span.chord["root"]) % 12 for p in pcs)
                problems.append(f"{span.symbol} at q{span.q}: sounds as intervals {have}")
                continue
            low = min((n for n in notes if n.q < span.q + 0.51), key=lambda n: n.midi, default=None)
            if low is None or low.midi % 12 != span.chord["bass"]:
                problems.append(f"{span.symbol} at q{span.q}: lowest first note is not the bass")
            size = span.end - span.q
            for n in self.notes:
                if self.span_at(n.q) is not span or n.midi % 12 in tones(span.chord) | {span.chord["bass"]}:
                    continue
                if n.dur > min(1.0, size / 3) + EPS:
                    problems.append(f"{span.symbol} at q{span.q}: foreign note {n.midi} held {n.dur:.2f} by {n.part}")
        if problems:
            raise ChordError(f"{self.song.id}:\n  " + "\n  ".join(problems))

    def truth(self, audio):
        self.check()
        r = lambda x: round(float(x), 4)
        edges = [self.at(self.swung(s.q)) for s in self.spans] + [self.at(self.total)]
        chords = [] if edges[0] <= 0.01 else [
            {"start": 0.0, "end": r(edges[0]), "chord": None, "symbol": "N.C.", "alternates": []}]
        lanes = {}
        used = {self.parts[n.part].stem for n in self.notes if self.parts[n.part].role != "lead"} - {"bass", "vocals"}
        for stem in sorted(used):
            lanes[stem] = [dict(c) for c in chords]
        for span, a, b in zip(self.spans, edges, edges[1:]):
            pcs = frozenset(n.midi % 12 for n in self.sounding(span))
            chords.append({"start": r(a), "end": r(b), "chord": span.chord,
                           "symbol": "N.C." if span.chord is None else span.symbol,
                           "alternates": equal_readings(span.chord, pcs)})
            for stem in used:
                c, others = self.lane_chord(span, stem)
                if c == "unnamed":
                    continue
                flats = spelled_flat(span.symbol, self.song.sections[span.section].key)
                lanes[stem].append({"start": r(a), "end": r(b), "chord": c, "symbol": symbol(c, flats),
                                    "alternates": others})
        keys = []
        for (a, b), sec in zip(self.section_q, self.song.sections):
            tonic, mode = sec.key.split()
            k = {"start": r(self.at(a)), "end": r(self.at(b)), "tonic": note_pc(tonic), "mode": mode}
            if keys and (keys[-1]["tonic"], keys[-1]["mode"]) == (k["tonic"], k["mode"]):
                keys[-1]["end"] = k["end"]
            else:
                keys.append(k)
        beats = [{"time": r(self.at(q + i * length / n)), "beatInBar": i + 1}
                 for q, length, n, _ in self.bars for i in range(n)]
        notes = {}
        for stem in PITCHED:
            mine = [n for n in self.notes if self.parts[n.part].stem == stem]
            if mine:
                notes[stem] = [{"start": r(n.start), "end": r(n.end), "midi": n.midi, "velocity": round(n.vel, 3)}
                               for n in sorted(mine, key=lambda n: (n.start, n.midi))]
        return {"schemaVersion": 1, "id": self.song.id, "title": self.song.title, "lens": self.song.lens,
                "origin": "synthetic", "audio": audio, "keys": keys, "beats": beats, "chords": chords,
                "notes": notes, "laneChords": lanes}


FLAT_KEYS = {"F major", "Bb major", "Eb major", "Ab major", "Db major", "D minor", "G minor", "C minor", "F minor"}


def spelled_flat(chord_symbol, key):
    named = re.findall(r"(?:^|/)[A-G]([#b])", chord_symbol)
    return "b" in named or (not named and key in FLAT_KEYS)


DRUM = {"kick": 36, "snare": 38, "rim": 37, "hat": 42, "open": 46, "pedal": 44, "ride": 51,
        "bell": 53, "crash": 49, "tomh": 48, "toml": 45, "brush": 40, "shaker": 70, "tamb": 54, "clap": 39}
