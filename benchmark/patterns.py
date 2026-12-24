"""Rhythms and helpers shared by the dev songs and the held-out songs.

Changing anything here, or in either song file, changes the manifest, and results
made before the change are no longer comparable.
"""
from compose import Part

# --- Playing patterns ------------------------------------------------------

JAZZ_COMP = ["x..x....", "...x..x-", "x-....x.", ".x-...x-", "x...x-..", "..x-.x.."]
JAZZ_SPARSE = ["x---....", "...x--..", "x..x-...", ".x--....", "....x---"]
BOSSA = ["b.t.b.t-", "b..tb.t.", "b.t.b..t"]

JAZZ_CELLS = [[.5, .5, .5, .5, 1, -1], [1, .5, .5, 1.5, -.5], [.5] * 6 + [1], [-1, .5, .5, 1, 1],
              [1.5, .5, 2], [-2, .5, .5, 1], [.5, .5, 1, .5, .5, 1], [-.5, .5, .5, .5, 2]]
POP_CELLS = [[1, .5, .5, 1, 1], [1.5, .5, 1, -1], [2, 1, -1], [.5, .5, .5, 1.5, -1],
             [-1, 1, 1, 1], [.5, .5, 1, 2], [3, -1]]
PROG_CELLS = [[2, 1, 1], [3, .5, .5], [.5, .5, 1, 2], [1.5, 1.5, 1], [.25] * 4 + [1, 2], [4], [-1, 1, .5, .5, 1]]
MATH_CELLS = [[.5, .5, .5, 1], [.25, .25, .5, .5, 1], [1, .5, 1], [-.5, .5, .5, 1, .5], [.5, .25, .25, 1.5]]

SWING_KIT = {"ride": "x.xxx.xx", "pedal": "..x...x.", "kick": ["o.......", "o....o.."],
             "snare": ["......g.", ".g......", "...g..g.", "....g..o"]}
BRUSH_BOSSA = {"hat": "oooooooo", "rim": ["x..x..x.", "..x..x.."], "kick": "x..ox..o"}
ROCK = {"hat": "xoxoxoxo", "kick": ["X..x.x..", "X...x..x"], "snare": "..X...X."}
POP_BEAT = {"hat": "xoxoxoxo", "kick": ["X....x..", "X..x.x.."], "snare": "..X...X.", "shaker": "o.o.o.o."}
HALF = {"ride": "x...x...x...x...", "kick": "X.......x.x.....", "snare": "........X......."}
SEVEN8 = {"hat": "xoxoxox", "kick": ["X..x...", "X..x.x."], "snare": "..X..X."}
FIVE4 = {"ride": "x.x.x.x.x.", "kick": ["X..x..x...", "X.....x..x"], "snare": "..X.....X."}
SEVEN4 = {"hat": "xoxoxoxoxoxoxo", "kick": "X...x...X..x..", "snare": "..X...X.....X."}
ELEVEN8 = {"hat": "xooxooxooxo", "kick": "X..x.....x.", "snare": "...x..X...x"}
NINE8 = {"ride": "xooxooxoo", "kick": "X..x.....", "snare": "......X.."}
SIX4 = {"hat": "xoxoxoxoxoxo", "kick": "X..x....x...", "snare": "....X.....X."}


def comp(style, rhythm, lo, hi, **k):
    return {"style": style, "rhythm": rhythm, "range": (lo, hi), **k}


def drums(lanes, **k):
    return {"lanes": lanes, **k}


# --- Dev -------------------------------------------------------------------
