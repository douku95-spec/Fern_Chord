"""HELD-OUT SONGS. Do not open, quote or copy from this file while working on the worker or the theory engine.

They decide the accuracy gate, which only means something while nobody has tuned on them.
Use the dev songs in songs.py as examples instead.
"""
from compose import Part, Section, Song
from patterns import *  # noqa: F403


def test_jazz_1():
    nylon = comp("full", BOSSA, 48, 70, shape="drop2", shuffle=True, gate=.85)
    rhodes = comp("rootless", ["x-------", "x--.x---"], 55, 74, gate=.95, vel=.45)
    flute = {"range": (67, 88), "cells": JAZZ_CELLS}
    bossa = {"rhythm": "1--51--5"}
    kit = drums(BRUSH_BOSSA, vel=.8, crash=False)
    return Song(
        "test-jazz-1", "Quiet Water", "jazz", "test", 2101,
        [Part("nylon", "guitar", 24, "comp", 0, -.3, .2, strum=.007), Part("rhodes", "piano", 4, "comp", -4, .35, .25, (("tremolo", 4.6, .25),)),
         Part("bass", "bass", 32, "bass", 0, 0, .1), Part("flute", "other", 73, "lead", -1, .1, .4), Part("kit", "drums", 0, "drums", -5, 0, .15)],
        [Section("A", "4/4", 128, "C minor", """
            Cm9 | % | Fm9 | Bb13 | Ebmaj9 | Abmaj7#11 | Dm7b5 | G7b9b13""",
                 {"nylon": nylon, "bass": bossa, "flute": flute, "kit": kit}),
         Section("A2", "4/4", 128, "C minor", """
            Cm6/9 | Cm(maj7) | Fm11 | Bb13b9 | Ebmaj13 | D7alt | G7#9b13 | Cm9 C7b9""",
                 {"nylon": nylon, "rhodes": rhodes, "bass": bossa, "flute": flute, "kit": kit}),
         Section("B", "4/4", 128, "Eb major", """
            Fm9 | Bb7b5 | Ebmaj9 | Cm11 | Am7b5 | D7b9 | Gm9 | C7#5""",
                 {"nylon": comp("shellroot", BOSSA, 48, 68, shuffle=True), "rhodes": comp("rootless", ["x-------", "x--.x---"], 55, 74, vel=.5), "bass": bossa, "flute": flute, "kit": kit}),
         Section("C", "4/4", 128, "F major", """
            Fmaj9 | F#dim7 | Gm9 | C13sus4 C7b9 | Am7 | Ab13#11 | Gm11 Gb7#11 | F6/9""",
                 {"nylon": nylon, "rhodes": rhodes, "bass": bossa, "kit": kit, "flute": flute}),
         Section("A3", "4/4", 128, "C minor", """
            Dm7b5 | G7alt | Cm9/Bb | Ab7#11 | Dm7b5 G7b13 | Cm(maj7) Cm6 | Fm6/9 | Cm6/9""",
                 {"nylon": nylon, "bass": bossa, "flute": flute, "kit": kit})],
        drift=.01)


def test_jazz_2():
    piano = comp("rootless", JAZZ_COMP, 52, 73, shuffle=True, gate=.75)
    guitar = comp("rootless", JAZZ_SPARSE, 50, 69, shape="drop2", shuffle=True, gate=.85, vel=.5)
    shells = comp("shell", "x.x.x.x.", 50, 66, gate=.55, vel=.4)
    walk, horn, kit = {"walk": True}, {"range": (58, 80), "cells": JAZZ_CELLS}, drums(SWING_KIT, fill=8)
    return Song(
        "test-jazz-2", "Late Platform", "jazz", "test", 2102,
        [Part("piano", "piano", 1, "comp", 0, .3, .2), Part("guitar", "guitar", 26, "comp", -2, -.35, .2, strum=.006),
         Part("bass", "bass", 32, "bass", 0, 0, .12, late=-.005), Part("horn", "other", 56, "lead", -2, .05, .3, late=.015),
         Part("kit", "drums", 0, "drums", -3, 0, .2)],
        [Section("A", "4/4", 160, "Bb major", """
            Bbmaj9 G7b9 | Cm9 F13 | Dm7 G7#9 | Cm9 F7#5 | Fm9 Bb13 | Ebmaj9 Ab13#11 | Dm7 G7b13 | C9 F13sus4 |
            Bbmaj9 | Dm7b5 G7alt | Cm9 | Ebm6 Ab9 | Dm9 | Db13 | Cm11 | B13""",
                 {"piano": piano, "guitar": shells, "bass": walk, "horn": horn, "kit": kit}),
         Section("B", "4/4", 160, "Bb major", """
            Am11 | D13b9 | Dm11 | G13 | Gm9 | C13#11 | Cm13 | F7alt""",
                 {"guitar": guitar, "bass": walk, "horn": horn, "kit": kit}),
         Section("C", "4/4", 160, "Bb major", """
            Bb6/9 | Bdim7 | Cm9 | C#dim7 | Bbmaj9/D | Db7#9 | Cm9 F7b9b13 | Bbmaj13 |
            Bbmaj7 Db7 | Gbmaj7 A7 | Dmaj7 F7 | Bbmaj9 | Em7b5 A7b9b13 | Dm(maj7) Dm6 | Gm9 | C7b5""",
                 {"piano": piano, "bass": walk, "horn": horn, "kit": kit}),
         Section("out", "4/4", 160, "Bb major", """
            Cm13 | F13b9 | Ebm9 Ab13 | Bb6 | Gb7#11 | F7#9b13 | Bb6/9 | Bbmaj7#11""",
                 {"piano": piano, "guitar": guitar, "bass": walk, "horn": horn, "kit": kit})],
        swing=.62, drift=.012)


