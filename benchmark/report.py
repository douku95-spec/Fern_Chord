"""Turns a result into a Markdown report."""
LENSES = ("jazz", "prog", "math", "pop")
TIERS = {"1": "1 triads", "2": "2 sixths, sevenths", "3": "3 extensions", "4": "4 alterations", "0": "N.C."}
COLUMNS = [("root", "Root"), ("sevenths", "Sevenths"), ("tetrads", "Tetrads"), ("top1", "Full label"),
           ("top3", "Top three"), ("exact3", "Top three, main label only"), ("bass", "Bass")]
FIRST_CHORDS, FULL_PASS = 30, 180


def pct(x):
    return "–" if x is None else f"{100 * x:.1f}%"


def num(x, digits=1):
    return "–" if x is None else f"{x:.{digits}f}"


def table(head, rows):
    return "\n".join(["| " + " | ".join(head) + " |", "|" + " --- |" * len(head),
                      *("| " + " | ".join(str(c) for c in r) + " |" for r in rows)])


def speed_rows(timings):
    """Seconds until the first chords and until everything, plus the peak GPU memory."""
    rows = []
    for sid, t in timings.items():
        extra = [s for s in t["stages"] if s["stage"] == "sketch"][1:]
        first = sum(s["seconds"] for s in t["stages"] if s["stage"] in ("decode", "rhythm", "sketch")) - sum(s["seconds"] for s in extra)
        whole = sum(s["seconds"] for s in t["stages"]) - sum(s["seconds"] for s in extra)
        gpu = [s["peakVramMb"] for s in t["stages"] if s["peakVramMb"]]
        # A cached run leaves stages out; a total without them would flatter the worker.
        if not {"stems", "notes"} <= {s["stage"] for s in t["stages"]}:
            whole = None
        rows.append((sid, t["duration"], first, whole, max(gpu) if gpu else None))
    return rows


