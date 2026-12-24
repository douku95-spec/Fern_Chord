"""Notes to audio: one FluidSynth pass per instrument, light effects, then the mix.

The stems add up to the mix (apart from a -78 dB noise floor), because the
final level curve is the same for every stem.
"""
import subprocess
from concurrent.futures import ThreadPoolExecutor
from pathlib import Path

import mido
import numpy as np
import soundfile as sf
from scipy.signal import butter, sosfilt

HERE = Path(__file__).resolve().parent
FLUIDSYNTH = HERE / "assets/fluidsynth/fluidsynth-v2.6.4-win10-x64-cpp11/bin/fluidsynth.exe"
SOUNDFONT = HERE / "assets/soundfont/MuseScore_General.sf3"
RATE = 44100
TAIL = 1.6
BUS_DB = {"bass": -2.5, "drums": 1.5}


def write_midi(path, part, notes, song, length):
    """Notes in seconds become ticks of half a millisecond at a fixed tempo."""
    channel = 9 if part.role == "drums" else 0
    tick = lambda s: int(round(s * 2000))
    events = []
    for start, end, key, vel in notes:
        v = int(np.clip(round(vel * 127), 1, 127))
        events.append((tick(start), 1, mido.Message("note_on", channel=channel, note=key, velocity=v)))
        events.append((max(tick(start) + 1, tick(end)), 0, mido.Message("note_off", channel=channel, note=key)))
    events.sort(key=lambda e: (e[0], e[1], e[2].note))
    track = mido.MidiTrack([
        mido.MetaMessage("set_tempo", tempo=500000),
        mido.Message("program_change", channel=channel, program=part.program),
        mido.Message("control_change", channel=channel, control=91, value=int(part.reverb * 127)),
        mido.Message("control_change", channel=channel, control=93, value=20 if part.program in (4, 5, 48, 49, 50, 89, 90) else 0),
        mido.Message("pitchwheel", channel=channel,
                     pitch=0 if part.role == "drums" else int(round(song.tuning_cents / 200 * 8192)))])
    now = 0
    for t, _, msg in events:
        track.append(msg.copy(time=t - now))
        now = t
    track.append(mido.Message("control_change", channel=channel, control=91, value=0, time=max(0, tick(length) - now)))
    midi = mido.MidiFile(type=0, ticks_per_beat=1000)
    midi.tracks.append(track)
    midi.save(path)


def synth(midi_path, wav_path):
    cmd = [str(FLUIDSYNTH), "-n", "-i", "-q", "-R", "1", "-C", "1", "-g", "0.5", "-r", str(RATE), "-O", "float", "-T", "wav",
           "-o", "synth.cpu-cores=1", "-o", "synth.reverb.room-size=0.55", "-o", "synth.reverb.damp=0.3",
           "-F", str(wav_path), str(SOUNDFONT), str(midi_path)]
    done = subprocess.run(cmd, capture_output=True, text=True)
    if done.returncode or not wav_path.exists():
        raise RuntimeError(f"fluidsynth failed: {done.stderr or done.stdout}")


def filtered(x, kind, hz):
    return sosfilt(butter(2, hz, kind, fs=RATE, output="sos"), x, axis=0)


def apply_fx(x, fx):
    t = np.arange(len(x)) / RATE
    for name, *args in fx:
        if name == "drive":
            level = np.sqrt(np.mean(x ** 2)) + 1e-9
            x = np.tanh(x / (level * 4) * args[0]) * level * 4 / args[0]
        elif name in ("lowpass", "highpass"):
            x = filtered(x, name, args[0])
        elif name == "delay":
            seconds, feedback = args
            step, out = int(seconds * RATE), x.copy()
            for i in range(1, 4):
                if step * i < len(x):
                    # Echoes swap sides, as a ping-pong delay does.
                    out[step * i:] += x[:-step * i, ::-1 if i % 2 else 1] * feedback ** i
            x = out
        elif name == "tremolo":
            rate, depth = args
            x = x * (1 - depth / 2 + depth / 2 * np.sin(2 * np.pi * rate * t))[:, None]
        else:
            raise ValueError(name)
    return x