def test_prog_1():
    synth = {"range": (65, 86), "cells": PROG_CELLS, "vel": .7}
    return Song(
        "test-prog-1", "Cathedral of Moss", "prog", "test", 2201,
        [Part("organ", "other", 19, "comp", -3, .15, .45), Part("dist", "guitar", 30, "comp", -3, -.4, .12, (("drive", 3.0), ("lowpass", 4800)), strum=.006),
         Part("steel", "guitar", 25, "comp", -1, -.3, .3, strum=.008), Part("strings", "other", 48, "comp", -6, .3, .5),
         Part("synth", "other", 80, "lead", -7, 0, .3, (("delay", .42, .25), ("lowpass", 6000))),
         Part("bass", "bass", 34, "bass", 0, 0, .05), Part("kit", "drums", 0, "drums", -1, 0, .3)],
        [Section("pedal", "4/4", 120, "D minor", "Dsus2 | C/D | Bb/D | Gm/D | Dsus2 | Em7b5/D | A/D | Dm",
                 {"organ": comp("full", "x-------", 50, 72, vel=.55), "bass": {"rhythm": "1---1---"}, "steel": comp("triad", "12321232", 50, 70, ring=True), "kit": drums(HALF, vel=.8)}),
         Section("seven", "7/4", 146, "D minor", """
            Dm(add9):4 Bbmaj7:3 | Gm9:4 A7sus4:3 | Dm(add9):4 F/C:3 | Ebmaj7#11:4 A7b9:3 |
            Dm(add9):4 Bbmaj9:3 | Gm6:4 Ebmaj7:3 | D5:4 F5:3 | G5:4 Ab5:3""",
                 {"dist": comp("power", "X.xxX.xxX.xxX.", 40, 57, shape="power", gate=.8), "organ": comp("full", "x-------------", 52, 72, vel=.5),
                  "bass": {"rhythm": "1.111.111.111."}, "synth": synth, "kit": drums(SEVEN4, fill=4)}),
         Section("cliche", "4/4", (120, 92), "D minor", "Dm | Dm(maj7)/C# | Dm7/C | Dm6/B | Bbmaj7 | Edim | Aaug | A7",
                 {"steel": comp("full", "13243234", 50, 72, ring=True), "strings": comp("triad", "x-------", 55, 76, vel=.5), "bass": {"rhythm": "1-----1-"}, "synth": synth}),
         Section("mediants", "4/4", 96, "F major", "Fmaj7 | Dbmaj9 | Abmaj7/C | Emaj7#11 | Gm(add9) | Ebaug | A7b9b13",
                 {"strings": comp("full", "x-------", 53, 76, inner=True, vel=.55), "steel": comp("upper", "12345432", 52, 74, ring=True), "bass": {"rhythm": "1-----5-"}, "kit": drums(HALF, vel=.8)}),
         Section("nine", "9/8", 148, "D major", "D5 | F5 | C5 | G5 | Dsus4 | Bb/D | C/D | D",
                 {"dist": comp("power", "X.xX.xX.x", 40, 58, shape="power", gate=.8), "organ": comp("full", "x--------", 52, 74, vel=.5), "bass": {"rhythm": "1.11.11.1"}, "kit": drums(NINE8, fill=4)})],
        drift=.006, tuning_cents=11)


