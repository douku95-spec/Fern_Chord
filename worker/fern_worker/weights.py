"""Where each model's weights come from. Files are pinned by SHA-256."""

import hashlib
import urllib.request
from dataclasses import dataclass
from pathlib import Path

from fern_worker.paths import MODELS_DIR


@dataclass(frozen=True)
class Weights:
    file: str
    url: str
    sha256: str
    licence: str


WEIGHTS = {
    "beat-this-final0": Weights(
        "beat_this/final0.ckpt",
        "https://cloud.cp.jku.at/public.php/dav/files/7ik4RrBKTS273gp/final0.ckpt",
        "8c328b45f59d8dd3dff219253ff6a8d6482be57d0133a29140e2febbf8eb8331",
        "MIT",
    ),
    "btc-large-voca": Weights(
        "btc/btc_model_large_voca.pt",
        "https://raw.githubusercontent.com/jayg996/BTC-ISMIR19/2682317be668032e6e4b269ded36adaa2ad57df0/test/btc_model_large_voca.pt",
        "1673d23f8f9a55ae7f9e8b80a51da616debb22675b8d8b67ea6ce0ef37b0ab51",
        "MIT for the repository; the weights sit in it without a separate statement",
    ),
    "htdemucs_6s": Weights(
        "htdemucs_6s/5c90dfd2.safetensors",
        "https://huggingface.co/adefossez/HTDemucs-6s/resolve/3c5ee475be622df764938de97e4281a7b07ffa58/5c90dfd2.safetensors",
        "d2a1745f0744721f6b8ca5bf469b67c651ea5ed1b52998cab033b2158609d411",
        "Unclear; the author says the 6-source model is likely CC BY-NC",
    ),
}


def ensure(name: str) -> Path:
    """Path of the weights, downloading and checking them the first time."""
    w = WEIGHTS[name]
    path = MODELS_DIR / w.file
    if path.exists():
        return path
    path.parent.mkdir(parents=True, exist_ok=True)
    part = path.with_suffix(path.suffix + ".part")
    digest = hashlib.sha256()
    with urllib.request.urlopen(w.url, timeout=60) as r, open(part, "wb") as f:
        while block := r.read(1 << 20):
            digest.update(block)
            f.write(block)
    if digest.hexdigest() != w.sha256:
        part.unlink()
        raise RuntimeError(f"The download of {name} does not match its checksum.")
    part.replace(path)
    return path


def verify() -> list[str]:
    """Names of weights that are missing or do not match their checksum."""
    bad = []
    for name, w in WEIGHTS.items():
        path = MODELS_DIR / w.file
        if not path.exists() or hashlib.sha256(path.read_bytes()).hexdigest() != w.sha256:
            bad.append(name)
    return bad
