"""The dev songs and the timing song, free to read. The held-out songs live in songs_heldout.py, which is not."""
from compose import Part, Section, Song
from patterns import *  # noqa: F403


def dev_jazz_1():
    piano = comp("rootless", JAZZ_COMP, 52, 72, shuffle=True, gate=.8)
    guitar = comp("shell", "x.x.x.x.", 50, 66, gate=.6, vel=.42)
    walk, sax = {"walk": True}, {"range": (56, 77), "cells": JAZZ_CELLS}
    kit = drums(SWING_KIT, fill=8)
    return Song(
        "dev-jazz-1", "Fiddlehead Swing", "jazz", "dev", 1101,
        [Part("piano", "piano", 0, "comp", 0, -.25, .25), Part("guitar", "guitar", 26, "comp", -7, .35, .2, strum=.006),
         Part("bass", "bass", 32, "bass", 0, 0, .12, late=-.004), Part("sax", "other", 66, "lead", 0, .1, .3, late=.012),
         Part("kit", "drums", 0, "drums", -3, 0, .2)],
        [Section("head", "4/4", 138, "F major", """
            Fmaj9 | Em7b5 A7b9 | Dm9 | Cm9 F13 | Bbmaj9 | Bbm6 Eb9 | Am7 D7b9b13 | Gm9 C13 |
            Fmaj9 | Em7b5 A7alt | Dm9 | Cm9 B7#11 | Bbmaj9 | Bbm9 Eb13 | Am7 Abdim7 | Gm9 C13b9""",
                 {"piano": piano, "guitar": guitar, "bass": walk, "sax": sax, "kit": kit}),
         Section("bridge", "4/4", 138, "F major", """
            F6/9 | F7#9 | Bbmaj7#11 | % | Bdim7 | F6/C | G13#11 | Gm11 C7#9b13""",
                 {"piano": piano, "bass": walk, "sax": sax, "kit": kit}),
         Section("out", "4/4", 138, "F major", """
            Fmaj9/A | Abdim7 | Gm9 | C9sus4 C7b9 | Am7b5 D7alt | Gm9 Gb7#11 | F6/9 | % |
            Fmaj9 | Em7b5 A7b13 | Dm9 | Db13 C7#9 | F6/9 | Fmaj13""",
                 {"piano": piano, "guitar": guitar, "bass": walk, "sax": sax, "kit": kit})],
        swing=.64, drift=.008)


def dev_prog_1():
    organ, lead = "organ", {"range": (64, 84), "cells": PROG_CELLS, "vel": .7}
    return Song(
        "dev-prog-1", "Canopy Engine", "prog", "dev", 1202,
        [Part("organ", "other", 18, "comp", -3, .3, .3), Part("guitar", "guitar", 29, "comp", -1, -.35, .15, (("drive", 2.5), ("lowpass", 5200)), strum=.007),
         Part("clean", "guitar", 27, "comp", -2, -.3, .3, (("delay", .34, .22),), strum=.008),
         Part("bass", "bass", 34, "bass", 0, 0, .06), Part("synth", "other", 81, "lead", -4, .1, .35, (("delay", .4, .25),)),
         Part("kit", "drums", 0, "drums", -1, 0, .2)],
        [Section("intro", "7/8", 132, "E minor", "Em(add9) | D/E | C/E | Asus2/E | Em(add9) | D/E | F#dim/E | B/E",
                 {"clean": comp("full", "1324354", 50, 72, ring=True), "bass": {"rhythm": "1..1..1"}, "kit": drums(SEVEN8, fill=8)}),
         Section("verse", "4/4", 132, "E minor", """
            Em9 | Cmaj7#11 | G/B | Bbmaj7#11 | Am9 | F#m7b5 B7b9b13 | Em9 | D9sus4""",
                 {organ: comp("full", "x-------", 52, 72, inner=True, vel=.5), "clean": comp("upper", "13243243", 52, 74, ring=True),
                  "bass": {"rhythm": "1--11-5-"}, "synth": lead, "kit": drums(ROCK, fill=4)}),
         Section("riff", "5/4", 132, "E minor", "E5:3 G5:2 | A5:3 Bb5:2 | E5:3 F5:2 | B5",
                 {"guitar": comp("power", "X.xxX.xxX.", 40, 58, shape="power", gate=.8), organ: comp("power", "x---------", 52, 70, shape="power", vel=.45),
                  "bass": {"rhythm": "1.111.1111"}, "kit": drums(FIVE4)}),
         Section("canopy", "4/4", (120, 84), "Ab major", "Abmaj9 | Cm9 | Ebmaj7/G | Gb6/9",
                 {organ: comp("full", "x-------", 52, 74, inner=True, vel=.5), "clean": comp("upper", "12345432", 52, 76, ring=True),
                  "bass": {"rhythm": "1------5"}, "synth": lead, "kit": drums(HALF)}),
         Section("canopy2", "4/4", 84, "Db major", "Fsus2 | Db/F | Dbmaj7#5 | Eaug",
                 {organ: comp("full", "x-------", 52, 74, vel=.5), "clean": comp("full", "12345432", 52, 76, ring=True),
                  "bass": {"rhythm": "1-------"}, "synth": lead, "kit": drums(HALF)}),
         Section("finale", "4/4", 144, "E major", "Emaj7 | D/E | Amaj7#11/E | B7sus4/E | C#m7 | Cmaj7 | Dadd9 | Esus4 E",
                 {"guitar": comp("triad", "X-.x-.X-", 45, 64, gate=.9), organ: comp("full", "x-------", 54, 76, vel=.5),
                  "bass": {"rhythm": "11111111"}, "synth": lead, "kit": drums(ROCK, fill=4)})],
        drift=.004, tuning_cents=-14)


