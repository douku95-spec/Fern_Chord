# Fern Chord PRD

> Exported from the [Fern Chord PRD](https://claude.ai/artifact/4ACjGx9vMfCYj3fNUsHh8J) Claude Doc at revision 60. The doc is the editable original; export again after changing it. Companion file: [Theory catalog](theory-catalog.md).

Dec 25, 2026 · Flux Real

## Summary

Fern Chord is a web app that hears the harmony in a recording, names it in depth, and shows what else it could become.

- **Listen.** Import an MP3 or WAV and get time-aligned chords with 7ths, 9ths, 11ths, 13ths, alterations and slash basses. Chords appear per instrument (guitar, piano, bass, and an “other” lane that holds synths) and combined. Vocals are left out of the harmony by default.
- **Explore.** Import a composition as audio, MIDI, MusicXML or typed chords. Get reharmonization options built on modal interchange, tritone substitution, secondary dominants and negative harmony, ranked for jazz, progressive rock, math rock or pop. See the scales that fit each chord, drawn from the modes of major, melodic minor and harmonic minor.
- **Feel.** A first-time user gets one simple path; depth is one click away. The look pairs forest forms with precise, modern data display.

Three things set it apart from current tools:

1. **Chords per instrument.** “The guitar plays Em7, the bass holds C, so the band sounds Cmaj9.”
2. **Evidence with every chord.** Each label shows the notes heard, a confidence level and alternate readings.
3. **One chart for both jobs.** A song analyzed in Listen opens in Explore with one click.

The largest risk is extended-chord accuracy on dense mixes. The plan therefore opens with a benchmark gate, before most of the interface is built.

Four decisions frame the build. Fern Chord is a practice project, it runs on open models, it stays on the owner’s computer, and version 1 is one complete app holding Listen and Explore.

## Problem and opportunity

No current tool joins chords per instrument with theory guidance, so players stitch together three or four apps. Chord apps stop at one chord track for the whole song. Theory tools start from chords the user already knows.

| Tool | Chords from audio | Stems | Theory help | Runs on |
| --- | --- | --- | --- | --- |
| [Moises](https://moises.ai/features/chord-finder/) | Easy, Medium and Advanced levels; Advanced adds extended chords ([blog](https://moises.ai/blog/latest/advanced-chord-detection/)) | 27 separation targets on the top tier ([stems page](https://moises.ai/features/stem-separation/)) | None listed | Phone, web, desktop |
| [Chord ai](https://apps.apple.com/us/app/id1446177109) | Basic: triads, 7, maj7, sus. Pro adds dim7, half-diminished, 6, 9, 11, 13, add chords and slash basses | 4 stems; 6 in recent versions | None listed | iPhone, iPad, Mac |
| [Scaler 3](https://scalermusic.com/products/scaler-3/) | Detects chords, keys and scales from MIDI and audio | None listed | Diatonic, borrowed and adventurous chord suggestions; modulation by modal interchange, mediants and Neo-Riemannian paths; negative harmony; over 1,000 chord sets by genre | Desktop plugin and standalone app; separate iPad app |
| [Hookpad 3](https://www.hooktheory.com/hookpad) | Audio-to-notes inside a DAW on the Producer tier; otherwise user-written music | None listed | Shows every chord that fits the key, colour-coded by scale degree; AI chord and melody suggestions as a paid add-on | Browser; VST3 and AU plugin |
| [iReal Pro](https://www.irealpro.com/) | None listed | None listed | Chord Scales view shows the scale that fits each chord ([learn page](https://www.irealpro.com/learn)) | iPhone, iPad, Mac, Android, Windows, Linux |

“None listed” means the vendor pages read on 25 December 2026 do not mention it. None of these pages lists a chord track per instrument, or reharmonization tied to a song the tool has just analyzed.

Chordify is left out: its site refused automated reading, so its chord vocabulary is unverified here.

## Users and jobs to be done

Fern Chord serves players who learn songs by ear and writers who want more harmonic options. The design target for version 1 is the intermediate player-writer who knows basic chords and wants to go deeper.

| Who | From a recording, wants | For their own music, wants | Starts at |
| --- | --- | --- | --- |
| Cover player, early years on guitar or keys | Playable chords tonight, a slowed loop, a capo option | One scale that works for a solo | Simple |
| Gigging or session player | An accurate chart fast, with real slash basses, as a PDF | The same tune in another key for a different singer | Standard |
| Jazz or neo-soul student | Exact extensions and alterations, and who plays which notes | Substitutions with voice-leading reasons; a scale per chord | Deep |
| Prog or math-rock writer | Odd-meter charts, what each guitar plays, tuning-aware shapes | Borrowed-chord and modal ideas outside pop habits | Deep |
| Songwriter or producer | The trick behind a chorus they admire | Three alternatives for bars 5 to 8, auditioned, exported as MIDI | Standard |
| Teacher | An annotated analysis to show a class | Worked examples of each technique | Deep |

Beginners are served by the Simple level and experts by the Deep level of the same screens, not by separate modes.

## Goals, non-goals and success metrics

Version 1 succeeds if a musician trusts the chart enough to play from it, and leaves Explore with at least one idea worth keeping.

### Goals

- **Speed.** First chords appear within 30 seconds of upload for a 4-minute song; per-instrument chords within 3 minutes.
- **Depth.** The chord vocabulary reaches 13ths, alterations and slash basses, and passes the gates in Accuracy targets and evaluation.
- **Reasons.** Every suggestion names its technique, gives its reason and can be played.
- **Ease.** A first-time user reaches a playing chart without reading instructions.

### Non-goals for version 1

- Live chord detection from a microphone.
- Note-for-note sheet music or tab of solos.
- Lyrics transcription.
- Import from streaming links such as YouTube or Spotify.
- Generating new audio or whole songs.
- Native mobile apps and DAW plugins.
- A public song catalogue or social feed.
- Payments, pricing plans and usage limits.

### Success metrics

All targets are proposals for a single-owner practice project. The owner measures them on real songs.

| Measure | Proposed target | What it shows |
| --- | --- | --- |
| P0 requirements that pass their “Done when” check | All | Version 1 is complete |
| Benchmark gates in Accuracy targets and evaluation | All pass | Extended chords are named well enough |
| Theory reference tests | All pass | Suggestions and scales are correct |
| Chords the owner corrects, per analyzed song | Under 15% | The labels can be trusted |
| Time from upload to first chords, for a 4-minute song | 30 seconds or less | The quick sketch does its job |
| A musician new to the app reaches a playing chart | Without help | The first-run path works |

## Product principles

Seven rules settle design arguments before they start.

- **Show the evidence.** Every chord can reveal the notes heard, by instrument, and how sure the system is.
- **Offer, never insist.** Ambiguous chords list alternate readings: C6 and Am7/C are both shown. Theory suggestions are options with reasons.
- **Simple first, depth on demand.** The default is one chord lane with plain names. Detail is one click away and never in the way.
- **One chart, many lenses.** Listen, Explore and Scales read and write the same chart.
- **Keep the evidence, derive the labels.** Notes and beat data are stored; chord names are computed from them. A better naming engine upgrades every past analysis without new GPU work.
- **Theory is computed, not guessed.** Suggestions come from a tested rules engine. The same input always gives the same output.
- **Nature carries meaning.** Organic visuals stand for real things: growth is progress, branches are alternatives, roots are bass notes.

## Experience overview

Every path leads to one workspace: a single chart seen through three lenses.

![Every import ends in one chart with three lenses](img/experience-flow.png)

Audio takes the analysis path on the left. MIDI, MusicXML and typed chords go straight to the chart.

### Screens

- **Home.** A drop zone, a demo song and recent projects.
- **Workspace.** The chart, with three lenses: Listen (player, stems, chord evidence), Explore (reharmonization branches) and Scales (what to play over it).
- **Library.** Saved songs and compositions.
- **Settings.** Instrument, tuning, notation style and default depth.

### Flow A: learn a song

1. Drop an MP3 or WAV on Home.
2. A quick sketch of the chords appears within about 30 seconds, and playback is ready.
3. Instrument lanes fill in as stems are separated and read.
4. Select a chord to see its notes, voicing, confidence and alternate readings.
5. Loop a section, slow it down, transpose it or set a capo.
6. Export the chart, or open it in Explore.

### Flow B: grow a composition

1. Import MIDI or MusicXML, type the chords, or send a chart over from Listen.
2. See the key, the Roman numerals and the techniques already in the piece.
3. Select bars, then pick a genre and a boldness level. Suggestions appear as branches.
4. Audition each branch against the original and keep the ones that work.
5. Open Scales on any chord or section.
6. Export as PDF, MIDI or MusicXML.

## Feature 1: Listen

Listen turns an MP3 or WAV into a time-aligned chord chart, per instrument and combined, with extensions and the evidence behind them.

### How a song is read

1. **Quick sketch.** A chord model reads the full mix and returns combined chords within seconds.
2. **Stems.** The song is split into vocals, drums, bass, guitar, piano and other.
3. **Notes.** Each pitched stem is transcribed to notes. The bass stem supplies the lowest note.
4. **Chords.** Notes are grouped by beat and named by the theory engine, per instrument and combined.

Leaving vocals out makes the harmony cleaner, not faster: separating stems is the slowest step either way. The quick sketch is what makes Listen feel fast. The vocal stem is kept as a melody line, which Explore uses to check its suggestions.

Priorities: P0 is version 1, the complete app. P1 follows it, and P2 comes later.

### Analysis requirements

| ID | Requirement | Priority | Done when |
| --- | --- | --- | --- |
| L1 | **Import.** MP3 and WAV by drag-and-drop or file picker, up to 20 minutes or 350 MB. | P0 | A corrupt or unsupported file gets a clear message within 2 seconds. |
| L2 | **More formats.** FLAC, M4A and OGG. | P1 | They behave exactly as L1. |
| L3 | **Two-pass analysis.** A quick sketch of combined chords first, the per-instrument pass second. The chart is usable during the second pass. | P0 | Sketch chords are replaced in place; the user’s loop and edits survive. |
| L4 | **Stems.** Vocals, drums, bass, guitar, piano and other. The “other” stem holds synths, strings and the rest. | P0 | Each stem can be soloed and muted in the player. |
| L5 | **Dedicated synth stem.** Synths get their own stem and lane. | P2 | A separation model that offers one passes the benchmark. |
| L6 | **Vocals out of the harmony.** Vocals are excluded from chord naming by default. A switch includes them for a cappella and vocal-harmony music. | P0 | The switch re-derives chords with no new upload. |
| L7 | **Chord vocabulary.** Triads, sixths, sevenths, 9ths, 11ths, 13ths, add and sus chords, alterations, slash basses, power chords and “no chord”. | P0 | Every chord type in tiers 1 to 4 of the Theory catalog, over any bass note, can be detected, shown and typed. |
| L8 | **Instrument lanes.** One chord lane per instrument found, plus the combined lane. Lanes for absent instruments stay hidden. | P0 | A song with no piano shows no piano lane. |
| L9 | **Chord evidence.** Selecting a chord shows the notes heard per instrument, the bass note, a confidence level and up to three alternate readings. | P0 | Choosing an alternate updates the chart and is remembered. |
| L10 | **Rhythm map.** Tempo, beats, downbeats and time signature; chords snap to beats. Manual fixes: set the downbeat, change meter per section, tap the tempo. | P0 | A 7/8 section can be marked and the bar lines follow. |
| L11 | **Key and tuning.** Key per section, tuning offset in cents, chord spelling that follows the key. | P0 | In B major the chart shows F#7, never Gb7. |
| L12 | **Section labels.** Intro, verse, chorus and repeats are detected. | P1 | Labels can be renamed and moved. |
| L13 | **Techniques spotted.** Secondary dominants, borrowed chords and tritone substitutions in the song are flagged, with Roman numerals. | P1 | Each flag opens the same explanation Explore uses. |

### Workspace requirements

| ID | Requirement | Priority | Done when |
| --- | --- | --- | --- |
| L14 | **Detail level.** Simple shows triads, Standard shows sevenths, Deep shows extensions. | P0 | Switching level loses nothing; Deep is always recoverable. |
| L15 | **Two views.** Timeline (lanes over the waveform) and Chart (bars in a grid, by section). | P0 | Both follow the playhead. |
| L16 | **Player.** Waveform, stem solo, mute and volume, loop region, speed from 50% to 150% at constant pitch. | P0 | A loop or speed change takes effect within 200 ms. |
| L17 | **Transpose and capo.** The chart transposes by up to 12 semitones either way; a capo view suits guitar. | P0 | Chord spelling stays correct in the new key. |
| L18 | **Pitch-shifted playback.** The audio follows the transposition. | P1 | Shifts of up to 3 semitones stay free of obvious artifacts. |
| L19 | **Editing.** Retype a chord, split, merge, drag a boundary, relabel a section; undo and redo. | P0 | Typed chords are validated; edits survive a reload. |
| L20 | **Voicing view.** Fretboard and keyboard diagrams for the selected chord, using the voicing heard when it is clear. | P1 | The fretboard follows the tuning set in Settings. |
| L21 | **Export.** PDF chart, plain text and ChordPro. | P0 | Exports match the chart at its current key and detail level. |
| L22 | **Extended export.** MIDI (chord track and notes per stem) and MusicXML. | P1 | Files open in a DAW and in notation software without repair. |
| L23 | **Open in Explore.** The chart moves to Explore in one click. | P0 | Key, sections and edits arrive intact. |
| L24 | **Library.** Analyses are saved and reopen without re-processing. | P0 | A saved song reopens in under 3 seconds. |
| L25 | **Demo song.** A licensed sample loads on first visit. | P0 | A new visitor sees a playing chart before uploading anything. |

## Feature 2: Explore

Explore takes any chord progression and returns reharmonization branches and scale choices, each with a reason and a sound.

### One loop, four techniques

The loop is Dm7, G7, Cmaj7, Am7 in C major (ii, V, I, vi). Each row changes one chord.

| Technique | The loop becomes | Why it works |
| --- | --- | --- |
| Secondary dominant | Dm7, G7, Cmaj7, **A7** | A7 is the dominant of Dm7. Its C# pulls up to D as the loop restarts. |
| Tritone substitution | Dm7, **Db7**, Cmaj7, Am7 | Db7 keeps the two tension notes of G7 (F and B), and the bass walks D, Db, C. |
| Modal interchange | **Dm7b5**, G7, Cmaj7, Am7 | Dm7b5 borrows Ab from C minor. Ab falls a half step to G on the next chord. |
| Negative harmony | Dm7, **Fm6**, Cmaj7, Am7 | G7 mirrored around the C–G axis gives F, Ab, C and D. The pull to C stays, arriving from the minor side. |

### Input and analysis requirements

| ID | Requirement | Priority | Done when |
| --- | --- | --- | --- |
| E1 | **Import.** Typed chords, Roman numerals with a key, MIDI, MusicXML, or a chart sent from Listen. | P0 | A 32-bar tune typed as text opens as a chart with its bars intact. |
| E2 | **More imports.** ChordPro and iReal Pro charts. | P1 | Charts keep their sections and repeats. |
| E3 | **Further imports.** Guitar Pro files; entry from a MIDI keyboard. | P2 | Chords are inferred from the notes written or played. |
| E4 | **Chart editor.** Bars in a grid; chords typed with autocomplete; time signature and key per section. | P0 | Common spellings are accepted: Cmaj7, CM7 and CΔ7 give the same chord. |
| E5 | **Harmonic analysis.** Key and mode per section, Roman numerals, function (tonic, subdominant, dominant), modulations and modal vamps. | P0 | A Dm7 to G7 vamp reads as D Dorian, not as C major with no tonic. |
| E6 | **Techniques spotted.** Existing secondary dominants, ii–V chains, tritone substitutions and borrowed chords are labelled, with the source mode. | P0 | Each label opens a one-paragraph explanation. |
| E7 | **Melody line.** A melody from MIDI, MusicXML or the vocal stem is kept beside the chart. | P1 | The melody plays back with any branch. |

### Suggestion requirements

| ID | Requirement | Priority | Done when |
| --- | --- | --- | --- |
| E8 | **Secondary dominants.** The dominant of any diatonic target, with an optional related ii, chains of dominants and secondary leading-tone chords. | P0 | Every major or minor diatonic chord can be approached by its dominant. |
| E9 | **Tritone substitution.** For any dominant seventh, secondary dominants included. The shared tritone is shown. | P0 | G7 offers Db7, and A7 offers Eb7. |
| E10 | **Modal interchange.** Chords borrowed from parallel modes. The source mode is named. | P0 | In C major, Fm is offered as iv from C Aeolian. |
| E11 | **Negative harmony.** Mirror one chord or a whole span around the tonic–dominant axis. The axis is shown and can be moved. | P0 | In C major, G7 mirrors to Fm6. |
| E12 | **More techniques.** Diatonic substitution, chromatic mediants, passing and common-tone diminished chords, backdoor ii–V, deceptive resolution, pedal point, line cliché, Coltrane changes, planing. | P1 | Each has reference tests and an explanation. |
| E13 | **Genre lens.** Jazz, progressive rock, math rock or pop. A lens re-ranks suggestions and sets default extensions and voicings. It never hides a valid option. | P0 | The same input gives a different top five under each lens. |
| E14 | **Boldness.** One control from Subtle to Bold orders suggestions by distance from the original. | P0 | Subtle changes one chord and keeps the bass line or two common tones. |
| E15 | **Suggestion card.** New chords in place, technique, Roman numerals, a one-line reason, a boldness score and a play button. | P0 | A card is readable without opening anything. |
| E16 | **Audition.** Original and suggestion play back to back at the chart tempo, with built-in piano, guitar and bass sounds. | P0 | Playback starts within 300 ms. |
| E17 | **Branches.** Applying a suggestion creates a named branch. Branches can be compared and discarded; the original is never overwritten. | P0 | Any branch can be reset to the original in one step. |
| E18 | **Melody guard.** Suggestions that clash with the melody are flagged and ranked lower. | P1 | A melody note a minor ninth above a chord tone is flagged. |
| E19 | **Constraints.** Keep the bass line, keep the top note, lock chosen chords, limit changes per bar. | P1 | Locked chords never change in any suggestion. |
| E20 | **Voice-leading view.** Common tones and guide-tone lines between chords. | P1 | Thirds and sevenths are traced across each change. |
| E21 | **Ask in words.** A request such as “make the bridge darker” maps to techniques and boldness through a language model. | P2 | Every answer is a set of engine suggestions, never free-form chords. |

### Scale requirements

| ID | Requirement | Priority | Done when |
| --- | --- | --- | --- |
| E22 | **Scale suggestions.** For each chord and each section, a ranked list from inside to outside, chosen by chord type, function and neighbours. | P0 | Dm7 gets Dorian as ii of C, Phrygian as iii of Bb and Aeolian as vi of F. |
| E23 | **Core families.** Seven modes each of major, melodic minor and harmonic minor; major and minor pentatonic; blues. | P0 | All 21 modes can be browsed in any key. |
| E24 | **More families.** Harmonic major modes, whole tone, diminished, augmented and bebop scales. | P1 | Each appears in suggestions where it fits. |
| E25 | **Scale detail.** Notes, formula, characteristic tone, tones to handle with care, chord tones against tensions; fretboard, keyboard and staff views; audio preview. | P0 | Chord tones and tensions are told apart without relying on colour. |
| E26 | **One scale or many.** A switch between one scale for the whole section and a scale per chord. | P0 | A beginner can solo over a section with a single suggested scale. |
| E27 | **Alternate tunings.** Fretboard views follow the chosen tuning, open tunings included. | P1 | FACGCE and DADGAD render correctly. |
| E28 | **Export.** Text, PDF and MIDI for any branch. | P0 | The exported MIDI plays the voicings heard in audition. |
| E29 | **MusicXML export.** Any branch exports as MusicXML. | P1 | The file opens in notation software with chord symbols intact. |

### Genre lenses

- **Jazz** leads with ii–V chains, secondary dominants, tritone substitutions and altered dominants. Voicings default to shell and rootless shapes.
- **Progressive rock** leads with modal interchange, chromatic mediants, pedal points and abrupt key changes. It favours modal vamps and odd meters.
- **Math rock** puts colour before function: add9, maj7, 6/9 and m11 shapes, open strings, and one shape moved in parallel. Dominant sevenths are rare.
- **Pop** leads with the borrowed iv and bVII, the dominants of vi and ii, stepwise slash basses and a last-chorus key lift. Extensions stay light.

In version 1 a lens ranks the four P0 techniques and sets chord colour and voicing defaults. The P1 techniques a lens leads with, such as chromatic mediants, pedal points and planing, join in Phase 3. Full lens profiles are in the [Theory catalog](theory-catalog.md).

## Feature 3: Design language and experience

The interface pairs organic form with exact, modern data display. A beginner sees one path; an expert’s tools sit one click away.

### Concept: forest floor, studio precision

Shape, colour and motion come from ferns and forest light. Layout, type and data views follow a strict grid. Every organic element stands for something real.

| Motif | Stands for | Where it appears |
| --- | --- | --- |
| Fiddlehead unfurling | Progress and depth | Analysis progress; the depth control, from curled (Simple) to open frond (Deep) |
| Stems | Instrument tracks | Mixer and chord lanes; the audio term already fits |
| Roots | Bass notes | A root line drawn under each chord lane |
| Branches | Alternative progressions | Explore |
| Reflection in water | Negative harmony | The mirror view, with the axis as the waterline |
| Growth rings | Keys and their neighbours | The circle-of-fifths key map |
| Song fern | A song’s harmonic fingerprint | A generated fern per song (P1): fronds follow sections, leaflet density follows chord complexity, hue follows key |

### Visual tokens

These are starting values for design exploration. Each colour clears a 4.5:1 contrast ratio against both the background and the surface of its theme.

| Role | Dark theme (default) | Light theme | Used for |
| --- | --- | --- | --- |
| Background | Forest night #0E1512 | Herbarium paper #F5F1E6 | App canvas |
| Surface | Loam #16201B | Pressed leaf #ECE6D6 | Panels and cards |
| Text | Birch #ECF1EA | Ink green #17261E | Body text and chord names |
| Primary | Fern #5DB075 | Deep fern #2F6F4A | Actions and the selected chord |
| Live accent | Spore glow #C6F26B | Moss #4E6A0C | Playhead and now-playing |
| Warm accent | Amber sap #E9A23B | Resin #8F5200 | Edits and low-confidence chords |

- **Type.** A soft serif for headings (Fraunces), a neutral sans for the interface (Inter), a mono for timecodes (JetBrains Mono).
- **Chord symbols.** True flat and sharp signs and raised extensions. Notation style is a setting: Cmaj7, CM7 or CΔ7; Cm7 or C-7; m7b5 or ø.
- **Shape.** An 8-point grid, 12-pixel corners and hairline borders. Chord blocks use a leaf cut: two opposite corners rounded more than the others.
- **Motion.** Elements grow from their base in 150 to 250 ms. The loader is a fiddlehead unfurling. All motion respects the reduced-motion setting.
- **Texture.** A faint paper grain in the light theme. No leaf photographs and no wood textures.
- **Data colour.** Chord function (tonic, subdominant, dominant, other) uses a colour-blind-safe set and always pairs colour with a label or shape.

### Simple first, depth on demand

Three depth levels (Simple, Standard, Deep) are set once and can be overridden per panel.

| Area | Simple shows | Deep adds |
| --- | --- | --- |
| Chords | One combined lane; triads | Instrument lanes, full extensions, notes heard, alternate readings |
| Rhythm | Bars and beats | Meter changes per section, tempo map editing |
| Explore | Genre, a boldness slider, the top five suggestions | Technique switches, constraints, axis and source-mode pickers, voice-leading view |
| Scales | One scale per section | A scale per chord, every family, tensions and guide tones |
| Language | “Borrowed from the minor key” | “Modal interchange: iv from C Aeolian” |

### Usability requirements

- **Navigation.** One workspace with three lenses; a left rail for Home, Library and Settings; a command palette on Ctrl or Cmd + K.
- **Keyboard.** Space plays, L loops, arrow keys step from chord to chord, plus and minus zoom.
- **First run.** The demo song plays before any upload. At most three coach marks appear.
- **Glossary.** Every theory term carries a one-sentence definition and a five-second audio example.
- **Progress.** Analysis names its stages: decoding, finding the beat, sketching chords, separating stems, reading instruments.
- **Errors.** Each message says what happened and what to do next.
- **Screens.** Full workspace on desktop and tablet. On phones: playback, chart and scales, with editing limited.
- **Accessibility.** WCAG 2.2 AA. Everything works from the keyboard. The chart reads to a screen reader as a list, such as “bar 5, beat 1, D minor 9”. Colour is never the only signal.

## Technical approach

A GPU worker does the slow audio work and stores evidence. A TypeScript theory engine turns that evidence into chord names, analysis and suggestions, in the browser and on the server.

![GPU workers gather evidence; the theory engine names the chords](img/architecture.png)

The engine also runs once on the server to store a first chart. Changing the detail level or the vocals switch re-runs it in the browser.

### Audio pipeline

| Stage | What it does | First candidate | Notes |
| --- | --- | --- | --- |
| 1. Decode | Converts the upload to 44.1 kHz stereo | FFmpeg | Rejects corrupt files early |
| 2. Rhythm | Beats, downbeats, tempo | [Beat This!](https://github.com/CPJKU/beat_this) | Code and weights are MIT-licensed |
| 3. Quick sketch | Combined chords from the full mix | [BTC](https://github.com/jayg996/BTC-ISMIR19) or [lv-chordia](https://pypi.org/project/lv-chordia/) | Both MIT. lv-chordia defaults to about 170 chords and has an experimental set of 600+ with 9ths, 11ths and 13ths |
| 4. Stems | Vocals, drums, bass, guitar, piano, other | [HTDemucs, 6-source model](https://github.com/adefossez/demucs) | Its README reports “okay quality for guitar” and “a lot of bleeding and artifacts for the piano source” |
| 5. Notes | Notes for each pitched stem | [Basic Pitch](https://github.com/spotify/basic-pitch) | Apache-2.0, polyphonic, and “works best on one instrument at a time” |
| 6. Naming | Groups notes by beat, adds the bass, names each lane’s chords, merges with the sketch, smooths, spells by key | Fern Chord theory engine | Runs on the server and again in the browser |
| 7. Store | Saves evidence and the derived chart | Files on the owner’s computer | Evidence is kept so labels can be re-derived |

Three design choices carry the product:

- **Notes first, names second.** Extended chords are named from transcribed notes plus the bass, then checked against the chord model. This reaches chord types beyond the roughly 170 labels that standard open models are trained on.
- **Naming can re-run in the browser.** Changing the detail level, including vocals or picking an alternate reading needs no server call.
- **One theory engine.** A single TypeScript package names chords for Listen and powers analysis, suggestions and scales in Explore. Explore therefore responds instantly and costs almost nothing to serve.

Explanations are filled from templates using engine output. A language model is optional and P2; it may phrase an answer but never decides what is valid.

### Stack

| Layer | Choice |
| --- | --- |
| Web app | Next.js, React and TypeScript; design tokens as CSS variables |
| Audio in the browser | Web Audio API with an AudioWorklet mixer; a WebAssembly time-stretch library |
| Drawing | Canvas for waveform and timeline; SVG for chart, fretboard and keyboard; VexFlow for staff notation |
| Audition sounds | Sampled piano, guitar and bass played through Tone.js |
| Data | Files on the owner’s computer; no sign-in and no cloud database |
| Hosting | None: the web app runs on the owner’s computer and answers only that computer |
| Pipeline | A Python worker behind a job queue, on the owner’s computer; progress streamed to the browser |
| File formats | MIDI, MusicXML and ChordPro parsers; PDF export |

### Options beyond the first build

- **Buying stages 3 and 4.** [Music AI’s modules](https://music.ai/modules/) list chord transcription in classes such as “Complex Jazz” with bass detection, and stems for vocals, bass, drums, guitars, strings, piano, keys and wind. Per-instrument chords would still need stages 5 and 6.
- **Private mode in the browser.** [One WebGPU port](https://github.com/bakkot/demucs-js) of the 4-stem model reports about 3x real time on its author’s machine. Audio would never leave the device (P2).
- **A reference to study.** [ChordMiniApp](https://github.com/ptnghia-j/ChordMiniApp) is an MIT-licensed web app that already runs BTC chord models with beat tracking.

### Data model

A Project holds a Source (audio or symbolic), Evidence (beat grid, stems, notes per stem, sketch output), a Chart (sections, bars, chord events per lane), Branches and Annotations.

### Speed budget

For a 4-minute song, to be confirmed in Phase 0: quick sketch within 30 seconds of upload, full analysis within 3 minutes, Explore suggestions within 100 ms.

The build laptop has a 4 GB NVIDIA GPU. The [Demucs README](https://github.com/adefossez/demucs) asks for at least 3 GB of GPU memory, and about 7 GB at default settings. Stems therefore run in shorter segments there, which the README warns can lower quality, so Phase 0 measures real times and quality on that machine.

## Accuracy targets and evaluation

Detailed chord labels are estimates even for experts. Fern Chord therefore shows confidence and alternate readings, and must pass a benchmark gate before version 1 is called complete.

Two findings set the bar:

- Four expert annotators labelling the same 50 pop songs overlapped on 73% of labels with a major–minor vocabulary, and on 54% with the most complex labels ([Koops et al., 2019](https://dare.uva.nl/id/1857994f-43d8-4274-af15-8d6acb3637c0)).
- BTC, an open model used as the reference in recent research, scores 82% on roots, 67% on sevenths and 64% on tetrads on a 120-song pop test set. The same paper notes that models underperform on rare seventh and extended chords ([Phan et al., 2026](https://arxiv.org/html/2602.19778v3)).

Exact agreement on full labels is therefore the wrong bar. The bar is parity with the open baseline on standard metrics, plus the right reading among the top three.

### Release gates

| Measure | Gate | Basis |
| --- | --- | --- |
| Root, sevenths and tetrads scores | At or above BTC run on the same songs | Keeps the notes-first pipeline honest against a known baseline |
| Full label among the top three readings | 80% | Proposed |
| Bass note of the combined chord | 85% | Proposed |
| Labels a reviewing musician accepts at Deep detail | 75% | Proposed; allows for valid alternate readings |

Gates are measured per genre on Fern Chord’s own benchmark. Published scores cover pop only, so expect lower numbers for jazz, prog and math rock at first.

### Benchmark

- 20 songs, 5 per genre lens, labelled with full extensions by the owner. Readings that could go either way are kept as valid alternates.
- A synthetic set: MIDI rendered through varied instrument sounds, so every instrument’s notes and chords are known exactly.
- Both sets run on every pipeline change, with results tracked per genre and per vocabulary tier.

### Signals inside the product

- Every chord carries one of three confidence levels: solid, likely or unsure. Unsure chords are drawn with a dashed outline.
- With consent, the edits users make are logged as test data.

## Privacy, copyright and licensing

Uploads stay private to the uploader. A non-commercial practice project can use the open stem weights; a paid product could not without clearing them.

### Uploads

- Audio, stems and charts stay on the owner’s computer.
- Source audio and stems are deleted after 30 days unless the user saves the song to the library (proposed).
- Uploaded audio is never used to train models without explicit opt-in.
- Sharing a chart by link (P1) would need a hosted version. Audio and stems are never shared publicly.
- Users confirm they have the right to upload each file. A takedown contact is published if the app is ever hosted.

### Licence register

| Component | Licence found | Consequence |
| --- | --- | --- |
| [Basic Pitch](https://github.com/spotify/basic-pitch) | Apache-2.0 | Usable commercially |
| [Beat This!](https://github.com/CPJKU/beat_this) | MIT for code and weights | Usable commercially |
| [BTC](https://github.com/jayg996/BTC-ISMIR19) and [lv-chordia](https://pypi.org/project/lv-chordia/) | MIT | Usable; confirm the licence covers the shipped weights |
| [HTDemucs](https://github.com/adefossez/demucs) | Code is MIT. The README calls the licence of the weights “not clear” and the 6-source model likely non-commercial | Fine for a non-commercial practice project; replace or clear before charging |
| [BS-RoFormer-SW community weights](https://huggingface.co/Ryan5453/unblend) | No licence grant found | Do not ship |
| [madmom models](https://github.com/CPJKU/madmom) | CC BY-NC-SA 4.0 | Non-commercial only; avoid |

If Fern Chord ever charges money, stems first need a licensed source: a commercial API, licensed weights, or a model trained in-house. This register records what the project pages state; it is not legal advice.

## Release plan

Work starts with a proof, not with screens. Phase 0 must show that extended chords can be named well enough before most of the interface is built.

![The accuracy gate comes before most of the interface is built](img/roadmap.png)

The phases set a build order, not separate releases. Version 1 is the complete app at the end of Phase 2; P1 items follow in Phase 3 and P2 items after it. No dates are set, and each gate must pass before the next phase starts.

### Gates

- **Accuracy gate.** On the benchmark, the notes-first pipeline scores at or above the open baseline, and the speed budget holds on the build laptop. If it fails: show sevenths by default, keep higher extensions as alternate readings, and build Explore while the pipeline improves.
- **Listen check.** The owner analyzes ten songs from outside the benchmark, start to finish. Fewer than 15% of the chords need correcting.
- **Version 1 complete.** Every P0 item passes its “Done when” check, and the theory reference tests pass. A musician new to the app reaches a playing chart without help.

**Accuracy gate: provisional pass, 25 December 2026.** It passed on the synthetic set: eight held-out songs, two per genre, scored once. The owner accepted this result in place of the 20 labelled songs, which are deferred, so Phase 1 can start. The pass stays provisional until those songs are scored.

| Measure | Fern Chord | Needed |
| --- | --- | --- |
| Root | 91.1% | 80.0%, the BTC score |
| Sevenths | 84.8% | 67.0%, the BTC score |
| Tetrads | 82.5% | 54.8%, the BTC score |
| Full label among the top three readings | 90.2% | 80% |
| Bass note of the combined chord | 96.8% | 85% |
| Labels a reviewing musician accepts at Deep detail | Not measured | 75% |
| First chords, 4-minute song on the build laptop | 8.2 s | 30 s |
| Full analysis, same song | 33.4 s | 3 min |

Every measured accuracy gate also passed within each genre. The narrowest margins were pop roots, 1.3 points above BTC, and jazz top-three readings, 2.6 points above the gate. Synthetic songs are easier than real recordings, so expect lower scores on real music. Instrument lanes scored well below the combined chords: the right name was among the top three for 63% of guitar, 64% of piano and 53% of the “other” lane.

### Phase 0 checklist

- [ ] Set up the local worker: FFmpeg, GPU-enabled PyTorch, and the stem model running within 4 GB of GPU memory
- [ ] Assemble the 20-song benchmark and the synthetic set
- [ ] Run BTC and lv-chordia as baselines
- [ ] Compare open stem separation models on guitar and piano
- [ ] Build the theory engine core: parse, name and spell every chord in the catalog
- [ ] Prototype notes-first naming on five songs
- [ ] Measure time and GPU memory per song on the build laptop
- [ ] Settle the design tokens and one workspace mock-up

## Risks and mitigations

The risk that decides the project is chord accuracy on dense mixes. The others yield to known measures.

| Risk | What goes wrong | Mitigation |
| --- | --- | --- |
| Extended chords are wrong too often | Users stop trusting the chart | Notes-first naming, confidence and alternates, detail levels, the Phase 0 gate |
| Guitar and piano stems bleed; there is no synth stem | Notes land in the wrong lane | Hide weak lanes, label the “other” lane honestly, compare separation models in Phase 0 |
| Open weights cannot be used commercially | The app cannot be sold as built | Stay non-commercial; the licence register names what to replace if that changes |
| A small GPU is slow | The deep pass overruns its 3-minute budget on the build laptop | Quick sketch first, shorter stem segments, results cached by file hash |
| Odd meters and tempo changes break the beat grid | Chords land in the wrong bars, most often in prog and math rock | Manual downbeat and meter tools in P0; both genres in the benchmark |
| Theory output reads as dogma | Experts dismiss the tool | Alternates, named conventions, selectable notation, reviewed reference tests |
| Uploads of copyrighted recordings | Takedown requests and hosting exposure | Everything stays on the owner’s computer, 30-day retention, no public audio |
| Six raw stems of a 4-minute song need about 500 MB of memory | Browser tabs crash on phones | Stream compressed stems; cap the stems playing at once on mobile |
| Scope | A complete app is a large build for one person and stalls | Phase gates; P1 and P2 items stay out of Phases 1 and 2 |

## Decisions

Five choices are settled and six are open. Each open choice has a recommendation, and the rest of this document assumes it.

### Decided

The owner settled these on 25 December 2026.

| Decision | Outcome | What follows |
| --- | --- | --- |
| **Purpose** | A practice project, not a commercial product | No pricing, billing or growth targets. Open models without commercial clearance are acceptable. |
| **Build or buy** | Build on open models | No bought stems or chord service. The pipeline in Technical approach is the plan. |
| **Scope** | One complete app | Version 1 holds Listen and Explore together. Phases set the build order, not separate releases. |
| **Gate before Phase 1** | The synthetic result, as a provisional pass | The 20 labelled songs are deferred. Phase 1 starts now, and the gate is scored again when the songs exist. |
| **Where it runs** | Local only, with no sign-in | Songs, charts and edits are files on the owner’s computer, and audio is processed there. No Supabase, hosting or rented GPU for now. |

### Open

| # | Decision | Recommendation | Why | Your call |
| --- | --- | --- | --- | --- |
| 1 | **Synth lane.** Accept an “other” lane for synths in version 1? | Yes. | The open 6-source model has no synth stem. |  |
| 2 | **Genres.** Four in version 1, or more? | The four named; add neo-soul and R&B next. | Neo-soul leans on 9ths, 11ths and 13ths, the chords this product is built around. |  |
| 3 | **Language model.** Templates only, or a conversational layer? | Template explanations in version 1; a conversational layer in P2. | Theory stays deterministic and running costs stay flat. |  |
| 4 | **Audio retention.** How long is uploaded audio kept? | Delete source audio after 30 days unless the song is saved. | Audio and stems fill the owner’s disk. |  |
| 5 | **Interface labels.** Plain names or nature names? | Plain names (Listen, Explore, Scales); nature lives in visuals and motion. | Metaphor names slow down first-time users. |  |
| 6 | **Upload length.** What is the longest song accepted? | 20 minutes. | Prog epics run long, and processing time rises with length. |  |

## Theory catalog

The chord types, scales, technique rules and genre profiles the engine must support are listed in the [Theory catalog](theory-catalog.md).