def test_prog_2():
    keys = "piano"
    return Song(
        "test-prog-2", "Signal Tower", "prog", "test", 2202,
        [Part(keys, "piano", 0, "comp", 0, .25, .25), Part("clean", "guitar", 27, "comp", -2, -.35, .3, (("delay", .28, .25),), strum=.007),
         Part("crunch", "guitar", 29, "comp", -2, -.4, .15, (("drive", 2.2), ("lowpass", 5000)), strum=.007),
         Part("mello", "other", 49, "comp", -6, 0, .5), Part("solo", "guitar", 29, "lead", -2, .15, .3, (("drive", 1.6), ("delay", .36, .22), ("lowpass", 5500))),
         Part("bass", "bass", 33, "bass", 0, 0, .06), Part("kit", "drums", 0, "drums", -2, 0, .2)],
        [Section("five", "5/4", 146, "E major", "Eadd9 | F#/E | Amaj7/E | Bsus4/E | C#m9 | Amaj9 | F#m11 | B9sus4",
                 {keys: comp("full", "1324354323", 52, 76, ring=True), "bass": {"rhythm": "1--1--1---"}, "kit": drums(FIVE4, fill=8)}),
         Section("borrowed", "4/4", 146, "E major", "C | D | E | Gmaj7 | Am7 | Bm7/A | Cmaj7#11 | Dadd9/F# | Fmaj7#11 | G6/9 | A7sus4 A7 | Bsus4 B",
                 {"crunch": comp("triad", "X-.x-.X-", 45, 65), "mello": comp("full", "x-------", 53, 76, vel=.5), "bass": {"rhythm": "11.11.11"}, "solo": {"range": (62, 84), "cells": PROG_CELLS}, "kit": drums(ROCK, fill=4)}),
         Section("harmonicminor", "7/8", (146, 118), "A minor", "Am(maj7) | Bm7b5 | Cmaj7#5 | Dm6/9 | E7b9 | Fmaj7#11 | G#dim7 | E7#9 | Am(add9) | Am(maj7)/G#",
                 {keys: comp("full", "1324354", 52, 74, ring=True), "clean": comp("shell", "x--x---", 52, 70), "bass": {"rhythm": "1--1-1-"}, "kit": drums(SEVEN8, fill=8)}),
         Section("still", "4/4", 92, "C# minor", "C#m11 | A/C# | F#m9 | D#dim | G#7sus4 | G#7b13 | Emaj9/G# | Amaj13",
                 {"mello": comp("full", "x-------", 53, 76, inner=True), keys: comp("rootless", "x---x---", 55, 77, vel=.5), "bass": {"rhythm": "1-----5-"}, "solo": {"range": (62, 84), "cells": PROG_CELLS}, "kit": drums(HALF, vel=.8)})],
        drift=.006)


def test_math_1():
    tap = {"range": (69, 90), "cells": MATH_CELLS, "colour": .5, "vel": .66}
    return Song(
        "test-math-1", "Small Machines", "math", "test", 2301,
        [Part("gtr1", "guitar", 27, "comp", 0, -.55, .15, (("drive", 1.3),), strum=.006), Part("gtr2", "guitar", 28, "comp", -1, .55, .15, strum=.007),
         Part("tap", "guitar", 27, "lead", -4, .1, .25, (("delay", .27, .2),)), Part("mallet", "other", 12, "comp", -4, .2, .3),
         Part("bass", "bass", 33, "bass", 0, 0, .05), Part("kit", "drums", 0, "drums", -1, 0, .12)],
        [Section("A", "5/4", 158, "E major", "Emaj9 | % | C#m11 | % | Amaj9 | % | B6/9 | Badd9 | Emaj9/G# | % | Amaj7#11 | %",
                 {"gtr1": comp("full", "13243514 23".replace(" ", ""), 52, 78, ring=True), "bass": {"rhythm": "1--1--1-5-"}, "kit": drums(FIVE4, fill=4)}),
         Section("B", "7/8", 158, "E major", "F#m9 | G#m7 | Amaj7 | Badd9 | F#m11 | G#m11 | Amaj13 | Bsus2 | Dmaj9 | Dmaj9/F# | Gmaj9 | Asus2",
                 {"gtr2": comp("upper", "x.x.xx.", 50, 72, gate=.8), "mallet": comp("full", "1324353", 60, 84), "bass": {"rhythm": "1.1.11."}, "tap": tap, "kit": drums(SEVEN8, fill=4)}),
         Section("planing", "4/4", 158, "E major", "Gmaj7 | Amaj7 | Cmaj7 | Dmaj7 | Fmaj9 | Gmaj9 | N.C. | N.C.",
                 {"gtr1": comp("full", "X.xX.xX.", 48, 68, gate=.75), "gtr2": comp("triad", "x-------", 55, 74), "bass": {"rhythm": "1.11.11."}, "kit": drums(ROCK, fill=8)}),
         Section("C", "6/4", 158, "E major", "C#m9 | Amaj9 | E6/9 | B11 | C#m7 | A6 | F#m7 | E5",
                 {"gtr1": comp("full", "132435342312", 52, 78, ring=True), "gtr2": comp("shellroot", "x-----x-----", 50, 70, vel=.5), "bass": {"rhythm": "1--1--1--1-5"}, "tap": tap, "kit": drums(SIX4, fill=4)}),
         Section("tag", "5/4", 158, "E major", "Emaj9 | C#m11 | Amaj9 | Eadd9",
                 {"gtr1": comp("full", "1324351423", 52, 78, ring=True), "mallet": comp("upper", "1---2---3-", 64, 84), "bass": {"rhythm": "1--1--1-5-"}, "kit": drums(FIVE4)})],
        drift=.004)


