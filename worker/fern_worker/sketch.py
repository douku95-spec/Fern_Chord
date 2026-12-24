"""Stage 3: chords of the full mix from two published models, run as their authors run them.

These are the baselines of the accuracy gate, so nothing here smooths, snaps or corrects them.
"""

import contextlib
import io as textio

import numpy as np

from fern_worker import gpu, weights
from fern_worker.audio import ANALYSIS_RATE

MODELS = {
    "btc": "btc-large-voca (170 labels)",
    "lv-chordia": "lv-chordia 1.1.0 submission (301 labels)",
    "lv-chordia-full": "lv-chordia 1.1.0 full (experimental)",
}


def analyse(name: str, y: np.ndarray, progress=lambda fraction: None) -> list[dict]:
    seconds = len(y) / ANALYSIS_RATE
    if name == "btc":
        found = btc(y, progress)
    elif name in ("lv-chordia", "lv-chordia-full"):
        found = lv_chordia(y, "submission" if name == "lv-chordia" else "full")
    else:
        raise ValueError(f"Unknown sketch model: {name}. Choose from {', '.join(MODELS)}.")
    return _tidy(found, seconds)


def _tidy(found: list[tuple[float, float, str, float | None]], seconds: float) -> list[dict]:
    """Close the rounding gap at the end of the song; labels and inner boundaries stay as given."""
    out = []
    for start, end, label, confidence in found:
        start, end = round(start, 3), round(min(end, seconds), 3)
        if end > start:
            out.append(
                {
                    "start": start,
                    "end": end,
                    "label": label,
                    "confidence": None if confidence is None else round(confidence, 3),
                }
            )
    if out:
        out[-1]["end"] = round(seconds, 3)
    return out


def btc_features(y: np.ndarray, progress=lambda fraction: None) -> np.ndarray:
    """Log CQT in separate 10-second pieces, as in the authors' audio_file_to_features."""
    import librosa

    piece = ANALYSIS_RATE * 10
    parts = []
    start = 0
    while True:
        progress(start / len(y))
        last = len(y) <= start + piece
        parts.append(
            librosa.cqt(y[start : start + piece], sr=ANALYSIS_RATE, n_bins=144, bins_per_octave=24, hop_length=2048)
        )
        if last:
            break
        start += piece
    return np.log(np.abs(np.concatenate(parts, axis=1)) + 1e-6).T


def btc_load():
    import torch

    from fern_worker.vendor.btc import BTC

    allowed = [(np._core.multiarray.scalar, "numpy.core.multiarray.scalar"), np.dtype, np.dtypes.Float64DType]
    with torch.serialization.safe_globals(allowed):
        saved = torch.load(weights.ensure("btc-large-voca"), map_location="cpu", weights_only=True)
    model = BTC()
    # The authors' class also creates an LSTM that inference never uses.
    model.load_state_dict({k: v for k, v in saved["model"].items() if ".lstm." not in k})
    return model.eval(), float(saved["mean"]), float(saved["std"])


def btc(y: np.ndarray, progress=lambda fraction: None) -> list[tuple[float, float, str, float | None]]:
    import torch

    from fern_worker.vendor.btc import TIMESTEP, label

    frame = 10 / TIMESTEP
    # The features take nearly all of the time.
    features = btc_features(y, progress)
    count = len(features)
    model, mean, std = btc_load()
    device = gpu.device()
    model.to(device)
    # The authors pad to whole windows and run them one by one; windows do not interact, so a batch is the same.
    pad = TIMESTEP - count % TIMESTEP
    x = np.pad((features - mean) / std, ((0, pad), (0, 0))).reshape(-1, TIMESTEP, features.shape[1])
    with torch.inference_mode():
        probs = [model(b.to(device)).cpu() for b in torch.tensor(x, dtype=torch.float32).split(64)]
    best, index = torch.cat(probs).reshape(-1, probs[0].shape[-1])[:count].max(-1)
    best, index = best.numpy(), index.numpy()

    edges = [0, *(np.flatnonzero(np.diff(index)) + 1), count]
    return [
        (a * frame, b * frame, label(int(index[a])), float(best[a:b].mean()))
        for a, b in zip(edges, edges[1:])
    ]


def lv_chordia(y: np.ndarray, dictionary: str) -> list[tuple[float, float, str, float | None]]:
    """The body of lv_chordia.chord_recognition, fed with audio that is already loaded."""
    import importlib.resources

    from lv_chordia.chord_recognition import DEFAULT_HOP_LENGTH, DEFAULT_SR, MODEL_NAMES
    from lv_chordia.chordnet_ismir_naive import ChordNet
    from lv_chordia.extractors.cqt import CQTV2
    from lv_chordia.extractors.xhmm_ismir import XHMMDecoder
    from lv_chordia.mir import DataEntry, io
    from lv_chordia.mir.nn.train import NetworkInterface

    with importlib.resources.path("lv_chordia.data", f"{dictionary}_chord_list.txt") as f:
        decoder = XHMMDecoder(template_file=str(f))
    entry = DataEntry()
    entry.prop.set("sr", DEFAULT_SR)
    entry.prop.set("hop_length", DEFAULT_HOP_LENGTH)
    entry.append_data(y, io.MusicIO, "music")
    entry.append_extractor(CQTV2, "cqt")
    runs = []
    for name in MODEL_NAMES:
        with contextlib.redirect_stderr(textio.StringIO()):
            net = NetworkInterface(ChordNet(None), name, load_checkpoint=False)
        if not net.finalized:
            raise RuntimeError(f"lv-chordia weights are missing: {name}")
        runs.append(net.inference(entry.cqt))
        del net
    probs = [np.mean([r[i] for r in runs], axis=0) for i in range(len(runs[0]))]
    return [(a, b, str(name), None) for a, b, name in decoder.decode_to_chordlab(entry, probs, False)]