def level_of(x):
    """RMS of the parts that sound, so a sparse part is not turned up."""
    frame = RATE // 10
    n = len(x) // frame
    rms = np.sqrt(np.mean(x[:n * frame].reshape(n, -1) ** 2, axis=1))
    loud = rms[rms > rms.max() * 0.05]
    return np.sqrt(np.mean(loud ** 2)) if len(loud) else 1.0


def glue(mix):
    """One gain curve for the whole mix: gentle compression, then a safe peak."""
    frame = 1024
    n = len(mix) // frame + 1
    padded = np.zeros((n * frame, 2), dtype=np.float32)
    padded[:len(mix)] = mix
    peak = np.abs(padded).reshape(n, -1).max(axis=1)
    wide = np.max(np.stack([np.roll(peak, k) for k in (-2, -1, 0, 1, 2)]), axis=0)
    knee = np.percentile(wide, 75) + 1e-9
    gain = np.minimum(1.0, (knee / np.maximum(wide, 1e-9)) ** 0.6)
    gain = np.convolve(np.pad(gain, 4, mode="edge"), np.hanning(11)[1:-1] / np.hanning(11).sum(), "valid")
    curve = np.interp(np.arange(len(mix)), np.arange(n) * frame + frame / 2, gain)
    return curve * (0.891 / (np.abs(mix * curve[:, None]).max() + 1e-9))


def render(builder, out_dir, work_dir, stems=True):
    """Writes mix.wav and one FLAC per stem. Returns the written files."""
    song = builder.song
    length = builder.at(builder.total) + TAIL
    samples = int(length * RATE)
    out_dir.mkdir(parents=True, exist_ok=True)
    work_dir.mkdir(parents=True, exist_ok=True)
    jobs = []
    for part in song.parts:
        if part.role == "drums":
            notes = [(t, t + 0.12, key, vel) for t, key, vel in builder.drum_hits]
        else:
            notes = [(n.start, n.end, n.midi, n.vel) for n in builder.notes if n.part == part.name]
        if notes:
            midi, wav = work_dir / f"{song.id}-{part.name}.mid", work_dir / f"{song.id}-{part.name}.wav"
            write_midi(midi, part, notes, song, length)
            jobs.append((part, midi, wav))
    with ThreadPoolExecutor(3) as pool:
        list(pool.map(lambda j: synth(j[1], j[2]), jobs))

    buses = {}
    for part, midi, wav in jobs:
        x, rate = sf.read(wav, dtype="float32", always_2d=True)
        assert rate == RATE
        x = np.pad(x, ((0, max(0, samples - len(x))), (0, 0)))[:samples]
        x = apply_fx(x, part.fx)
        if part.stem not in ("bass", "drums"):
            x = filtered(x, "highpass", 70)
        x = x / level_of(x) * 10 ** ((part.gain + BUS_DB.get(part.stem, 0) - 20) / 20)
        left, right = np.cos((part.pan + 1) * np.pi / 4), np.sin((part.pan + 1) * np.pi / 4)
        x = (x * np.array([left, right]) * np.sqrt(2)).astype(np.float32)
        buses[part.stem] = buses.get(part.stem, 0) + x
        midi.unlink()
        wav.unlink()

    mix = sum(buses.values())
    curve = glue(mix)[:, None].astype(np.float32)
    hiss = np.random.default_rng(song.seed).normal(0, 10 ** (song.hiss_db / 20), mix.shape)
    written = [out_dir / "mix.wav"]
    sf.write(written[0], mix * curve + hiss, RATE, subtype="PCM_16")
    if stems:
        (out_dir / "stems").mkdir(exist_ok=True)
        for name, x in buses.items():
            path = out_dir / "stems" / f"{name}.flac"
            sf.write(path, x * curve, RATE, subtype="PCM_16", format="FLAC")
            written.append(path)
    return written