def test_math_2():
    tap = {"range": (68, 88), "cells": MATH_CELLS, "colour": .5, "vel": .64}
    return Song(
        "test-math-2", "Paper Kites", "math", "test", 2302,
        [Part("gtr1", "guitar", 25, "comp", 0, -.45, .2, strum=.008), Part("gtr2", "guitar", 27, "comp", -2, .5, .2, (("tremolo", 5.5, .3),), strum=.006),
         Part("ep", "piano", 5, "comp", -4, .1, .3), Part("tap", "guitar", 26, "lead", -3, .25, .3, (("delay", .33, .2),)),
         Part("bass", "bass", 35, "bass", 0, 0, .06), Part("kit", "drums", 0, "drums", -2, 0, .15)],
        [Section("eleven", "11/8", 144, "F major", "Fmaj9 | Dm11 | Bbmaj9 | Csus2 | Fmaj9/A | Bbmaj13 | Gm11 | C9sus4",
                 {"gtr1": comp("full", "13243524354", 50, 76, ring=True), "bass": {"rhythm": "1--1--1--5-"}, "kit": drums(ELEVEN8, fill=4)}),
         Section("open", "4/4", 144, "F major", "Dm9 | Am7 | Bbmaj7 | F/A | Gm7 | Dm/F | Ebmaj7#11 | Csus4 | Dm11 | Am7/C | Bb6/9 | F6 | Eb6/9 | Bb/D | Dbmaj7 | C7sus4",
                 {"gtr2": comp("full", "x.xx.xx.", 49, 70, gate=.8), "ep": comp("rootless", "x---x---", 56, 76, vel=.5), "bass": {"rhythm": "1.11.1.5"}, "tap": tap, "kit": drums(ROCK, fill=8)}),
         Section("break", "4/4", 144, "F major", "N.C.", {"kit": drums(ROCK, crash=False)}),
         Section("seven", "7/4", 144, "Db major", "Dbmaj9:4 Ab/C:3 | Bbm9:4 Gbmaj9:3 | Dbadd9:4 Fm7:3 | Gb6/9:4 Absus4:3 | Dbmaj9:4 Ab6:3 | Bbm11:4 Gbmaj7#11:3",
                 {"gtr1": comp("full", "13243543243512", 50, 76, ring=True), "gtr2": comp("shell", "x-------x-----", 54, 72, vel=.5), "bass": {"rhythm": "1--1--1-1--1-5"}, "kit": drums(SEVEN4, fill=3)}),
         Section("home", "11/8", (144, 120), "F major", "Fmaj9 | Dm(add9) | Bbmaj9 | C6/9 | Fmaj7#11 | Fadd9",
                 {"gtr1": comp("full", "13243524354", 50, 76, ring=True), "ep": comp("upper", "x----------", 58, 78, vel=.5), "bass": {"rhythm": "1--1--1--5-"}, "kit": drums(ELEVEN8)})],
        drift=.005)