def write_report(r):
    systems = r["systems"]
    out = [f"# Benchmark: {r['origin']} {r['split']}, {r['mode']}", "", f"{r['time'].replace('T', ' ')}. "
           f"{systems['fern']['songCount']} songs, {systems['fern']['all']['seconds']:.0f} seconds of music.", ""]
    out += [f"- {n}" for n in r["notes"]]
    if "testRuns" in r:
        out.append(f"- The test set has now been run {r['testRuns']} time(s). Every look makes it a little less held out.")
    out += [f"- No result for {k}: {v}" for k, v in r["failed"].items()]

    out += ["", "## Gates", "", "A gate passes when the whole split and every genre in it reach the bar.", ""]
    rows = []
    for g in r["gates"]:
        if "all" not in g:
            rows.append([g["title"], f"**{g['verdict']}**", "–", *["–"] * len(LENSES), g.get("why", "")])
            continue
        cell = lambda x: "–" if x is None or x["fern"] is None else f"{pct(x['fern'])} / {pct(x['needed'])}{'' if x['pass'] else ' ✗'}"
        rows.append([g["title"], f"**{g['verdict']}**", cell(g["all"]), *(cell(g["byLens"].get(x)) for x in LENSES), g.get("why", "")])
    out += [table(["Gate", "Verdict", "All: got / needed", *LENSES, "Why"], rows)]
    if r["timings"]:
        rows = speed_rows(r["timings"])
        if r["split"] == "timing":
            _, _, first, whole, _ = rows[0]
            out += ["", table(["Speed budget, 4-minute song", "Verdict", "Seconds"], [
                [title, "**NOT MEASURED**" if x is None else "**PASS**" if x <= bar else "**FAIL**", num(x)]
                for title, x, bar in (("First chords within 30 s", first, FIRST_CHORDS), ("Everything within 180 s", whole, FULL_PASS))]),
                "", "Worker stages only: upload, model loading outside a stage and the theory engine are not in these seconds."]

    head = [t for _, t in COLUMNS]
    line = lambda s: [pct(s.get(k)) for k, _ in COLUMNS]
    out += ["", "## Scores", "", "Combined chords. “Full label” and “Top three” accept the listed alternates; the next column does not. "
            "The baselines give one reading, so their top three equals their full label.", "",
            table(["System", *head], [[k, *line(v["all"])] for k, v in systems.items()])]
    if r["comparison"]:
        rows = []
        for base, measures in r["comparison"].items():
            for name, c in measures.items():
                if c:
                    rows.append([f"{name} against {base}", f"{100 * c['difference']:+.1f}", f"{100 * c['low']:+.1f} to {100 * c['high']:+.1f}",
                                 f"{c['songsAhead']} of {c['songs']}"])
        out += ["", table(["Difference, in points", "Fern Chord minus baseline", "95% range over songs", "Songs level or ahead"], rows), "",
                "A range that spans zero means this many songs cannot tell the two apart."]
    for title, key, names in (("By genre", "byLens", {x: x for x in LENSES}), ("By tier of the true chord", "byTier", TIERS)):
        rows = []
        for group, label in names.items():
            for k, v in systems.items():
                s = v[key].get(group)
                if s and s["seconds"]:
                    rows.append([label, k, f"{s['seconds']:.0f}", *line(s)])
        out += ["", f"### {title}", "", table(["", "System", "Seconds", *head], rows)]
    lanes = systems["fern"]["byLane"]
    if lanes:
        rows = [[k, f"{v['seconds']:.0f}", *(pct(v.get(m)) for m in ("root", "tetrads", "top1", "top3", "bassNote"))] for k, v in lanes.items()]
        out += ["", "### Instrument lanes", "", "Against the chord each instrument plays on its own, ignoring inversion.", "",
                table(["Lane", "Seconds", "Root", "Tetrads", "Full label", "Top three", "Bass note"], rows)]
        wrong = [f"{k}: missing {', '.join(v['lanesMissing']) or 'none'}; invented {', '.join(v['lanesInvented']) or 'none'}"
                 for k, v in r["songs"].items() if v["lanesMissing"] or v["lanesInvented"]]
        out += ["", *(f"- {w}" for w in wrong)] if wrong else ["", "Every playing instrument has a lane, and no lane is invented."]

    out += ["", "## Boundaries", "", table(["System", "Segmentation", "Over", "Under", "Hit rate 0.25 s", "True chords", "Named chords"], [
        [k, *(pct(v["boundaries"].get(m)) for m in ("seg", "overseg", "underseg", "hitF")), v["boundaries"]["trueChords"], v["boundaries"]["namedChords"]]
        for k, v in systems.items()])]
    out += ["", "## Confidence", "", "How often each level is right. The levels mean something only if solid beats likely and likely beats unsure.", "",
            table(["Level", "Share of time", "Root", "Full label", "Top three"],
                  [[k, pct(v["share"]), pct(v["root"]), pct(v["top1"]), pct(v["top3"])] for k, v in r["confidence"].items()])]

    if r["heardNotes"]:
        out += ["", "## Notes", "", "Same pitch, start within 50 ms. A much higher F1 within 150 ms means the pitches are right and the timing is loose.", "",
                table(["Stem", "True notes", "Heard", "Precision", "Recall", "F1", "F1 with note ends", "F1 within 150 ms"], [
            [k, v["true"], v["heard"], pct(v["precision"]), pct(v["recall"]), pct(v["f1"]), pct(v["f1WithEnd"]), pct(v["f1Loose"])] for k, v in r["heardNotes"].items()])]
    stems = {}
    for s in r["songs"].values():
        for name, v in (s.get("separation") or {}).items():
            stems.setdefault(name, []).append(v)
    if stems:
        rows = []
        for name, vs in stems.items():
            real, silent = [v for v in vs if "sdr" in v], [v for v in vs if "leakDb" in v]
            avg = lambda key: num(sum(v[key] for v in real) / len(real)) if real else "–"
            rows.append([name, len(real), avg("sdr"), avg("mixSdr"), avg("siSdr"), ", ".join(num(v["leakDb"]) for v in silent) or "–",
                         sum(v["present"] for v in silent), sum(not v["present"] for v in real)])
        out += ["", "## Stems", "", "SDR in dB, averaged over songs; the untouched mix scores the third column. Leak is the level of a stem that should be silent, against the mix.", "",
                table(["Stem", "Songs with it", "SDR", "Mix alone", "SI-SDR", "Leak when silent", "Wrongly shown", "Wrongly hidden"], rows)]
    beats = {k: v["beats"] for k, v in r["songs"].items() if v["beats"]}
    rows = [[k, *(pct(v["scores"][s]["root"]) for s in systems), pct(v["scores"]["fern"]["top3"]), pct(v["scores"]["fern"]["bass"]),
             *([pct(beats[k]["beatF"]), pct(beats[k]["downbeatF"])] if k in beats else ["–", "–"])] for k, v in r["songs"].items()]
    out += ["", "## Songs", "", table(["Song", *(f"Root, {s}" for s in systems), "Top three", "Bass", "Beats F1", "Downbeats F1"], rows)]
    if r["timings"]:
        out += ["", "## Time", "", "Seconds in the worker's stages, leaving out the second chord model, which only the benchmark needs.", "",
                table(["Song", "Length", "First chords", "Everything", "Peak GPU memory, MB"],
                      [[a, num(b, 0), num(c), num(d), g or "–"] for a, b, c, d, g in speed_rows(r["timings"])]), "",
                "“Everything” is empty when the evidence came from the worker's cache and its stage times are incomplete."]

    out += ["", "## How it was scored", "", *(f"- {c}" for c in r["choices"])]
    odd = {k: v["labelsOutsideVocabulary"] for k, v in systems.items() if v["labelsOutsideVocabulary"]}
    out += [f"- Labels from {k} outside the 43 chord types, in seconds: " + ", ".join(f"{a} {b:.1f}" for a, b in list(v.items())[:8]) for k, v in odd.items()]
    out += [f"- Sevenths covers {pct(systems['fern']['all']['seventhsCoverage'])} of the time."]
    out += ["", "## What produced this", "", table(["Part", "Source hash"], r["versions"].items()), "",
            *(f"- {k}: {v}" for k, v in r["models"].items()), *(f"- Worker warning, {k}: {'; '.join(v)}" for k, v in r["workerWarnings"].items())]
    return "\n".join(out) + "\n"