def dev_math_1():
    tap = {"range": (69, 88), "cells": MATH_CELLS, "vel": .66, "colour": .5}
    return Song(
        "dev-math-1", "Runner Roots", "math", "dev", 1303,
        [Part("gtr1", "guitar", 27, "comp", 0, -.5, .2, (("drive", 1.2),), strum=.006),
         Part("gtr2", "guitar", 25, "comp", -2, .5, .2, strum=.008), Part("tap", "guitar", 27, "lead", -4, .2, .3, (("delay", .3, .2),)),
         Part("keys", "piano", 4, "comp", -3, .1, .25), Part("bass", "bass", 33, "bass", 0, 0, .06), Part("kit", "drums", 0, "drums", -1, 0, .15)],
        [Section("A", "7/8", 150, "D major", """
            Dmaj9 | % | Bm11 | % | Gmaj7#11 | % | Aadd9 | A6/9 | Dmaj9 | % | Bm11 | % | Gmaj9 | % | Em9 | A9sus4""",
                 {"gtr1": comp("full", "1324315", 50, 76, ring=True), "bass": {"rhythm": "1--1-5-"}, "kit": drums(SEVEN8, fill=8)}),
         Section("B", "5/4", 150, "D major", "F#m11 | Gmaj9 | Em9 | A6/9 | F#m11 | Gmaj13 | Bbmaj7#11 | Cadd9",
                 {"gtr1": comp("full", "1324354324", 50, 76, ring=True), "gtr2": comp("upper", "x--x--x---", 52, 72), "bass": {"rhythm": "1--1--1-5-"},
                  "tap": tap, "kit": drums(FIVE4, fill=4)}),
         Section("C", "4/4", 150, "G major", "Ebmaj7 | Fmaj7 | Gmaj7 | Bbmaj7 | Cmaj9 | Dsus2 | Em7 | Esus2",
                 {"gtr2": comp("full", "x.xx.xx.", 48, 68, gate=.7), "keys": comp("triad", "x-------", 55, 74), "bass": {"rhythm": "1.11.111"}, "tap": tap, "kit": drums(ROCK, fill=8)}),
         Section("A2", "7/8", 150, "D major", "Dadd9/F# | % | Gmaj9 | % | Bm7 | A/C# | G6 | Dmaj9",
                 {"gtr1": comp("full", "1324315", 50, 76, ring=True), "keys": comp("upper", "x------", 55, 76, vel=.5), "bass": {"rhythm": "1--1-1-"}, "kit": drums(SEVEN8, fill=8)})],
        drift=.003)


def dev_pop_1():
    vox = {"range": (60, 77), "cells": POP_CELLS}
    strum, pad = comp("triad", "x.xx.xxx", 48, 66, gate=.9, vel=.5), comp("full", "x-------", 55, 74, vel=.45)
    keys = comp("full", "x---x---", 53, 72)
    return Song(
        "dev-pop-1", "Window Light", "pop", "dev", 1404,
        [Part("piano", "piano", 0, "comp", 0, -.2, .25), Part("guitar", "guitar", 25, "comp", -4, .4, .15, strum=.011),
         Part("pad", "other", 89, "comp", -9, 0, .5), Part("bass", "bass", 33, "bass", 0, 0, .05),
         Part("vox", "vocals", 53, "lead", 2, 0, .35), Part("kit", "drums", 0, "drums", -2, 0, .15)],
        [Section("intro", "4/4", 98, "G major", "Gadd9 | D/F# | Em7 | Cadd9", {"piano": comp("full", "13243234", 55, 76, ring=True), "bass": {"rhythm": "1-------"}}),
         Section("verse", "4/4", 98, "G major", "G | D/F# | Em7 | D | C | G/B | Am7 | Dsus4 D",
                 {"piano": keys, "guitar": strum, "bass": {"rhythm": "1--1--1-"}, "vox": vox, "kit": drums(POP_BEAT, fill=8)}),
         Section("pre", "4/4", 98, "G major", "Cmaj7 | B7 | Em | Cm6", {"piano": keys, "pad": pad, "bass": {"rhythm": "1---1-5-"}, "vox": vox, "kit": drums(POP_BEAT, fill=4)}),
         Section("chorus", "4/4", 98, "G major", "G | B7/D# | Em7 | G7/F | C/E | Cm/Eb | G/D | D7sus4 D7",
                 {"piano": keys, "guitar": strum, "pad": pad, "bass": {"rhythm": "1-11-1-1"}, "vox": vox, "kit": drums(POP_BEAT, fill=8)}),
         Section("lift", "4/4", 98, "A major", "A | C#7 | F#m7 | A7/G | D/F# | Dm/F | A/E | E7sus4 E7 | Aadd9",
                 {"piano": keys, "guitar": strum, "pad": pad, "bass": {"rhythm": "1-11-1-1"}, "vox": vox, "kit": drums(POP_BEAT, fill=8)})])


# --- Test (held out) -------------------------------------------------------


def timing_1():
    """Four minutes, outside both splits. Only used to measure speed."""
    base = dev_pop_1()
    verse, pre, chorus = base.sections[1], base.sections[2], base.sections[3]
    sections = [base.sections[0]]
    for i in range(4):
        for s in (verse, pre, chorus):
            sections.append(Section(f"{s.name}{i}", s.meter, 101.5, s.key, s.bars, s.play))
    sections += [Section("last", chorus.meter, 101.5, chorus.key, chorus.bars, chorus.play), base.sections[4]]
    return Song("timing-1", "Four Minutes", "pop", "timing", 9001, base.parts, sections)


def all_songs():
    from songs_heldout import HELD_OUT
    return [f() for f in [dev_jazz_1, dev_prog_1, dev_math_1, dev_pop_1, *HELD_OUT, timing_1]]