def test_pop_1():
    vox = {"range": (58, 76), "cells": POP_CELLS}
    pad, keys = comp("full", "x-------", 55, 75, vel=.45, inner=True), comp("full", "x--x--x-", 53, 72)
    strum = comp("triad", "x.xx.xxx", 48, 66, gate=.9, vel=.5)
    return Song(
        "test-pop-1", "Every Streetlight", "pop", "test", 2401,
        [Part("piano", "piano", 0, "comp", 0, -.15, .25), Part("left", "piano", 0, "bass", -1, -.15, .25), Part("guitar", "guitar", 25, "comp", -4, .4, .15, strum=.012),
         Part("pad", "other", 50, "comp", -9, 0, .45), Part("bass", "bass", 33, "bass", 0, 0, .05),
         Part("vox", "vocals", 53, "lead", 2, 0, .35), Part("kit", "drums", 0, "drums", -2, 0, .15)],
        [Section("intro", "4/4", 100, "F major", "Fadd9 | F/E | Dm7 | Bbmaj7", {"piano": comp("full", "13243234", 55, 76, ring=True), "left": {"rhythm": "1-------", "range": (36, 52)}}),
         Section("verse", "4/4", 100, "F major", "F | C/E | Dm | F/C | Bb | F/A | Gm7 | C7sus4 C7",
                 {"piano": keys, "left": {"rhythm": "1---1---", "range": (36, 52)}, "bass": {"rhythm": "1--1--1-"}, "vox": vox, "kit": drums(POP_BEAT, fill=8)}),
         Section("pre", "4/4", 100, "F major", "Bbmaj7 | A7 | Dm7 | G7 | Gm9 | Bbm6 | Csus4 C#dim",
                 {"piano": keys, "pad": pad, "bass": {"rhythm": "1---1-5-"}, "vox": vox, "kit": drums(POP_BEAT, fill=7)}),
         Section("chorus", "4/4", 100, "F major", "F | A7/C# | Dm | Faug/C# | Bbadd9 | Bbm | F/C | Eb",
                 {"piano": keys, "guitar": strum, "pad": pad, "bass": {"rhythm": "1-11-1-1"}, "vox": vox, "kit": drums(POP_BEAT, fill=8)}),
         Section("lift", "4/4", 100, "G major", "G | B7/D# | Em | Gaug/D# | Cadd9 | Cm | G/D D7 | G6",
                 {"piano": keys, "guitar": strum, "pad": pad, "bass": {"rhythm": "1-11-1-1"}, "vox": vox, "kit": drums(POP_BEAT, fill=8)})])


def test_pop_2():
    vox = {"range": (59, 78), "cells": POP_CELLS}
    ep, funk = comp("full", "x--x-.x-", 53, 73, gate=.9), comp("upper", ".xx..xx..xx..xx.", 58, 76, gate=.6, vel=.5)
    pad = comp("full", "x-------", 55, 76, vel=.42)
    return Song(
        "test-pop-2", "Postcard Weather", "pop", "test", 2402,
        [Part("ep", "piano", 5, "comp", 0, -.2, .2), Part("guitar", "guitar", 27, "comp", -3, .45, .12, strum=.004),
         Part("pad", "other", 90, "comp", -8, 0, .4), Part("bass", "bass", 38, "bass", -1, 0, .03, (("lowpass", 3500),)),
         Part("vox", "vocals", 52, "lead", 1, 0, .35), Part("kit", "drums", 25, "drums", -2, 0, .1)],
        [Section("verse", "4/4", 112, "E major", "Emaj7 | C#m7 | F#m9 | B7sus4 | Emaj7 | G#m7 | Amaj7 | Am6",
                 {"ep": ep, "guitar": funk, "bass": {"rhythm": "1--11-5-"}, "vox": vox, "kit": drums(POP_BEAT, fill=8)}),
         Section("build", "4/4", 112, "E major", "Aadd9 | B/A | G#m7 | C#7 | F#m7 | F#7 | A/B | N.C.",
                 {"ep": ep, "pad": pad, "bass": {"rhythm": "1---1---"}, "vox": vox, "kit": drums(POP_BEAT, fill=8)}),
         Section("chorus", "4/4", 112, "E major", "E | <B/D# | <C#m7 | <E/B | <A | <Am | <E/G# G#7 | <C#m7 D9 | <Amaj9 | <A/B | <D | <Dsus2",
                 {"ep": ep, "guitar": funk, "pad": pad, "bass": {"rhythm": "1.1.11.1"}, "vox": vox, "kit": drums(POP_BEAT, fill=4)}),
         Section("lift", "4/4", 112, "F major", "F | <C/E | <Dm7 | <F/C | <Bb | <Bbm | <F/A A7 | <Dm7 G9 | <Bb/C | Fadd9",
                 {"ep": ep, "guitar": funk, "pad": pad, "bass": {"rhythm": "1.1.11.1"}, "vox": vox, "kit": drums(POP_BEAT, fill=5)})])


# --- Timing ----------------------------------------------------------------


HELD_OUT = [test_jazz_1, test_jazz_2, test_prog_1, test_prog_2, test_math_1, test_math_2, test_pop_1, test_pop_2]
