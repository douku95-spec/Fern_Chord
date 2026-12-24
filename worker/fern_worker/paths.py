import os
from pathlib import Path

WORKER_DIR = Path(__file__).resolve().parent.parent
MODELS_DIR = Path(os.environ.get("FERN_MODELS_DIR", WORKER_DIR / "models"))
CACHE_DIR = Path(os.environ.get("FERN_CACHE_DIR", WORKER_DIR / "out" / ".cache"))
