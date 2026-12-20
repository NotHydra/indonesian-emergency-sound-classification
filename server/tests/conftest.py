"""Shared pytest fixtures and synthetic audio helpers for backend tests."""

import io
import math
import struct
import wave
from pathlib import Path
from typing import Callable, List

import numpy as np
import pytest

from utilities import history as history_module
from utilities import submitter as submitter_module

SERVER_ROOT = Path(__file__).resolve().parents[1]
REPO_ROOT = SERVER_ROOT.parent
SAMPLES_DIR = REPO_ROOT / "web" / "public" / "samples"
MODEL_PATH = SERVER_ROOT / "model.h5"
TEST_API_KEY = "test-iesc-api-key"


def make_wav_bytes(
    duration_sec: float = 2.0,
    sample_rate: int = 44100,
    freq_hz: float = 880.0,
    amplitude: float = 0.5,
) -> bytes:
    """Generate a valid mono 16-bit PCM WAV file in memory."""
    num_samples = max(1, int(sample_rate * duration_sec))
    frames = bytearray()
    for i in range(num_samples):
        sample = amplitude * math.sin(2.0 * math.pi * freq_hz * (i / sample_rate))
        int_sample = max(-32768, min(32767, int(sample * 32767)))
        frames.extend(struct.pack("<h", int_sample))

    buf = io.BytesIO()
    with wave.open(buf, "wb") as wf:
        wf.setnchannels(1)
        wf.setsampwidth(2)
        wf.setframerate(sample_rate)
        wf.writeframes(bytes(frames))
    return buf.getvalue()


class FakeClassifierModel:
    """Deterministic stub matching keras.Model.predict(X) -> shape (1, 2)."""

    def __init__(
        self,
        probabilities: List[float] = None,
        error: Exception = None,
    ) -> None:
        self.probabilities = probabilities or [0.95, 0.05]
        self.error = error
        self.calls: List[tuple] = []

    def predict(self, x: np.ndarray) -> np.ndarray:
        self.calls.append(x.shape)
        if self.error is not None:
            raise self.error
        return np.array([self.probabilities], dtype=np.float32)


@pytest.fixture(autouse=True)
def isolated_history_db(tmp_path: Path, monkeypatch: pytest.MonkeyPatch) -> Path:
    """Point HistoryLogger to a fresh temp SQLite DB and clear caches for every test."""
    db_path = tmp_path / "test_history.db"
    monkeypatch.setenv("HISTORY_DB_PATH", str(db_path))
    monkeypatch.setenv("API_KEY", TEST_API_KEY)
    monkeypatch.delenv("IP_HASH_SALT", raising=False)
    history_module._initialized_paths.clear()
    with submitter_module._geo_cache_lock:
        submitter_module._geo_cache.clear()
    return db_path


@pytest.fixture
def wav_factory() -> Callable[..., bytes]:
    """Return helper to synthesize valid PCM WAV audio bytes."""
    return make_wav_bytes
